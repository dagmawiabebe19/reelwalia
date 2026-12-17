import {
  MAX_CHARS_PER_LINE,
  MAX_CUE_SECONDS,
  MAX_LINES,
  MIN_CUE_SECONDS,
  cueEndsOnDanglingWord,
  cueHasOrphanLine,
} from "@/lib/captions/auto/cues";
import type {
  AutoCaptionLanguage,
  CaptionCue,
  CaptionGlossary,
} from "@/lib/captions/auto/types";

const ETHIOPIC = /[\u1200-\u137F]/;
const LETTER = /[A-Za-z\u00C0-\u024F\u1200-\u137F]/;

function letters(text: string): string[] {
  return Array.from(text).filter((char) => LETTER.test(char));
}

function ethiopicRatio(text: string): number {
  const chars = letters(text);
  if (!chars.length) return 0;
  return chars.filter((char) => ETHIOPIC.test(char)).length / chars.length;
}

function latinRatio(text: string): number {
  const chars = letters(text);
  if (!chars.length) return 0;
  return chars.filter((char) => /[A-Za-z]/.test(char)).length / chars.length;
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase();
}

export function validateCaptionTrack(params: {
  language: AutoCaptionLanguage;
  sourceLanguage: AutoCaptionLanguage | null;
  sourceCues: CaptionCue[];
  cues: CaptionCue[];
  glossary: CaptionGlossary;
}): string[] {
  const issues: string[] = [];
  const { sourceCues, cues, language, sourceLanguage, glossary } = params;

  if (cues.length !== sourceCues.length) {
    issues.push(`Expected ${sourceCues.length} cues, received ${cues.length}.`);
  }

  const seen = new Set<string>();
  for (const cue of cues) {
    if (seen.has(cue.id)) issues.push(`Cue ${cue.id} appears more than once.`);
    seen.add(cue.id);
  }
  for (const source of sourceCues) {
    if (!seen.has(source.id)) issues.push(`Cue ${source.id} is missing.`);
  }

  const byId = new Map(cues.map((cue) => [cue.id, cue]));
  let previousEnd = -1;
  for (const source of sourceCues) {
    const cue = byId.get(source.id);
    if (!cue) continue;
    if (!cue.text.trim()) issues.push(`Cue ${cue.id} is empty.`);
    if (!(cue.start < cue.end)) issues.push(`Cue ${cue.id} has invalid timing.`);
    if (Math.abs(cue.start - source.start) > 0.001 || Math.abs(cue.end - source.end) > 0.001) {
      issues.push(`Cue ${cue.id} changed timestamps.`);
    }
    const duration = cue.end - cue.start;
    if (duration < MIN_CUE_SECONDS - 0.05 || duration > MAX_CUE_SECONDS + 0.05) {
      issues.push(`Cue ${cue.id} duration must stay between 1 and 6 seconds.`);
    }
    if (cue.start < previousEnd - 0.001) issues.push(`Cue ${cue.id} overlaps the previous cue.`);
    previousEnd = cue.end;

    const lines = cue.text.split("\n");
    if (lines.length > MAX_LINES) issues.push(`Cue ${cue.id} has more than 2 lines.`);
    for (const line of lines) {
      if (line.length > MAX_CHARS_PER_LINE + 4) {
        issues.push(`Cue ${cue.id} has a line longer than about 32 characters.`);
      }
    }
    if (cueHasOrphanLine(cue.text)) issues.push(`Cue ${cue.id} leaves a short word alone on a line.`);
    if (cueEndsOnDanglingWord(cue.text)) issues.push(`Cue ${cue.id} ends on a dangling word.`);
  }

  const joined = cues.map((cue) => cue.text).join(" ");
  if (language === "am" && ethiopicRatio(joined) < 0.55) {
    issues.push("Amharic captions must be written mostly in Ethiopic script.");
  }

  if (sourceLanguage && sourceLanguage !== language) {
    const identical = sourceCues.filter((source) => {
      const translated = byId.get(source.id)?.text.trim();
      return translated && translated === source.text.trim();
    }).length;
    if (sourceCues.length && identical / sourceCues.length > 0.5) {
      issues.push("Captions were left in the source language.");
    }
    if (language !== "am" && sourceLanguage === "am" && ethiopicRatio(joined) > 0.4) {
      issues.push("Captions were left in the source language.");
    }
    if (language === "am" && sourceLanguage !== "am" && latinRatio(joined) > 0.7) {
      issues.push("Amharic captions were left in the source language.");
    }
  }

  for (const term of glossary.terms ?? []) {
    const sourceSpelling = term.spellings?.[sourceLanguage ?? "en"] ?? term.term;
    const targetSpelling = term.spellings?.[language] ?? term.term;
    if (!sourceSpelling || !targetSpelling) continue;
    for (const source of sourceCues) {
      if (!normalizeName(source.text).includes(normalizeName(sourceSpelling))) continue;
      const translated = byId.get(source.id)?.text ?? "";
      if (!normalizeName(translated).includes(normalizeName(targetSpelling))) {
        issues.push(`Cue ${source.id} must keep the glossary name "${targetSpelling}".`);
      }
    }
  }

  return Array.from(new Set(issues));
}

