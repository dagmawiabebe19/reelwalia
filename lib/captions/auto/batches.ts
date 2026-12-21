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

export function cueRecord(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as { cues?: unknown };
  let nested: unknown = obj.cues;
  if (typeof nested === "string") {
    try {
      nested = extractJsonSafely(nested);
    } catch {
      nested = null;
    }
  }
  const record = nested && typeof nested === "object" && !Array.isArray(nested) ? nested : raw;
  if (!record || typeof record !== "object" || Array.isArray(record)) return {};
  const cues: Record<string, string> = {};
  for (const [id, value] of Object.entries(record as Record<string, unknown>)) {
    if (typeof value === "string" && value.trim()) cues[id] = value;
  }
  return cues;
}

export function missingCueIds(sourceCues: CaptionCue[], cues: Record<string, string>): string[] {
  return sourceCues.filter((cue) => !cues[cue.id]?.trim()).map((cue) => cue.id);
}

export function mergeCueRecords(
  current: Record<string, string>,
  incoming: Record<string, string>
): Record<string, string> {
  return { ...current, ...incoming };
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
