export interface FalErrorDetail {
  loc: string[];
  msg: string;
  type: string;
}

export const VIDEO_ENCODING_WAIT_REASON = "Bunny is still processing the video";

/** Bunny has no small MP4 yet and the original is too large to send, so captions must wait. */
export class VideoStillEncodingError extends Error {
  constructor() {
    super(VIDEO_ENCODING_WAIT_REASON);
    this.name = "VideoStillEncodingError";
  }
}

export function isVideoStillEncodingError(error: unknown): boolean {
  return error instanceof Error && error.name === "VideoStillEncodingError";
}

const URL_PATTERN = /https?:\/\/[^\s"'\\]+/gi;
const SECRET_PATTERN =
  /(fal_sk_[A-Za-z0-9:_-]+|sk-ant-[A-Za-z0-9_-]+|sk_(?:live|test)_[A-Za-z0-9]+|Bearer\s+\S+|Key\s+\S+|token=[^&\s]+|signature=[^&\s]+)/gi;

export function sanitizeCaptionText(value: string): string {
  return value.replace(URL_PATTERN, "[url]").replace(SECRET_PATTERN, "[redacted]");
}

function asLoc(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((part) => String(part));
}

export function extractFalErrorDetails(payload: unknown): FalErrorDetail[] {
  const details: FalErrorDetail[] = [];
  const visit = (value: unknown) => {
    if (!value) return;
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        try {
          visit(JSON.parse(trimmed));
        } catch {
          // Keep the original string when it is not JSON.
        }
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    if (typeof record.msg === "string" || typeof record.type === "string") {
      const msg = sanitizeCaptionText(String(record.msg ?? (record.error as { message?: string } | undefined)?.message ?? ""));
      const type = sanitizeCaptionText(String(record.type ?? ""));
      if (msg || (type && type !== "error")) {
        details.push({
          loc: asLoc(record.loc),
          msg,
          type,
        });
      }
    }
    if (record.detail !== undefined) visit(record.detail);
    if (record.payload !== undefined) visit(record.payload);
    if (record.json_output !== undefined) visit(record.json_output);
    if (record.error !== undefined && record.error !== value) visit(record.error);
  };
  visit(payload);
  return details;
}

export function serializeFalCaptionError(params: {
  error?: string | null;
  payload?: unknown;
}): string {
  const details = extractFalErrorDetails(params.payload ?? params.error);
  const summary = sanitizeCaptionText(params.error?.trim() || "fal transcription failed");
  if (!details.length) return summary;
  return JSON.stringify({
    summary,
    detail: details,
  });
}

export function parseStoredCaptionError(error: string | null | undefined): {
  summary: string;
  detail: FalErrorDetail[];
} {
  if (!error) return { summary: "", detail: [] };
  let current: unknown = error;
  for (let i = 0; i < 4; i++) {
    if (typeof current !== "string") break;
    const trimmed = current.trim();
    if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) break;
    try {
      current = JSON.parse(trimmed);
    } catch {
      break;
    }
  }
  if (current && typeof current === "object" && !Array.isArray(current)) {
    const parsed = current as { summary?: unknown; detail?: unknown };
    if (parsed.summary || parsed.detail) {
      const nested =
        typeof parsed.summary === "string" && parsed.summary.trim().startsWith("{")
          ? parseStoredCaptionError(parsed.summary)
          : null;
      return {
        summary: nested?.summary || sanitizeCaptionText(String(parsed.summary ?? "")),
        detail: extractFalErrorDetails(
          Array.isArray(parsed.detail) && parsed.detail.length
            ? parsed.detail
            : nested?.detail ?? parsed.detail ?? parsed
        ),
      };
    }
  }
  if (typeof current === "string") {
    return { summary: sanitizeCaptionText(current), detail: extractFalErrorDetails(current) };
  }
  return { summary: sanitizeCaptionText(error), detail: extractFalErrorDetails(current) };
}

export function isAnthropicBillingError(error: string | null | undefined): boolean {
  if (!error) return false;
  const lower = error.toLowerCase();
  return lower.includes("credit balance is too low") || lower.includes("plans & billing");
}

