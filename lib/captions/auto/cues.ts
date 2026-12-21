import type { CaptionCue, CaptionWord } from "@/lib/captions/auto/types";

export const MAX_CHARS_PER_LINE = 32;
export const MAX_LINES = 2;
export const MIN_CUE_SECONDS = 1;
export const MAX_CUE_SECONDS = 6;

/**
 * Real inner caption width on an iPhone SE (375×667) with the right-side action buttons:
 *  - New player (`PhoneFeed` + `CaptionOverlay`): 375 - 12 (left) - 64 (rail) - 20 (pill px-2.5) = 279px at 21px bold.
 *  - Classic fallback player (`VideoPlayer` feedMode): min(78%, 100% - 5.75rem) = 283px - 20 (pill px-2.5) = 263px at 21px bold.
 * Keeping every line <= 262px at 21px bold guarantees <= 2 visual lines in both players without shrinking text.
 */
export const IPHONE_SE_FONT_PX = 21;
export const IPHONE_SE_MAX_LINE_PX = 250;

const PAUSE_SECONDS = 0.45;
const MAX_CUE_CHARS = MAX_CHARS_PER_LINE * MAX_LINES;
const SILENCE_GAP = 0.04;
const FAST_EXCHANGE_GAP = 0.7;

const SENTENCE_END = /[.!?…።፧]["'”’)]*$/;
const CLAUSE_END = /[,;:，、፣፤—–]["'”’)]*$/;
const ETHIOPIC_CHAR = /[\u1200-\u137F]/;
const ETHIOPIC_PUNCT = /[።፣፤፥፦፧፨]/;
const WIDE_ETHIOPIC = /[መሠጠጨሸወሐኀዘዠጸፀፈፐ]/;
const NARROW_LATIN = /^[iIlj!|'`.,:;()[\]{}]$/;
const SEMI_NARROW_LATIN = /^[frt1\-–/]$/;
const WIDE_LATIN = /^[mwMW@%&]$/;
const UPPER_LATIN = /^[A-ZÀ-ÖØ-Þ]$/;
function isWideCjkOrEmoji(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? 0;
  return (cp >= 0x3000 && cp <= 0x9fff) || (cp >= 0xf900 && cp <= 0xfaff) || cp >= 0x1f300;
}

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
  "na",
  "ya",
  "wa",
  "kwa",
]);

export function baseCueId(id: string): string {
  return id.replace(/(?:\.\d+)+$/, "");
}

/**
 * Pixel width estimate of a single line at `fontSizePx` bold (`var(--font-caption), var(--font-sans)`),
 * accounting for wider Ethiopic syllabic glyphs on an iPhone SE.
 */
export function estimateLineWidthPx(line: string, fontSizePx = IPHONE_SE_FONT_PX): number {
  let em = 0;
  for (const ch of Array.from(line)) {
    if (ch === " ") {
      em += 0.26;
    } else if (ETHIOPIC_PUNCT.test(ch)) {
      em += 0.55;
    } else if (ETHIOPIC_CHAR.test(ch)) {
      em += WIDE_ETHIOPIC.test(ch) ? 0.80 : 0.72;
    } else if (isWideCjkOrEmoji(ch)) {
      em += 0.95;
    } else if (NARROW_LATIN.test(ch)) {
      em += 0.27;
    } else if (SEMI_NARROW_LATIN.test(ch)) {
      em += 0.38;
    } else if (WIDE_LATIN.test(ch)) {
      em += 0.76;
    } else if (UPPER_LATIN.test(ch)) {
      em += 0.62;
    } else {
      em += 0.50;
    }
  }
  return Math.ceil(em * fontSizePx);
}

export function visualLineCountOnIphoneSe(
  text: string,
  maxLinePx = IPHONE_SE_MAX_LINE_PX
): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  let total = 0;
  for (const rawLine of cleaned.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const words = line.split(/\s+/);
    let current = "";
    let lines = 1;
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (current && estimateLineWidthPx(next) > maxLinePx) {
        lines += 1;
        current = word;
        if (estimateLineWidthPx(word) > maxLinePx) {
          lines += Math.floor((estimateLineWidthPx(word) - 1) / maxLinePx);
        }
      } else {
        current = next;
        if (estimateLineWidthPx(word) > maxLinePx) {
          lines += Math.floor((estimateLineWidthPx(word) - 1) / maxLinePx);
        }
      }
    }
    total += lines;
  }
  return total;
}

