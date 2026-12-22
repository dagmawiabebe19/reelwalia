import { baseCueId } from "@/lib/captions/auto/cues";
import type {
  AutoCaptionLanguage,
  CaptionCue,
  CaptionGlossary,
  CastGender,
  CastNote,
  GlossaryTerm,
} from "@/lib/captions/auto/types";

export const AMHARIC_LORD_TITLE = "ጌታዬ";
export const AMHARIC_LADY_TITLE = "እመቤቴ";

/**
 * Default title suggestions for Wedded To The Enemy.
 * Note: in Amharic, "እመቤቴ" means "my lady" and is wrong for a man or the king;
 * "ጌታዬ" is suggested for men, and royal titles are always flagged for admin review.
 */
export const SUGGESTED_TITLES: GlossaryTerm[] = [
  {
    term: "Your Grace",
    source: "auto",
    spellings: {
      en: "Your Grace",
      es: "Su Gracia",
      am: AMHARIC_LORD_TITLE,
      sw: "Mtukufu",
    },
  },
];

const ROYAL_SOURCE_TITLE =
  /\b(your grace|your majesty|your highness|his grace|her grace|his majesty|her majesty|my king|my queen|my lord|my lady)\b/i;
const ROYAL_AMHARIC_TITLE = /(ጌታዬ|እመቤቴ|ግርማዊ(?:ነትዎ)?|ልዑል(?:ነትዎ)?|ንጉ[ሤሴ]|ንግሥቴ)/;
const MALE_ROLE_HINT = /\b(king|lord|prince|duke|emperor|husband|groom|man|male)\b/i;
const FEMALE_ROLE_HINT = /\b(queen|lady|princess|duchess|empress|bride|wife|woman|female)\b/i;

export function formatGlossaryLine(term: GlossaryTerm): string {
  const spellings = Object.entries(term.spellings ?? {})
    .map(([lang, spelling]) => `${lang}:${spelling}`)
    .join(" | ");
  const episode = term.revealedInEpisode ? `ep:${term.revealedInEpisode}` : "";
  const source = term.source === "auto" ? "auto" : "";
  const misheard = term.mishearings?.length ? `misheard: ${term.mishearings.join(", ")}` : "";
  return [term.term, episode, source, spellings, misheard].filter(Boolean).join(" | ");
}

export function suggestGlossaryTitles(glossary: CaptionGlossary, seriesTitle = ""): CaptionGlossary {
  if (!/wedded to the enemy/i.test(seriesTitle)) return glossary;
  const existing = new Set((glossary.terms ?? []).map((term) => term.term.trim().toLowerCase()));
  const additions = SUGGESTED_TITLES.filter((term) => !existing.has(term.term.toLowerCase()));
  return { ...glossary, terms: [...(glossary.terms ?? []), ...additions] };
}

export function glossaryWithTitleSuggestions(glossary: CaptionGlossary, sourceText: string): CaptionGlossary {
  const existing = new Set((glossary.terms ?? []).map((term) => term.term.trim().toLowerCase()));
  const haystack = sourceText.toLowerCase();
  const additions = SUGGESTED_TITLES.filter(
    (term) => !existing.has(term.term.toLowerCase()) && haystack.includes(term.term.toLowerCase())
  );
  return { ...glossary, terms: [...(glossary.terms ?? []), ...additions] };
}

export function inferRoyalListenerGender(params: {
  sourceText: string;
  listenerName?: string | null;
  listenerGender?: CastGender | null;
  cast?: CastNote[];
}): CastGender {
  if (/\b(my king|my lord|his grace|his majesty)\b/i.test(params.sourceText)) return "man";
  if (/\b(my queen|my lady|her grace|her majesty)\b/i.test(params.sourceText)) return "woman";
  if (params.listenerGender === "man" || params.listenerGender === "woman") return params.listenerGender;

  const listener = (params.listenerName ?? "").trim();
  if (listener) {
    if (MALE_ROLE_HINT.test(listener)) return "man";
    if (FEMALE_ROLE_HINT.test(listener)) return "woman";
    const note = (params.cast ?? []).find(
      (item) => item.name.trim().toLowerCase() === listener.toLowerCase()
    );
    if (note) {
      if (note.gender === "man" || note.gender === "woman") return note.gender;
      if (MALE_ROLE_HINT.test(note.relationships)) return "man";
      if (FEMALE_ROLE_HINT.test(note.relationships)) return "woman";
    }
  }
  return "unknown";
}

/**
 * Corrects gendered Amharic titles (never "እመቤቴ" when addressing a man or the king;
 * uses "ጌታዬ" for men and "እመቤቴ" for women) and flags royal titles as warnings for review.
 */
export function enforceRoyalTitleRules(params: {
  language: AutoCaptionLanguage;
  sourceCues: CaptionCue[];
  cues: CaptionCue[];
  cast?: CastNote[];
  address?: Record<
    string,
    {
      speaker: string;
      listener: string;
      confidence: number;
      speakerGender: CastGender;
      listenerGender: CastGender;
    }
  >;
}): { cues: CaptionCue[]; issues: string[] } {
  const sourceById = new Map(params.sourceCues.map((cue) => [baseCueId(cue.id), cue]));
  const issues: string[] = [];
  const flaggedSources = new Set<string>();

  const updated = params.cues.map((cue) => {
    const baseId = baseCueId(cue.id);
    const source = sourceById.get(baseId);
    const sourceText = source?.text ?? "";
    const addr = params.address?.[baseId];
    const listenerName = addr?.listener ?? cue.listener ?? source?.listener ?? null;
    const gender = inferRoyalListenerGender({
      sourceText,
      listenerName,
      listenerGender: addr?.listenerGender ?? null,
      cast: params.cast,
    });

    let text = cue.text;
    const sourceMatch = sourceText.match(ROYAL_SOURCE_TITLE);

    if (params.language === "am") {
      if (gender === "man" && text.includes(AMHARIC_LADY_TITLE)) {
        text = text.replaceAll(AMHARIC_LADY_TITLE, AMHARIC_LORD_TITLE);
      } else if (gender === "woman" && sourceMatch && text.includes(AMHARIC_LORD_TITLE)) {
        text = text.replaceAll(AMHARIC_LORD_TITLE, AMHARIC_LADY_TITLE);
      }
    }

    const amharicMatch = params.language === "am" ? text.match(ROYAL_AMHARIC_TITLE) : null;
    if ((sourceMatch || amharicMatch) && !flaggedSources.has(baseId)) {
      flaggedSources.add(baseId);
      const sourceLabel = sourceMatch?.[0] ?? "royal title";
      if (params.language === "am") {
        const chosen = text.includes(AMHARIC_LORD_TITLE)
          ? AMHARIC_LORD_TITLE
          : text.includes(AMHARIC_LADY_TITLE)
            ? AMHARIC_LADY_TITLE
            : amharicMatch?.[0] ?? AMHARIC_LORD_TITLE;
        const who = listenerName && listenerName !== "unknown" ? ` for ${listenerName}` : "";
        issues.push(
          `Cue ${baseId} uses royal title "${sourceLabel}"${who} (translated as "${chosen}") — review royal title choice.`
        );
      } else if (params.language !== "en") {
        issues.push(`Cue ${baseId} uses royal title "${sourceLabel}" — review title choice.`);
      }
    }

    return text === cue.text ? cue : { ...cue, text };
  });

  return { cues: updated, issues };
}
