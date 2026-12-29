import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { requireAdminApi } from "@/lib/admin";
import { syncEpisodeBunnyMetadata } from "@/lib/admin/sync-episode-bunny-metadata";
import {
  getPlaybackUrl,
  getThumbnailUrl,
  isVideoReady,
  waitForBunnyVideoSource,
} from "@/lib/bunny";
import { createAdminClient } from "@/lib/supabase/admin";
import { storeEpisodeDimensions } from "@/lib/video/episode-dimensions";
import { PAYWALL_FREE_EPISODE_COUNT } from "@/lib/access";
import { scheduleCaptionWork } from "@/lib/captions/auto/background";
import { startCaptionJobForEpisode, watchCaptionEncoding } from "@/lib/captions/auto/pipeline";

/** Leaves room to wait for Bunny to finish encoding before captions start. */
export const maxDuration = 300;

export async function POST(request: Request) {
  const auth = await requireAdminApi();
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const body = (await request.json()) as {
      seriesId?: string;
      videoId?: string;
      title?: string;
      episodeNumber?: number;
      subtitleUrl?: string;
    };

    const { seriesId, videoId, title, episodeNumber, subtitleUrl } = body;

    if (!seriesId || !videoId || !title?.trim() || !episodeNumber) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    const status = await waitForBunnyVideoSource(videoId);
    if (!isVideoReady(status.status) && status.status !== 1 && status.status !== 2 && status.status !== 3) {
      // Allow save after upload even if still transcoding — URL will work when ready
    }

    const admin = createAdminClient();

    const { data: series } = await admin
      .from("series")
      .select("free_episode_count, slug")
      .eq("id", seriesId)
      .single();

    if (!series) {
      return NextResponse.json({ error: "Series not found" }, { status: 404 });
    }

    // A retry after a dropped connection must not fail on the row it already saved.
    const { data: alreadySaved } = await admin
      .from("episodes")
      .select("*")
      .eq("series_id", seriesId)
      .eq("bunny_video_id", videoId)
      .maybeSingle();
    if (alreadySaved) {
      return NextResponse.json({ episode: alreadySaved, transcodeStatus: status.status });
    }

    const videoUrl = getPlaybackUrl(videoId);
    const thumbnailUrl = getThumbnailUrl(videoId);
    const isFree = episodeNumber <= PAYWALL_FREE_EPISODE_COUNT;

    const { data: episode, error } = await admin
      .from("episodes")
      .insert({
        series_id: seriesId,
        episode_number: episodeNumber,
        title: title.trim(),
        bunny_video_id: videoId,
        video_url: videoUrl,
        thumbnail_url: thumbnailUrl,
        subtitle_url: subtitleUrl ?? null,
        duration_seconds: status.length > 0 ? Math.round(status.length) : null,
        is_free: isFree,
        published_at: new Date().toISOString(),
      })
      .select()
      .single();

    if (error?.code === "23505") {
      return NextResponse.json(
        { error: `Episode ${episodeNumber} already exists in this series.` },
        { status: 409 }
      );
    }
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    await admin
      .from("series")
      .update({ total_episodes: episodeNumber })
      .eq("id", seriesId)
      .lt("total_episodes", episodeNumber);

    if (episode) {
      await storeEpisodeDimensions(admin, episode.id, status);
      await syncEpisodeBunnyMetadata(admin, [episode]);
      try {
        await startCaptionJobForEpisode(episode.id);
        scheduleCaptionWork(watchCaptionEncoding(episode.id));
      } catch (captionError) {
        console.error("caption start after finalize failed:", captionError);
      }
    }

    if (series?.slug) {
      revalidatePath("/");
      revalidatePath(`/series/${series.slug}`);
      revalidatePath(`/admin/series/${seriesId}`);
    }

    return NextResponse.json({ episode, transcodeStatus: status.status });
  } catch (err) {
    console.error("finalize error:", err);
    const message = err instanceof Error ? err.message : "Finalize failed";
    const status = message.includes("0 bytes") ? 400 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