export function lineFitsIphoneSe(
  line: string,
  maxChars = MAX_CHARS_PER_LINE,
  maxLinePx = IPHONE_SE_MAX_LINE_PX
): boolean {
  const trimmed = line.trim();
  return trimmed.length <= maxChars && estimateLineWidthPx(trimmed) <= maxLinePx;
}

export function cueFitsTwoLinesOnIphoneSe(
  text: string,
  maxChars = MAX_CHARS_PER_LINE,
  maxLinePx = IPHONE_SE_MAX_LINE_PX
): boolean {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length > MAX_LINES) return false;
  if (visualLineCountOnIphoneSe(text, maxLinePx) > MAX_LINES) return false;
  return lines.every((line) => trimmedLineFits(line, maxChars, maxLinePx));
}

function trimmedLineFits(line: string, maxChars: number, maxLinePx: number): boolean {
  return line.length <= maxChars + 4 && estimateLineWidthPx(line) <= maxLinePx;
}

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

function endsSentence(word: CaptionWord | string): boolean {
  return SENTENCE_END.test(token(word));
}

function endsClause(word: CaptionWord | string): boolean {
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
  const text = joined(words);
  if (text.length > MAX_CUE_CHARS) return false;
  if (durationOf(words) > MAX_CUE_SECONDS + 0.001) return false;
  const wrapped = wrapCueText(text, MAX_CHARS_PER_LINE, 285);
  return wrapped.split("\n").length <= MAX_LINES && wrapped.split("\n").every((l) => l.length <= MAX_CHARS_PER_LINE + 4);
}

function lineIsOrphan(line: string): boolean {
  const parts = line.trim().split(/\s+/).filter(Boolean);
  return parts.length === 1 && bare(parts[0]).length <= 4;
}

export function wrapCueText(
  text: string,
  maxChars = MAX_CHARS_PER_LINE,
  maxLinePx = IPHONE_SE_MAX_LINE_PX
): string {
  const rawLines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (
    rawLines.length === 2 &&
    rawLines.every((line) => line.startsWith("- ")) &&
    rawLines.every((line) => lineFitsIphoneSe(line, maxChars, maxLinePx))
  ) {
    return rawLines.join("\n");
  }
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  if (lineFitsIphoneSe(cleaned, maxChars, maxLinePx)) return cleaned;

  const words = cleaned.split(" ");
  if (words.length === 1) return cleaned;

  let best: { index: number; score: number } | null = null;
  for (let index = 1; index < words.length; index++) {
    const left = words.slice(0, index).join(" ");
    const right = words.slice(index).join(" ");
    if (!lineFitsIphoneSe(left, maxChars, maxLinePx) || !lineFitsIphoneSe(right, maxChars, maxLinePx)) {
      continue;
    }
    const pxDiff = Math.abs(estimateLineWidthPx(left) - estimateLineWidthPx(right)) / 10;
    let score = pxDiff + Math.abs(left.length - right.length) * 0.4;
    if (lineIsOrphan(left) || lineIsOrphan(right)) score += 40;
    if (isDanglingWord(words[index - 1])) score += 18;
    if (isDanglingWord(words[index])) score += 12;
    if (CLAUSE_END.test(words[index - 1]) || SENTENCE_END.test(words[index - 1])) score -= 8;
    if (!best || score < best.score) best = { index, score };
  }

  if (!best) {
    // Pick the most balanced split by pixel width; if it still overflows 2 lines,
    // `enforceTwoLineCues` will re-split this cue into two cues by clause.
    let fallbackIndex = Math.ceil(words.length / 2);
    let bestMaxPx = Number.POSITIVE_INFINITY;
    for (let index = 1; index < words.length; index++) {
      const leftPx = estimateLineWidthPx(words.slice(0, index).join(" "));
      const rightPx = estimateLineWidthPx(words.slice(index).join(" "));
      const maxSide = Math.max(leftPx, rightPx);
      if (maxSide < bestMaxPx) {
        bestMaxPx = maxSide;
        fallbackIndex = index;
      }
    }
    return `${words.slice(0, fallbackIndex).join(" ")}\n${words.slice(fallbackIndex).join(" ")}`;
  }
  return `${words.slice(0, best.index).join(" ")}\n${words.slice(best.index).join(" ")}`;
}

