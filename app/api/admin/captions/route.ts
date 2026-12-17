import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin";
import { countCaptionAttention, countCaptionProgress, getCaptionStatusForEpisodes } from "@/lib/captions/auto/admin-data";
import { sweepCaptionJobs, estimateBulkCaptionCost, getBulkCaptionRun } from "@/lib/captions/auto/sweeper";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const auth = await requireAdminApi();
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  await sweepCaptionJobs();

  const url = new URL(request.url);
  const filter = url.searchParams.get("filter") ?? "all";
  const admin = createAdminClient();
  const { data: episodes } = await admin
    .from("episodes")
    .select("id, title, episode_number, duration_seconds, bunny_video_id, series_id, series:series_id(title)")
    .order("episode_number", { ascending: true });

  const statuses = await getCaptionStatusForEpisodes((episodes ?? []).map((episode) => episode.id));
  const rows = (episodes ?? [])
    .map((episode) => {
      const series = episode.series as { title?: string } | { title?: string }[] | null;
      const seriesTitle = Array.isArray(series) ? series[0]?.title : series?.title;
      return {
        id: episode.id,
        title: episode.title,
        episodeNumber: episode.episode_number,
        seriesId: episode.series_id,
        seriesTitle: seriesTitle ?? "",
        durationSeconds: episode.duration_seconds,
        status: statuses[episode.id],
      };
    })
    .filter((row) => {
      const status = row.status;
      if (!status) return false;
      const values = Object.values(status.languages);
      if (filter === "needs_review") {
        return status.jobStatus === "needs_review" || values.includes("needs_review");
      }
      if (filter === "failed") {
        return status.jobStatus === "failed" || values.includes("failed");
      }
      if (filter === "missing") {
        return status.jobError !== "No dialogue" && values.includes("missing");
      }
      return true;
    });

  return NextResponse.json({
    rows,
    attentionCount: await countCaptionAttention(),
    progress: await countCaptionProgress(),
    estimate: await estimateBulkCaptionCost(),
    bulk: await getBulkCaptionRun(),
  });
}
