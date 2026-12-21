/**
 * Repair plan for caption tracks that failed translation checks.
 *
 * Default is a read-only dry run: it lists every failed track (episode, language, cue count,
 * missing/empty cue IDs, whether translated IDs match the source), re-checks the saved text with
 * the current rules, and prints the Anthropic cost to repair. It makes no AI or fal calls.
 *
 *   npx tsx --require ./scripts/server-only-shim.cjs scripts/repair-caption-tracks.ts
 *   npx tsx --require ./scripts/server-only-shim.cjs scripts/repair-caption-tracks.ts --json /tmp/plan.json
 *
 * With --apply (writes to the database; run only after approving the estimate):
 *   - tracks that pass with today's rules are published from their saved text ($0),
 *   - every other failed track has attempts reset to 0 and is set to pending, keeping its saved
 *     lines and issues so the pipeline retranslates only the listed cue IDs.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { captionReviewModel, captionTranslationModel } from "../lib/captions/auto/ai-budget";
import { mapFalLanguage } from "../lib/captions/auto/language";
import { plainEnglishTrackFailure } from "../lib/captions/auto/quality";
import { assessFailedTrack, estimateTrackRepairCostUsd } from "../lib/captions/auto/repair";
import { repairZeroLengthCues } from "../lib/captions/auto/cues";
import type { CaptionCue, CaptionGlossary, CaptionTrackRow } from "../lib/captions/auto/types";
import { createAdminClient } from "../lib/supabase/admin";

dotenv.config({ path: resolve(process.cwd(), ".env.local") });

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const jsonPath = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;

function idList(ids: string[], max = 8): string {
  if (!ids.length) return "-";
  return ids.length > max ? `${ids.slice(0, max).join(",")} (+${ids.length - max})` : ids.join(",");
}

async function main() {
  const admin = createAdminClient();
  const { data: trackRows, error } = await admin
    .from("caption_tracks")
    .select("id, episode_id, video_version, language, status, attempts, is_source, manually_edited, issues, cues")
    .in("status", ["failed", "needs_review"])
    .eq("is_source", false)
    .eq("manually_edited", false);
  if (error) throw new Error(error.message);
  const tracks = (trackRows ?? []) as Array<CaptionTrackRow & { id: string }>;
  const episodeIds = Array.from(new Set(tracks.map((t) => t.episode_id)));
  if (!episodeIds.length) {
    console.log("No failed caption tracks.");
    return;
  }

  const [{ data: episodes }, { data: jobs }] = await Promise.all([
    admin.from("episodes").select("id, episode_number, series_id").in("id", episodeIds),
    admin
      .from("caption_jobs")
      .select("id, episode_id, video_version, status, source_language, transcript")
      .in("episode_id", episodeIds),
  ]);
  const seriesIds = Array.from(new Set((episodes ?? []).map((e) => e.series_id)));
  const { data: series } = await admin.from("series").select("id, title, caption_glossary").in("id", seriesIds);

  const translationModel = captionTranslationModel();
  const reviewModel = captionReviewModel();
  const rows = [];
  for (const track of tracks) {
    const episode = episodes?.find((e) => e.id === track.episode_id);
    const show = series?.find((s) => s.id === episode?.series_id);
    const job = jobs?.find((j) => j.episode_id === track.episode_id && j.video_version === track.video_version);
    const sourceCues = repairZeroLengthCues(
      ((job?.transcript as { source_cues?: CaptionCue[] } | null)?.source_cues ?? []) as CaptionCue[]
    );
    const glossary = ((show?.caption_glossary as CaptionGlossary | null) ?? { terms: [] }) as CaptionGlossary;
    const assessment = assessFailedTrack({
      language: track.language,
      sourceLanguage: mapFalLanguage(job?.source_language ?? null),
      sourceCues,
      track,
      glossary,
    });
    const cost = estimateTrackRepairCostUsd({
      sendCues: assessment.sendIds.length,
      totalCues: assessment.totalCues,
      translationModel,
      reviewModel,
    });
    rows.push({
      trackId: track.id,
      jobId: job?.id ?? null,
      jobStatus: job?.status ?? null,
      series: show?.title ?? "?",
      episode: episode?.episode_number ?? 0,
      language: track.language,
      status: track.status,
      attempts: track.attempts,
      storedReason: plainEnglishTrackFailure((track.issues ?? []).map(String)),
      ...assessment,
      repairedCues: undefined,
      publishable: assessment.sendIds.length === 0,
      cost,
      cuesToPublish: assessment.sendIds.length === 0 ? assessment.repairedCues : null,
    });
  }
  rows.sort((a, b) => `${a.series}#${String(a.episode).padStart(3, "0")}${a.language}`.localeCompare(`${b.series}#${String(b.episode).padStart(3, "0")}${b.language}`));

  console.log(`Failed translated tracks: ${rows.length} across ${new Set(rows.map((r) => `${r.series}#${r.episode}`)).size} episodes\n`);
  for (const r of rows) {
    console.log(
      `${r.series} #${r.episode} ${r.language.toUpperCase()} [${r.status}, attempts ${r.attempts}] cues=${r.totalCues} missing=${idList(r.missingIds)} empty=${idList(r.emptyIds)} idsMatchSource=${r.idsMatchSource ? "yes" : "NO"}`
    );
    console.log(`    was shown as: ${r.storedReason ?? "(no blocking issue)"}`);
    if (r.publishable) {
      console.log(`    repair: publish saved text now, $0 (${r.suggestions.length} suggestions)`);
    } else {
      console.log(
        `    repair: send ${r.sendIds.length}/${r.totalCues} cues (${idList(r.sendIds)}) ≈ $${r.cost.expectedUsd.toFixed(3)} (worst $${r.cost.worstUsd.toFixed(3)})`
      );
      for (const issue of r.remainingBlocking.slice(0, 3)) console.log(`      still blocking: ${issue.slice(0, 150)}`);
    }
  }

  const free = rows.filter((r) => r.publishable);
  const paid = rows.filter((r) => !r.publishable);
  const expected = paid.reduce((sum, r) => sum + r.cost.expectedUsd, 0);
  const worst = paid.reduce((sum, r) => sum + r.cost.worstUsd, 0);
  const cues = paid.reduce((sum, r) => sum + r.sendIds.length, 0);
  console.log(
    `\nPublish from saved text ($0): ${free.length} tracks\nNeed the model: ${paid.length} tracks, ${cues} cues → expected $${expected.toFixed(2)}, worst case $${worst.toFixed(2)} (Anthropic only; no fal calls — transcripts are saved)`
  );

  if (jsonPath) {
    writeFileSync(jsonPath, JSON.stringify(rows.map((r) => ({ ...r, cuesToPublish: undefined })), null, 2));
    console.log(`Plan written to ${jsonPath}`);
  }

  if (!apply) {
    console.log("\nDry run only. Nothing was changed. Re-run with --apply after approving the estimate.");
    return;
  }

  const now = new Date().toISOString();
  for (const r of free) {
    await admin
      .from("caption_tracks")
      .update({ status: "published", cues: r.cuesToPublish, issues: r.suggestions, attempts: 0, updated_at: now })
      .eq("id", r.trackId);
  }
  for (const r of paid) {
    await admin.from("caption_tracks").update({ status: "pending", attempts: 0, updated_at: now }).eq("id", r.trackId);
  }
  const jobIds = Array.from(new Set(rows.map((r) => r.jobId).filter((id): id is string => Boolean(id))));
  if (jobIds.length) {
    await admin
      .from("caption_jobs")
      .update({ status: "translating", updated_at: now })
      .in("id", jobIds)
      .in("status", ["needs_review", "failed", "translating"]);
  }
  console.log(`Applied: published ${free.length}, queued ${paid.length} for gap-only retranslation.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
