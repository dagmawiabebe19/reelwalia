import { describe, expect, it } from "vitest";
import {
  buildSourceCues,
  cueEndsOnDanglingWord,
  cueHasOrphanLine,
  wrapCueText,
} from "@/lib/captions/auto/cues";
import { negationIssues, suspectSourceCueIssues, translationKeepsNegation } from "@/lib/captions/auto/quality";
import type { CaptionCue, CaptionWord } from "@/lib/captions/auto/types";

function word(
  text: string,
  start: number,
  end: number,
  speaker = "speaker_0"
): CaptionWord {
  return { text, start, end, type: "word", speaker_id: speaker };
}

describe("caption quality rules", () => {
  it("does not leave a short word alone on a line", () => {
    const wrapped = wrapCueText("Please don't tell anyone about last night.");
    expect(wrapped.split("\n").every((line) => line.length <= 32)).toBe(true);
    expect(cueHasOrphanLine(wrapped)).toBe(false);
    expect(wrapped.replace(/\n/g, " ")).toBe("Please don't tell anyone about last night.");
  });

  it("breaks on speaker changes and formats a fast exchange with dashes", () => {
    const changed = buildSourceCues([
      word("Hello", 0, 0.4),
      word("there.", 0.45, 1.1),
      word("Who", 1.4, 1.7, "speaker_1"),
      word("are", 1.75, 2.0, "speaker_1"),
      word("you", 2.05, 2.3, "speaker_1"),
      word("doing", 2.35, 2.8, "speaker_1"),
      word("out", 2.9, 3.2, "speaker_1"),
      word("here", 3.3, 3.6, "speaker_1"),
      word("tonight?", 3.7, 4.2, "speaker_1"),
    ]);
    expect(changed).toHaveLength(2);
    expect(changed[0].speaker).toBe("speaker_0");
    expect(changed[1].speaker).toBe("speaker_1");

    const exchange = buildSourceCues([
      word("I'm", 39.98, 40.04, "speaker_1"),
      word("running", 40.08, 40.26, "speaker_1"),
      word("late.", 40.3, 40.52, "speaker_1"),
      word("You", 40.78, 40.86, "speaker_2"),
      word("too.", 40.92, 41.1, "speaker_2"),
    ]);
    expect(exchange).toHaveLength(1);
    expect(exchange[0].text).toBe("- I'm running late.\n- You too.");
    expect(exchange[0].end - exchange[0].start).toBeGreaterThanOrEqual(1);
  });

  it("breaks at the sentence end instead of after but", () => {
    const cues = buildSourceCues([
      word("Oh,", 37.42, 37.54),
      word("sorry.", 37.8, 38.06),
      word("Last", 38.24, 38.42),
      word("night", 38.46, 38.58),
      word("was", 38.62, 38.74),
      word("fun,", 38.8, 38.96),
      word("but", 39.0, 39.06),
      word("I", 39.1, 39.12),
      word("don't", 39.14, 39.24),
      word("have", 39.26, 39.4),
      word("time", 39.46, 39.66),
      word("right", 39.7, 39.82),
      word("now.", 39.86, 39.94),
      word("I'm", 39.98, 40.04),
      word("running", 40.08, 40.26),
      word("late.", 40.3, 40.52),
    ]);
    expect(cues[0].text.replace(/\n/g, " ")).toContain("right now.");
    expect(cueEndsOnDanglingWord(cues[0].text)).toBe(false);
    expect(cues.some((cue) => cue.text.replace(/\n/g, " ").endsWith("but"))).toBe(false);
  });

  it("keeps negation in a translation and flags a dropped one", () => {
    expect(translationKeepsNegation("Please don't tell anyone.", "Por favor no le digas a nadie.", "es")).toBe(true);
    expect(translationKeepsNegation("Please don't tell anyone.", "Por favor dile a alguien.", "es")).toBe(false);
    expect(translationKeepsNegation("Please don't tell anyone.", "Tafadhali usimwambie yeyote.", "sw")).toBe(true);
    expect(translationKeepsNegation("You have no idea.", "ምን እንዳደረገ አታውቅም።", "am")).toBe(true);
    expect(wrapCueText("- I'm running late.\n- You too.")).toBe("- I'm running late.\n- You too.");
    const source: CaptionCue[] = [{ id: "c1", start: 0, end: 1.5, text: "I didn't want you to fix me." }];
    expect(
      negationIssues("es", source, [{ id: "c1", start: 0, end: 1.5, text: "Quería que me arreglaras." }])
    ).toEqual(["Cue c1 dropped a negation."]);
  });

  it("flags the nonsense transcription example without rewriting it", () => {
    const cues: CaptionCue[] = [
      { id: "c5", start: 54.38, end: 56.84, text: "We should know you have no idea what" },
    ];
    expect(suspectSourceCueIssues(cues)[0]).toContain("c5");
    expect(cues[0].text).toBe("We should know you have no idea what");
  });
});
