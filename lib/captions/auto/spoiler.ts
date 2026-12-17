import type {
  CaptionCharacter,
  CaptionGlossary,
  CastFact,
  CastFactKind,
  CastGender,
  CastNote,
  GlossaryTerm,
} from "@/lib/captions/auto/types";

export interface EpisodeTranscript {
  episodeNumber: number;
  text: string;
}

const GENDER_FACT = /^(woman|man|unknown|female|male)$/i;

export function normalizeRevealEpisode(value: unknown, fallback = 1): number {
  const episode = Number(value);
  if (!Number.isFinite(episode) || episode < 1) return fallback;
  return Math.floor(episode);
}

export function parseCastFacts(value: unknown): CastFact[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const row = item as Record<string, unknown>;
      const text = String(row.text ?? "").trim();
      if (!text) return null;
      const kind = row.kind === "gender" || row.kind === "identity" ? row.kind : "relationship";
      return {
        kind,
        text,
        revealedInEpisode: normalizeRevealEpisode(row.revealedInEpisode ?? row.episode),
      } satisfies CastFact;
    })
    .filter((item): item is CastFact => Boolean(item));
}

export function factsFromCastNote(note: CastNote): CastFact[] {
  if (note.facts?.length) return note.facts;
  const episode = normalizeRevealEpisode(note.revealedInEpisode, 1);
  const facts: CastFact[] = [];
  if (note.gender !== "unknown") {
    facts.push({ kind: "gender", text: note.gender, revealedInEpisode: episode });
  }
  for (const part of splitRelationshipFacts(note.relationships, episode)) {
    facts.push(part);
  }
  return facts;
}

export function splitRelationshipFacts(relationships: string, fallbackEpisode = 1): CastFact[] {
  return relationships
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const tagged = part.match(/^(.*?)\s*\[ep(?:isode)?\s*(\d+)\]\s*$/i);
      const text = (tagged?.[1] ?? part).trim();
      const kind: CastFactKind = /reveal|identity|really|ordered|pawn|secret/i.test(text)
        ? "identity"
        : "relationship";
      return {
        kind,
        text,
        revealedInEpisode: tagged ? normalizeRevealEpisode(tagged[2]) : fallbackEpisode,
      };
    })
    .filter((fact) => fact.text);
}

export function formatCastNoteLine(note: CastNote): string {
  const facts = factsFromCastNote(note)
    .filter((fact) => fact.kind !== "gender")
    .map((fact) => `${fact.text} [ep ${fact.revealedInEpisode}]`)
    .join("; ");
  const genderFact = factsFromCastNote(note).find((fact) => fact.kind === "gender");
  const genderEpisode = genderFact?.revealedInEpisode ?? note.revealedInEpisode ?? 1;
  return `${note.name} | ${note.gender} | ${facts || note.relationships} | ${note.source} | ep:${genderEpisode}`;
}

function genderFromFact(text: string): CastGender {
  const value = text.trim().toLowerCase();
  if (value === "woman" || value === "female") return "woman";
  if (value === "man" || value === "male") return "man";
  return "unknown";
}

export function firstTranscriptEpisode(phrase: string, transcripts: EpisodeTranscript[]): number | null {
  const needle = phrase.trim().toLowerCase();
  if (needle.length < 8 || GENDER_FACT.test(needle)) return null;
  const ordered = [...transcripts].sort((a, b) => a.episodeNumber - b.episodeNumber);
  for (const row of ordered) {
    if (row.text.toLowerCase().includes(needle)) return row.episodeNumber;
  }
  return null;
}

export function reconcileCastRevealEpisodes(cast: CastNote[], transcripts: EpisodeTranscript[]): CastNote[] {
  return cast.map((note) => {
    const facts = factsFromCastNote(note).map((fact) => {
      const found = firstTranscriptEpisode(fact.text, transcripts);
      if (found == null) return fact;
      return { ...fact, revealedInEpisode: found };
    });
    const genderFact = [...facts].reverse().find((fact) => fact.kind === "gender");
    return {
      ...note,
      facts,
      gender: genderFact ? genderFromFact(genderFact.text) : note.gender,
      relationships: facts
        .filter((fact) => fact.kind !== "gender")
        .map((fact) => fact.text)
        .join("; "),
      revealedInEpisode: Math.min(...facts.map((fact) => fact.revealedInEpisode), note.revealedInEpisode ?? 1),
    };
  });
}

export function reconcileGlossaryRevealEpisodes(
  terms: GlossaryTerm[],
  transcripts: EpisodeTranscript[]
): GlossaryTerm[] {
  return terms.map((term) => {
    const found = firstTranscriptEpisode(term.term, transcripts);
    if (found == null) return term;
    return { ...term, revealedInEpisode: found };
  });
}

