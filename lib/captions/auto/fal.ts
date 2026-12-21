import "server-only";

import { assertTestModeAllowsLiveSpend } from "@/lib/captions/auto/ai-budget";
import { extractFalErrorDetails, sanitizeCaptionText, serializeFalCaptionError } from "@/lib/captions/auto/errors";
import { getSiteUrlFromEnv } from "@/lib/site-url";

export const FAL_SCRIBE_MODEL = "fal-ai/elevenlabs/speech-to-text/scribe-v2";
export const FAL_AUDIO_EXTRACT_MODEL = "fal-ai/elevenlabs/audio-isolation";
const FAL_STORAGE_EXPIRY_SECONDS = 60 * 60;
const FAL_MAX_RETRIES = 3;

function falKey(): string {
  const key = process.env.FAL_KEY?.trim() || process.env.FAL_API_KEY?.trim();
  if (!key) throw new Error("Missing FAL_KEY");
  return key;
}

export function captionWebhookUrl(): string | undefined {
  const explicit = process.env.CAPTION_WEBHOOK_URL?.trim();
  if (explicit) return explicit;
  if (process.env.NODE_ENV === "development" && !process.env.VERCEL) {
    return undefined;
  }
  const site = getSiteUrlFromEnv();
  if (!/^https:\/\//i.test(site) || /localhost|127\.0\.0\.1/i.test(site)) {
    return undefined;
  }
  return `${site}/api/fal/captions/webhook`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryDelayMs(attempt: number, retryAfterHeader: string | null): number {
  const parsedSeconds = retryAfterHeader ? Number(retryAfterHeader) : NaN;
  if (Number.isFinite(parsedSeconds) && parsedSeconds > 0) {
    return Math.min(30_000, Math.round(parsedSeconds * 1000));
  }
  const base = 1000 * 2 ** attempt;
  const jitter = Math.floor(Math.random() * 400);
  return Math.min(15_000, base + jitter);
}

async function fetchWithFalBackoff(
  url: string,
  init: RequestInit,
  maxRetries = FAL_MAX_RETRIES
): Promise<Response> {
  assertTestModeAllowsLiveSpend("fal");
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, init);
      if (
        (response.status === 429 ||
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504) &&
        attempt < maxRetries
      ) {
        await sleep(retryDelayMs(attempt, response.headers.get("retry-after")));
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < maxRetries) {
        await sleep(retryDelayMs(attempt, null));
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error("fal request failed");
}

export function buildKeyterms(terms: string[]): string[] {
  const unique: string[] = [];
  for (const term of terms) {
    const cleaned = term
      .replace(/[^A-Za-z0-9 .'\-\u00C0-\u024F\u0400-\u04FF\u1200-\u137F]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 50);
    if (!cleaned) continue;
    if (unique.includes(cleaned)) continue;
    unique.push(cleaned);
    if (unique.length >= 100) break;
  }
  return unique;
}

export async function submitFalQueue(params: {
  model: string;
  input: Record<string, unknown>;
  webhookUrl?: string;
}): Promise<{ requestId: string }> {
  const webhook = params.webhookUrl
    ? `?fal_webhook=${encodeURIComponent(params.webhookUrl)}`
    : "";
  const response = await fetchWithFalBackoff(`https://queue.fal.run/${params.model}${webhook}`, {
    method: "POST",
    headers: {
      Authorization: `Key ${falKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(params.input),
  });
  const body = (await response.json().catch(() => ({}))) as {
    request_id?: string;
    detail?: unknown;
    error?: string;
  };
  if (!response.ok || !body.request_id) {
    const serialized = serializeFalCaptionError({
      error:
        typeof body.detail === "string"
          ? body.detail
          : body.error || `fal submit failed (${response.status})`,
      payload: body,
    });
    const error = new Error(serialized);
    (error as Error & { status?: number; detail?: string }).status = response.status;
    (error as Error & { detail?: string }).detail = serialized;
    throw error;
  }
  return { requestId: body.request_id };
}

export async function submitScribeTranscription(params: {
  audioUrl: string;
  keyterms: string[];
}): Promise<{ requestId: string }> {
  if (params.audioUrl.includes("playlist.m3u8") || params.audioUrl.includes(".m3u8")) {
    throw new Error("HLS playlists cannot be sent for captioning");
  }
  return submitFalQueue({
    model: FAL_SCRIBE_MODEL,
    webhookUrl: captionWebhookUrl(),
    input: {
      audio_url: params.audioUrl,
      tag_audio_events: false,
      diarize: true,
      keyterms: buildKeyterms(params.keyterms),
    },
  });
}

interface FalRequestRecord {
  ended_at?: string | null;
  status_code?: number | null;
  json_output?: unknown;
}

async function fetchFalRequestRecord(requestId: string): Promise<FalRequestRecord> {
  const response = await fetchWithFalBackoff(`https://rest.alpha.fal.ai/requests/${requestId}`, {
    headers: { Authorization: `Key ${falKey()}` },
    cache: "no-store",
  });
  const body = (await response.json().catch(() => ({}))) as FalRequestRecord;
  if (!response.ok) {
    throw new Error(`fal status failed (${response.status})`);
  }
  return body;
}

export async function fetchFalQueueStatus(model: string, requestId: string): Promise<string> {
  void model;
  const record = await fetchFalRequestRecord(requestId);
  if (!record.ended_at && !record.status_code) return "IN_PROGRESS";
  if (record.status_code === 200) return "COMPLETED";
  return "ERROR";
}

export async function fetchFalQueueResult<T>(model: string, requestId: string): Promise<T> {
  void model;
  const record = await fetchFalRequestRecord(requestId);
  if (record.status_code && record.status_code !== 200) {
    throw new Error(
      serializeFalCaptionError({
        error: `Unexpected status code: ${record.status_code}`,
        payload: record.json_output ?? record,
      })
    );
  }
  return (record.json_output ?? {}) as T;
}

export function looksLikeUnsupportedMedia(message: string): boolean {
  const text = message.toLowerCase();
  if (text.includes("file_download_error") || text.includes("failed to download")) {
    return false;
  }
  return (
    text.includes("unsupported_audio_format") ||
    text.includes("unsupported audio format") ||
    text.includes("unsupported_video_format") ||
    text.includes("unsupported format") ||
    text.includes("could not decode") ||
    text.includes("invalid file") ||
    text.includes("invalid_audio") ||
    text.includes("corrupt") ||
    text.includes("codec") ||
    text.includes("unexpected status code: 422")
  );
}

export async function submitAudioExtract(videoUrl: string): Promise<{ requestId: string }> {
  if (videoUrl.includes("playlist.m3u8") || videoUrl.includes(".m3u8")) {
    throw new Error("HLS playlists cannot be sent for captioning");
  }
  return submitFalQueue({
    model: FAL_AUDIO_EXTRACT_MODEL,
    webhookUrl: captionWebhookUrl(),
    input: { video_url: videoUrl },
  });
}

export async function uploadStreamToFalStorage(params: {
  body: ReadableStream<Uint8Array> | null;
  contentType: string;
  contentLength?: string | null;
  fileName: string;
}): Promise<string> {
  if (!params.body) throw new Error("Caption source stream was empty");

  const initiate = await fetchWithFalBackoff(
    "https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3",
    {
      method: "POST",
      headers: {
        Authorization: `Key ${falKey()}`,
        "Content-Type": "application/json",
        "X-Fal-Object-Lifecycle-Preference": JSON.stringify({
          expiration_duration_seconds: FAL_STORAGE_EXPIRY_SECONDS,
        }),
      },
      body: JSON.stringify({
        file_name: params.fileName,
        content_type: params.contentType,
      }),
    }
  );
  const uploaded = (await initiate.json().catch(() => ({}))) as {
    upload_url?: string;
    file_url?: string;
  };
  if (!initiate.ok || !uploaded.upload_url || !uploaded.file_url) {
    throw new Error("Could not prepare caption storage");
  }

  const headers: Record<string, string> = { "Content-Type": params.contentType };
  if (params.contentLength) headers["Content-Length"] = params.contentLength;

  const put = await fetch(uploaded.upload_url, {
    method: "PUT",
    headers,
    body: params.body,
    duplex: "half",
  } as RequestInit);
  if (!put.ok) {
    throw new Error(`Caption storage upload failed (${put.status})`);
  }
  return uploaded.file_url;
}

export function falErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message.trim();
    if (message.startsWith("{")) return message;
    return sanitizeCaptionText(message);
  }
  return "Caption submit failed";
}

export { extractFalErrorDetails };
