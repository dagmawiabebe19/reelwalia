import type { CaptionTranscript, CaptionWord } from "@/lib/captions/auto/types";

export function unwrapFalPayload(payload: unknown): unknown {
  let current = payload;
  for (let i = 0; i < 3; i++) {
    if (!current || typeof current !== "object" || Array.isArray(current)) return current;
    const record = current as Record<string, unknown>;
    if (record.json_output !== undefined) {
      current = record.json_output;
      continue;
    }
    const nested = record.payload;
    const looksLikeScribe = "text" in record || "words" in record || "language_code" in record;
    const looksLikeIsolation = "audio" in record;
    if (
      nested &&
      typeof nested === "object" &&
      !looksLikeScribe &&
      !looksLikeIsolation
    ) {
      current = nested;
      continue;
    }
    return current;
  }
  return current;
}

export function isIsolationPayload(payload: unknown): boolean {
  const value = unwrapFalPayload(payload);
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Boolean(record.audio) && record.words === undefined && record.text === undefined;
}

export function parseScribeTranscript(payload: unknown):
  | { ok: true; transcript: Pick<CaptionTranscript, "text" | "language_code" | "language_probability" | "words"> }
  | { ok: false; reason: string } {
  const value = unwrapFalPayload(payload);
  if (value == null) {
    return { ok: false, reason: "The caption service returned an empty transcript payload" };
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, reason: "The caption service returned a malformed transcript payload" };
  }
  if (isIsolationPayload(value)) {
    return { ok: false, reason: "The audio isolation result was received instead of a transcript" };
  }
  const record = value as Record<string, unknown>;
  const hasText = typeof record.text === "string";
  const hasWords = Array.isArray(record.words);
  const hasLanguage = typeof record.language_code === "string";
  if (!hasText && !hasWords && !hasLanguage) {
    return { ok: false, reason: "The caption service returned an unrecognized transcript payload" };
  }
  if (record.words !== undefined && !Array.isArray(record.words)) {
    return { ok: false, reason: "The caption service returned a malformed word list" };
  }
  const words = (hasWords ? record.words : []) as CaptionWord[];
  return {
    ok: true,
    transcript: {
      text: hasText ? String(record.text) : "",
      language_code: hasLanguage ? String(record.language_code) : "",
      language_probability: Number(record.language_probability ?? 0),
      words,
    },
  };
}

export function hasCompletedScribeTranscript(transcript: CaptionTranscript | null | undefined): boolean {
  if (!transcript) return false;
  if (transcript.scribe_completed) return true;
  return Boolean(transcript.language_code);
}

export function isUnverifiedNoDialogue(job: {
  status?: string | null;
  error?: string | null;
  transcript?: CaptionTranscript | null;
}): boolean {
  if (job.error !== "No dialogue" && !job.transcript?.no_dialogue) return false;
  if (!hasCompletedScribeTranscript(job.transcript)) return true;
  if (!job.transcript?.isolation_attempted && !job.transcript?.used_audio_extract) return true;
  return !Array.isArray(job.transcript?.words);
}