function laterFactTexts(cast: CastNote[], glossary: CaptionGlossary, episodeNumber: number): string[] {
  const fromCast = cast.flatMap((note) =>
    factsFromCastNote(note)
      .filter((fact) => fact.revealedInEpisode > episodeNumber)
      .map((fact) => fact.text)
  );
  const fromGlossary = (glossary.terms ?? [])
    .filter((term) => normalizeRevealEpisode(term.revealedInEpisode, 1) > episodeNumber)
    .map((term) => term.term);
  return Array.from(new Set([...fromCast, ...fromGlossary].map((text) => text.trim()).filter((text) => text.length >= 8)));
}

export function redactLaterFacts(text: string, laterFacts: string[]): string {
  if (!text.trim() || !laterFacts.length) return text;
  const sentences = text.split(/(?<=[.!?።])\s+|\n+/);
  return sentences
    .filter((sentence) => {
      const haystack = sentence.toLowerCase();
      return !laterFacts.some((fact) => haystack.includes(fact.toLowerCase()));
    })
    .join(" ")
    .trim();
}

export function castNotesForEpisode(cast: CastNote[], episodeNumber: number): CastNote[] {
  return cast.flatMap((note) => {
    const facts = factsFromCastNote(note).filter((fact) => fact.revealedInEpisode <= episodeNumber);
    if (!facts.length) return [];
    const genderFacts = facts.filter((fact) => fact.kind === "gender");
    const latestGender = genderFacts.sort((a, b) => a.revealedInEpisode - b.revealedInEpisode).at(-1);
    return [
      {
        ...note,
        gender: latestGender ? genderFromFact(latestGender.text) : "unknown",
        relationships: facts
          .filter((fact) => fact.kind !== "gender")
          .map((fact) => fact.text)
          .join("; "),
        facts,
        revealedInEpisode: Math.min(...facts.map((fact) => fact.revealedInEpisode)),
      },
    ];
  });
}

export function glossaryForEpisode(glossary: CaptionGlossary, episodeNumber: number, laterFacts: string[]): CaptionGlossary {
  return {
    terms: (glossary.terms ?? []).filter((term) => {
      const reveal = normalizeRevealEpisode(term.revealedInEpisode, 1);
      if (reveal > episodeNumber) return false;
      const haystack = `${term.term} ${Object.values(term.spellings ?? {}).join(" ")}`.toLowerCase();
      return !laterFacts.some((fact) => haystack.includes(fact.toLowerCase()));
    }),
    cast: castNotesForEpisode(glossary.cast ?? [], episodeNumber),
  };
}

export function charactersForEpisode(characters: CaptionCharacter[], cast: CastNote[]): CaptionCharacter[] {
  if (!cast.length) return characters;
  const genderByName = new Map(cast.map((note) => [note.name.trim().toLowerCase(), note.gender]));
  return characters.map((character) => ({
    ...character,
    gender: genderByName.get(character.name.trim().toLowerCase()) ?? "unknown",
  }));
}

export function captionContextForEpisode(params: {
  episodeNumber: number;
  synopsis: string;
  glossary: CaptionGlossary;
  cast: CastNote[];
  characters?: CaptionCharacter[];
  transcripts?: EpisodeTranscript[];
}): {
  synopsis: string;
  glossary: CaptionGlossary;
  cast: CastNote[];
  characters: CaptionCharacter[];
} {
  const transcripts = params.transcripts ?? [];
  const cast = reconcileCastRevealEpisodes(params.cast, transcripts);
  const glossary: CaptionGlossary = {
    terms: reconcileGlossaryRevealEpisodes(params.glossary.terms ?? [], transcripts),
    cast,
  };
  const safeCast = castNotesForEpisode(cast, params.episodeNumber);
  const laterFacts = laterFactTexts(cast, glossary, params.episodeNumber);
  const safeGlossary = glossaryForEpisode(glossary, params.episodeNumber, laterFacts);
  return {
    synopsis: redactLaterFacts(params.synopsis, laterFacts),
    glossary: { ...safeGlossary, cast: safeCast },
    cast: safeCast,
    characters: charactersForEpisode(params.characters ?? [], safeCast),
  };
}

export function captionPromptText(parts: {
  synopsis: string;
  glossary: CaptionGlossary;
  cast: CastNote[];
  characters?: CaptionCharacter[];
}): string {
  return [
    parts.synopsis,
    JSON.stringify(parts.characters ?? []),
    JSON.stringify(parts.cast),
    JSON.stringify(parts.glossary),
  ].join("\n");
}
