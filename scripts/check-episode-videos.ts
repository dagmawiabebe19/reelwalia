/**
 * Read-only: lists each episode's stored Bunny video ID and Bunny's exact answer.
 * Changes nothing.
 *   npx tsx scripts/check-episode-videos.ts                       # all series
 *   npx tsx scripts/check-episode-videos.ts --series "Midnight"   # title contains
 *   npx tsx scripts/check-episode-videos.ts --missing             # only problems
 */
import { resolve } from "node:path";
import dotenv from "dotenv";
import { getVideoRaw } from "../lib/bunny";
import { createAdminClient } from "../lib/supabase/admin";

dotenv.config({ path: resolve(process.cwd(), ".env.local") });

const args = process.argv.slice(2);
const seriesFilter = args.includes("--series") ? args[args.indexOf("--series") + 1]?.toLowerCase() : null;
const onlyMissing = args.includes("--missing");

async function main() {
  const admin = createAdminClient();
  const { data: episodes, error } = await admin
    .from("episodes")
    .select("id, episode_number, bunny_video_id, series:series_id(title, status)")
    .order("series_id")
    .order("episode_number");
  if (error) throw new Error(error.message);

  let ok = 0;
  let problems = 0;
  for (const episode of episodes ?? []) {
    const series = (Array.isArray(episode.series) ? episode.series[0] : episode.series) as
      | { title?: string; status?: string }
      | null;
    const title = series?.title ?? "?";
    if (seriesFilter && !title.toLowerCase().includes(seriesFilter)) continue;
    const label = `${title} #${episode.episode_number} (episode ${episode.id})`;
    if (!episode.bunny_video_id) {
      problems++;
      console.log(`${label}\n  bunny_video_id: (none)\n`);
      continue;
    }
    const { status, body } = await getVideoRaw(episode.bunny_video_id);
    let summary = body.slice(0, 300);
    if (status === 200) {
      try {
        const data = JSON.parse(body) as { status?: number; length?: number; width?: number; height?: number };
        summary = `status=${data.status} length=${data.length}s size=${data.width}x${data.height}`;
      } catch {
        // keep raw body
      }
    }
    const bad = status !== 200;
    if (bad) problems++;
    else ok++;
    if (bad || !onlyMissing) {
      console.log(`${label}\n  bunny_video_id: ${episode.bunny_video_id}\n  Bunny: HTTP ${status} ${summary}\n`);
    }
  }
  console.log(`${ok} found on Bunny, ${problems} missing or failing.`);
}

void main();