export function isRateLimitError(error: unknown): boolean {
  if (!error) return false;
  const status = (error as { status?: number })?.status;
  if (status === 429 || status === 529) return true;
  const text = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    text.includes("429") ||
    text.includes("529") ||
    text.includes("rate_limit") ||
    text.includes("rate limit") ||
    text.includes("too many requests") ||
    text.includes("overloaded")
  );
}

export function plainEnglishCaptionError(error: string | null | undefined): string | null {
  if (!error) return null;
  if (error === "No dialogue") return "No dialogue";
  if (isAnthropicBillingError(error)) {
    return "Anthropic API credit balance is too low — add credits in Anthropic Billing, then retry";
  }
  const parsed = parseStoredCaptionError(error);
  const haystack = `${parsed.summary} ${parsed.detail.map((item) => `${item.type} ${item.msg}`).join(" ")}`.toLowerCase();

  if (haystack.includes("credit balance is too low") || haystack.includes("plans & billing")) {
    return "Anthropic API credit balance is too low — add credits in Anthropic Billing, then retry";
  }
  if (haystack.includes("file_download_error") || haystack.includes("failed to download")) {
    return "Bunny did not allow the file to be downloaded";
  }
  if (haystack.includes("bunny did not allow") || haystack.includes("403")) {
    return "Bunny did not allow the file to be downloaded";
  }
  if (haystack.includes("unsupported_audio_format") || haystack.includes("unsupported audio format")) {
    return "The caption service could not read this video's audio";
  }
  if (haystack.includes("no caption source") || haystack.includes("no downloadable")) {
    return "No downloadable video file was found for captions";
  }
  if (haystack.includes("empty transcript") || haystack.includes("malformed transcript") || haystack.includes("unrecognized transcript")) {
    return "The caption service returned an unreadable transcript";
  }
  if (haystack.includes("isolation result was received instead of a transcript")) {
    return "The caption service returned audio instead of a transcript";
  }
  if (haystack.includes("unexpected status code: 422") || haystack.includes("422")) {
    return "The caption service rejected this video";
  }
  if (
    haystack.includes("timed out") ||
    haystack.includes("timeout") ||
    haystack.includes("429") ||
    haystack.includes("529") ||
    haystack.includes("rate_limit") ||
    haystack.includes("overloaded")
  ) {
    return "The caption service was temporarily unavailable";
  }
  if (haystack.includes("not json") || haystack.includes("output token limit")) {
    return "The AI translation response was incomplete";
  }
  if (haystack.includes("401") || haystack.includes("unauthorized") || haystack.includes("missing fal_key")) {
    return "The caption service rejected the server credentials";
  }
  return parsed.summary || "Captioning failed";
}

export function isPermanentCaptionError(error: string | null | undefined): boolean {
  if (!error) return false;
  if (isAnthropicBillingError(error)) return false;
  const parsed = parseStoredCaptionError(error);
  const haystack = `${parsed.summary} ${parsed.detail.map((item) => `${item.type} ${item.msg}`).join(" ")}`.toLowerCase();
  if (
    haystack.includes("timeout") ||
    haystack.includes("timed out") ||
    haystack.includes("429") ||
    haystack.includes("529") ||
    haystack.includes("rate_limit") ||
    haystack.includes("overloaded") ||
    haystack.includes("temporar") ||
    haystack.includes("503") ||
    haystack.includes("502") ||
    haystack.includes("500") ||
    haystack.includes("network") ||
    haystack.includes("not json") ||
    haystack.includes("output token limit") ||
    haystack.includes("cut off")
  ) {
    return false;
  }
  return (
    haystack.includes("422") ||
    haystack.includes("file_download_error") ||
    haystack.includes("unsupported_audio_format") ||
    haystack.includes("bunny did not allow") ||
    haystack.includes("no caption source") ||
    haystack.includes("validation") ||
    parsed.detail.some((item) => Boolean(item.type))
  );
}

export function bulkRunShouldPause(errors: Array<string | null | undefined>): boolean {
  const valid = errors.filter((error): error is string => Boolean(error));
  if (valid.some((error) => isAnthropicBillingError(error))) return true;
  const first = valid.slice(0, 3);
  if (first.length < 3) return false;
  const normalized = first.map((error) => plainEnglishCaptionError(error) ?? error);
  return normalized.every((error) => error === normalized[0]);
}
