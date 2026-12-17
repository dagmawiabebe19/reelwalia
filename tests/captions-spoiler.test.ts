import { describe, expect, it } from "vitest";
import { parseCastNotes } from "@/lib/captions/auto/cast";
import {
  captionContextForEpisode,
  captionPromptText,
  reconcileCastRevealEpisodes,
} from "@/lib/captions/auto/spoiler";
import type { CaptionGlossary, CastNote } from "@/lib/captions/auto/types";

const reveal = "Morwenna ordered the massacre";
const pawn = "Kaelen was a pawn";

const transcripts = [
  { episodeNumber: 1, text: "Sera marries Kaelen and vows to destroy the Draven house." },
  { episodeNumber: 2, text: "Rhys says he knows who Sera is. The dowager queen is watching." },
  { episodeNumber: 3, text: "Sera starts to doubt that Kaelen is the monster she was taught to hate." },
  { episodeNumber: 4, text: "Kaelen catches Sera with Rhys. She still blames the king." },
  { episodeNumber: 5, text: "The court learns that Morwenna ordered the massacre and Kaelen was a pawn." },
];

const storedCast: CastNote[] = parseCastNotes([
  {
    name: "Sera",
    gender: "woman",
    source: "auto",
    facts: [
      { kind: "gender", text: "woman", revealedInEpisode: 1 },
      { kind: "relationship", text: "Kaelen's wife", revealedInEpisode: 1 },
      { kind: "identity", text: reveal, revealedInEpisode: 1 },
    ],
  },
  {
    name: "Morwenna",
    gender: "woman",
    source: "auto",
    facts: [
      { kind: "gender", text: "woman", revealedInEpisode: 2 },
      { kind: "identity", text: pawn, revealedInEpisode: 1 },
    ],
  },
]);

const glossary: CaptionGlossary = {
  terms: [
    { term: "Kaelen" },
    { term: reveal },
    { term: "Vaelen", revealedInEpisode: 1 },
  ],
  cast: storedCast,
};

const synopsis =
  "Married off to the enemy king whose family slaughtered hers, a vengeful noblewoman infiltrates his bed. Later the court learns that Morwenna ordered the massacre and Kaelen was a pawn.";

describe("spoiler-safe caption cast notes", () => {
  it("records the first episode that reveals each auto fact", () => {
    const dated = reconcileCastRevealEpisodes(storedCast, transcripts);
    const sera = dated.find((note) => note.name === "Sera");
    const morwenna = dated.find((note) => note.name === "Morwenna");
    expect(sera?.facts?.find((fact) => fact.text === reveal)?.revealedInEpisode).toBe(5);
    expect(morwenna?.facts?.find((fact) => fact.text === pawn)?.revealedInEpisode).toBe(5);
    expect(sera?.facts?.find((fact) => fact.text === "Kaelen's wife")?.revealedInEpisode).toBe(1);
  });

  it("keeps the Wedded to the Enemy Episode 5 Morwenna reveal out of Episodes 1 to 4", () => {
    for (const episodeNumber of [1, 2, 3, 4]) {
      const safe = captionContextForEpisode({
        episodeNumber,
        synopsis,
        glossary,
        cast: storedCast,
        characters: [
          { name: "Sera", gender: "woman" },
          { name: "Morwenna", gender: "woman" },
        ],
        transcripts,
      });
      const prompt = captionPromptText(safe);
      const notes = JSON.stringify(safe.cast);
      const glossaryText = JSON.stringify(safe.glossary);
      expect(notes).not.toContain(reveal);
      expect(notes).not.toContain(pawn);
      expect(glossaryText).not.toContain(reveal);
      expect(glossaryText).not.toContain(pawn);
      expect(prompt).not.toContain(reveal);
      expect(prompt).not.toContain(pawn);
      expect(safe.synopsis).not.toContain(reveal);
      expect(safe.cast.find((note) => note.name === "Sera")?.relationships).toContain("Kaelen's wife");
    }
  });

  it("allows the Episode 5 reveal when translating Episode 5", () => {
    const safe = captionContextForEpisode({
      episodeNumber: 5,
      synopsis,
      glossary,
      cast: storedCast,
      transcripts,
    });
    const prompt = captionPromptText(safe);
    expect(prompt).toContain(reveal);
    expect(prompt).toContain(pawn);
    expect(JSON.stringify(safe.cast)).toContain(reveal);
  });

  it("keeps an earlier gender when a later episode changes it", () => {
    const cast = parseCastNotes([
      {
        name: "Ash",
        gender: "woman",
        source: "auto",
        facts: [
          { kind: "gender", text: "man", revealedInEpisode: 1 },
          { kind: "gender", text: "woman", revealedInEpisode: 5 },
          { kind: "relationship", text: "Sera's guard", revealedInEpisode: 1 },
        ],
      },
    ]);
    const early = captionContextForEpisode({
      episodeNumber: 4,
      synopsis: "A court drama.",
      glossary: { terms: [], cast },
      cast,
      transcripts,
    });
    const later = captionContextForEpisode({
      episodeNumber: 5,
      synopsis: "A court drama.",
      glossary: { terms: [], cast },
      cast,
      transcripts,
    });
    expect(early.cast[0]?.gender).toBe("man");
    expect(later.cast[0]?.gender).toBe("woman");
  });
});
