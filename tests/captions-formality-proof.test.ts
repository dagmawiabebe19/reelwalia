import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

const live =
  process.env.LIVE_AI === "1" &&
  (process.env.LIVE_CAPTION_FORMALITY === "1" ||
    (!process.env.LIVE_CAPTION_PROOF && !process.env.LIVE_CAPTION_FILL));
const outDir = "/tmp/reelwalia-caption-quality";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("Formality proof must not touch the database");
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

describe.skipIf(!live)("amharic formality proof", () => {
  it("retranslates both saved episodes without fal", { timeout: 900000 }, async () => {
    console.info(
      "[LIVE_AI=1] Estimated live API cost for captions-formality-proof (2 saved episodes x 2 languages): ~$0.08 USD (Anthropic Haiku + Sonnet)"
    );
    loadEnv();
    if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is missing from .env.local");

    const { createClient } = await import("@supabase/supabase-js");
    const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { persistSession: false },
    });
    const { buildSourceCues } = await import("@/lib/captions/auto/cues");
    const { inferCastNotes } = await import("@/lib/captions/auto/cast");
    const {
      assignCueAddress,
      applyCueAddress,
      translateCaptionCues,
      reviewCaptionTranslation,
      formatTranslatedCues,
    } = await import("@/lib/captions/auto/translate");
    const { parseTranslationPayload, formalityIssues, blockingCaptionIssues } = await import(
      "@/lib/captions/auto/quality"
    );

    const episodes = [
      {
        key: "algorithm-8",
        episodeId: "e5750957-e851-4fc4-8dd9-b1aa7e6ec96d",
        label: "The Algorithm Matched Me With My Ex episode 8",
      },
      {
        key: "flying-1",
        episodeId: "cadc8758-5045-4cd3-ba2a-c233d0fd12e6",
        label: "Flying With My Boss episode 1",
      },
    ];

    for (const episode of episodes) {
      const { data: row } = await admin
        .from("episodes")
        .select("series_id")
        .eq("id", episode.episodeId)
        .maybeSingle();
      const { data: series } = await admin
        .from("series")
        .select("description")
        .eq("id", row?.series_id ?? "")
        .maybeSingle();
      const { data: characters } = await admin
        .from("characters")
        .select("name, role, short_bio")
        .eq("series_id", row?.series_id ?? "");
      const transcript = JSON.parse(
        fs.readFileSync(path.join(outDir, `${episode.key}-transcript.json`), "utf8")
      ) as { text: string; words: Array<{ text: string; start: number; end: number; type: string; speaker_id?: string | null }> };
      const previous = JSON.parse(fs.readFileSync(path.join(outDir, `${episode.key}-after.json`), "utf8")) as {
        es: { cues: Array<{ id: string; text: string }> };
      };

      const cast = await inferCastNotes({
        synopsis: series?.description ?? "",
        characters: (characters ?? []).map((item) => ({
          name: item.name,
          role: item.role,
          bio: item.short_bio,
        })),
        transcripts: [transcript.text],
        existing: [],
      });
      const sourceCues = buildSourceCues(transcript.words);
      const address = await assignCueAddress({
        cues: sourceCues,
        transcriptText: transcript.text,
        synopsis: series?.description ?? "",
        cast,
      });
      const addressed = applyCueAddress(sourceCues, address);

      const translated: Record<string, Array<{ id: string; text: string; start: number; end: number }>> = {};
      const issues: Record<string, string[]> = {};
      for (const language of ["am", "es"] as const) {
        const raw = await translateCaptionCues({
          target: language,
          sourceLanguage: "en",
          sourceCues: addressed,
          transcriptText: transcript.text,
          synopsis: series?.description ?? "",
          glossary: { terms: [], cast },
          characterNames: cast.map((note) => note.name),
          characters: cast.map((note) => ({ name: note.name, gender: note.gender })),
          cast,
          address,
        });
        const parsed = parseTranslationPayload(raw, addressed);
        let cues = formatTranslatedCues(applyCueAddress(parsed.cues, address));
        const reviewed = await reviewCaptionTranslation({
          target: language,
          sourceLanguage: "en",
          sourceCues: addressed,
          translatedCues: cues,
          transcriptText: transcript.text,
          characters: cast.map((note) => ({ name: note.name, gender: note.gender })),
          cast,
          address,
        });
        cues = formatTranslatedCues(
          applyCueAddress(
            cues.map((cue) => ({
              ...cue,
              text: typeof reviewed.cues[cue.id] === "string" ? reviewed.cues[cue.id] : cue.text,
            })),
            address
          )
        );
        translated[language] = cues.map((cue) => ({
          id: cue.id,
          text: cue.text,
          start: cue.start,
          end: cue.end,
        }));
        issues[language] = [
          ...reviewed.issues,
          ...formalityIssues({ language, cues, cast }),
        ];
      }

      const spanishChanged = translated.es
        .map((cue) => {
          const before = previous.es.cues.find((item) => item.id === cue.id)?.text ?? "";
          return before.replace(/\s+/g, " ") === cue.text.replace(/\s+/g, " ")
            ? null
            : { id: cue.id, before, after: cue.text };
        })
        .filter(Boolean);

      const report = {
        label: episode.label,
        cast,
        amharic: addressed.map((cue) => ({
          id: cue.id,
          english: cue.text,
          amharic: translated.am.find((item) => item.id === cue.id)?.text ?? "",
          speaker: cue.speakerName,
          listener: cue.listener,
          confidence: cue.addressConfidence,
        })),
        spanishChanged,
        issues,
        blocking: {
          am: blockingCaptionIssues(issues.am),
          es: blockingCaptionIssues(issues.es),
        },
      };
      fs.writeFileSync(path.join(outDir, `${episode.key}-formality.json`), JSON.stringify(report, null, 2));
      console.log(JSON.stringify({ saved: episode.key, cast, spanishChanged: spanishChanged.length }));
    }

    expect(fs.existsSync(path.join(outDir, "algorithm-8-formality.json"))).toBe(true);
  });
});
