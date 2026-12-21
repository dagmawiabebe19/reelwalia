/**
 * One-time backfill of episodes.video_width / video_height / aspect_ratio from Bunny.
 * Requires migration 040. Dry run by default:
 *   npx tsx --require ./scripts/server-only-shim.cjs scripts/backfill-episode-dimensions.ts           # report only
 *   npx tsx --require ./scripts/server-only-shim.cjs scripts/backfill-episode-dimensions.ts --write   # store the values
 */
import { resolve } from "node:path";
import dotenv from "dotenv";
import { getVideoStatus } from "../lib/bunny";
import { createAdminClient } from "../lib/supabase/admin";
import { isPlaceholderBunnyId } from "../lib/video/missing-video";

dotenv.config({ path: resolve(process.cwd(), ".env.local") });

const WRITE = process.argv.includes("--write");

function shape(width: number, height: number): string {
  const ratio = width / height;
  if (ratio > 1.05) return "horizontal";
  if (ratio < 0.95) return "vertical";
  return "square";
}

async function main() {
  const admin = createAdminClient();
  const { data: episodes, error } = await admin
    .from("episodes")
    .select("id, episode_number, bunny_video_id, video_width, video_height, series:series_id(title)")
    .order("series_id")
    .order("episode_number");
  if (error) {
    console.error("Could not read episodes. Has migration 040 been applied?", error.message);
    process.exit(1);
  }

  let stored = 0;
  let skipped = 0;
  let failed = 0;
  for (const episode of episodes ?? []) {
    const series = Array.isArray(episode.series) ? episode.series[0] : episode.series;
    const label = `${(series as { title?: string } | null)?.title ?? "?"} #${episode.episode_number}`;
    if (episode.video_width && episode.video_height) {
      skipped++;
      continue;
    }
    if (!episode.bunny_video_id || isPlaceholderBunnyId(episode.bunny_video_id)) {
      console.log(`  ${label}: skipped (no video on Bunny)`);
      skipped++;
      continue;
    }
    try {
      const status = await getVideoStatus(episode.bunny_video_id);
      if (!(status.width > 0 && status.height > 0)) {
        console.log(`  ${label}: Bunny has no size yet`);
        failed++;
        continue;
      }
      console.log(`  ${label}: ${status.width}x${status.height} (${shape(status.width, status.height)})`);
      if (WRITE) {
        const { error: updateError } = await admin
          .from("episodes")
          .update({
            video_width: status.width,
            video_height: status.height,
            aspect_ratio: Math.round((status.width / status.height) * 10000) / 10000,
          })
          .eq("id", episode.id);
        if (updateError) throw new Error(updateError.message);
      }
      stored++;
    } catch (err) {
      console.log(`  ${label}: failed (${err instanceof Error ? err.message : "unknown"})`);
      failed++;
    }
  }

  console.log(
    `\n${WRITE ? "Stored" : "Would store"} ${stored}, already set or no video ${skipped}, failed ${failed}.` +
      (WRITE ? "" : "\nRe-run with --write to save.")
  );
}

void main();