const NEGATION: Record<AutoCaptionLanguage, RegExp> = {
  en: /\b(no|not|never|nobody|nothing|nowhere|neither|n't)\b/i,
  es: /\b(no|nunca|jamás|nadie|nada|tampoco|ni)\b/i,
  am: /(አ[ልላይያትታን]|የለ|ሳይ|አይደለ|የለም)/,
  sw: /(?:^|\s)(?:si|sik|sip|ha|hu|hatu|hau|haku|haw|usi|msi)/i,
};

export function sourceHasNegation(text: string): boolean {
  return /\b(no|not|never|nobody|nothing|don't|doesn't|didn't|can't|cannot|won't|isn't|aren't|wasn't|weren't)\b/i.test(
    text.replace(/\n/g, " ")
  );
}

export function translationKeepsNegation(
  source: string,
  translated: string,
  language: AutoCaptionLanguage
): boolean {
  if (!sourceHasNegation(source)) return true;
  return NEGATION[language].test(translated.replace(/\n/g, " "));
}

export function negationIssues(
  language: AutoCaptionLanguage,
  sourceCues: CaptionCue[],
  cues: CaptionCue[]
): string[] {
  const byId = new Map(cues.map((cue) => [cue.id, cue]));
  const issues: string[] = [];
  for (const source of sourceCues) {
    const cue = byId.get(source.id);
    if (!cue) continue;
    if (!translationKeepsNegation(source.text, cue.text, language)) {
      issues.push(`Cue ${cue.id} dropped a negation.`);
    }
  }
  return issues;
}

export function suspectSourceCueIssues(cues: CaptionCue[]): string[] {
  const issues: string[] = [];
  for (const cue of cues) {
    const text = cue.text.replace(/\n/g, " ").trim();
    if (/we should know you have no idea what/i.test(text)) {
      issues.push(`Cue ${cue.id} does not make sense in context.`);
    } else if (/\bwhat$/i.test(text) && !/[?]["']?$/.test(text)) {
      issues.push(`Cue ${cue.id} looks like an incomplete transcription.`);
    }
  }
  return issues;
}

export function lowConfidenceIssues(
  cues: CaptionCue[],
  words: Array<{ text: string; start: number; end: number; confidence?: number | null }>
): string[] {
  const issues: string[] = [];
  for (const cue of cues) {
    const cueWords = words.filter((word) => word.start >= cue.start - 0.01 && word.end <= cue.end + 0.05);
    const scored = cueWords.filter((word) => typeof word.confidence === "number");
    if (!scored.length) continue;
    const low = scored.filter((word) => (word.confidence ?? 1) < 0.45);
    if (low.length) {
      issues.push(`Cue ${cue.id} has low transcription confidence.`);
    }
  }
  return issues;
}

export function parseTranslationPayload(
  raw: unknown,
  sourceCues: CaptionCue[]
): { cues: CaptionCue[]; issues: string[] } {
  const issues: string[] = [];
  let record: Record<string, unknown> | null = null;

  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if (obj.cues && typeof obj.cues === "object" && !Array.isArray(obj.cues)) {
      record = obj.cues as Record<string, unknown>;
    } else {
      record = obj;
    }
  }

  if (!record) {
    return { cues: [], issues: ["Model output was not a JSON object keyed by cue ID."] };
  }

  const cues: CaptionCue[] = [];
  for (const source of sourceCues) {
    const value = record[source.id];
    if (typeof value !== "string") {
      issues.push(`Cue ${source.id} is missing from the model output.`);
      continue;
    }
    cues.push({
      id: source.id,
      start: source.start,
      end: source.end,
      text: value,
      speaker: source.speaker ?? null,
    });
  }

  const extra = Object.keys(record).filter((key) => !sourceCues.some((cue) => cue.id === key));
  if (extra.length) issues.push(`Model output included unknown cue IDs: ${extra.join(", ")}.`);

  return { cues, issues };
}
