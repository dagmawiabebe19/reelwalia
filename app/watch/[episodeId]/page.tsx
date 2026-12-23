import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { VideoPlayer } from "@/components/VideoPlayer";
import { NewWatchPage } from "@/components/player/NewWatchPage";
import { isAdminUserId } from "@/lib/admin-id";
import {
  PLAYER_PREVIEW_COOKIE,
  decideNewPlayer,
  needsAdminCheck,
  newPlayerEnvEnabled,
  parsePlayerParam,
} from "@/lib/player/flag";
import { TopNav } from "@/components/layout/TopNav";
import { ViewCount } from "@/components/ui/ViewCount";
import { EpisodePicker } from "@/components/watch/EpisodePicker";
import { MobileVerticalFeed } from "@/components/watch/MobileVerticalFeed";
import { ViewportOnly } from "@/components/watch/ViewportOnly";
import { EpisodeUnavailable } from "@/components/watch/EpisodeUnavailable";
import { WatchPaywall } from "@/components/watch/WatchPaywall";
import { WatchPostCheckout } from "@/components/watch/WatchPostCheckout";
import { WatchSeriesInfo } from "@/components/watch/WatchSeriesInfo";
import { PaywallOpenProvider } from "@/components/watch/PaywallOpenContext";
import { MeetTheCharacters } from "@/components/chat/MeetTheCharacters";
import { canWatchEpisode, isEpisodeFree, resolveViewerFreeEpisodeCount } from "@/lib/access";
import { getViewerAccess } from "@/lib/payments/access";
import { resolvePaywallPayments } from "@/lib/payments/availability";
import { listActiveCharactersForSeries } from "@/lib/chat/server";
import { getSignedCaptionTracksForEpisode } from "@/lib/captions/server";
import { getEpisodeDisplayViewCount } from "@/lib/episode-view-count";
import { getNextEpisode } from "@/lib/episodes";
import { normalizeSeriesOrientation } from "@/lib/series-orientation";
import { resolveInitialProgress } from "@/lib/watch-progress";
import { shouldAutoStartWatch } from "@/lib/watch-playback";
import { resolvePaywallAb } from "@/lib/paywall-ab-server";
import { listPaywallCatalogPosters } from "@/lib/paywall-catalog-server";
import { hasSeriesPass } from "@/lib/payments/season-pass";
import { sessionUnlocksSeries, verifyCheckoutSession } from "@/lib/stripe/server";
import { createClient } from "@/lib/supabase/server";
import { loadSignedStreamUrls, signThumbnailUrl } from "@/lib/video/stream-urls";

interface WatchPageProps {
  params: { episodeId: string };
  searchParams: { subscribed?: string; session_id?: string; autoplay?: string; player?: string };
}

async function shouldUseNewPlayer(playerParam: string | undefined): Promise<boolean> {
  const decision = {
    envEnabled: newPlayerEnvEnabled(),
    param: parsePlayerParam(playerParam),
    previewCookie: cookies().get(PLAYER_PREVIEW_COOKIE)?.value === "new",
  };
  if (!needsAdminCheck(decision)) return decideNewPlayer({ ...decision, isAdmin: false });
  const {
    data: { user },
  } = await createClient().auth.getUser();
  return decideNewPlayer({ ...decision, isAdmin: isAdminUserId(user?.id) });
}

