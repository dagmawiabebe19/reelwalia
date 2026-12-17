import type { CaptionGlossary, GlossaryTerm } from "@/lib/captions/auto/types";

export const SUGGESTED_TITLES: GlossaryTerm[] = [
  {
    term: "Your Grace",
    source: "auto",
    spellings: {
      en: "Your Grace",
      es: "Su Gracia",
      am: "እመቤቴ",
      sw: "Mtukufu",
    },
  },
];

export function formatGlossaryLine(term: GlossaryTerm): string {
  const spellings = Object.entries(term.spellings ?? {})
    .map(([lang, spelling]) => `${lang}:${spelling}`)
    .join(" | ");
  const episode = term.revealedInEpisode ? `ep:${term.revealedInEpisode}` : "";
  const source = term.source === "auto" ? "auto" : "";
  return [term.term, episode, source, spellings].filter(Boolean).join(" | ");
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
