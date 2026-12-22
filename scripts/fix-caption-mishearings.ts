/**
 * Adds a confirmed name to a series caption glossary with its known mishearings, corrects those
 * mishearings in every episode's source captions, and retranslates only the affected cues.
 *
 * Dry run (read-only, no AI calls):
 *   npx tsx --require ./scripts/server-only-shim.cjs scripts/fix-caption-mishearings.ts
 * Apply (writes the glossary and captions; Anthropic calls count against the daily budget):
 *   npx tsx --require ./scripts/server-only-shim.cjs scripts/fix-caption-mishearings.ts --apply
 *
 * Manually edited tracks are listed and never overwritten. No fal calls.
 */
import { resolve } from "node:path";
import dotenv from "dotenv";
import { captionReviewModel, captionTranslationModel } from "../lib/captions/auto/ai-budget";
import { rekeyTranslatedCuesByTiming } from "../lib/captions/auto/batches";
import { baseCueId } from "../lib/captions/auto/cues";
import { glossaryKeyterms, loadSeriesCaptionContext, parseGlossary } from "../lib/captions/auto/context";
import { correctCueNames, knownCaptionNames } from "../lib/captions/auto/names";
import { parseTranslationPayload } from "../lib/captions/auto/quality";
import { estimateTrackRepairCostUsd, replaceTrackCueText } from "../lib/captions/auto/repair";
import { translateCaptionCues } from "../lib/captions/auto/translate";
import type {
  AutoCaptionLanguage,
  CaptionCue,
  CaptionGlossary,
  CaptionTranscript,
  CaptionTrackRow,
  GlossaryTerm,
} from "../lib/captions/auto/types";
import { createAdminClient } from "../lib/supabase/admin";

dotenv.config({ path: resolve(process.cwd(), ".env.local") });

const SERIES_TITLE = "The Age of Princes";
const TARGETS: AutoCaptionLanguage[] = ["es", "am", "sw"];
const MAX_USD = 0.5;
const NEW_TERMS: GlossaryTerm[] = [
  {
    term: "Kassa",
    spellings: { am: "ካሳ", es: "Kassa", sw: "Kassa" },
    mishearings: ["Kasi", "Kasa", "Kassi"],
    source: "confirmed",
  },
  {
    term: "Kassa Hailu",
    spellings: { am: "ካሳ ኃይሉ", es: "Kassa Hailu", sw: "Kassa Hailu" },
    source: "confirmed",
  },
];

const apply = process.argv.includes("--apply");

function withTerms(glossary: CaptionGlossary): CaptionGlossary {
  const byKey = new Map(glossary.terms.map((term) => [term.term.trim().toLowerCase(), term]));
  for (const term of NEW_TERMS) {
    const existing = byKey.get(term.term.toLowerCase());
    byKey.set(term.term.toLowerCase(), {
      ...existing,
      ...term,
      spellings: { ...existing?.spellings, ...term.spellings },
    });
  }
  return { ...glossary, terms: Array.from(byKey.values()) };
}

function replaceMishearings(text: string, mishearings: string[], name: string): string {
  const pattern = new RegExp(`\\b(${mishearings.join("|")})\\b`, "gi");
  return text.replace(pattern, name);
}

