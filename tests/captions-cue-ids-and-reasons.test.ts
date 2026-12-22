import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cueRecord,
  describeCueResponse,
  mergeCueRecords,
  rekeyTranslatedCuesByTiming,
} from "@/lib/captions/auto/batches";
import { baseCueId, enforceTwoLineCues, repairZeroLengthCues } from "@/lib/captions/auto/cues";
import {
  DAILY_BUDGET_PAUSED_LABEL,
  buildEpisodeProgress,
  waitingStepLabel,
} from "@/lib/captions/auto/progress";
import {
  captionIssueSeverity,
  plainEnglishCaptionIssue,
  plainEnglishTrackFailure,
  translationKeepsNegation,
  validateCaptionTrack,
} from "@/lib/captions/auto/quality";
import { assessFailedTrack, planTrackRetranslation } from "@/lib/captions/auto/repair";
import { withoutCueIds } from "@/lib/captions/auto/sweeper";
import type { CaptionCue, CaptionJobRow, CaptionTrackRow } from "@/lib/captions/auto/types";

type FakeResponse = { toolInput?: unknown; text?: string };
const translateCalls: string[][] = [];
let respond: (ids: string[]) => FakeResponse = () => ({});

vi.mock("@/lib/captions/auto/ai-budget", async () => {
  const actual = await vi.importActual<typeof import("@/lib/captions/auto/ai-budget")>(
    "@/lib/captions/auto/ai-budget"
  );
  return {
    ...actual,
    callCaptionAnthropic: async (params: {
      step: string;
      tools?: Array<{ input_schema: { properties?: { cues?: { properties?: Record<string, unknown> } } } }>;
    }) => {
      const ids = Object.keys(params.tools?.[0]?.input_schema?.properties?.cues?.properties ?? {});
      if (params.step === "translate") translateCalls.push(ids);
      const reply = params.step === "translate" ? respond(ids) : { toolInput: { cues: {}, issues: [] } };
      return {
        content: [
          ...(reply.toolInput !== undefined
            ? [{ type: "tool_use", id: "t1", name: "tool", input: reply.toolInput }]
            : []),
          ...(reply.text !== undefined ? [{ type: "text", text: reply.text }] : []),
        ],
        stop_reason: "tool_use",
        usage: { input_tokens: 0, output_tokens: 0 },
      };
    },
  };
});

function cue(id: string, start: number, end: number, text: string): CaptionCue {
  return { id, start, end, text, speaker: "speaker_0" };
}

const LONG_ES =
  "Pues que el sistema se meta en sus propios asuntos y nos deje en paz de una vez por todas, por favor.";

describe("re-split never changes or loses cue IDs", () => {
  it("splitting twice keeps every part tied to its source ID without duplicates", () => {
    const source = [cue("c1", 0, 2, "Hi."), cue("c2", 2.1, 7.5, "Long line"), cue("c3", 7.6, 9, "Bye.")];
    const translated = [
      { ...source[0], text: "Hola." },
      { ...source[1], text: LONG_ES },
      { ...source[2], text: "Adiós." },
    ];
    const once = enforceTwoLineCues(translated);
    const twice = enforceTwoLineCues(once);
    const ids = twice.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => id.startsWith("c2.")).length).toBeGreaterThan(1);
    expect(new Set(twice.map((item) => baseCueId(item.id)))).toEqual(new Set(["c1", "c2", "c3"]));
    expect(twice.every((item) => item.text.trim())).toBe(true);
    const issues = validateCaptionTrack({
      language: "es",
      sourceLanguage: "en",
      sourceCues: source,
      cues: twice,
      glossary: { terms: [] },
    });
    expect(issues.filter((issue) => /missing|is empty|more than once/.test(issue))).toEqual([]);
  });

  it("baseCueId strips nested split suffixes", () => {
    expect(baseCueId("c5.1.2")).toBe("c5");
    expect(baseCueId("c12")).toBe("c12");
  });

  it("re-keys a translation whose IDs were shifted by a renumbered source (Algorithm #4)", () => {
    const source = [
      cue("c20", 68.2, 70.22, "It wants us to go on a date?"),
      cue("c21", 74.68, 78.26, "I will uninstall this app from the roots of the earth."),
      cue("c22", 80.42, 81.42, "Oh no."),
    ];
    const shifted = [
      cue("c19", 68.2, 70.22, "ቀጠሮ እንድንይዝ ይፈልጋል?"),
      cue("c20", 74.68, 78.26, "ይህን መተግበሪያ ከስሩ ነቅዬ አወጣዋለሁ።"),
      cue("c21", 80.42, 81.42, "ወይኔ።"),
    ];
    const rekeyed = rekeyTranslatedCuesByTiming(source, shifted);
    expect(rekeyed).toEqual({
      c20: "ቀጠሮ እንድንይዝ ይፈልጋል?",
      c21: "ይህን መተግበሪያ ከስሩ ነቅዬ አወጣዋለሁ።",
      c22: "ወይኔ።",
    });
  });

  it("gives a zero-length source cue a readable span without renumbering", () => {
    const repaired = repairZeroLengthCues([
      cue("c12", 34.76, 34.76, "Heaven on earth looks like"),
      cue("c13", 34.76, 37.2, "a church with no walls."),
    ]);
    expect(repaired.map((item) => item.id)).toEqual(["c12", "c13"]);
    expect(repaired[0].end).toBeGreaterThan(repaired[0].start);
    expect(repaired[1].start).toBeGreaterThanOrEqual(repaired[0].end);
    expect(repaired[1].end).toBe(37.2);
  });
});

