import "server-only";

import { canWatchEpisode, isEpisodeFree, resolveViewerFreeEpisodeCount } from "@/lib/access";
import { getSignedCaptionTracksForEpisode } from "@/lib/captions/server";
import { listActiveCharactersForSeries } from "@/lib/chat/server";
import { getEpisodeDisplayViewCount } from "@/lib/episode-view-count";
import { getViewerAccess } from "@/lib/payments/access";
import { resolvePaywallAb } from "@/lib/paywall-ab-server";
import type { NewWatchData, PlayerEpisode } from "@/lib/player/types";
import { normalizeSeriesOrientation } from "@/lib/series-orientation";
import { hasSeriesPass } from "@/lib/payments/season-pass";
import { sessionUnlocksSeries, verifyCheckoutSession } from "@/lib/stripe/server";
import { createClient } from "@/lib/supabase/server";
import { loadEpisodeDimensions } from "@/lib/video/episode-dimensions";
import { loadSignedStreamUrls, signThumbnailUrl } from "@/lib/video/stream-urls";
import { resolveInitialProgress } from "@/lib/watch-progress";

/**
 * Watch-page data for the new player. Access rules are identical to the
 * classic page (free count, subscription, guest checkout session); queries
 * run in parallel and captions are only signed for the opening episode —
 * the rest load lazily from /api/episodes/[id]/caption-tracks.
 */
export async function getNewWatchData(
  episodeId: string,
  searchParams: { subscribed?: string; session_id?: string; autoplay?: string }
): Promise<NewWatchData | null> {
  const supabase = createClient();

  const [{ data: episode }, { data: auth }] = await Promise.all([
    supabase
      .from("episodes")
      .select("id, episode_number, series_id")
      .eq("id", episodeId)
      .maybeSingle(),
    supabase.auth.getUser(),
  ]);
  if (!episode) return null;
  const user = auth.user;

  const [
    { data: series },
    { data: allEpisodes },
    access,
    { data: otherSeries },
    characters,
    burnedInCaptions,
    inWatchlist,
  ] = await Promise.all([
    supabase
      .from("series")
      .select("id, title, slug, description, genre, status, poster_url, banner_url, orientation")
      .eq("id", episode.series_id)
      .maybeSingle(),
    supabase
      .from("episodes")
      .select("id, episode_number, title, description, thumbnail_url, display_view_count, view_count, duration_seconds")
      .eq("series_id", episode.series_id)
      .order("episode_number", { ascending: true }),
    Promise.all([
      getViewerAccess(user?.id ?? null),
      hasSeriesPass(user?.id, episode.series_id),
    ]).then(([viewer, pass]) => ({ active: viewer.active || pass })),
    supabase
      .from("series")
      .select("id, title, slug, tagline, poster_url, genre")
      .eq("status", "published")
      .neq("id", episode.series_id)
      .order("created_at", { ascending: false })
      .limit(10),
    listActiveCharactersForSeries(supabase, episode.series_id),
    (async () => {
      try {
        const { data } = await supabase
          .from("series")
          .select("has_burned_in_captions")
          .eq("id", episode.series_id)
          .maybeSingle();
        return Boolean((data as { has_burned_in_captions?: boolean } | null)?.has_burned_in_captions);
      } catch {
        return false;
      }
    })(),
    (async () => {
      if (!user) return false;
      const { data } = await supabase
        .from("watchlist")
        .select("id")
        .eq("user_id", user.id)
        .eq("series_id", episode.series_id)
        .maybeSingle();
      return Boolean(data);
    })(),
    resolvePaywallAb({ userId: user?.id ?? null }),
  ]);

  if (!series || series.status !== "published") return null;
  const episodes = allEpisodes ?? [];

  const freeCount = resolveViewerFreeEpisodeCount();
  const isFreeEpisode = isEpisodeFree(episode.episode_number, freeCount);
  let guestSessionUnlock = false;
  if (!isFreeEpisode && searchParams.session_id) {
    const verified = await verifyCheckoutSession(searchParams.session_id);
    guestSessionUnlock = sessionUnlocksSeries(verified, episode.series_id);
  }
  const isSubscribed = access.active || guestSessionUnlock;
  const unlocked = isFreeEpisode || isSubscribed;

  const playableIds = episodes
    .filter((ep) => canWatchEpisode(ep.episode_number, freeCount, isSubscribed))
    .map((ep) => ep.id);
  if (unlocked && !playableIds.includes(episode.id)) playableIds.push(episode.id);

  const [signedUrls, dimensions, initialCaptionTracks, history] = await Promise.all([
    loadSignedStreamUrls(playableIds),
    loadEpisodeDimensions(episodes.map((ep) => ep.id)),
    unlocked ? getSignedCaptionTracksForEpisode(episodeId) : Promise.resolve([]),
    (async () => {
      if (!user || !episodes.length) return [];
      const { data } = await supabase
        .from("watch_history")
        .select("episode_id, progress_seconds, completed")
        .eq("user_id", user.id)
        .in(
          "episode_id",
          episodes.map((ep) => ep.id)
        );
      return (data ?? []) as Array<{ episode_id: string; progress_seconds: number | null; completed: boolean | null }>;
    })(),
  ]);

  const historyById = new Map(history.map((row) => [row.episode_id, row]));
  const isBinge = searchParams.autoplay === "true";

  const playerEpisodes: PlayerEpisode[] = episodes.map((ep) => {
    const canWatch = canWatchEpisode(ep.episode_number, freeCount, isSubscribed) || (ep.id === episode.id && unlocked);
    const dims = dimensions.get(ep.id);
    const row = historyById.get(ep.id);
    return {
      id: ep.id,
      number: ep.episode_number,
      title: ep.title,
      description: ep.description,
      thumbnailUrl: signThumbnailUrl(ep.thumbnail_url),
      locked: !canWatch,
      videoUrl: canWatch ? signedUrls.get(ep.id) ?? null : null,
      durationSeconds: ep.duration_seconds ?? null,
      width: dims?.width ?? null,
      height: dims?.height ?? null,
      progressSeconds: row?.progress_seconds ?? 0,
      completed: Boolean(row?.completed),
      viewCount: getEpisodeDisplayViewCount(ep),
      unavailable: canWatch && !signedUrls.get(ep.id),
    };
  });

  return {
    series: {
      id: series.id,
      title: series.title,
      slug: series.slug,
      description: series.description ?? null,
      genre: series.genre ?? [],
      posterUrl: series.poster_url ?? series.banner_url ?? null,
      orientation: normalizeSeriesOrientation(series.orientation),
      totalViews: episodes.reduce((sum, ep) => sum + (getEpisodeDisplayViewCount(ep) ?? 0), 0),
    },
    episodes: playerEpisodes,
    initialEpisodeId: episode.id,
    initialCaptionTracks,
    initialProgress: resolveInitialProgress(historyById.get(episode.id) ?? null, isBinge),
    burnedInCaptions,
    isAuthenticated: Boolean(user),
    isSubscribed,
    justSubscribed: searchParams.subscribed === "true",
    isBinge,
    inWatchlist,
    otherSeries: (otherSeries ?? []).map((s) => ({
      id: s.id,
      title: s.title,
      slug: s.slug,
      tagline: s.tagline ?? null,
      poster_url: s.poster_url ?? null,
      genre: s.genre ?? [],
    })),
    characters: characters.map((c) => ({
      id: c.id,
      name: c.name,
      short_bio: c.short_bio,
      personality_summary: c.personality_summary,
      avatar_url: c.avatar_url,
    })),
  };
}