function chooseClauseSplitIndex(words: string[]): number {
  const totalPx = Math.max(1, estimateLineWidthPx(words.join(" ")));
  let bestIndex = Math.max(1, Math.floor(words.length / 2));
  let bestScore = Number.NEGATIVE_INFINITY;

  for (let index = 1; index < words.length; index++) {
    const leftText = words.slice(0, index).join(" ");
    const rightText = words.slice(index).join(" ");
    const leftRatio = estimateLineWidthPx(leftText) / totalPx;
    if (leftRatio < 0.22 || leftRatio > 0.78) continue;

    let score = -Math.abs(leftRatio - 0.5) * 40;
    const prev = words[index - 1];
    if (endsSentence(prev)) score += 45;
    else if (endsClause(prev)) score += 32;
    if (isDanglingWord(prev)) score -= 35;
    if (index === 1 || index === words.length - 1) score -= 25;
    if (cueFitsTwoLinesOnIphoneSe(wrapCueText(leftText))) score += 18;
    if (cueFitsTwoLinesOnIphoneSe(wrapCueText(rightText))) score += 18;

    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  }
  return bestIndex;
}

function splitSingleCueRecursive(cue: CaptionCue, depth = 0): CaptionCue[] {
  const rawLines = cue.text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  // Two-speaker dialogue exchange ("- ...\n- ...") where one speaker's turn overflows:
  // split the two speakers into separate sequential cues instead of overflowing 2 lines.
  if (
    depth < 3 &&
    rawLines.length === 2 &&
    rawLines.every((l) => l.startsWith("- ")) &&
    !cueFitsTwoLinesOnIphoneSe(rawLines.join("\n"))
  ) {
    const firstClean = rawLines[0].replace(/^- /, "").trim();
    const secondClean = rawLines[1].replace(/^- /, "").trim();
    const w1 = Math.max(1, estimateLineWidthPx(firstClean));
    const w2 = Math.max(1, estimateLineWidthPx(secondClean));
    const span = Math.max(0.2, cue.end - cue.start);
    const gap = span >= 0.6 ? 0.02 : 0;
    const mid = Number((cue.start + (span - gap) * (w1 / (w1 + w2))).toFixed(3));
    return [
      ...splitSingleCueRecursive({ ...cue, text: firstClean, end: Math.max(cue.start + 0.08, mid) }, depth + 1),
      ...splitSingleCueRecursive(
        { ...cue, text: secondClean, start: Math.min(cue.end - 0.08, Number((mid + gap).toFixed(3))) },
        depth + 1
      ),
    ];
  }

  const wrapped = wrapCueText(cue.text);
  if (cueFitsTwoLinesOnIphoneSe(wrapped) || depth >= 3) {
    return [{ ...cue, text: wrapped }];
  }

  const words = cue.text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (words.length < 2) {
    return [{ ...cue, text: wrapped }];
  }

  const splitAt = chooseClauseSplitIndex(words);
  const leftText = words.slice(0, splitAt).join(" ");
  const rightText = words.slice(splitAt).join(" ");
  const leftPx = Math.max(1, estimateLineWidthPx(leftText));
  const rightPx = Math.max(1, estimateLineWidthPx(rightText));
  const span = Math.max(0.16, cue.end - cue.start);
  const gap = span >= 0.8 ? SILENCE_GAP : 0;
  const rawMid = cue.start + (span - gap) * (leftPx / (leftPx + rightPx));
  const mid = Number(Math.max(cue.start + 0.08, Math.min(cue.end - 0.08 - gap, rawMid)).toFixed(3));
  const rightStart = Number(Math.min(cue.end - 0.06, mid + gap).toFixed(3));

  const leftParts = splitSingleCueRecursive({ ...cue, end: mid, text: leftText }, depth + 1);
  const rightParts = splitSingleCueRecursive({ ...cue, start: rightStart, text: rightText }, depth + 1);
  return [...leftParts, ...rightParts];
}

/**
 * Ensures every cue renders in at most 2 lines on an iPhone SE with the side buttons,
 * re-splitting long cues by clause with proportional timing instead of shrinking text.
 */
export function enforceTwoLineCues(cues: CaptionCue[]): CaptionCue[] {
  const split = cues.map((cue) => ({ base: baseCueId(cue.id), parts: splitSingleCueRecursive(cue) }));
  const partsPerBase = new Map<string, number>();
  for (const { base, parts } of split) {
    partsPerBase.set(base, (partsPerBase.get(base) ?? 0) + parts.length);
  }
  // Part IDs are numbered per source cue across the whole output, so running this
  // again on already-split cues can never produce duplicate or nested IDs.
  const nextIndex = new Map<string, number>();
  const result: CaptionCue[] = [];
  for (const { base, parts } of split) {
    for (const part of parts) {
      if ((partsPerBase.get(base) ?? 1) === 1) {
        result.push({ ...part, id: base });
        continue;
      }
      const index = (nextIndex.get(base) ?? 0) + 1;
      nextIndex.set(base, index);
      result.push({ ...part, id: `${base}.${index}` });
    }
  }
  return result;
}