describe("partial translation merge", () => {
  const source = [
    cue("c1", 0, 1.5, "Where is my father?"),
    cue("c2", 1.6, 3, "He was wounded."),
    cue("c3", 3.1, 4.5, "Where is he?"),
    cue("c4", 4.6, 6, "He did not survive."),
    cue("c5", 6.1, 7.5, "No."),
  ];
  const base = {
    target: "sw" as const,
    sourceLanguage: "en",
    sourceCues: source,
    transcriptText: "",
    synopsis: "",
    glossary: { terms: [] },
    characterNames: [],
  };

  beforeEach(() => {
    translateCalls.length = 0;
  });

  it("reads cue text from string, list, object, and loosely keyed responses", () => {
    const ids = ["c1", "c2", "c3"];
    expect(cueRecord({ cues: '{"c1": "Moja", "c2": "Mbili"}' }, ids)).toEqual({ c1: "Moja", c2: "Mbili" });
    expect(cueRecord({ cues: [{ id: "c1", text: "Moja" }, { cue_id: "c3", translation: "Tatu" }] }, ids)).toEqual({
      c1: "Moja",
      c3: "Tatu",
    });
    expect(cueRecord({ cues: { C1: { text: "Moja" }, "cue c2": "Mbili", "3": "Tatu" } }, ids)).toEqual({
      c1: "Moja",
      c2: "Mbili",
      c3: "Tatu",
    });
    expect(cueRecord({ cues: '{"c1": "Moja", "c2": "Mbi' }, ids)).toEqual({ c1: "Moja" });
    expect(cueRecord({ cues: { c9: "Tisa" } }, ids)).toEqual({});
    expect(describeCueResponse({ cues: "not json" })).toBe("keys cues (string)");
  });

  it("never lets an empty incoming value erase translated text", () => {
    expect(mergeCueRecords({ c1: "Moja" }, { c1: "  ", c2: "Mbili" })).toEqual({ c1: "Moja", c2: "Mbili" });
  });

  it("retries only the missing cue IDs, then keeps the partial text when some are still missing", async () => {
    const { translateCaptionCues, isTranslationIncompleteError } = await import("@/lib/captions/auto/translate");
    respond = (ids) => {
      if (translateCalls.length === 1) {
        return { toolInput: { cues: { c1: "Baba yangu yuko wapi?", c2: "Alijeruhiwa.", c3: "Yuko wapi?" } } };
      }
      return { toolInput: { cues: ids.includes("c4") ? [{ id: "c4", text: "Hakuishi." }] : [] } };
    };

    const error = (await translateCaptionCues(base).catch((caught: unknown) => caught)) as Error & {
      missing: string[];
      partial: Record<string, string>;
    };
    expect(isTranslationIncompleteError(error)).toBe(true);
    expect(translateCalls[0]).toEqual(["c1", "c2", "c3", "c4", "c5"]);
    expect(translateCalls[1]).toEqual(["c4", "c5"]);
    expect(translateCalls).toHaveLength(2);
    expect(error.missing).toEqual(["c5"]);
    expect(Object.keys(error.partial)).toEqual(["c1", "c2", "c3", "c4"]);
    expect(String(error.message)).toMatch(/^Translation is missing cues: c5/);

    translateCalls.length = 0;
    respond = () => ({ toolInput: { cues: { c5: "Hapana." } } });
    const done = (await translateCaptionCues({ ...base, existing: error.partial })) as { cues: Record<string, string> };
    expect(translateCalls).toEqual([["c5"]]);
    expect(Object.keys(done.cues)).toEqual(["c1", "c2", "c3", "c4", "c5"]);
    expect(done.cues.c1).toBe("Baba yangu yuko wapi?");
  });

  it("explains an unreadable response instead of reporting empty lines", async () => {
    const { translateCaptionCues } = await import("@/lib/captions/auto/translate");
    respond = () => ({ toolInput: { result: 42 } });
    const error = (await translateCaptionCues(base).catch((caught: unknown) => caught)) as Error;
    expect(String(error.message)).toContain("AI response did not include text for these cue IDs");
    expect(String(error.message)).toContain("result (number)");
  });

  it("plans a retry that reuses saved lines and redoes only the cues named by a blocking issue", () => {
    const saved = source.map((item) => ({ ...item, text: `sw ${item.id}` }));
    const plan = planTrackRetranslation(source, {
      cues: saved.filter((item) => item.id !== "c5"),
      issues: ["Cue c2 dropped a negation.", "Translation is missing cues: c5", "c3: speaker attribution missing"],
    });
    expect(plan.retranslate).toEqual(["c2", "c5"]);
    expect(Object.keys(plan.existing)).toEqual(["c1", "c3", "c4"]);
    expect(plan.previousErrors).toEqual(["Cue c2 dropped a negation."]);

    const fresh = planTrackRetranslation(source, { cues: saved, issues: [] });
    expect(fresh.retranslate).toHaveLength(5);
  });

  it("assesses a failed track: a stale 'missing' review note publishes for $0", () => {
    const saved = source.map((item) => ({ ...item, text: `Sw ${item.id} hapana` }));
    const assessment = assessFailedTrack({
      language: "sw",
      sourceLanguage: "en",
      sourceCues: source,
      track: { cues: saved, issues: ["c3: Speaker attribution missing (null) — unable to identify who speaks."] },
      glossary: { terms: [] },
    });
    expect(assessment.missingIds).toEqual([]);
    expect(assessment.idsMatchSource).toBe(true);
    expect(assessment.sendIds).toEqual([]);
    expect(assessment.remainingBlocking).toEqual([]);
  });
});