async function getWatchData(
  episodeId: string,
  searchParams: { subscribed?: string; session_id?: string; autoplay?: string }
) {
  const supabase = createClient();
  const isBingeNavigation = searchParams.autoplay === "true";

  // Stage 1: everything that only needs the URL.
  const [{ data: episode }, { data: userData }, catalogPosters, { data: recentSeries }] = await Promise.all([
    supabase
      .from("episodes")
      .select(
        "id, episode_number, title, description, thumbnail_url, subtitle_url, view_count, display_view_count, series_id"
      )
      .eq("id", episodeId)
      .maybeSingle(),
    supabase.auth.getUser(),
    listPaywallCatalogPosters(),
    supabase
      .from("series")
      .select("id, title, slug, tagline, poster_url, genre")
      .eq("status", "published")
      .order("created_at", { ascending: false })
      .limit(11),
  ]);

  if (!episode) return null;
  const user = userData.user;

  // Stage 2: needs the episode's series id and the viewer.
  const [
    { data: series },
    { data: allEpisodes },
    access,
    history,
    ,
    burnedInCaptions,
    characters,
  ] = await Promise.all([
    supabase
      .from("series")
      .select(
        "id, title, slug, description, genre, view_count, free_episode_count, status, poster_url, banner_url, orientation"
      )
      .eq("id", episode.series_id)
      .maybeSingle(),
    supabase
      .from("episodes")
      .select("id, episode_number, title, description, thumbnail_url, display_view_count, view_count")
      .eq("series_id", episode.series_id)
      .order("episode_number", { ascending: true }),
    Promise.all([
      getViewerAccess(user?.id ?? null),
      hasSeriesPass(user?.id, episode.series_id),
    ]).then(([viewer, pass]) => ({ active: viewer.active || pass })),
    user
      ? supabase
          .from("watch_history")
          .select("progress_seconds, completed")
          .eq("user_id", user.id)
          .eq("episode_id", episodeId)
          .maybeSingle()
          .then(({ data }) => data)
      : Promise.resolve(null),
    resolvePaywallAb({ userId: user?.id ?? null }),
    (async () => {
      try {
        const { data: captionSeries } = await supabase
          .from("series")
          .select("has_burned_in_captions")
          .eq("id", episode.series_id)
          .maybeSingle();
        return Boolean((captionSeries as { has_burned_in_captions?: boolean } | null)?.has_burned_in_captions);
      } catch {
        return false;
      }
    })(),
    listActiveCharactersForSeries(supabase, episode.series_id),
  ]);

  if (!series || series.status !== "published") return null;

  const initialProgress = user ? resolveInitialProgress(history, isBingeNavigation) : 0;
  const hasAccess = access.active;
  const freeCount = resolveViewerFreeEpisodeCount();
  const isFreeEpisode = isEpisodeFree(episode.episode_number, freeCount);

  let guestSessionUnlock = false;
  if (!isFreeEpisode && searchParams.session_id) {
    const verified = await verifyCheckoutSession(searchParams.session_id);
    guestSessionUnlock = sessionUnlocksSeries(verified, episode.series_id);
  }

  const unlocked =
    isFreeEpisode ||
    guestSessionUnlock ||
    hasAccess;
  const isSubscribed = hasAccess || guestSessionUnlock;
  // Paywall only for premium episodes without access — never gate free content
  const locked = !isFreeEpisode && !unlocked;

  const nextEp = getNextEpisode(allEpisodes ?? [], episodeId);
  const otherSeries = (recentSeries ?? []).filter((s) => s.id !== series.id).slice(0, 10);

  // Stage 3: signed URLs, plus captions for the opening episode only (the feed
  // fetches other episodes' captions when they become active).
  // Raw Bunny URLs never reach the browser: sign only what this viewer may play.
  const playableIds = (allEpisodes ?? [])
    .filter((ep) => canWatchEpisode(ep.episode_number, freeCount, isSubscribed))
    .map((ep) => ep.id);
  if (unlocked && !playableIds.includes(episode.id)) playableIds.push(episode.id);
  const [signedUrls, captionTracks] = await Promise.all([
    loadSignedStreamUrls(playableIds),
    unlocked ? getSignedCaptionTracksForEpisode(episodeId) : Promise.resolve([]),
  ]);
  const thumbs = new Map(
    (allEpisodes ?? []).map((ep) => [ep.id, signThumbnailUrl(ep.thumbnail_url)])
  );
  const playableEpisode = {
    ...episode,
    thumbnail_url: signThumbnailUrl(episode.thumbnail_url),
    video_url: unlocked ? signedUrls.get(episode.id) ?? null : null,
  };

  const pickerEpisodes = (allEpisodes ?? []).map((ep) => ({
    id: ep.id,
    episode_number: ep.episode_number,
    title: ep.title,
    description: ep.description,
    thumbnail_url: thumbs.get(ep.id) ?? null,
    display_view_count: ep.display_view_count,
    view_count: ep.view_count,
    locked: !canWatchEpisode(ep.episode_number, freeCount, isSubscribed),
  }));

  // Feed props: never send video_url for locked episodes
  const feedEpisodes = (allEpisodes ?? []).map((ep) => {
    const canWatch = canWatchEpisode(ep.episode_number, freeCount, isSubscribed);
    return {
      id: ep.id,
      episodeNumber: ep.episode_number,
      title: ep.title,
      description: ep.description,
      thumbnailUrl: thumbs.get(ep.id) ?? null,
      locked: !canWatch,
      videoUrl: canWatch ? signedUrls.get(ep.id) ?? null : null,
      captionTracks: ep.id === episodeId ? captionTracks : undefined,
    };
  });

  const nextEpisode = nextEp
    ? {
        id: nextEp.id,
        episodeNumber: nextEp.episode_number,
        title: nextEp.title,
        description: nextEp.description,
        thumbnailUrl: thumbs.get(nextEp.id) ?? null,
        locked: !canWatchEpisode(nextEp.episode_number, freeCount, isSubscribed),
      }
    : null;

  const totalSeriesViews = (allEpisodes ?? []).reduce(
    (sum, ep) => sum + (getEpisodeDisplayViewCount(ep) ?? 0),
    0
  );

  return {
    episode: playableEpisode,
    series,
    totalSeriesViews,
    unlocked,
    locked,
    isFreeEpisode,
    isAuthenticated: !!user,
    isSubscribed,
    justSubscribed: searchParams.subscribed === "true",
    autoPlay: shouldAutoStartWatch(unlocked, !!playableEpisode.video_url),
    nextEpisode,
    pickerEpisodes,
    feedEpisodes,
    otherSeries: otherSeries ?? [],
    initialProgress,
    captionTracks,
    burnedInCaptions,
    characters,
    catalogPosters,
    ...resolvePaywallPayments(),
  };
}

