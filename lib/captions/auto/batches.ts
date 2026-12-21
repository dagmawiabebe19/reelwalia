import { baseCueId } from "@/lib/captions/auto/cues";
import { extractJsonSafely } from "@/lib/captions/auto/json-recovery";
import type { CaptionCue } from "@/lib/captions/auto/types";

function groupCuesIntoSentences(cues: CaptionCue[]): Array<{ sentence: string; cueIds: string[] }> {
  const groups: Array<{ sentence: string; cueIds: string[]; speaker: string | null }> = [];
  for (const cue of cues) {
    const plain = cue.text.replace(/^- /gm, "").replace(/\n/g, " ").trim();
    const last = groups[groups.length - 1];
    if (last && last.speaker === (cue.speaker ?? null) && !/[.!?…።፧]["'”’)]*$/.test(last.sentence)) {
      last.sentence = `${last.sentence} ${plain}`.trim();
      last.cueIds.push(cue.id);
    } else {
      groups.push({ sentence: plain, cueIds: [cue.id], speaker: cue.speaker ?? null });
    }
  }
  return groups.map(({ sentence, cueIds }) => ({ sentence, cueIds }));
}

export const TRANSLATION_BATCH_CUES = 24;
export const MISSING_CUE_RETRY_BATCH_CUES = 8;

export function batchCuesBySentence(cues: CaptionCue[], maxCues = TRANSLATION_BATCH_CUES): CaptionCue[][] {
  const byId = new Map(cues.map((cue) => [cue.id, cue]));
  const batches: CaptionCue[][] = [];
  let current: CaptionCue[] = [];
  for (const group of groupCuesIntoSentences(cues)) {
    const sentence = group.cueIds.map((id) => byId.get(id)).filter((cue): cue is CaptionCue => Boolean(cue));
    if (!sentence.length) continue;
    if (current.length && current.length + sentence.length > maxCues) {
      batches.push(current);
      current = [];
    }
    current.push(...sentence);
  }
  if (current.length) batches.push(current);
  return batches;
}

const TEXT_KEYS = ["text", "translation", "translated", "translated_text", "value", "caption"];
const ID_KEYS = ["id", "cue_id", "cueId", "cue"];

function textOf(value: unknown): string | null {
  if (typeof value === "string") return value.trim() ? value : null;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const key of TEXT_KEYS) {
      if (typeof record[key] === "string" && (record[key] as string).trim()) return record[key] as string;
    }
  }
  return null;
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[") && !trimmed.startsWith("```")) return value;
  try {
    return extractJsonSafely(trimmed);
  } catch {
    return value;
  }
}

/** Last-resort recovery of `"c12": "text"` pairs from a broken JSON string. */
function pairsFromBrokenJson(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const pattern = /"((?:cue[\s_-]*)?c?\d+(?:\.\d+)*)"\s*:\s*"((?:[^"\\]|\\.)*)"/gi;
  for (const match of Array.from(text.matchAll(pattern))) {
    try {
      out[match[1]] = JSON.parse(`"${match[2]}"`);
    } catch {
      out[match[1]] = match[2];
    }
  }
  return out;
}

function normalizeKey(key: string, expected: Set<string> | null): string {
  const trimmed = key.trim();
  if (!expected) return trimmed;
  if (expected.has(trimmed)) return trimmed;
  const lower = trimmed.toLowerCase().replace(/^cue[\s_-]*/, "");
  if (expected.has(lower)) return lower;
  if (/^\d+(?:\.\d+)*$/.test(lower) && expected.has(`c${lower}`)) return `c${lower}`;
  return trimmed;
}

function flattenCueContainer(raw: unknown, depth = 0): Record<string, unknown> | null {
  const value = parseMaybeJson(raw);
  if (depth > 3 || value == null) return null;
  if (typeof value === "string") {
    const pairs = pairsFromBrokenJson(value);
    return Object.keys(pairs).length ? pairs : null;
  }
  if (Array.isArray(value)) {
    const out: Record<string, unknown> = {};
    for (const item of value) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const record = item as Record<string, unknown>;
      const idKey = ID_KEYS.find((key) => typeof record[key] === "string" || typeof record[key] === "number");
      if (!idKey) continue;
      out[String(record[idKey])] = textOf(record);
    }
    return Object.keys(out).length ? out : null;
  }
  if (typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  for (const key of ["cues", "translations", "captions", "result"]) {
    if (record[key] !== undefined) {
      const nested = flattenCueContainer(record[key], depth + 1);
      if (nested) return nested;
    }
  }
  return record;
}

/**
 * Reads translated cue text keyed by cue ID from any reasonable model response shape:
 * `{cues: {c1: "…"}}`, `{cues: "<json string>"}`, `{cues: [{id, text}]}`, `{c1: {text}}`,
 * and keys such as "C1", "cue c1", or "1" when `expectedIds` is given.
 */
export function cueRecord(raw: unknown, expectedIds?: string[]): Record<string, string> {
  const expected = expectedIds?.length ? new Set(expectedIds) : null;
  const container = flattenCueContainer(raw);
  if (!container) return {};
  const cues: Record<string, string> = {};
  for (const [key, value] of Object.entries(container)) {
    const text = textOf(value);
    if (!text) continue;
    const id = normalizeKey(key, expected);
    if (expected && !expected.has(id)) continue;
    cues[id] = text;
  }
  return cues;
}

/** Short, secret-free description of a model response shape for failure reasons. */
export function describeCueResponse(raw: unknown): string {
  const value = parseMaybeJson(raw);
  if (value == null) return "empty response";
  if (typeof value === "string") return `text (${value.length} chars) that was not JSON`;
  if (Array.isArray(value)) return `a list of ${value.length} items`;
  if (typeof value !== "object") return typeof value;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).slice(0, 4);
  const parts = keys.map((key) => {
    const inner = record[key];
    const kind = Array.isArray(inner) ? "list" : inner === null ? "null" : typeof inner;
    return `${key} (${kind})`;
  });
  return parts.length ? `keys ${parts.join(", ")}` : "an empty object";
}

export function missingCueIds(sourceCues: CaptionCue[], cues: Record<string, string>): string[] {
  return sourceCues.filter((cue) => !cues[cue.id]?.trim()).map((cue) => cue.id);
}

/** Merges by exact cue ID; an empty incoming value never replaces existing text. */
export function mergeCueRecords(
  current: Record<string, string>,
  incoming: Record<string, string>
): Record<string, string> {
  const merged = { ...current };
  for (const [id, text] of Object.entries(incoming)) {
    if (typeof text === "string" && text.trim()) merged[id] = text;
  }
  return merged;
}

export function trackCuesAreComplete(
  sourceCues: CaptionCue[],
  cues: CaptionCue[] | null | undefined
): boolean {
  if (!cues?.length) return false;
  if (!sourceCues.length) return cues.every((cue) => Boolean(cue.text?.trim()));
  const validBases = new Set(sourceCues.map((source) => baseCueId(source.id)));
  const covered = new Set<string>();
  for (const cue of cues) {
    if (!cue.text?.trim()) return false;
    const base = baseCueId(cue.id);
    if (!validBases.has(base)) return false;
    covered.add(base);
  }
  return sourceCues.every((source) => covered.has(baseCueId(source.id)));
}

/**
 * Saved translated text that can be reused for the current source, keyed by source cue ID.
 * A cue is reused only when its ID exists in the source and its timing still matches, so
 * translations made against an older or renumbered source are never attached to the wrong line.
 */
export function reusableTranslatedText(
  sourceCues: CaptionCue[],
  savedCues: CaptionCue[] | null | undefined
): Record<string, string> {
  if (!savedCues?.length) return {};
  const byBase = new Map<string, CaptionCue[]>();
  for (const cue of savedCues) {
    if (!cue?.id || typeof cue.text !== "string") continue;
    const base = baseCueId(cue.id);
    byBase.set(base, [...(byBase.get(base) ?? []), cue]);
  }
  const out: Record<string, string> = {};
  for (const source of sourceCues) {
    const parts = byBase.get(source.id);
    if (!parts?.length) continue;
    const first = parts[0];
    const last = parts[parts.length - 1];
    if (Math.abs(first.start - source.start) > 0.05 || Math.abs(last.end - source.end) > 0.05) continue;
    const text = parts
      .map((part) => part.text.replace(/\s*\n\s*/g, " ").trim())
      .filter(Boolean)
      .join(" ");
    if (text) out[source.id] = text;
  }
  return out;
}

/**
 * Re-keys a saved translation onto the current source by matching each translated cue's
 * timing to a source cue. Recovers tracks whose IDs were shifted when the source was renumbered.
 */
export function rekeyTranslatedCuesByTiming(
  sourceCues: CaptionCue[],
  savedCues: CaptionCue[] | null | undefined
): Record<string, string> {
  if (!savedCues?.length) return {};
  const byBase = new Map<string, CaptionCue[]>();
  for (const cue of savedCues) {
    if (!cue?.id || typeof cue.text !== "string") continue;
    const base = baseCueId(cue.id);
    byBase.set(base, [...(byBase.get(base) ?? []), cue]);
  }
  const sourceById = new Map(sourceCues.map((cue) => [cue.id, cue]));
  const out: Record<string, string> = {};
  for (const [base, parts] of Array.from(byBase.entries())) {
    const first = parts[0];
    const last = parts[parts.length - 1];
    // Same ID with nearly the same timing (e.g. a repaired zero-length cue) keeps its ID;
    // otherwise the line belongs to whichever source cue has its exact timing.
    const sameId = sourceById.get(base);
    const source =
      sameId && Math.abs(sameId.start - first.start) <= 0.7 && Math.abs(sameId.end - last.end) <= 0.7
        ? sameId
        : sourceCues.find(
            (cue) => Math.abs(cue.start - first.start) <= 0.05 && Math.abs(cue.end - last.end) <= 0.05
          );
    if (!source || out[source.id]) continue;
    const text = parts
      .map((part) => part.text.replace(/\s*\n\s*/g, " ").trim())
      .filter(Boolean)
      .join(" ");
    if (text) out[source.id] = text;
  }
  return out;
}
