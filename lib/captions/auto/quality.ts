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
  es: /(?:^|[^a-záéíóúüñ])(no|nunca|jamás|nadie|nada|tampoco|ni|sin|ningún|ninguno|ninguna)(?=$|[^a-záéíóúüñ])/i,
  am: /(አ[ልላይያትታን]|የለ|ሳይ|አይደለ|የለም|ምንም|በፍጹም|ፈጽሞ|ካል|ያል|ዳይ|ዳያ|ማይ|ማያ)/,
  sw: /(?:^|\s)(?:si|sik|sip|ha|hu|hatu|hau|haku|haw|usi|msi|la|bila|wala|hapana|sio|siyo|hakuna|kuto|(?:wa|u|a|tu|m|ni|ki|i|zi|li|ya|vi|ku)si[a-z])/i,
};

/** English phrases that contain "not/no/never" but carry no negated meaning to preserve. */
const NON_NEGATING_IDIOMS =
  /\b(if it (?:isn't|ain't|is not)|can't complain|cannot complain|next to (?:near )?nothing|not cool|no way!?|no wonder|no doubt|never mind|nothing but)\b/gi;

export function sourceHasNegation(text: string): boolean {
  const withoutIdioms = text.replace(/\n/g, " ").replace(NON_NEGATING_IDIOMS, " ");
  return /\b(no|not|never|nobody|nothing|don't|doesn't|didn't|can't|cannot|won't|isn't|aren't|wasn't|weren't)\b/i.test(
    withoutIdioms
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
export type CaptionIssueKind =
  | "missing_cues"
  | "empty_cues"
  | "cue_ids"
  | "timing"
  | "lines"
  | "language"
  | "negation"
  | "name"
  | "model_output"
  | "service"
  | "meaning"
  | "spoiler"
  | "name_question"
  | "title"
  | "formality"
  | "confidence"
  | "style"
  | "source_note"
  | "review_note";

export interface ClassifiedCaptionIssue {
  kind: CaptionIssueKind;
  severity: "blocking" | "warning";
  cueIds: string[];
}

const CUE_ID_PATTERN = /\bc\d+(?:\.\d+)*\b/gi;

export function issueCueIds(issue: string): string[] {
  return Array.from(new Set((issue.match(CUE_ID_PATTERN) ?? []).map((id) => id.toLowerCase())));
}

/**
 * Exact messages written by the deterministic checks in this file and in translate.ts.
 * Only these can report missing/empty cues, broken timing, or wrong IDs.
 */
const CHECK_MESSAGES: Array<{ pattern: RegExp; kind: CaptionIssueKind; severity: "blocking" | "warning" }> = [
  { pattern: /^Cue \S+ is empty\.$/i, kind: "empty_cues", severity: "blocking" },
  { pattern: /^Cue \S+ is missing( from the model output)?\.$/i, kind: "missing_cues", severity: "blocking" },
  { pattern: /^Translation is missing cues: /i, kind: "missing_cues", severity: "blocking" },
  { pattern: /^Translation is missing one or more cues\.$/i, kind: "missing_cues", severity: "blocking" },
  { pattern: /^Expected \d+ cues, received \d+\.$/i, kind: "missing_cues", severity: "blocking" },
  { pattern: /^Cue \S+ appears more than once\.$/i, kind: "cue_ids", severity: "blocking" },
  { pattern: /^Model output included unknown cue IDs/i, kind: "cue_ids", severity: "warning" },
  { pattern: /^Model output was not a JSON object/i, kind: "model_output", severity: "blocking" },
  {
    pattern: /^Cue \S+ (changed timestamps|has invalid timing|duration must stay|overlaps the previous cue)/i,
    kind: "timing",
    severity: "blocking",
  },
  { pattern: /^Cue \S+ (has more than 2 lines|exceeds 2 lines on iPhone SE)\.$/i, kind: "lines", severity: "blocking" },
  {
    pattern: /^Cue \S+ (has a line longer than about 32 characters|leaves a short word alone on a line|ends on a dangling word)\.$/i,
    kind: "style",
    severity: "warning",
  },
  {
    pattern: /^(Amharic captions must be written mostly in Ethiopic script|Captions were left in the source language|Amharic captions were left in the source language)\.$/i,
    kind: "language",
    severity: "blocking",
  },
  { pattern: /^Cue \S+ dropped a negation\.$/i, kind: "negation", severity: "blocking" },
  { pattern: /^Cue \S+ must keep the glossary name /i, kind: "name", severity: "blocking" },
  { pattern: /^Cue \S+ should use the glossary title /i, kind: "title", severity: "warning" },
  {
    pattern: /^Cue \S+ (uses (formal|informal) address|uses a (masculine|feminine) ending|switches formality)/i,
    kind: "formality",
    severity: "warning",
  },
  { pattern: /^Cue \S+ speaker or listener is low confidence\.$/i, kind: "confidence", severity: "warning" },
  {
    pattern: /^Cue \S+ (has low transcription confidence|looks like an incomplete transcription|does not make sense in context)\.$/i,
    kind: "source_note",
    severity: "warning",
  },
  { pattern: /royal title/i, kind: "title", severity: "warning" },
  {
    pattern: /published as transcribed|Source transcript AI review failed|^Source review:|Review check note \(/i,
    kind: "source_note",
    severity: "warning",
  },
  { pattern: /credit balance is too low|plans & billing/i, kind: "service", severity: "blocking" },
  { pattern: /rate_limit|\b429\b|overloaded|\b529\b/i, kind: "service", severity: "blocking" },
  { pattern: /not json|output token limit|AI response did not include/i, kind: "model_output", severity: "blocking" },
];

/** A definite meaning error stated by the AI reviewer. */
const REVIEW_MEANING_ERROR =
  /(reversed meaning|meaning (?:is |was )?reversed|opposite meaning|lost meaning|meaning (?:is |was )?lost|missing meaning|wrong meaning|mistranslat\w*|dropped (?:the |a )?negation|missing (?:the )?negati\w+|negation (?:is |was )?(?:dropped|missing|lost)|wrong character name|wrong language)/i;
const REVIEW_SPOILER = /\bspoiler\b/i;
/** Hedged or uncertain notes are suggestions for a person to check, never failures. */
const REVIEW_HEDGE =
  /\b(may|might|could|consider|verify|unclear|uncertain|unconfirmed|cannot (?:confirm|verify|determine)|can't (?:confirm|verify)|appears?|possibly|perhaps|suggests?|recommend\w*|requires? (?:\w+ )?confirmation|low confidence|acceptable)\b|\?/i;
/** The reviewer blames the source transcript, which retranslating cannot fix. */
const SOURCE_PROBLEM =
  /(source (?:text |line |cue )?(?:is |appears |seems )?(?:severely |heavily )?(?:damaged|garbled|corrupt\w*|truncated|cut off|incomplete)|(?:heavy |severe )?corruption in (?:the )?source|damaged audio)/i;
const NAME_QUESTION = /nickname|appears to be a name|is (?:this|it) a name|cast note confirmation|\bname\b.*\?|\balias\b/i;

function classifyReviewNote(issue: string): Pick<ClassifiedCaptionIssue, "kind" | "severity"> {
  if (/corrected to|already corrected|fixed to/i.test(issue)) return { kind: "review_note", severity: "warning" };
  if (NAME_QUESTION.test(issue)) return { kind: "name_question", severity: "warning" };
  if (SOURCE_PROBLEM.test(issue)) return { kind: "source_note", severity: "warning" };
  const hedged = REVIEW_HEDGE.test(issue);
  if (REVIEW_SPOILER.test(issue)) return { kind: "spoiler", severity: hedged ? "warning" : "blocking" };
  if (REVIEW_MEANING_ERROR.test(issue)) {
    const kind = /negati/i.test(issue) ? "negation" : /name/i.test(issue) ? "name" : "meaning";
    return { kind, severity: hedged ? "warning" : "blocking" };
  }
  if (/your grace|alteza|gracia|ጌታዬ|እመቤቴ|title choice/i.test(issue)) return { kind: "title", severity: "warning" };
  if (/formal|informal|formality|masculine|feminine/i.test(issue)) return { kind: "formality", severity: "warning" };
  if (/confidence|speaker|listener|attribution/i.test(issue)) return { kind: "confidence", severity: "warning" };
  return { kind: "review_note", severity: "warning" };
}

export function classifyCaptionIssue(issue: string): ClassifiedCaptionIssue {
  const text = issue.trim();
  const cueIds = issueCueIds(text);
  for (const check of CHECK_MESSAGES) {
    if (check.pattern.test(text)) return { kind: check.kind, severity: check.severity, cueIds };
  }
  return { ...classifyReviewNote(text.replace(/^AI review:\s*/i, "")), cueIds };
}

/** True for messages written by the deterministic checks (as opposed to AI review notes). */
export function isCaptionCheckMessage(issue: string): boolean {
  const text = issue.trim();
  return CHECK_MESSAGES.some((check) => check.pattern.test(text));
}

export function captionIssueSeverity(issue: string): "blocking" | "warning" {
  return classifyCaptionIssue(issue).severity;
}

export function warningCaptionIssues(issues: string[]): string[] {
  return issues.filter((issue) => captionIssueSeverity(issue) === "warning");
}

export function blockingCaptionIssues(issues: string[]): string[] {
  return issues.filter((issue) => captionIssueSeverity(issue) === "blocking");
}

function listCueIds(ids: string[], max = 6): string {
  if (!ids.length) return "";
  const shown = ids.slice(0, max).join(", ");
  return ids.length > max ? `${shown} (+${ids.length - max} more)` : shown;
}

function shortNote(issue: string, max = 160): string {
  const text = issue.replace(/^AI review:\s*/i, "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * One plain-English reason for a failed or flagged track. Uses all issues of that kind so
 * "missing" and "empty" list every affected cue, and only appear when cues really are missing.
 */
export function plainEnglishTrackFailure(issues: string[]): string | null {
  const blocking = blockingCaptionIssues(issues);
  if (!blocking.length) return null;
  const first = classifyCaptionIssue(blocking[0]);
  const sameKindIds = Array.from(
    new Set(
      blocking
        .map((issue) => classifyCaptionIssue(issue))
        .filter((item) => item.kind === first.kind)
        .flatMap((item) => item.cueIds)
    )
  );
  if (first.kind === "missing_cues" || first.kind === "empty_cues") {
    const emptyIds = blocking
      .map((issue) => classifyCaptionIssue(issue))
      .filter((item) => item.kind === "empty_cues")
      .flatMap((item) => item.cueIds);
    const missingIds = blocking
      .map((issue) => classifyCaptionIssue(issue))
      .filter((item) => item.kind === "missing_cues")
      .flatMap((item) => item.cueIds);
    const parts = [
      missingIds.length ? `missing: ${listCueIds(Array.from(new Set(missingIds)))}` : "",
      emptyIds.length ? `empty: ${listCueIds(Array.from(new Set(emptyIds)))}` : "",
    ].filter(Boolean);
    return parts.length
      ? `Translated lines are ${parts.join("; ")}.`
      : "Some translated lines are missing.";
  }
  const label = plainEnglishCaptionIssue(blocking[0]);
  if (sameKindIds.length > 1 && first.kind !== "meaning" && first.kind !== "spoiler") {
    return `${label.replace(/\s*\((?:c[\d.]+(?:, )?)+\)\.?$/, "").replace(/\.$/, "")} (${listCueIds(sameKindIds)}).`;
  }
  return label;
}

export function plainEnglishCaptionIssue(issue: string): string {
  const classified = classifyCaptionIssue(issue);
  const ids = listCueIds(classified.cueIds);
  const at = ids ? ` (${ids})` : "";
  if (/credit balance is too low|plans & billing/i.test(issue)) {
    return "Anthropic API credit balance is too low — add credits in Anthropic Billing, then retry.";
  }
  if (classified.kind === "service") {
    return "The AI translation service was temporarily rate-limited.";
  }
  if (classified.kind === "missing_cues") {
    return ids ? `Translated lines are missing: ${ids}.` : "Some translated lines are missing.";
  }
  if (classified.kind === "empty_cues") return `Translated lines are empty: ${ids}.`;
  if (classified.kind === "cue_ids") return `Caption line IDs do not match the source${at}.`;
  if (classified.kind === "model_output") {
    return "The AI model returned an incomplete response — retry to regenerate.";
  }
  if (classified.kind === "name_question") return `Name question for review: ${shortNote(issue)}`;
  if (classified.kind === "meaning" || (classified.kind === "spoiler" && !/^Cue /.test(issue))) {
    return classified.severity === "blocking"
      ? `AI review found a meaning error: ${shortNote(issue)}`
      : `AI review note: ${shortNote(issue)}`;
  }
  if (classified.kind === "review_note") return `AI review note: ${shortNote(issue)}`;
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
  if (classified.kind === "lines") return `A caption exceeded the 2-line mobile limit${at}.`;
  if (classified.kind === "negation") return `A caption dropped a negation such as “not”${at}.`;
  if (classified.kind === "language") return "A caption was left in the wrong language or script.";
  if (classified.kind === "timing") {
    return /invalid timing/i.test(issue)
      ? `A caption has zero or negative length${at}.`
      : `A caption has broken timing${at}.`;
  }
  if (classified.kind === "name") return `A character name does not match the cast list${at}.`;
  if (classified.kind === "spoiler") return `A caption uses a later spoiler${at}.`;
  if (classified.kind === "formality") return "A caption has a formality or gender-ending suggestion.";
  if (classified.kind === "confidence") return "The speaker or listener is uncertain.";
  if (classified.kind === "style") return `Line-break or wording suggestion${at}.`;
  if (classified.kind === "source_note") return `Source transcript note${at}.`;
  return shortNote(issue);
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
