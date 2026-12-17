import { describe, expect, it } from "vitest";
import {
  batchCuesBySentence,
  cueRecord,
  mergeCueRecords,
  missingCueIds,
  trackCuesAreComplete,
} from "@/lib/captions/auto/batches";
import { parseTranslationPayload } from "@/lib/captions/auto/quality";
import type { CaptionCue } from "@/lib/captions/auto/types";

function cue(id: string, text: string, start: number): CaptionCue {
  return { id, start, end: start + 1.4, text, speaker: "speaker_0" };
}

describe("cut-off caption translations", () => {
  it("batches complete sentences and retries only missing cue IDs", () => {
    const cues = [
      cue("c1", "Anya, we have to talk.", 0),
      cue("c2", "about the last fight.", 1.5),
      cue("c3", "I know.", 3),
      cue("c4", "I know now.", 4.5),
    ];
    const batches = batchCuesBySentence(cues, 2);
    expect(batches.map((batch) => batch.map((item) => item.id))).toEqual([["c1", "c2"], ["c3", "c4"]]);

    const first = cueRecord({ cues: { c1: "Aanya, tenemos que hablar.", c2: "de la última pelea." } });
    const merged = mergeCueRecords(first, {});
    expect(missingCueIds(cues, merged)).toEqual(["c3", "c4"]);

    const retried = mergeCueRecords(merged, cueRecord({ cues: { c3: "Lo sé.", c4: "Ahora lo sé." } }));
    expect(missingCueIds(cues, retried)).toEqual([]);
    expect(retried.c1).toBe("Aanya, tenemos que hablar.");
    expect(trackCuesAreComplete(cues, cues.map((item) => ({ ...item, text: retried[item.id] })))).toBe(true);
  });

  it("treats an empty cue as missing and refuses a partial track", () => {
    const source = [cue("c1", "I know.", 0), cue("c2", "Why?", 2)];
    const parsed = parseTranslationPayload({ cues: { c1: "Lo sé.", c2: "   " } }, source);
    expect(parsed.issues).toContain("Cue c2 is missing from the model output.");
    expect(trackCuesAreComplete(source, parsed.cues)).toBe(false);
    expect(
      trackCuesAreComplete(source, [
        { ...source[0], text: "Lo sé." },
        { ...source[1], text: "¿Por qué?" },
      ])
    ).toBe(true);
  });
});
