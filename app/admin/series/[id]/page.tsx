import { notFound } from "next/navigation";
import { signThumbnailUrl } from "@/lib/video/stream-urls";
import { EpisodeManager } from "@/components/admin/EpisodeManager";
import { SeriesForm } from "@/components/admin/SeriesForm";
import { requireAdmin } from "@/lib/admin";
import { getEpisodeBunnyHealthFlags, isMissingVideoFlag } from "@/lib/admin/bunny-episode-health";
import { syncEpisodeBunnyMetadata } from "@/lib/admin/sync-episode-bunny-metadata";
import { getEpisodeCaptionsBySeries } from "@/lib/captions/server";
import { createAdminClient } from "@/lib/supabase/admin";

interface AdminSeriesEditPageProps {
  params: Promise<{ id: string }>;
}

export default async function AdminSeriesEditPage(props: AdminSeriesEditPageProps) {
  const params = await props.params;
  await requireAdmin();
  const admin = createAdminClient();

  const { data: series } = await admin
    .from("series")
    .select("*")
    .eq("id", params.id)
    .maybeSingle();

  if (!series) notFound();

  const { data: episodesRaw } = await admin
    .from("episodes")
    .select(
      "id, episode_number, title, bunny_video_id, video_url, thumbnail_url, duration_seconds, display_view_count"
    )
    .eq("series_id", params.id)
    .order("episode_number", { ascending: true });

  const episodesList = episodesRaw ?? [];
  if (episodesList.length > 0) {
    await syncEpisodeBunnyMetadata(admin, episodesList);
  }

  const { data: episodes } = await admin
    .from("episodes")
    .select(
      "id, episode_number, title, bunny_video_id, video_url, thumbnail_url, duration_seconds, display_view_count"
    )
    .eq("series_id", params.id)
    .order("episode_number", { ascending: true });

  const bunnyHealthFlags = await getEpisodeBunnyHealthFlags(episodes ?? []);

  const captionsByEpisode = await getEpisodeCaptionsBySeries(params.id);

  const nextEpisodeNumber =
    episodes && episodes.length > 0
      ? Math.max(...episodes.map((e) => e.episode_number)) + 1
      : 1;

  const missingVideos = (episodes ?? []).filter((ep) => isMissingVideoFlag(bunnyHealthFlags[ep.id]));

  return (
    <div className="space-y-10">
      {missingVideos.length > 0 && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200" role="alert">
          <p className="font-semibold">
            {missingVideos.length === (episodes ?? []).length
              ? `All ${missingVideos.length} episodes have no video on Bunny.`
              : `${missingVideos.length} of ${(episodes ?? []).length} episodes have no video on Bunny.`}
          </p>
          <p className="mt-1 text-amber-200/80">
            Viewers see “Unavailable” for these episodes, and the caption bulk run skips them. Episodes:{" "}
            {missingVideos.map((ep) => `#${ep.episode_number}`).join(", ")}.
          </p>
        </div>
      )}
      <SeriesForm initial={series} />

      <EpisodeManager
        seriesId={params.id}
        seriesTitle={series.title}
        seriesSlug={series.slug}
        episodes={(episodes ?? []).map((ep) => ({
          ...ep,
          thumbnail_url: signThumbnailUrl(ep.thumbnail_url),
        }))}
        nextEpisodeNumber={nextEpisodeNumber}
        bunnyHealthFlags={bunnyHealthFlags}
        captionsByEpisode={captionsByEpisode}
      />
    </div>
  );
}