async function main() {
  const admin = createAdminClient();
  const { data: series, error } = await admin
    .from("series")
    .select("id, title, caption_glossary")
    .eq("title", SERIES_TITLE)
    .maybeSingle();
  if (error || !series) throw new Error(`Series not found: ${SERIES_TITLE}`);

  const rawGlossary = (series.caption_glossary ?? {}) as Record<string, unknown>;
  const nextGlossary = withTerms(parseGlossary(rawGlossary));
  const mishearings = NEW_TERMS.flatMap((term) => term.mishearings ?? []);
  console.log("Glossary terms after update:", JSON.stringify(nextGlossary.terms));
  console.log(
    "Scribe keyterms for future uploads include:",
    glossaryKeyterms(nextGlossary, []).filter((term) => /kassa|ካሳ/i.test(term)).join(", ")
  );

  const context = await loadSeriesCaptionContext(series.id);
  const known = knownCaptionNames({
    glossary: nextGlossary,
    cast: nextGlossary.cast,
    characterNames: context.characterNames,
  });

  const { data: episodes } = await admin
    .from("episodes")
    .select("id, episode_number, bunny_video_id")
    .eq("series_id", series.id)
    .order("episode_number");

  type Plan = {
    episodeNumber: number;
    episodeId: string;
    jobId: string;
    transcript: CaptionTranscript;
    sourceTrack: CaptionTrackRow;
    sourceCues: CaptionCue[];
    correctedSource: CaptionCue[];
    cueIds: string[];
    targets: CaptionTrackRow[];
    manual: CaptionTrackRow[];
  };
  const plans: Plan[] = [];

  for (const episode of episodes ?? []) {
    const { data: job } = await admin
      .from("caption_jobs")
      .select("id, transcript")
      .eq("episode_id", episode.id)
      .eq("video_version", episode.bunny_video_id)
      .maybeSingle();
    const { data: tracks } = await admin
      .from("caption_tracks")
      .select("*")
      .eq("episode_id", episode.id)
      .eq("video_version", episode.bunny_video_id);
    const transcript = (job?.transcript ?? null) as CaptionTranscript | null;
    const rows = (tracks ?? []) as CaptionTrackRow[];
    const sourceTrack = rows.find((track) => track.is_source);
    if (!job || !transcript || !sourceTrack) continue;

    const sourceCues = (transcript.source_cues?.length ? transcript.source_cues : sourceTrack.cues) as CaptionCue[];
    const corrected = correctCueNames({
      cues: sourceCues,
      language: "en",
      known,
      fixMishearings: true,
    });
    const misheard = corrected.corrections.filter((fix) =>
      mishearings.some((word) => word.toLowerCase() === fix.from.toLowerCase())
    );
    const cueIds = Array.from(new Set(misheard.map((fix) => fix.cueId)));
    if (!cueIds.length) continue;

    const correctedSource = sourceCues.map((cue) =>
      cueIds.includes(cue.id) ? corrected.cues.find((item) => item.id === cue.id) ?? cue : cue
    );
    const targets = rows.filter((track) => !track.is_source && TARGETS.includes(track.language));
    plans.push({
      episodeNumber: episode.episode_number,
      episodeId: episode.id,
      jobId: job.id,
      transcript,
      sourceTrack,
      sourceCues,
      correctedSource,
      cueIds,
      targets: targets.filter((track) => !track.manually_edited),
      manual: targets.filter((track) => track.manually_edited),
    });
  }

  const translationModel = captionTranslationModel();
  const reviewModel = captionReviewModel();
  let estimate = 0;
  for (const plan of plans) {
    for (const track of plan.targets) {
      estimate += estimateTrackRepairCostUsd({
        sendCues: plan.cueIds.length,
        totalCues: plan.sourceCues.length,
        translationModel,
        reviewModel,
      }).worstUsd;
    }
    console.log(
      `Episode ${plan.episodeNumber}: cues ${plan.cueIds.join(", ")}; retranslate ${plan.targets
        .map((t) => t.language)
        .join(", ")}${plan.manual.length ? `; manually edited, NOT changed: ${plan.manual.map((t) => t.language).join(", ")}` : ""}`
    );
  }
  console.log(`Anthropic estimate (worst case, includes a review pass that is not run): $${estimate.toFixed(4)}`);

  if (!apply) {
    console.log("Dry run only. Re-run with --apply to write the glossary and fix these cues.");
    return;
  }
  if (estimate > MAX_USD) {
    console.log(`Estimate is above $${MAX_USD.toFixed(2)}; stopping without changes.`);
    return;
  }

  const { error: glossaryError } = await admin
    .from("series")
    .update({ caption_glossary: { ...rawGlossary, terms: nextGlossary.terms } })
    .eq("id", series.id);
  if (glossaryError) throw new Error(glossaryError.message);
  const safeGlossary = { ...context.glossary, terms: nextGlossary.terms };

  for (const plan of plans) {
    const before: Record<string, Record<string, string>> = {};
    const after: Record<string, Record<string, string>> = {};
    const textFor = (cues: CaptionCue[], id: string) =>
      cues.filter((cue) => baseCueId(cue.id) === id).map((cue) => cue.text.replace(/\n/g, " ")).join(" / ");
    for (const id of plan.cueIds) {
      before[id] = { en: textFor(plan.sourceTrack.cues, id) };
      after[id] = {};
    }

    const sourceTrackCues = plan.sourceTrack.cues.map((cue) =>
      plan.cueIds.includes(baseCueId(cue.id))
        ? { ...cue, text: replaceMishearings(cue.text, mishearings, NEW_TERMS[0].term) }
        : cue
    );
    const transcript: CaptionTranscript = {
      ...plan.transcript,
      text: replaceMishearings(plan.transcript.text ?? "", mishearings, NEW_TERMS[0].term),
      words: (plan.transcript.words ?? []).map((word) => ({
        ...word,
        text: replaceMishearings(word.text, mishearings, NEW_TERMS[0].term),
      })),
      source_cues: plan.correctedSource,
    };
    await admin.from("caption_tracks").update({ cues: sourceTrackCues }).eq("id", plan.sourceTrack.id);
    await admin.from("caption_jobs").update({ transcript }).eq("id", plan.jobId);
    for (const id of plan.cueIds) after[id].en = textFor(sourceTrackCues, id);

    for (const track of plan.targets) {
      const existing = rekeyTranslatedCuesByTiming(plan.correctedSource, track.cues);
      for (const id of plan.cueIds) {
        before[id][track.language] = textFor(track.cues, id);
        delete existing[id];
      }
      const raw = await translateCaptionCues({
        target: track.language,
        sourceLanguage: "en",
        sourceCues: plan.correctedSource,
        transcriptText: transcript.text ?? "",
        synopsis: context.synopsis,
        glossary: safeGlossary,
        characterNames: context.characterNames,
        characters: context.characters,
        cast: safeGlossary.cast,
        address: transcript.ai_cache?.cue_address?.address ?? {},
        existing,
        jobId: plan.jobId,
        episodeId: plan.episodeId,
      });
      const parsed = parseTranslationPayload(raw, plan.correctedSource);
      const fixed = correctCueNames({
        cues: parsed.cues.filter((cue) => plan.cueIds.includes(cue.id)),
        language: track.language,
        known,
      }).cues;
      const replacements = Object.fromEntries(
        fixed.filter((cue) => cue.text.trim()).map((cue) => [cue.id, cue.text])
      );
      if (Object.keys(replacements).length !== plan.cueIds.length) {
        console.log(`Episode ${plan.episodeNumber} ${track.language}: model left a cue empty; track not changed.`);
        continue;
      }
      const cues = replaceTrackCueText({
        trackCues: track.cues,
        sourceCues: plan.correctedSource,
        replacements,
      });
      const issues = (track.issues ?? []).filter(
        (issue) => !new RegExp(`\\b(${mishearings.join("|")})\\b`, "i").test(String(issue))
      );
      await admin.from("caption_tracks").update({ cues, issues }).eq("id", track.id);
      for (const id of plan.cueIds) after[id][track.language] = textFor(cues, id);
    }

    for (const id of plan.cueIds) {
      console.log(`\nEpisode ${plan.episodeNumber}, cue ${id}`);
      for (const lang of ["en", ...TARGETS]) {
        console.log(`  ${lang.toUpperCase()}: ${before[id][lang] ?? "-"}  →  ${after[id][lang] ?? "(unchanged)"}`);
      }
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