export default async function WatchPage({ params, searchParams }: WatchPageProps) {
  const { episodeId } = params;
  if (await shouldUseNewPlayer(searchParams.player)) {
    return <NewWatchPage episodeId={episodeId} searchParams={searchParams} />;
  }
  const data = await getWatchData(episodeId, searchParams);

  if (!data) notFound();

  const {
    episode,
    series,
    totalSeriesViews,
    unlocked,
    locked,
    isFreeEpisode,
    isAuthenticated,
    isSubscribed,
    justSubscribed,
    autoPlay,
    nextEpisode,
    pickerEpisodes,
    feedEpisodes,
    otherSeries,
    initialProgress,
    captionTracks,
    burnedInCaptions,
    characters,
    catalogPosters,
    defaultPaymentProvider,
    paymentAvailability,
    viewerCountry,
    mpesaPlans,
  } = data;

  const seriesOrientation = normalizeSeriesOrientation(series.orientation);
  const isLandscapeStandaloneFilm =
    seriesOrientation === "landscape" && pickerEpisodes.length === 1;

  const meetSection = (
    <MeetTheCharacters
      characters={characters}
      seriesSlug={series.slug}
      seriesPosterUrl={series.poster_url ?? series.banner_url ?? null}
      seriesTitle={series.title}
      episodeNumber={episode.episode_number}
      isAuthenticated={isAuthenticated}
    />
  );

  if (seriesOrientation === "landscape") {
    return (
      <PaywallOpenProvider
        catalogPosters={catalogPosters}
        defaultPaymentProvider={defaultPaymentProvider}
        paymentAvailability={paymentAvailability}
        viewerCountry={viewerCountry}
        mpesaPlans={mpesaPlans}
      >
        <div
          className={`min-h-screen overflow-x-hidden bg-black ${
            !isSubscribed ? "pb-28 lg:pb-0" : ""
          }`}
        >
          <TopNav />
          <main
            className={`mx-auto flex max-w-6xl flex-col gap-4 px-4 py-4 sm:py-6 lg:px-6 ${
              isLandscapeStandaloneFilm ? "" : "lg:flex-row lg:gap-6"
            }`}
          >
            <div
              className={`flex min-w-0 flex-col gap-3 ${
                isLandscapeStandaloneFilm ? "mx-auto w-full max-w-[1000px]" : "flex-1"
              }`}
            >
              <header className="w-full space-y-2">
                <h1 className="font-display text-xl uppercase leading-tight tracking-wide text-white sm:text-2xl">
                  {series.title}
                </h1>
                {(series.genre ?? []).length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {(series.genre ?? []).map((genre: string) => (
                      <span
                        key={genre}
                        className="rounded-full border border-obsidian-red/40 px-2 py-0.5 text-xs uppercase tracking-wide text-obsidian-red"
                      >
                        {genre}
                      </span>
                    ))}
                  </div>
                )}
                {!isLandscapeStandaloneFilm && (
                  <p className="rw-caption">
                    Episode {episode.episode_number}
                    <ViewCount
                      count={getEpisodeDisplayViewCount(episode)}
                      inline
                      prefix=" · "
                    />
                  </p>
                )}
                {series.description && (
                  <p className="max-w-2xl text-sm leading-relaxed text-gray-300">
                    {series.description}
                  </p>
                )}
              </header>

              <WatchPostCheckout
                unlocked={unlocked}
                locked={locked}
                isAuthenticated={isAuthenticated}
              />

              {unlocked && episode.video_url ? (
                <>
                  {justSubscribed && isAuthenticated && (
                    <p className="w-full rounded-lg border border-obsidian-red/30 bg-obsidian-red/10 px-4 py-2 text-center text-sm text-obsidian-red">
                      Subscription active — enjoy full access!
                    </p>
                  )}
                  <div className="mx-auto flex w-full max-w-[1000px] flex-col">
                    <VideoPlayer
                      src={episode.video_url}
                      poster={episode.thumbnail_url}
                      captionTracks={captionTracks}
                      burnedInCaptions={burnedInCaptions}
                      episodeId={episode.id}
                      episodeNumber={episode.episode_number}
                      seriesId={series.id}
                      seriesSlug={series.slug}
                      seriesTitle={series.title}
                      seriesOrientation={seriesOrientation}
                      isFreeEpisode={isFreeEpisode}
                      isSubscribed={isSubscribed}
                      nextEpisode={nextEpisode}
                      otherSeries={otherSeries}
                      initialProgress={initialProgress}
                      autoPlay={autoPlay}
                      isAuthenticated={isAuthenticated}
                    />
                  </div>
                </>
              ) : unlocked ? (
                <EpisodeUnavailable
                  seriesTitle={series.title}
                  episodeNumber={episode.episode_number}
                  posterUrl={episode.thumbnail_url}
                  nextHref={nextEpisode ? `/watch/${nextEpisode.id}` : null}
                  className="aspect-video rounded-xl"
                />
              ) : (
                <WatchPaywall
                  episodeId={episode.id}
                  seriesSlug={series.slug}
                  posterUrl={episode.thumbnail_url ?? series.poster_url ?? null}
                  seriesTitle={series.title}
                  episodeNumber={episode.episode_number}
                  showPaywall={locked}
                  isAuthenticated={isAuthenticated}
                />
              )}

              <div className="mt-2 w-full">{meetSection}</div>
            </div>

            {!isLandscapeStandaloneFilm && (
              <div className="lg:shrink-0">
                <EpisodePicker
                  episodes={pickerEpisodes}
                  currentEpisodeId={episode.id}
                  seriesSlug={series.slug}
                />
              </div>
            )}
          </main>
        </div>
      </PaywallOpenProvider>
    );
  }

  return (
    <PaywallOpenProvider
        catalogPosters={catalogPosters}
        defaultPaymentProvider={defaultPaymentProvider}
        paymentAvailability={paymentAvailability}
        viewerCountry={viewerCountry}
        mpesaPlans={mpesaPlans}
      >
      <div
        className="min-h-screen overflow-x-hidden bg-black max-md:h-[100dvh] max-md:max-h-[100dvh] max-md:overflow-hidden md:h-auto md:overflow-x-hidden"
      >
        <div className="max-md:hidden">
          <TopNav />
        </div>
        {/* Mobile vertical feed — full-bleed slide */}
        <div className="relative overflow-hidden bg-black md:hidden">
          <ViewportOnly surface="mobile" fallback={<div className="h-[100dvh] w-full bg-black" />}>
          <MobileVerticalFeed
            episodes={feedEpisodes}
            initialEpisodeId={episode.id}
            seriesId={series.id}
            seriesSlug={series.slug}
            seriesTitle={series.title}
            seriesPosterUrl={series.poster_url ?? series.banner_url ?? null}
            seriesOrientation={seriesOrientation}
            isAuthenticated={isAuthenticated}
            isSubscribed={isSubscribed}
            initialProgress={initialProgress}
            captionTracks={captionTracks}
            burnedInCaptions={burnedInCaptions}
            otherSeries={otherSeries}
          />
          </ViewportOnly>
        </div>

        <main className="mx-auto hidden max-w-6xl flex-col gap-6 px-4 py-4 sm:py-6 md:flex lg:flex-row lg:px-6">
          {/* Primary column — desktop / tablet classic player */}
          <div className="flex w-full min-w-0 flex-1 flex-col gap-4 lg:items-center">
            <div className="flex w-full flex-col items-center gap-4">
              <WatchPostCheckout
                unlocked={unlocked}
                locked={locked}
                isAuthenticated={isAuthenticated}
              />
              {unlocked && episode.video_url ? (
                <>
                  {justSubscribed && isAuthenticated && (
                    <p className="w-full max-w-md rounded-lg border border-obsidian-red/30 bg-obsidian-red/10 px-4 py-2 text-center text-sm text-obsidian-red lg:max-w-none">
                      Subscription active — enjoy full access!
                    </p>
                  )}
                  <ViewportOnly
                    surface="desktop"
                    fallback={<div className="mx-auto aspect-[9/16] w-full max-w-md rounded-xl bg-zinc-950" />}
                  >
                  <VideoPlayer
                    src={episode.video_url}
                    poster={episode.thumbnail_url}
                    captionTracks={captionTracks}
                    burnedInCaptions={burnedInCaptions}
                    episodeId={episode.id}
                    episodeNumber={episode.episode_number}
                    seriesId={series.id}
                    seriesSlug={series.slug}
                    seriesTitle={series.title}
                    seriesOrientation={seriesOrientation}
                    isFreeEpisode={isFreeEpisode}
                    isSubscribed={isSubscribed}
                    nextEpisode={nextEpisode}
                    otherSeries={otherSeries}
                    initialProgress={initialProgress}
                    autoPlay={autoPlay}
                    isAuthenticated={isAuthenticated}
                  />
                  </ViewportOnly>
                </>
              ) : unlocked ? (
                <EpisodeUnavailable
                  seriesTitle={series.title}
                  episodeNumber={episode.episode_number}
                  posterUrl={episode.thumbnail_url}
                  nextHref={nextEpisode ? `/watch/${nextEpisode.id}` : null}
                  className="aspect-[9/16] max-w-md rounded-xl"
                />
              ) : (
                <WatchPaywall
                  episodeId={episode.id}
                  seriesSlug={series.slug}
                  posterUrl={episode.thumbnail_url ?? series.poster_url ?? null}
                  seriesTitle={series.title}
                  episodeNumber={episode.episode_number}
                  showPaywall={locked}
                  isAuthenticated={isAuthenticated}
                />
              )}
            </div>

            <div className="w-full max-w-md lg:max-w-none">{meetSection}</div>

            <WatchSeriesInfo
              title={series.title}
              genres={series.genre ?? []}
              totalViews={totalSeriesViews}
              description={series.description}
              className="w-full max-w-md lg:max-w-none"
            />

            <div className="w-full max-w-md lg:max-w-none">
              <h1 className="font-display text-xl uppercase leading-tight tracking-wide text-white sm:text-2xl">
                {episode.title}
              </h1>
              <p className="rw-caption mt-1.5">
                Episode {episode.episode_number}
                <ViewCount
                  count={getEpisodeDisplayViewCount(episode)}
                  inline
                  prefix=" · "
                />
              </p>
              {episode.description && (
                <p className="rw-body mt-4">{episode.description}</p>
              )}
            </div>
          </div>

          <div className="w-full shrink-0 lg:w-auto">
            <EpisodePicker
              episodes={pickerEpisodes}
              currentEpisodeId={episode.id}
              seriesSlug={series.slug}
            />
          </div>
        </main>
      </div>
    </PaywallOpenProvider>
  );
}
