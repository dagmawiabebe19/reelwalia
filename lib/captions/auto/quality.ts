import {
  MAX_CHARS_PER_LINE,
  MAX_CUE_SECONDS,
  MAX_LINES,
  MIN_CUE_SECONDS,
  baseCueId,
  cueEndsOnDanglingWord,
  cueFitsTwoLinesOnIphoneSe,
  cueHasOrphanLine,
} from "@/lib/captions/auto/cues";
import { AMHARIC_LADY_TITLE, AMHARIC_LORD_TITLE } from "@/lib/captions/auto/titles";
import type {
  AutoCaptionLanguage,
  CaptionCue,
  CaptionGlossary,
  CastNote,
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

  const hasSplitIds = cues.some((cue) => cue.id !== baseCueId(cue.id));
  if (!hasSplitIds && cues.length !== sourceCues.length) {
    issues.push(`Expected ${sourceCues.length} cues, received ${cues.length}.`);
  }

  const seen = new Set<string>();
  const byBaseId = new Map<string, CaptionCue[]>();
  for (const cue of cues) {
    if (seen.has(cue.id)) issues.push(`Cue ${cue.id} appears more than once.`);
    seen.add(cue.id);
    const base = baseCueId(cue.id);
    const list = byBaseId.get(base) ?? [];
    list.push(cue);
    byBaseId.set(base, list);
  }
  for (const source of sourceCues) {
    const base = baseCueId(source.id);
    if (!byBaseId.has(base)) issues.push(`Cue ${source.id} is missing.`);
  }

  let previousEnd = -1;
  for (const source of sourceCues) {
    const parts = byBaseId.get(baseCueId(source.id));
    if (!parts?.length) continue;

    const first = parts[0];
    const last = parts[parts.length - 1];
    if (Math.abs(first.start - source.start) > 0.05 || Math.abs(last.end - source.end) > 0.05) {
      issues.push(`Cue ${source.id} changed timestamps.`);
    }

    for (const cue of parts) {
      if (!cue.text.trim()) issues.push(`Cue ${cue.id} is empty.`);
      if (!(cue.start < cue.end)) issues.push(`Cue ${cue.id} has invalid timing.`);
      const duration = cue.end - cue.start;
      const sourceDuration = source.end - source.start;
      const matchesSourceTiming =
        Math.abs(first.start - source.start) <= 0.05 && Math.abs(last.end - source.end) <= 0.05;
      if (duration > MAX_CUE_SECONDS + 0.05 && !matchesSourceTiming) {
        issues.push(`Cue ${cue.id} duration must stay between 1 and 6 seconds.`);
      } else if (
        parts.length === 1 &&
        duration < MIN_CUE_SECONDS - 0.05 &&
        sourceDuration >= MIN_CUE_SECONDS - 0.05
      ) {
        issues.push(`Cue ${cue.id} duration must stay between 1 and 6 seconds.`);
      }
      if (cue.start < previousEnd - 0.001) issues.push(`Cue ${cue.id} overlaps the previous cue.`);
      previousEnd = cue.end;

      const lines = cue.text.split("\n");
      const maxLinePxForCheck =
        sourceLanguage && sourceLanguage === language ? 290 : undefined;
      if (lines.length > MAX_LINES) {
        issues.push(`Cue ${cue.id} has more than 2 lines.`);
      } else if (!cueFitsTwoLinesOnIphoneSe(cue.text, MAX_CHARS_PER_LINE, maxLinePxForCheck)) {
        issues.push(`Cue ${cue.id} exceeds 2 lines on iPhone SE.`);
      }
      for (const line of lines) {
        if (line.length > MAX_CHARS_PER_LINE + 4) {
          issues.push(`Cue ${cue.id} has a line longer than about 32 characters.`);
        }
      }
      if (cueHasOrphanLine(cue.text)) issues.push(`Cue ${cue.id} leaves a short word alone on a line.`);
      if (cueEndsOnDanglingWord(cue.text)) issues.push(`Cue ${cue.id} ends on a dangling word.`);
    }
  }

  const joined = cues.map((cue) => cue.text).join(" ");
  if (language === "am" && ethiopicRatio(joined) < 0.55) {
    issues.push("Amharic captions must be written mostly in Ethiopic script.");
  }

  if (sourceLanguage && sourceLanguage !== language) {
    const identical = sourceCues.filter((source) => {
      const parts = byBaseId.get(baseCueId(source.id)) ?? [];
      const translated = parts.map((p) => p.text.trim()).join(" ").trim();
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

  const castNames = new Set((glossary.cast ?? []).map((note) => normalizeName(note.name)));
  for (const term of glossary.terms ?? []) {
    const sourceSpelling = term.spellings?.[sourceLanguage ?? "en"] ?? term.term;
    const targetSpelling = term.spellings?.[language] ?? term.term;
    if (!sourceSpelling || !targetSpelling) continue;
    const isTitle =
      term.source === "auto" ||
      (!castNames.has(normalizeName(term.term)) && /\s/.test(term.term.trim()));
    for (const source of sourceCues) {
      if (!normalizeName(source.text).includes(normalizeName(sourceSpelling))) continue;
      const parts = byBaseId.get(baseCueId(source.id)) ?? [];
      const translated = parts.map((p) => p.text).join(" ");
      const matchesTarget = normalizeName(translated).includes(normalizeName(targetSpelling));
      const matchesGenderedAmharicTitle =
        isTitle &&
        language === "am" &&
        (targetSpelling === AMHARIC_LORD_TITLE || targetSpelling === AMHARIC_LADY_TITLE) &&
        (translated.includes(AMHARIC_LORD_TITLE) || translated.includes(AMHARIC_LADY_TITLE));
      if (!matchesTarget && !matchesGenderedAmharicTitle) {
        issues.push(
          isTitle
            ? `Cue ${source.id} should use the glossary title "${targetSpelling}".`
            : `Cue ${source.id} must keep the glossary name "${targetSpelling}".`
        );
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
  const byBaseId = new Map<string, CaptionCue[]>();
  for (const cue of cues) {
    const base = baseCueId(cue.id);
    const list = byBaseId.get(base) ?? [];
    list.push(cue);
    byBaseId.set(base, list);
  }
  const issues: string[] = [];
  for (const source of sourceCues) {
    const parts = byBaseId.get(baseCueId(source.id));
    if (!parts?.length) continue;
    const combined = parts.map((p) => p.text).join(" ");
    if (!translationKeepsNegation(source.text, combined, language)) {
      issues.push(`Cue ${source.id} dropped a negation.`);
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

const INFORMAL_RELATION =
  /\b(ex|lover|lovers|friend|friends|sibling|siblings|brother|sister|peer|peers|partner|girlfriend|boyfriend|wife|husband|crewmate)\b/i;
const FORMAL_RELATION = /\b(elder|elders|royalty|royal|official|officials|stranger|strangers|king|queen)\b/i;
const FORMAL_SETTING = /\b(boss|captain)\b/i;
const TITLE_ADDRESS = /\b(captain|sir|madam|your grace|your majesty|your highness)\b|ካፒቴን|ጌታዬ|እመቤቴ|ግርማዊ/i;

export function relationshipFormality(
  cast: CastNote[],
  speaker: string | null | undefined,
  listener: string | null | undefined
): "formal" | "informal" {
  const speakerName = (speaker ?? "").trim().toLowerCase();
  const listenerName = (listener ?? "").trim().toLowerCase();
  const speakerNote = cast.find((note) => note.name.trim().toLowerCase() === speakerName);
  const listenerNote = cast.find((note) => note.name.trim().toLowerCase() === listenerName);
  const pairBlob = [speakerNote, listenerNote]
    .filter((note): note is CastNote => Boolean(note))
    .filter((note) => {
      const other = note.name.trim().toLowerCase() === speakerName ? listenerName : speakerName;
      return Boolean(other) && note.relationships.toLowerCase().includes(other);
    })
    .map((note) => note.relationships)
    .join(" ");
  if (pairBlob) {
    if (FORMAL_RELATION.test(pairBlob) && !INFORMAL_RELATION.test(pairBlob)) return "formal";
    if (FORMAL_SETTING.test(pairBlob) && /\bformal\b/i.test(pairBlob) && !INFORMAL_RELATION.test(pairBlob)) {
      return "formal";
    }
    return "informal";
  }
  const listenerBlob = `${listener || ""} ${listenerNote?.name ?? ""} ${listenerNote?.relationships ?? ""}`;
  if (FORMAL_RELATION.test(listenerBlob) && !INFORMAL_RELATION.test(listenerBlob)) return "formal";
  if (FORMAL_SETTING.test(listenerBlob) && /\bformal\b/i.test(listenerBlob) && !INFORMAL_RELATION.test(listenerBlob)) {
    return "formal";
  }
  return "informal";
}

const AMHARIC_TOKEN = /[^\s።፣፤!?]+/g;
const NOT_MASCULINE_ADDRESS = /(?:ዚህ|ይህ)$/;

function amharicTokens(text: string): string[] {
  return text.replace(/\n/g, " ").match(AMHARIC_TOKEN) ?? [];
}

export function amharicHasMasculineAddress(text: string): boolean {
  return amharicTokens(text).some((token) => {
    if (token.includes("አንተ")) return true;
    return token.endsWith("ህ") && !NOT_MASCULINE_ADDRESS.test(token);
  });
}

export function amharicHasFeminineAddress(text: string): boolean {
  return amharicTokens(text).some((token) => token.includes("አንቺ") || token.endsWith("ሽ"));
}

export function amharicRegister(text: string): "formal" | "informal" | "neutral" {
  const value = text.replace(/\n/g, " ");
  if (/እርስዎ/.test(value)) return "formal";
  if (amharicHasMasculineAddress(value) || amharicHasFeminineAddress(value)) return "informal";
  return "neutral";
}

export function spanishRegister(text: string): "formal" | "informal" | "neutral" {
  const value = text.replace(/\n/g, " ");
  if (/\busted(?:es)?\b/i.test(value)) return "formal";
  if (/\b(tú|tu|te|ti)\b/i.test(value)) return "informal";
  return "neutral";
}

export function formalityIssues(params: {
  language: AutoCaptionLanguage;
  cues: CaptionCue[];
  cast: CastNote[];
}): string[] {
  if (params.language !== "am" && params.language !== "es") return [];
  const issues: string[] = [];
  const pairRegister = new Map<string, "formal" | "informal">();

  for (const cue of params.cues) {
    const expected = relationshipFormality(params.cast, cue.speakerName, cue.listener);
    const actual = params.language === "am" ? amharicRegister(cue.text) : spanishRegister(cue.text);
    const titled = TITLE_ADDRESS.test(cue.text);
    if (actual !== "neutral" && actual !== expected && !(actual === "formal" && titled)) {
      issues.push(
        `Cue ${cue.id} uses ${actual} address, but ${cue.speakerName || "the speaker"} and ${cue.listener || "the listener"} should be ${expected}.`
      );
    }
    if (params.language === "am" && cue.listener) {
      const listener = params.cast.find(
        (note) => note.name.trim().toLowerCase() === cue.listener?.trim().toLowerCase()
      );
      if (listener?.gender === "woman" && amharicHasMasculineAddress(cue.text)) {
        issues.push(`Cue ${cue.id} uses a masculine ending for a woman listener.`);
      }
      if (listener?.gender === "man" && amharicHasFeminineAddress(cue.text)) {
        issues.push(`Cue ${cue.id} uses a feminine ending for a man listener.`);
      }
    }
    if (actual !== "neutral" && cue.speakerName && cue.listener) {
      const key = `${cue.speakerName.trim().toLowerCase()}→${cue.listener.trim().toLowerCase()}`;
      const previous = pairRegister.get(key);
      if (previous && previous !== actual && !titled) {
        issues.push(`Cue ${cue.id} switches formality for the same pair.`);
      } else if (!previous || previous === actual || titled) {
        pairRegister.set(key, titled ? previous ?? actual : actual);
      }
    }
  }
  return issues;
}

export function lowConfidenceAddressFlags(cues: CaptionCue[]): string[] {
  return cues
    .filter((cue) => (cue.addressConfidence ?? 1) < 0.6)
    .map((cue) => `Cue ${cue.id} speaker or listener is low confidence.`);
}

/**
 * Blocking issues stop publishing:
 *  - missing or empty cues, duplicate/unknown cue IDs
 *  - wrong language or script
 *  - lost, reversed, added, or moved meaning
 *  - dropped negation
 *  - wrong character / glossary names
 *  - spoilers
 *  - broken timing / overlapping timestamps
 *  - more than 2 lines (including iPhone SE overflow)
 *
 * Style, titles (including royal title flags), formality, and non-fatal source-review
 * notes are warnings that publish with a Suggestions count.
 */
const BLOCKING_ISSUE =
  /missing|is empty|expected \d+ cues|source language|wrong language|script|ethiopic|left in the source|negation|reversed|lost meaning|missing meaning|added meaning|meaning moved|glossary name|wrong (character )?name|spoiler|timing|timestamp|duration|overlap|changed timestamps|appears more than once|unknown cue ids|not a json object|more than 2 lines|exceeds 2 lines/i;

const WARNING_ISSUE =
  /confidence|formal|informal|formality|masculine ending|feminine ending|glossary title|royal title|title choice|your grace|alteza|gracia|ጌታዬ|እመቤቴ|word choice|tone|style|awkward|phrasing|dangling|short word|longer than about 32|low confidence|published as transcribed|source transcript|incomplete transcription|does not make sense/i;

export function captionIssueSeverity(issue: string): "blocking" | "warning" {
  if (/corrected to|already corrected|fixed to/i.test(issue)) {
    return "warning";
  }
  if (WARNING_ISSUE.test(issue) && !/missing|is empty|negation|spoiler|glossary name|wrong (character )?name|changed timestamps|invalid timing|overlap|source language|left in the source|ethiopic|more than 2 lines|exceeds 2 lines/i.test(issue)) {
    return "warning";
  }
  if (BLOCKING_ISSUE.test(issue)) return "blocking";
  if (WARNING_ISSUE.test(issue)) return "warning";
  if (/^c(?:ue)?\s*\d+(?:\.\d+)?\s*:/i.test(issue) || /review/i.test(issue)) return "warning";
  return "blocking";
}

export function warningCaptionIssues(issues: string[]): string[] {
  return issues.filter((issue) => captionIssueSeverity(issue) === "warning");
}

export function blockingCaptionIssues(issues: string[]): string[] {
  return issues.filter((issue) => captionIssueSeverity(issue) === "blocking");
}

export function plainEnglishCaptionIssue(issue: string): string {
  if (/credit balance is too low|plans & billing/i.test(issue)) {
    return "Anthropic API credit balance is too low — add credits in Anthropic Billing, then retry.";
  }
  if (/rate_limit|429|overloaded|529/i.test(issue)) {
    return "The AI translation service was temporarily rate-limited.";
  }
  if (/royal title/i.test(issue)) {
    if (/ጌታዬ/.test(issue)) {
      return "Royal title flagged for review (“Your Grace” → “ጌታዬ” for a man/king).";
    }
    if (/እመቤቴ/.test(issue)) {
      return "Royal title flagged for review (“Your Grace” → “እመቤቴ” for a woman).";
    }
    return "A royal title was flagged for your review.";
  }
  if (/your grace|alteza|gracia/i.test(issue)) {
    return "The review suggested a different title for “Your Grace”.";
  }
  if (/published as transcribed|source transcript/i.test(issue)) {
    return "Published directly from the transcription (AI review was skipped).";
  }
  if (/more than 2 lines|exceeds 2 lines/i.test(issue)) {
    return "A caption exceeded the 2-line mobile limit.";
  }
  if (/missing|empty/i.test(issue)) return "One or more caption lines are missing or empty.";
  if (/negation/i.test(issue)) return "A caption dropped a negation such as “not”.";
  if (/source language|script|ethiopic|left in the source/i.test(issue)) {
    return "A caption was left in the wrong language or script.";
  }
  if (/timing|timestamp|duration|overlap/i.test(issue)) return "A caption has broken timing.";
  if (/glossary name|wrong (character )?name/i.test(issue)) return "A character name does not match the cast list.";
  if (/spoiler/i.test(issue)) return "A caption uses a later spoiler.";
  if (/formal|informal|formality|masculine ending|feminine ending/i.test(issue)) {
    return "A caption has a formality or gender-ending suggestion.";
  }
  if (/confidence/i.test(issue)) return "The speaker or listener is uncertain.";
  if (/not json|output token limit/i.test(issue)) {
    return "The AI model returned an incomplete response — retry to regenerate.";
  }
  return issue;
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
    if (typeof value !== "string" || !value.trim()) {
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
