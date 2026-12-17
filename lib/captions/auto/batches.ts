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

export const TRANSLATION_BATCH_CUES = 12;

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
  const record = obj.cues && typeof obj.cues === "object" && !Array.isArray(obj.cues) ? obj.cues : raw;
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

export function trackCuesAreComplete(sourceCues: CaptionCue[], cues: CaptionCue[] | null | undefined): boolean {
  if (!cues?.length || cues.length !== sourceCues.length) return false;
  const byId = new Map(cues.map((cue) => [cue.id, cue]));
  return sourceCues.every((source) => Boolean(byId.get(source.id)?.text.trim()));
}