/**
 * Joins split parts (c5.1, c5.2) back into one cue per source ID, using the source timing.
 * Translation and review always work on source cue IDs; splitting happens once at the end.
 */
export function joinCuesBySourceId(sourceCues: CaptionCue[], cues: CaptionCue[]): CaptionCue[] {
  const byBase = new Map<string, CaptionCue[]>();
  for (const cue of cues) {
    const base = baseCueId(cue.id);
    byBase.set(base, [...(byBase.get(base) ?? []), cue]);
  }
  const joined: CaptionCue[] = [];
  for (const source of sourceCues) {
    const parts = byBase.get(source.id);
    if (!parts?.length) continue;
    const text = parts
      .map((part) => part.text.replace(/\s*\n\s*/g, " ").trim())
      .filter(Boolean)
      .join(" ");
    if (!text) continue;
    joined.push({ ...parts[0], id: source.id, start: source.start, end: source.end, text });
  }
  return joined;
}

/**
 * Gives zero-length or reversed source cues a readable span without renumbering any cue,
 * borrowing time from the next cue when they start at the same moment.
 */
export function repairZeroLengthCues(cues: CaptionCue[]): CaptionCue[] {
  const out = cues.map((cue) => ({ ...cue }));
  for (let i = 0; i < out.length; i++) {
    const cue = out[i];
    if (cue.end - cue.start > 0.001) continue;
    const next = out[i + 1];
    const wanted = cue.start + 0.6;
    if (!next) {
      cue.end = Number((cue.start + MIN_CUE_SECONDS).toFixed(3));
      continue;
    }
    const room = next.start - SILENCE_GAP;
    if (room - cue.start >= 0.3) {
      cue.end = Number(Math.min(wanted, room).toFixed(3));
      continue;
    }
    const nextSpan = next.end - next.start;
    const borrow = Math.max(0.2, Math.min(0.6, nextSpan - 0.4));
    cue.end = Number((cue.start + borrow).toFixed(3));
    const shiftedStart = cue.end + SILENCE_GAP;
    if (next.start < shiftedStart && next.end - shiftedStart >= 0.1) {
      next.start = Number(shiftedStart.toFixed(3));
    }
  }
  return out;
}

function cueText(words: CaptionWord[]): string {
  return wrapCueText(joined(words), MAX_CHARS_PER_LINE, 285);
}

function canStandAlone(words: CaptionWord[], nextStart: number | null): boolean {
  const start = words[0].start;
  const spokenEnd = words[words.length - 1].end;
  const limit = nextStart == null ? spokenEnd + MIN_CUE_SECONDS : nextStart - SILENCE_GAP;
  return (
    Math.min(Math.max(spokenEnd, start + MIN_CUE_SECONDS), Math.max(spokenEnd, limit)) - start >=
    MIN_CUE_SECONDS - 0.001
  );
}

function breakScore(words: CaptionWord[], next: CaptionWord | null, nextStart: number | null): number {
  const last = words[words.length - 1];
  let score = 0;
  if (endsSentence(last)) score += 50;
  else if (endsClause(last)) score += 28;
  if (next && next.start - last.end >= PAUSE_SECONDS) score += 16;
  if (isDanglingWord(token(last))) score -= 40;
  if (!canStandAlone(words, nextStart)) score -= 24;
  if (estimateLineWidthPx(joined(words)) > IPHONE_SE_MAX_LINE_PX) score += 4;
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
  if (!lineFitsIphoneSe(firstLine) || !lineFitsIphoneSe(secondLine)) return null;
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

  const rawCues = drafts.map((draft, draftIndex) => {
    const nextStart = drafts[draftIndex + 1]?.start ?? null;
    return {
      id: `c${draftIndex + 1}`,
      start: Number(Math.max(0, draft.start).toFixed(3)),
      end: extendEnd(draft.start, draft.spokenEnd, nextStart),
      text: draft.text,
      speaker: draft.speaker,
    };
  });

  return repairZeroLengthCues(rawCues);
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
