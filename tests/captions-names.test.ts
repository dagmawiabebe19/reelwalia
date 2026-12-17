import { describe, expect, it, vi } from "vitest";
import { correctCaptionNames, knownCaptionNames } from "@/lib/captions/auto/names";

const known = knownCaptionNames({
  glossary: {
    terms: [{ term: "Aanya", spellings: { am: "አንያ" } }],
    cast: [{ name: "Aanya", gender: "woman", relationships: "Kabir's ex", source: "confirmed" }],
  },
  cast: [{ name: "Aanya", gender: "woman", relationships: "Kabir's ex", source: "confirmed" }],
});

describe("caption name spelling", () => {
  it("corrects Anya to Aanya and leaves ordinary words alone", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const english = correctCaptionNames({
      cueId: "c8",
      text: "Anya, we have to talk.",
      language: "en",
      known,
    });
    const spanish = correctCaptionNames({
      cueId: "c8",
      text: "Anya, tenemos que hablar.",
      language: "es",
      known,
    });
    const swahili = correctCaptionNames({
      cueId: "c8",
      text: "Anya, tunahitaji kuzungumza.",
      language: "sw",
      known,
    });
    const ordinary = correctCaptionNames({
      cueId: "c9",
      text: "Tell me if any of this is true.",
      language: "en",
      known,
    });

    expect(english.text).toBe("Aanya, we have to talk.");
    expect(spanish.text).toBe("Aanya, tenemos que hablar.");
    expect(swahili.text).toBe("Aanya, tunahitaji kuzungumza.");
    expect(ordinary.text).toBe("Tell me if any of this is true.");
    expect(english.corrections).toEqual([{ cueId: "c8", language: "en", from: "Anya", to: "Aanya" }]);
    expect(info).toHaveBeenCalled();
    info.mockRestore();
  });

  it("uses one Amharic spelling for the same name", () => {
    const first = correctCaptionNames({
      cueId: "c8",
      text: "Anya, ስለ መጨረሻው ጠብ ማውራት አለብን።",
      language: "am",
      known,
    });
    const second = correctCaptionNames({
      cueId: "c10",
      text: "አኒያ መቆየትን አታውቅም።",
      language: "am",
      known,
    });
    expect(first.text.startsWith("አንያ,")).toBe(true);
    expect(second.text.startsWith("አንያ")).toBe(true);
    expect(first.corrections[0]?.to).toBe("አንያ");
    expect(second.corrections[0]?.to).toBe("አንያ");
  });
});
