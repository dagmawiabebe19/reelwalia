import { describe, expect, it } from "vitest";
import { captionBottomOffset } from "@/lib/captions/player-layout";
import {
  blockingCaptionIssues,
  captionIssueSeverity,
  plainEnglishCaptionIssue,
  validateCaptionTrack,
  warningCaptionIssues,
} from "@/lib/captions/auto/quality";
import {
  enforceRoyalTitleRules,
  formatGlossaryLine,
  glossaryWithTitleSuggestions,
  suggestGlossaryTitles,
} from "@/lib/captions/auto/titles";
import type { CaptionCue } from "@/lib/captions/auto/types";

const suAlteza =
  "c11: 'Your Grace' se tradujo como 'Su Alteza', que suena más a 'Your Highness' o 'Your Majesty'. 'Su Gracia' sería más fiel.";

describe("caption review severity", () => {
  it("treats the Wedded episode 1 Su Alteza review as a warning", () => {
    expect(captionIssueSeverity(suAlteza)).toBe("warning");
    expect(blockingCaptionIssues([suAlteza])).toEqual([]);
    expect(warningCaptionIssues([suAlteza])).toEqual([suAlteza]);
    expect(plainEnglishCaptionIssue(suAlteza)).toBe(
      "The review suggested a different title for “Your Grace”."
    );
  });

  it("keeps structural and meaning failures blocking", () => {
    const blocking = [
      "Cue c2 is missing.",
      "Cue c3 is empty.",
      "Captions were left in the source language.",
      "Amharic captions must be written mostly in Ethiopic script.",
      "Cue c4 dropped a negation.",
      "c5: the meaning was reversed.",
      "c6: lost meaning in the second line.",
      "Cue c7 must keep the glossary name \"Aanya\".",
      "c8: wrong character name.",
      "c9: this line is a spoiler.",
      "Cue c10 changed timestamps.",
      "Cue c11 has invalid timing.",
    ];
    expect(blockingCaptionIssues(blocking)).toEqual(blocking);
    expect(warningCaptionIssues(blocking)).toEqual([]);
  });

  it("treats titles, tone, formality, and awkward phrasing as warnings", () => {
    const warnings = [
      suAlteza,
      "Cue c11 should use the glossary title \"Su Gracia\".",
      "Cue c1 uses formal address, but Aanya and Kabir should be informal.",
      "Cue c2 ends on a dangling word.",
      "Cue c3 has a line longer than about 32 characters.",
      "c4: awkward phrasing.",
      "Cue c1 speaker or listener is low confidence.",
    ];
    expect(blockingCaptionIssues(warnings)).toEqual([]);
    expect(warningCaptionIssues(warnings)).toEqual(warnings);
  });

  it("warns when a glossary title is missing and still blocks a missing character name", () => {
    const source: CaptionCue[] = [
      { id: "c11", start: 0, end: 1.5, text: "Your Grace, wait." },
      { id: "c12", start: 1.6, end: 3.2, text: "Aanya is here." },
    ];
    const issues = validateCaptionTrack({
      language: "es",
      sourceLanguage: "en",
      sourceCues: source,
      cues: [
        { id: "c11", start: 0, end: 1.5, text: "Su Alteza, espera." },
        { id: "c12", start: 1.6, end: 3.2, text: "Ella está aquí." },
      ],
      glossary: {
        terms: [
          { term: "Your Grace", source: "auto", spellings: { es: "Su Gracia" } },
          { term: "Aanya", spellings: { es: "Aanya" } },
        ],
        cast: [{ name: "Aanya", gender: "woman", relationships: "", source: "confirmed" }],
      },
    });
    expect(issues.some((issue) => issue.includes("glossary title") && issue.includes("Su Gracia"))).toBe(true);
    expect(issues.some((issue) => issue.includes("glossary name") && issue.includes("Aanya"))).toBe(true);
    expect(blockingCaptionIssues(issues).some((issue) => issue.includes("Aanya"))).toBe(true);
    expect(warningCaptionIssues(issues).some((issue) => issue.includes("Su Gracia"))).toBe(true);
  });

  it("lets Retry this language publish a warning-only saved track", () => {
    const issues = [suAlteza];
    const cues = [{ id: "c11", start: 0, end: 1.5, text: "Su Alteza, espera." }];
    const savedComplete = cues.every((cue) => cue.text.trim());
    expect(savedComplete && blockingCaptionIssues(issues).length === 0).toBe(true);
  });
});

describe("series title glossary", () => {
  it("suggests auto titles for Wedded To The Enemy using ጌታዬ for men and flags royal titles", () => {
    const suggested = suggestGlossaryTitles({ terms: [] }, "Wedded To The Enemy");
    expect(suggested.terms[0]).toMatchObject({
      term: "Your Grace",
      source: "auto",
      spellings: { es: "Su Gracia", am: "ጌታዬ", sw: "Mtukufu" },
    });
    expect(formatGlossaryLine(suggested.terms[0])).toContain("auto");
    expect(suggestGlossaryTitles({ terms: [] }, "The Algorithm").terms).toEqual([]);
    expect(glossaryWithTitleSuggestions({ terms: [] }, "Your Grace, the carriage is ready.").terms).toHaveLength(1);

    const fixed = enforceRoyalTitleRules({
      language: "am",
      sourceCues: [{ id: "c11", start: 40, end: 43, text: "Careful, Your Grace, walls have ears." }],
      cues: [{ id: "c11", start: 40, end: 43, text: "ይጠንቀቁ፣ እመቤቴ፣ ግድግዳዎች ጆሮ አላቸው።" }],
      cast: [{ name: "King", gender: "man", relationships: "royal ruler", source: "confirmed" }],
      address: {
        c11: {
          speaker: "Advisor",
          listener: "King",
          confidence: 0.9,
          speakerGender: "man",
          listenerGender: "man",
        },
      },
    });
    expect(fixed.cues[0].text).toContain("ጌታዬ");
    expect(fixed.cues[0].text).not.toContain("እመቤቴ");
    expect(blockingCaptionIssues(fixed.issues)).toEqual([]);
    expect(warningCaptionIssues(fixed.issues).length).toBeGreaterThan(0);
  });
});

describe("caption layout", () => {
  it("sits about 7 percent up when controls are hidden and 12px above controls when shown", () => {
    expect(
      captionBottomOffset({ videoHeight: 800, controlsVisible: false, controlsTopFromBottom: 0 })
    ).toBe(56);
    expect(
      captionBottomOffset({ videoHeight: 800, controlsVisible: true, controlsTopFromBottom: 96 })
    ).toBe(108);
  });
});
