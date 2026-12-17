import "server-only";

import { getSiteUrlFromEnv } from "@/lib/site-url";

export const FAL_SCRIBE_MODEL = "fal-ai/elevenlabs/speech-to-text/scribe-v2";
export const FAL_AUDIO_EXTRACT_MODEL = "fal-ai/elevenlabs/audio-isolation";

function falKey(): string {
  const key = process.env.FAL_KEY?.trim() || process.env.FAL_API_KEY?.trim();
  if (!key) throw new Error("Missing FAL_KEY");
  return key;
}

export function captionWebhookUrl(): string {
  return `${getSiteUrlFromEnv()}/api/fal/captions/webhook`;
}

export function buildKeyterms(terms: string[]): string[] {
  const unique: string[] = [];
  for (const term of terms) {
    const cleaned = term.trim().slice(0, 50);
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
  const response = await fetch(`https://queue.fal.run/${params.model}${webhook}`, {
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
    const detail =
      typeof body.detail === "string"
        ? body.detail
        : body.error || JSON.stringify(body.detail ?? body);
    const error = new Error(`fal submit failed (${response.status}): ${detail}`);
    (error as Error & { status?: number; detail?: string }).status = response.status;
    (error as Error & { detail?: string }).detail = detail;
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

export async function fetchFalQueueStatus(model: string, requestId: string): Promise<string> {
  const response = await fetch(
    `https://queue.fal.run/${model}/requests/${requestId}/status`,
    {
      headers: { Authorization: `Key ${falKey()}` },
      cache: "no-store",
    }
  );
  const body = (await response.json().catch(() => ({}))) as { status?: string };
  if (!response.ok) {
    throw new Error(`fal status failed (${response.status})`);
  }
  return body.status ?? "UNKNOWN";
}

export async function fetchFalQueueResult<T>(model: string, requestId: string): Promise<T> {
  const response = await fetch(`https://queue.fal.run/${model}/requests/${requestId}`, {
    headers: { Authorization: `Key ${falKey()}` },
    cache: "no-store",
  });
  const body = (await response.json().catch(() => ({}))) as T & { detail?: unknown };
  if (!response.ok) {
    throw new Error(`fal result failed (${response.status})`);
  }
  return body;
}

export function looksLikeUnsupportedMedia(message: string): boolean {
  const text = message.toLowerCase();
  return (
    text.includes("unsupported") ||
    text.includes("invalid file") ||
    text.includes("could not decode") ||
    text.includes("video") ||
    text.includes("mp4") ||
    text.includes("format") ||
    text.includes("audio_url")
  );
}

export async function submitAudioExtract(videoUrl: string): Promise<{ requestId: string }> {
  return submitFalQueue({
    model: FAL_AUDIO_EXTRACT_MODEL,
    input: { video_url: videoUrl },
  });
}
