import type { CaptionCue, CaptionWord } from "@/lib/captions/auto/types";

export const MAX_CHARS_PER_LINE = 32;
export const MAX_LINES = 2;
export const MIN_CUE_SECONDS = 1;
export const MAX_CUE_SECONDS = 6;
const PAUSE_SECONDS = 0.45;
const MAX_CUE_CHARS = MAX_CHARS_PER_LINE * MAX_LINES;
const SILENCE_GAP = 0.04;
const FAST_EXCHANGE_GAP = 0.7;

const SENTENCE_END = /[.!?…።፧]["'”’)]*$/;
const CLAUSE_END = /[,;:，、፣፤]["'”’)]*$/;
const DANGLING = new Set([
  "a",
  "an",
  "the",
  "to",
  "and",
  "or",
  "but",
  "of",
  "for",
  "with",
  "about",
  "what",
  "that",
  "which",
  "who",
  "as",
  "at",
  "by",
  "from",
  "in",
  "on",
  "into",
  "than",
  "if",
  "because",
  "el",
  "la",
  "los",
  "las",
  "un",
  "una",
  "de",
  "del",
  "al",
  "y",
  "que",
  "por",
  "para",
  "con",
  "en",
]);

function spokenWords(words: CaptionWord[]): CaptionWord[] {
  return words.filter(
    (word) =>
      word.type === "word" &&
      Boolean(word.text?.trim()) &&
      Number.isFinite(word.start) &&
      Number.isFinite(word.end)
  );
}

function token(word: CaptionWord | string): string {
  return (typeof word === "string" ? word : word.text).trim();
}

function bare(word: string): string {
  return word.replace(/^["'“”‘’(]+|["'“”‘’).,!?;:…።፣፤፧]+$/g, "").toLowerCase();
}

export function isDanglingWord(word: string): boolean {
  return DANGLING.has(bare(word));
}

function endsSentence(word: CaptionWord): boolean {
  return SENTENCE_END.test(token(word));
}

function endsClause(word: CaptionWord): boolean {
  return CLAUSE_END.test(token(word));
}

function joined(words: CaptionWord[]): string {
  return words.map((word) => token(word)).join(" ");
}

function durationOf(words: CaptionWord[]): number {
  if (!words.length) return 0;
  return words[words.length - 1].end - words[0].start;
}

function fitsCue(words: CaptionWord[]): boolean {
  return joined(words).length <= MAX_CUE_CHARS && durationOf(words) <= MAX_CUE_SECONDS + 0.001;
}

function lineIsOrphan(line: string): boolean {
  const parts = line.trim().split(/\s+/).filter(Boolean);
  return parts.length === 1 && bare(parts[0]).length <= 4;
}

export function wrapCueText(text: string, maxChars = MAX_CHARS_PER_LINE): string {
  const rawLines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (rawLines.length === 2 && rawLines.every((line) => line.startsWith("- "))) {
    return rawLines.join("\n");
  }
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  if (cleaned.length <= maxChars) return cleaned;

  const words = cleaned.split(" ");
  let best: { index: number; score: number } | null = null;
  for (let index = 1; index < words.length; index++) {
    const left = words.slice(0, index).join(" ");
    const right = words.slice(index).join(" ");
    if (left.length > maxChars || right.length > maxChars) continue;
    let score = Math.abs(left.length - right.length);
    if (lineIsOrphan(left) || lineIsOrphan(right)) score += 40;
    if (isDanglingWord(words[index - 1])) score += 18;
    if (isDanglingWord(words[index])) score += 12;
    if (CLAUSE_END.test(words[index - 1]) || SENTENCE_END.test(words[index - 1])) score -= 8;
    if (!best || score < best.score) best = { index, score };
  }

  if (!best) {
    const midpoint = Math.ceil(words.length / 2);
    return `${words.slice(0, midpoint).join(" ")}\n${words.slice(midpoint).join(" ")}`;
  }
  return `${words.slice(0, best.index).join(" ")}\n${words.slice(best.index).join(" ")}`;
}

function cueText(words: CaptionWord[]): string {
  return wrapCueText(joined(words));
}

function canStandAlone(words: CaptionWord[], nextStart: number | null): boolean {
  const start = words[0].start;
  const spokenEnd = words[words.length - 1].end;
  const limit = nextStart == null ? spokenEnd + MIN_CUE_SECONDS : nextStart - SILENCE_GAP;
  return Math.min(Math.max(spokenEnd, start + MIN_CUE_SECONDS), Math.max(spokenEnd, limit)) - start >= MIN_CUE_SECONDS - 0.001;
}

function breakScore(
  words: CaptionWord[],
  next: CaptionWord | null,
  nextStart: number | null
): number {
  const last = words[words.length - 1];
  let score = 0;
  if (endsSentence(last)) score += 50;
  else if (endsClause(last)) score += 28;
  if (next && next.start - last.end >= PAUSE_SECONDS) score += 16;
  if (isDanglingWord(token(last))) score -= 40;
  if (!canStandAlone(words, nextStart)) score -= 24;
  if (joined(words).length > MAX_CHARS_PER_LINE) score += 4;
  return score;
}

function chooseBreak(words: CaptionWord[], nextStart: number | null): number {
  let bestIndex = words.length;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (let index = 1; index <= words.length; index++) {
    const group = words.slice(0, index);
    if (!fitsCue(group) && index > 1) break;
    const next = words[index] ?? null;
    const score = breakScore(group, next, index === words.length ? nextStart : words[index].start);
    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
      continue;
    }
    if (score === bestScore) {
      const bestEndsSentence = endsSentence(words[bestIndex - 1]);
      const candidateEndsSentence = endsSentence(words[index - 1]);
      if (bestEndsSentence && canStandAlone(words.slice(0, bestIndex), words[bestIndex]?.start ?? nextStart)) {
        continue;
      }
      if (candidateEndsSentence || index > bestIndex) {
        bestScore = score;
        bestIndex = index;
      }
    }
  }

  if (bestIndex < words.length && isDanglingWord(token(words[bestIndex - 1]))) {
    for (let index = bestIndex + 1; index <= words.length; index++) {
      if (!fitsCue(words.slice(0, index))) break;
      if (!isDanglingWord(token(words[index - 1]))) return index;
    }
    if (bestIndex > 1) {
      for (let index = bestIndex - 1; index >= 1; index--) {
        if (!isDanglingWord(token(words[index - 1]))) return index;
      }
    }
  }
  return Math.max(1, bestIndex);
}

function speakerOf(word: CaptionWord): string {
  return word.speaker_id ?? "";
}

function takeSpeakerRun(words: CaptionWord[], start: number): CaptionWord[] {
  const speaker = speakerOf(words[start]);
  const run = [words[start]];
  for (let index = start + 1; index < words.length; index++) {
    if (speakerOf(words[index]) !== speaker) break;
    run.push(words[index]);
  }
  return run;
}

function fastExchange(
  words: CaptionWord[],
  start: number
): { cuesWords: [CaptionWord[], CaptionWord[]]; endIndex: number } | null {
  const first = takeSpeakerRun(words, start);
  const secondStart = start + first.length;
  if (secondStart >= words.length) return null;
  const second = takeSpeakerRun(words, secondStart);
  if (speakerOf(first[0]) === speakerOf(second[0])) return null;
  const gap = second[0].start - first[first.length - 1].end;
  if (gap > FAST_EXCHANGE_GAP) return null;
  if (durationOf(first) > 2.2 || durationOf(second) > 2.2) return null;
  if (second[second.length - 1].end - first[0].start > MAX_CUE_SECONDS) return null;
  const firstLine = `- ${joined(first)}`;
  const secondLine = `- ${joined(second)}`;
  if (firstLine.length > MAX_CHARS_PER_LINE || secondLine.length > MAX_CHARS_PER_LINE) return null;
  if (!endsSentence(first[first.length - 1]) && !endsClause(first[first.length - 1])) return null;
  return { cuesWords: [first, second], endIndex: secondStart + second.length };
}

function extendEnd(start: number, spokenEnd: number, nextStart: number | null): number {
  let end = Math.max(spokenEnd, start + 0.2);
  if (end - start < MIN_CUE_SECONDS) {
    const limit = nextStart == null ? start + MIN_CUE_SECONDS : nextStart - SILENCE_GAP;
    end = Math.min(Math.max(end, start + MIN_CUE_SECONDS), Math.max(spokenEnd, limit));
  }
  if (end - start > MAX_CUE_SECONDS) end = start + MAX_CUE_SECONDS;
  if (nextStart != null && end > nextStart - SILENCE_GAP) {
    end = Math.max(spokenEnd, nextStart - SILENCE_GAP);
  }
  return Number(end.toFixed(3));
}

export function buildSourceCues(words: CaptionWord[]): CaptionCue[] {
  const spoken = spokenWords(words);
  if (!spoken.length) return [];

  const drafts: Array<{ start: number; spokenEnd: number; text: string; speaker: string | null }> = [];
  let index = 0;
  while (index < spoken.length) {
    const exchange = fastExchange(spoken, index);
    if (exchange) {
      const [first, second] = exchange.cuesWords;
      drafts.push({
        start: first[0].start,
        spokenEnd: second[second.length - 1].end,
        text: `- ${joined(first)}\n- ${joined(second)}`,
        speaker: null,
      });
      index = exchange.endIndex;
      continue;
    }

    const runStart = index;
    const run = takeSpeakerRun(spoken, index);
    let offset = 0;
    while (offset < run.length) {
      const exchangeAt = fastExchange(spoken, runStart + offset);
      if (exchangeAt && offset > 0) {
        const [first, second] = exchangeAt.cuesWords;
        drafts.push({
          start: first[0].start,
          spokenEnd: second[second.length - 1].end,
          text: `- ${joined(first)}\n- ${joined(second)}`,
          speaker: null,
        });
        index = exchangeAt.endIndex;
        offset = run.length;
        break;
      }
      const remaining = run.slice(offset);
      let window = remaining;
      while (window.length > 1 && !fitsCue(window)) window = window.slice(0, -1);
      const afterWindow = spoken[runStart + offset + window.length] ?? null;
      const breakAt = chooseBreak(window, afterWindow?.start ?? null);
      const group = window.slice(0, breakAt);
      drafts.push({
        start: group[0].start,
        spokenEnd: group[group.length - 1].end,
        text: cueText(group),
        speaker: group[0].speaker_id ?? null,
      });
      offset += group.length;
    }
    if (index === runStart) index += run.length;
  }

  return drafts.map((draft, draftIndex) => {
    const nextStart = drafts[draftIndex + 1]?.start ?? null;
    return {
      id: `c${draftIndex + 1}`,
      start: Number(Math.max(0, draft.start).toFixed(3)),
      end: extendEnd(draft.start, draft.spokenEnd, nextStart),
      text: draft.text,
      speaker: draft.speaker,
    };
  });
}

export function hasDialogue(words: CaptionWord[] | undefined, text: string | undefined): boolean {
  if (spokenWords(words ?? []).length > 0) return true;
  return Boolean(text?.trim());
}

export function cueEndsOnDanglingWord(text: string): boolean {
  const lastLine = text.trim().split("\n").pop() ?? "";
  const last = lastLine.trim().split(/\s+/).pop() ?? "";
  return Boolean(last) && isDanglingWord(last) && !SENTENCE_END.test(last) && !CLAUSE_END.test(last);
}

export function cueHasOrphanLine(text: string): boolean {
  const lines = text.split("\n").map((line) => line.replace(/^- /, "").trim());
  if (lines.length < 2) return false;
  return lines.some((line) => lineIsOrphan(line));
}
