import type { CaptionCue, CaptionWord } from "@/lib/captions/auto/types";

export const MAX_CHARS_PER_LINE = 32;
export const MAX_LINES = 2;
export const MIN_CUE_SECONDS = 1;
export const MAX_CUE_SECONDS = 6;
const PAUSE_SECONDS = 0.45;
const MAX_CUE_CHARS = MAX_CHARS_PER_LINE * MAX_LINES;

const SENTENCE_END = /[.!?…。！？]$/;

function spokenWords(words: CaptionWord[]): CaptionWord[] {
  return words.filter(
    (word) =>
      word.type === "word" &&
      Boolean(word.text?.trim()) &&
      Number.isFinite(word.start) &&
      Number.isFinite(word.end)
  );
}

export function wrapCueText(text: string, maxChars = MAX_CHARS_PER_LINE): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  if (cleaned.length <= maxChars) return cleaned;

  const words = cleaned.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length <= maxChars) {
      current = next;
      continue;
    }
    if (current) lines.push(current);
    current = word;
    if (lines.length === MAX_LINES - 1) break;
  }
  if (current && lines.length < MAX_LINES) lines.push(current);
  if (lines.length === 0) return cleaned.slice(0, maxChars);
  return lines.slice(0, MAX_LINES).join("\n");
}

function cueText(words: CaptionWord[]): string {
  return wrapCueText(words.map((word) => word.text.trim()).join(" "));
}

function shouldBreak(
  group: CaptionWord[],
  next: CaptionWord,
  groupChars: number
): boolean {
  const last = group[group.length - 1];
  if (!last) return false;
  if ((last.speaker_id ?? "") !== (next.speaker_id ?? "")) return true;
  if (next.start - last.end >= PAUSE_SECONDS) return true;
  if (SENTENCE_END.test(last.text.trim()) && last.end - group[0].start >= MIN_CUE_SECONDS) {
    return true;
  }
  const nextChars = groupChars + 1 + next.text.trim().length;
  if (nextChars > MAX_CUE_CHARS) return true;
  if (next.end - group[0].start > MAX_CUE_SECONDS) return true;
  return false;
}

export function buildSourceCues(words: CaptionWord[]): CaptionCue[] {
  const spoken = spokenWords(words);
  if (!spoken.length) return [];

  const groups: CaptionWord[][] = [];
  let current: CaptionWord[] = [];
  let chars = 0;

  for (const word of spoken) {
    if (current.length && shouldBreak(current, word, chars)) {
      groups.push(current);
      current = [];
      chars = 0;
    }
    current.push(word);
    chars = chars ? chars + 1 + word.text.trim().length : word.text.trim().length;
  }
  if (current.length) groups.push(current);

  const cues: CaptionCue[] = groups.map((group, index) => {
    const start = Math.max(0, group[0].start);
    let end = Math.max(start + 0.2, group[group.length - 1].end);
    if (end - start < MIN_CUE_SECONDS) end = start + MIN_CUE_SECONDS;
    if (end - start > MAX_CUE_SECONDS) end = start + MAX_CUE_SECONDS;
    return {
      id: `c${index + 1}`,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
      text: cueText(group),
      speaker: group[0].speaker_id ?? null,
    };
  });

  for (let i = 0; i < cues.length - 1; i++) {
    const cue = cues[i];
    const next = cues[i + 1];
    if (cue.end > next.start) {
      cue.end = Number(Math.max(cue.start + 0.2, next.start - 0.01).toFixed(3));
    }
    if (cue.end - cue.start < MIN_CUE_SECONDS && next.start - cue.start >= MIN_CUE_SECONDS) {
      cue.end = Number(Math.min(next.start - 0.01, cue.start + MIN_CUE_SECONDS).toFixed(3));
    }
  }

  let index = 0;
  while (index < cues.length) {
    const cue = cues[index];
    if (cue.end - cue.start >= MIN_CUE_SECONDS - 0.001) {
      index += 1;
      continue;
    }
    const next = cues[index + 1];
    const prev = cues[index - 1];
    if (next && next.end - cue.start <= MAX_CUE_SECONDS) {
      cue.end = next.end;
      cue.text = wrapCueText(`${cue.text.replace(/\n/g, " ")} ${next.text.replace(/\n/g, " ")}`);
      cues.splice(index + 1, 1);
      continue;
    }
    if (prev && cue.end - prev.start <= MAX_CUE_SECONDS) {
      prev.end = cue.end;
      prev.text = wrapCueText(`${prev.text.replace(/\n/g, " ")} ${cue.text.replace(/\n/g, " ")}`);
      cues.splice(index, 1);
      index = Math.max(0, index - 1);
      continue;
    }
    index += 1;
  }

  return cues
    .filter((cue) => cue.text.trim() && cue.end > cue.start)
    .map((cue, cueIndex) => ({ ...cue, id: `c${cueIndex + 1}` }));
}

export function hasDialogue(words: CaptionWord[] | undefined, text: string | undefined): boolean {
  if (spokenWords(words ?? []).length > 0) return true;
  return Boolean(text?.trim());
}
