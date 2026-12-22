import type { AutoCaptionLanguage, CaptionCue, CaptionGlossary, CastNote } from "@/lib/captions/auto/types";

export interface NameCorrection {
  cueId: string;
  language: AutoCaptionLanguage;
  from: string;
  to: string;
}

export interface KnownCaptionName {
  latin: string;
  amharic: string;
  /** Lower-case keys of known source-language mishearings of this name. */
  mishearings?: string[];
}

const ORDINARY_WORDS = new Set([
  "a",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "but",
  "by",
  "do",
  "for",
  "from",
  "he",
  "her",
  "him",
  "his",
  "i",
  "if",
  "in",
  "is",
  "it",
  "me",
  "my",
  "no",
  "not",
  "of",
  "on",
  "or",
  "she",
  "so",
  "the",
  "to",
  "we",
  "you",
  "your",
  "el",
  "la",
  "los",
  "las",
  "un",
  "una",
  "y",
  "de",
  "que",
  "por",
  "para",
  "con",
  "na",
  "ya",
  "wa",
  "ni",
]);

const AMHARIC_NAMES: Record<string, string> = {
  aanya: "አንያ",
  kabir: "ካቢር",
  sera: "ሴራ",
  kaelen: "ኬለን",
  morwenna: "ሞርዌና",
  adrian: "አድሪያን",
  cole: "ኮል",
};

function editDistance(left: string, right: string): number {
  const a = Array.from(left);
  const b = Array.from(right);
  const rows = Array.from({ length: a.length + 1 }, (_, i) => i);
  for (let j = 1; j <= b.length; j++) {
    let previous = rows[0];
    rows[0] = j;
    for (let i = 1; i <= a.length; i++) {
      const current = rows[i];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i] = Math.min(rows[i] + 1, rows[i - 1] + 1, previous + cost);
      previous = current;
    }
  }
  return rows[a.length];
}

function latinKey(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[^A-Za-z\u00C0-\u024F]/g, "")
    .toLowerCase();
}

export function canonicalAmharicName(latin: string, glossarySpelling?: string): string {
  if (glossarySpelling?.trim()) return glossarySpelling.trim();
  const mapped = AMHARIC_NAMES[latinKey(latin)];
  if (mapped) return mapped;
  return latin;
}

export function knownCaptionNames(params: {
  glossary: CaptionGlossary;
  cast?: CastNote[];
  characterNames?: string[];
}): KnownCaptionName[] {
  const confirmed = (params.cast ?? params.glossary.cast ?? []).filter((note) => note.source === "confirmed");
  const castNames = (confirmed.length ? confirmed : params.cast ?? params.glossary.cast ?? []).map((note) => note.name);
  const glossaryNames = (params.glossary.terms ?? []).map((term) => term.term);
  const names = [...castNames, ...glossaryNames, ...(params.characterNames ?? [])];
  const seen = new Set<string>();
  const known: KnownCaptionName[] = [];
  for (const name of names) {
    const latin = name.trim();
    const key = latinKey(latin);
    if (!latin || seen.has(key)) continue;
    seen.add(key);
    const glossary = (params.glossary.terms ?? []).find((term) => latinKey(term.term) === key);
    const mishearings = (glossary?.mishearings ?? []).map(latinKey).filter(Boolean);
    known.push({
      latin,
      amharic: canonicalAmharicName(latin, glossary?.spellings?.am),
      ...(mishearings.length ? { mishearings } : {}),
    });
  }
  return known;
}

function closeKnownName(token: string, known: KnownCaptionName[]): KnownCaptionName | null {
  const key = latinKey(token);
  if (!key || ORDINARY_WORDS.has(key)) return null;
  if (known.some((name) => latinKey(name.latin) === key)) {
    return known.find((name) => latinKey(name.latin) === key) ?? null;
  }
  const matches = known.filter((name) => {
    const target = latinKey(name.latin);
    if (target.length < 4 || key.length < 3) return false;
    if (Math.abs(target.length - key.length) > 1) return false;
    return editDistance(key, target) === 1;
  });
  return matches.length === 1 ? matches[0] : null;
}

function misheardName(token: string, known: KnownCaptionName[]): KnownCaptionName | null {
  const key = latinKey(token);
  if (!key) return null;
  const matches = known.filter((name) => name.mishearings?.includes(key));
  return matches.length === 1 ? matches[0] : null;
}

function closeAmharicName(token: string, known: KnownCaptionName[]): KnownCaptionName | null {
  const matches = known.filter((name) => {
    if (!name.amharic || name.amharic === name.latin) return false;
    if (token === name.amharic) return true;
    if (Math.abs(token.length - name.amharic.length) > 1) return false;
    return editDistance(token, name.amharic) === 1;
  });
  return matches.length === 1 ? matches[0] : null;
}

export function correctCaptionNames(params: {
  cueId: string;
  text: string;
  language: AutoCaptionLanguage;
  known: KnownCaptionName[];
  /**
   * Also fix glossary mishearings. Source transcripts only: a mishearing can be a real word in a
   * target language (Swahili "kasi" means speed).
   */
  fixMishearings?: boolean;
}): { text: string; corrections: NameCorrection[] } {
  const corrections: NameCorrection[] = [];
  const pattern = params.language === "am" ? /[\u1200-\u135A]+|[A-Za-z]+/g : /[A-Za-z\u00C0-\u024F]+/g;
  const text = params.text.replace(pattern, (token) => {
    const misheard = misheardName(token, params.known);
    if (misheard && !params.fixMishearings) return token;
    const latinMatch = misheard ?? closeKnownName(token, params.known);
    const amharicMatch = params.language === "am" ? closeAmharicName(token, params.known) : null;
    const match = latinMatch ?? amharicMatch;
    if (!match) return token;
    const replacement = params.language === "am" ? match.amharic : match.latin;
    if (token === replacement) return token;
    if (latinKey(token) === latinKey(match.latin) && params.language !== "am") {
      if (token === match.latin) return token;
    }
    corrections.push({
      cueId: params.cueId,
      language: params.language,
      from: token,
      to: replacement,
    });
    console.info("caption name correction", {
      cueId: params.cueId,
      language: params.language,
      from: token,
      to: replacement,
    });
    return replacement;
  });
  return { text, corrections };
}

export function correctCueNames(params: {
  cues: CaptionCue[];
  language: AutoCaptionLanguage;
  known: KnownCaptionName[];
  fixMishearings?: boolean;
}): { cues: CaptionCue[]; corrections: NameCorrection[] } {
  const corrections: NameCorrection[] = [];
  const cues = params.cues.map((cue) => {
    const corrected = correctCaptionNames({
      cueId: cue.id,
      text: cue.text,
      language: params.language,
      known: params.known,
      fixMishearings: params.fixMishearings,
    });
    corrections.push(...corrected.corrections);
    return { ...cue, text: corrected.text };
  });
  return { cues, corrections };
}
