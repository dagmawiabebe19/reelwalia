import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { CaptionCue } from "@/lib/captions/auto/types";

const live =
  process.env.LIVE_AI === "1" &&
  (process.env.LIVE_CAPTION_FILL === "1" ||
    (!process.env.LIVE_CAPTION_PROOF && !process.env.LIVE_CAPTION_FORMALITY));
const outDir = "/tmp/reelwalia-caption-quality";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("Fill proof must not touch the database");
  },
}));

function loadEnv() {
  const env = Object.fromEntries(
    fs
      .readFileSync(".env.local", "utf8")
      .split("\n")
      .filter((line) => line && !line.startsWith("#") && line.includes("="))
      .map((line) => {
        const index = line.indexOf("=");
        return [line.slice(0, index), line.slice(index + 1).replace(/^"|"$/g, "")];
      })
  );
  for (const [key, value] of Object.entries(env)) {
    if (!process.env[key]) process.env[key] = value;
  }
}

function syntheticCues(): CaptionCue[] {
  return Array.from({ length: 150 }, (_, index) => {
    const line =
      index === 7
        ? "Anya, we have to talk about the last fight."
        : `Scene line ${index + 1} keeps the secret and asks who should stay.`;
    return {
      id: `c${index + 1}`,
      start: index * 2,
      end: index * 2 + 1.6,
      text: line,
      speaker: index % 2 === 0 ? "speaker_0" : "speaker_1",
    };
  });
}

describe.skipIf(!live)("long caption fill proof", () => {
  it("fills every cue of a synthetic 150-cue transcript in all languages", { timeout: 900000 }, async () => {
    console.info(
      "[LIVE_AI=1] Estimated live API cost for captions-fill-proof (150 cues x 3 languages): ~$0.25 USD (Anthropic claude-sonnet-5 translation batches)"
    );
    loadEnv();
    if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is missing from .env.local");

    const { translateCaptionCues, formatTranslatedCues } = await import("@/lib/captions/auto/translate");
    const { parseTranslationPayload } = await import("@/lib/captions/auto/quality");
    const { correctCueNames, knownCaptionNames } = await import("@/lib/captions/auto/names");
    const { trackCuesAreComplete } = await import("@/lib/captions/auto/batches");

    const sourceCues = syntheticCues();
    const transcriptText = sourceCues.map((cue) => cue.text).join(" ");
    const glossary = {
      terms: [{ term: "Aanya", spellings: { am: "አንያ" } }],
      cast: [{ name: "Aanya", gender: "woman" as const, relationships: "Kabir's ex", source: "confirmed" as const }],
    };
    const known = knownCaptionNames({ glossary, cast: glossary.cast, characterNames: ["Aanya", "Kabir"] });
    const english = correctCueNames({ cues: sourceCues, language: "en", known });
    const report: Record<string, unknown> = {
      episode: "synthetic 150-cue transcript",
      label: "synthetic",
      cueCount: sourceCues.length,
      en: {
        complete: trackCuesAreComplete(sourceCues, english.cues),
        empty: english.cues.filter((cue) => !cue.text.trim()).map((cue) => cue.id),
        corrections: english.corrections,
      },
    };

    for (const language of ["es", "am", "sw"] as const) {
      const raw = await translateCaptionCues({
        target: language,
        sourceLanguage: "en",
        sourceCues: english.cues,
        transcriptText,
        synopsis: "A synthetic drama used only to prove every caption cue is filled.",
        glossary,
        characterNames: ["Aanya", "Kabir"],
        cast: glossary.cast,
      });
      const parsed = parseTranslationPayload(raw, english.cues);
      const cues = formatTranslatedCues(parsed.cues);
      const named = correctCueNames({ cues, language, known });
      report[language] = {
        complete: trackCuesAreComplete(english.cues, named.cues),
        cueCount: named.cues.length,
        empty: named.cues.filter((cue) => !cue.text.trim()).map((cue) => cue.id),
        missing: parsed.issues,
        corrections: named.corrections,
        sample: named.cues.find((cue) => cue.id === "c8")?.text ?? "",
      };
      expect(parsed.issues).toEqual([]);
      expect(named.cues).toHaveLength(150);
      expect(named.cues.every((cue) => cue.text.trim())).toBe(true);
    }

    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, "synthetic-150-fill.json"), JSON.stringify(report, null, 2));
    expect(english.cues.every((cue) => cue.text.trim())).toBe(true);
    expect(english.cues.find((cue) => cue.id === "c8")?.text).toContain("Aanya");
  });
});
