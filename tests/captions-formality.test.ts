import { describe, expect, it } from "vitest";
import { mergeCastNotes, parseCastNotes } from "@/lib/captions/auto/cast";
import {
  amharicRegister,
  blockingCaptionIssues,
  formalityIssues,
  relationshipFormality,
} from "@/lib/captions/auto/quality";
import type { CaptionCue, CastNote } from "@/lib/captions/auto/types";

const cast: CastNote[] = [
  { name: "Aanya", gender: "woman", relationships: "Kabir's ex", source: "confirmed" },
  { name: "Kabir", gender: "man", relationships: "Aanya's ex", source: "auto" },
  { name: "Captain", gender: "man", relationships: "boss in a formal setting", source: "confirmed" },
];

function cue(id: string, text: string, speakerName: string, listener: string): CaptionCue {
  return { id, start: 0, end: 1.5, text, speakerName, listener, addressConfidence: 0.9 };
}

describe("cast notes and formality", () => {
  it("keeps confirmed cast notes when auto fill runs again", () => {
    const merged = mergeCastNotes(cast, [
      { name: "Kabir", gender: "woman", relationships: "wrong", source: "auto" },
      { name: "Aanya", gender: "man", relationships: "wrong", source: "auto" },
    ]);
    expect(merged.find((note) => note.name === "Aanya")).toMatchObject({
      gender: "woman",
      relationships: "Kabir's ex",
      source: "confirmed",
    });
    expect(merged.find((note) => note.name === "Kabir")?.gender).toBe("woman");
    expect(parseCastNotes([{ name: "Kabir", gender: "male", relationships: "ex", source: "auto" }])[0].gender).toBe(
      "man"
    );
  });

  it("treats exes as informal and a formal boss as formal", () => {
    expect(relationshipFormality(cast, "Aanya", "Kabir")).toBe("informal");
    expect(relationshipFormality(cast, "Aanya", "Captain")).toBe("formal");
    expect(
      relationshipFormality(
        [{ name: "Adrian Cole", gender: "man", relationships: "airline captain", source: "auto" }],
        "Mystery Woman",
        "Adrian Cole"
      )
    ).toBe("informal");
  });

  it("flags a formal switch and a wrong gender ending", () => {
    const switched = formalityIssues({
      language: "am",
      cast,
      cues: [
        cue("c1", "አንተ ምን ትፈልጋለህ?", "Aanya", "Kabir"),
        cue("c2", "እርስዎ ምን ይፈልጋሉ?", "Aanya", "Kabir"),
      ],
    });
    expect(switched.some((issue) => issue.includes("formal"))).toBe(true);
    expect(switched.some((issue) => issue.includes("switches formality"))).toBe(true);

    const gender = formalityIssues({
      language: "am",
      cast,
      cues: [cue("c3", "አንተ እዚህ ነህ?", "Kabir", "Aanya")],
    });
    expect(gender.some((issue) => issue.includes("masculine"))).toBe(true);

    const spanish = formalityIssues({
      language: "es",
      cast,
      cues: [cue("c4", "¿Usted quiere hablar?", "Aanya", "Kabir")],
    });
    expect(spanish.some((issue) => issue.includes("formal"))).toBe(true);
  });

  it("does not treat a low confidence flag as a publishing blocker", () => {
    expect(blockingCaptionIssues(["Cue c1 speaker or listener is low confidence."])).toEqual([]);
    expect(blockingCaptionIssues(["c20: low speaker/listener confidence (0.6)"])).toEqual([]);
    expect(
      blockingCaptionIssues(["c1: speaker/listener identification confidence is low (0.6); informal register assumed."])
    ).toEqual([]);
    expect(blockingCaptionIssues(["Cue c1 uses formal address, but Aanya and Kabir should be informal."])).toHaveLength(
      1
    );
  });

  it("does not treat ordinary Amharic words as formal or masculine address", () => {
    expect(amharicRegister("ሰዎችን በጉንፋን ማስያዝ ያስደስተዋል?")).toBe("neutral");
    expect(amharicRegister("የአንተ አልጎሪዝም ሰዎችን በጉንፋን ማስያዝ ያስደስተዋል?")).toBe("informal");
    const issues = formalityIssues({
      language: "am",
      cast,
      cues: [
        cue("c9", "ለዚህ ነው ደጋግሞ የሚመልሰን።", "Kabir", "Aanya"),
        cue("c23", "ለምን በዚህ መንገድ ማለቅ ነበረበት?", "Kabir", "Aanya"),
      ],
    });
    expect(issues).toEqual([]);
  });
});