describe("accurate failure reasons", () => {
  it("only says missing or empty when cues really are, and lists them", () => {
    expect(plainEnglishCaptionIssue("Translation is missing cues: c4, c5")).toBe(
      "Translated lines are missing: c4, c5."
    );
    expect(plainEnglishCaptionIssue("Cue c7 is empty.")).toBe("Translated lines are empty: c7.");
    expect(plainEnglishTrackFailure(["Cue c4 is missing.", "Cue c5 is missing.", "Cue c7 is empty."])).toBe(
      "Translated lines are missing: c4, c5; empty: c7."
    );
  });

  it("treats review notes that merely contain 'missing' as suggestions", () => {
    const notes = [
      "c8: Speaker attribution missing (null) — unable to identify which character speaks first; keep as-is for review.",
      "c3: 'anatarajia baraza la Shewa' — missing 'and', shifts weight; consider 'anatarajia na baraza'",
      "c27 and c30: Missing speaker attribution (null) — cannot determine confidently who speaks first",
    ];
    for (const note of notes) {
      expect(captionIssueSeverity(note)).toBe("warning");
      expect(plainEnglishCaptionIssue(note)).not.toMatch(/missing or empty|Translated lines/);
    }
    expect(plainEnglishTrackFailure(notes)).toBeNull();
  });

  it("treats the 'Kasi!' name question and nickname doubts as suggestions", () => {
    const kasi =
      "c15: 'Kasi!' appears to be a name (speaker_2 calling Kassa Hailu), but the translation treats it as an imperative ('hurry'). This may be correct if Kassa Hailu's nickname is 'Kasi', but requires cast note confirmation.";
    expect(captionIssueSeverity(kasi)).toBe("warning");
    expect(plainEnglishCaptionIssue(kasi)).toMatch(/^Name question for review: c15: 'Kasi!'/);
  });

  it("keeps definite meaning errors, negation, and timing blocking with the cue named", () => {
    const negation = "c2: 'haiti' should be 'hawaisumoni'. Currently missing the negative marker.";
    expect(captionIssueSeverity(negation)).toBe("blocking");
    expect(plainEnglishCaptionIssue(negation)).toBe("A caption dropped a negation such as “not” (c2).");
    expect(plainEnglishCaptionIssue("Cue c12 has invalid timing.")).toBe(
      "A caption has zero or negative length (c12)."
    );
    expect(plainEnglishTrackFailure(["Cue c2 dropped a negation.", "Cue c9 dropped a negation."])).toBe(
      "A caption dropped a negation such as “not” (c2, c9)."
    );
    const damaged =
      "c14.1–c14.2: Source text is severely damaged or mistranslated; the line has no clear narrative meaning.";
    expect(captionIssueSeverity(damaged)).toBe("warning");
  });

  it("does not flag idioms or native negators as a dropped negation", () => {
    expect(translationKeepsNegation("Well, if it isn't Red Bird's very own champion.", "¡Vaya, el campeón!", "es")).toBe(true);
    expect(translationKeepsNegation("Oh, can't complain, Leon.", "እሺ ነኝ፣ ሊዮን።", "am")).toBe(true);
    expect(translationKeepsNegation("No, but you have men.", "La, lakini una watu.", "sw")).toBe(true);
    expect(translationKeepsNegation("He knew when not to fight.", "Alijua wakati wa kutopigania.", "sw")).toBe(true);
    expect(translationKeepsNegation("with nowhere to run", "bila mahali pa kukimbilia", "sw")).toBe(true);
    expect(translationKeepsNegation("with nowhere to run and no lie left", "sin adónde huir", "es")).toBe(true);
    expect(translationKeepsNegation("If we don't, it keeps going.", "ካልሆነ፣ ይቀጥላል።", "am")).toBe(true);
    expect(translationKeepsNegation("I don't want it.", "Lo quiero.", "es")).toBe(false);
  });

  it("shows the real reason on the failed chip", () => {
    const track = (language: "es" | "am" | "sw", issues: string[], status = "failed"): CaptionTrackRow => ({
      id: `t-${language}`,
      episode_id: "ep",
      video_version: "v",
      language,
      status: status as CaptionTrackRow["status"],
      cues: [],
      is_source: false,
      manually_edited: false,
      issues,
      attempts: 1,
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
    });
    const job = {
      id: "j",
      episode_id: "ep",
      video_version: "v",
      status: "translating",
      attempts: 1,
      error: null,
      transcript: null,
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
    } as unknown as CaptionJobRow;
    const progress = buildEpisodeProgress({
      job,
      tracks: [
        { ...track("es", []), language: "en", is_source: true, status: "published" } as CaptionTrackRow,
        track("es", ["Translation is missing cues: c4, c5"]),
        track("am", ["c25: Speaker attribution missing for second line; low confidence (0.7)."]),
        track("sw", ["Cue c11 dropped a negation.", "c15: 'Kasi!' appears to be a name; requires cast note confirmation."]),
      ],
    });
    expect(progress.chips.es.reason).toBe("Español — Failed: Translated lines are missing: c4, c5.");
    expect(progress.chips.am.reason).toMatch(/Only suggestions remain .* Retry this language to publish\./);
    expect(progress.chips.sw.reason).toMatch(/dropped a negation such as “not” \(c11\)/);
  });

  it("groups summary reasons across episodes without cue IDs", () => {
    expect(withoutCueIds("Translated lines are missing: c4, c5.")).toBe("Translated lines are missing.");
    expect(withoutCueIds("A caption dropped a negation such as “not” (c2, c9).")).toBe(
      "A caption dropped a negation such as “not”."
    );
  });
});

describe("daily budget pause", () => {
  it("labels waiting jobs 'Paused: daily budget reached'", async () => {
    const { dailyBudgetPauseMessage } = await import("@/lib/captions/auto/ai-budget");
    const message = dailyBudgetPauseMessage({ todayUsd: 5.02, dailyBudgetUsd: 5 });
    expect(message.startsWith(DAILY_BUDGET_PAUSED_LABEL)).toBe(true);
    expect(waitingStepLabel(message)).toBe(DAILY_BUDGET_PAUSED_LABEL);
    expect(waitingStepLabel("Daily caption AI budget ($5.00) reached")).toBe(DAILY_BUDGET_PAUSED_LABEL);
    expect(waitingStepLabel("Caption AI is disabled")).toBe("Waiting (Caption AI is disabled)");
  });
});
