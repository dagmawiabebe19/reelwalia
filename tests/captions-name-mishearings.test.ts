import { describe, expect, it } from "vitest";
import { glossaryKeyterms, parseGlossary } from "@/lib/captions/auto/context";
import { correctCueNames, knownCaptionNames } from "@/lib/captions/auto/names";
import { replaceTrackCueText } from "@/lib/captions/auto/repair";
import { formatGlossaryLine } from "@/lib/captions/auto/titles";
import type { CaptionCue } from "@/lib/captions/auto/types";

const glossary = parseGlossary({
  terms: [
    {
      term: "Kassa",
      spellings: { am: "ካሳ", es: "Kassa", sw: "Kassa" },
      mishearings: ["Kasi", "Kasa", "Kassi"],
      source: "confirmed",
    },
    { term: "Kassa Hailu", spellings: { am: "ካሳ ኃይሉ" }, source: "confirmed" },
  ],
});
const known = knownCaptionNames({ glossary, characterNames: ["Raz Ali"] });

function cue(id: string, text: string, start = 0, end = 1.5): CaptionCue {
  return { id, start, end, text, speaker: "speaker_0" };
}

describe("glossary name mishearings", () => {
  it("corrects Kasi, Kasa and Kassi to Kassa in the source transcript", () => {
    const { cues, corrections } = correctCueNames({
      cues: [cue("c15", "Kasi!"), cue("c16", "kasa, come here."), cue("c17", "Where is Kassi?")],
      language: "en",
      known,
      fixMishearings: true,
    });
    expect(cues.map((item) => item.text)).toEqual(["Kassa!", "Kassa, come here.", "Where is Kassa?"]);
    expect(corrections.map((fix) => `${fix.cueId}:${fix.from}`)).toEqual(["c15:Kasi", "c16:kasa", "c17:Kassi"]);
  });

  it("leaves real words alone: Swahili 'kasi' (speed) is never rewritten in translations", () => {
    const { cues } = correctCueNames({
      cues: [cue("c3", "Ongeza kasi!"), cue("c4", "Kasa anatembea polepole.")],
      language: "sw",
      known,
    });
    expect(cues.map((item) => item.text)).toEqual(["Ongeza kasi!", "Kasa anatembea polepole."]);
  });

  it("does not touch words that merely contain a mishearing", () => {
    const { cues } = correctCueNames({
      cues: [cue("c1", "The Kasimir estate and a kasabian song.")],
      language: "en",
      known,
      fixMishearings: true,
    });
    expect(cues[0].text).toBe("The Kasimir estate and a kasabian song.");
  });

  it("fixes the Amharic misspelling ካሲ to the glossary spelling ካሳ", () => {
    const { cues } = correctCueNames({ cues: [cue("c15", "ካሲ!")], language: "am", known });
    expect(cues[0].text).toBe("ካሳ!");
  });

  it("sends Kassa and Kassa Hailu as keyterms, never the mishearings", () => {
    const keyterms = glossaryKeyterms(glossary, []);
    expect(keyterms).toEqual(expect.arrayContaining(["Kassa", "Kassa Hailu", "ካሳ"]));
    expect(keyterms.some((term) => /^(kasi|kasa|kassi)$/i.test(term))).toBe(false);
  });

  it("keeps mishearings through the admin glossary text format", () => {
    expect(formatGlossaryLine(glossary.terms[0])).toContain("misheard: Kasi, Kasa, Kassi");
  });
});

describe("replacing one cue in a published track", () => {
  it("changes only the named cue, keeps its timing and fields, and re-splits under its own ID", () => {
    const source = [cue("c14", "Run!", 0, 1), cue("c15", "Kassa!", 1, 2), cue("c16", "Go now.", 2, 3)];
    const track = [
      cue("c14", "Kimbia!", 0, 1),
      { ...cue("c15", "Kasi!", 1, 2), speakerName: "Tewa", listener: "Kassa Hailu" },
      cue("c16", "Nenda sasa.", 2, 3),
    ];
    const out = replaceTrackCueText({ trackCues: track, sourceCues: source, replacements: { c15: "Kassa!" } });
    expect(out.map((item) => [item.id, item.text])).toEqual([
      ["c14", "Kimbia!"],
      ["c15", "Kassa!"],
      ["c16", "Nenda sasa."],
    ]);
    expect(out[1]).toMatchObject({ start: 1, end: 2, speakerName: "Tewa", listener: "Kassa Hailu" });
  });

  it("replaces every split part of a long cue with a fresh split", () => {
    const source = [cue("c2", "x", 0, 6)];
    const track = [cue("c2.1", "Primera parte", 0, 3), cue("c2.2", "segunda parte", 3, 6)];
    const out = replaceTrackCueText({
      trackCues: track,
      sourceCues: source,
      replacements: { c2: "Kassa, los hombres de Ras Ali han cruzado el río y vienen hacia el campamento ahora mismo." },
    });
    expect(out.every((item) => item.id === "c2" || item.id.startsWith("c2."))).toBe(true);
    expect(out[0].start).toBe(0);
    expect(out[out.length - 1].end).toBe(6);
    expect(out.map((item) => item.text).join(" ")).not.toContain("Primera");
  });
});
