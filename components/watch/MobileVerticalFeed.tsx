"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { VideoPlayer, type CaptionTrack, type NextEpisodeData } from "@/components/VideoPlayer";
import { EpisodeUnavailable } from "@/components/watch/EpisodeUnavailable";
import { WatchPaywall } from "@/components/watch/WatchPaywall";
import { fsLog, isMobileViewport } from "@/lib/landscape-rotate-fullscreen";
import { markBingeContinuation, watchEpisodeHref } from "@/lib/watch-playback";
import type { SeriesOrientation } from "@/lib/types/database";
import { signedUrlExpiresSoon } from "@/lib/video/signed-url";
import { useT } from "#i18n";

export type FeedEpisode = {
  id: string;
  episodeNumber: number;
  title: string;
  description: string | null;
  thumbnailUrl: string | null;
  /** Null when locked — never expose premium video URLs to the client. */
  videoUrl: string | null;
  locked: boolean;
  captionTracks?: CaptionTrack[];
};

type FeedProps = {
  episodes: FeedEpisode[];
  initialEpisodeId: string;
  seriesId: string;
  seriesSlug: string;
  seriesTitle: string;
  seriesPosterUrl: string | null;
  seriesOrientation: SeriesOrientation;
  isAuthenticated: boolean;
  isSubscribed: boolean;
  initialProgress: number;
  captionTracks: CaptionTrack[];
  burnedInCaptions?: boolean;
  otherSeries?: Parameters<typeof VideoPlayer>[0]["otherSeries"];
};

function softReplaceWatchUrl(episodeId: string) {
  try {
    window.history.replaceState(null, "", watchEpisodeHref(episodeId));
  } catch {
    // ignore
  }
}

/** Prefetch next episode metadata without painting any video pixels. */
function NextEpisodePreload({ src }: { src: string }) {
  useEffect(() => {
    if (signedUrlExpiresSoon(src)) return;
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.src = src;
    // Never append to the document — avoids iOS painting a strip of the next ep.
    return () => {
      video.removeAttribute("src");
      video.load();
    };
  }, [src]);
  return null;
}

/**
 * Mobile TikTok-style vertical episode feed (vertical series only).
 * Uses ONE stable VideoPlayer so fullscreen survives episode advances
 * (src swap on the same <video>, not remount).
 * Desktop / landscape falls back to a single classic VideoPlayer.
 */
export function MobileVerticalFeed({
  episodes,
  initialEpisodeId,
  seriesId,
  seriesSlug,
  seriesTitle,
  seriesPosterUrl,
  seriesOrientation,
  isAuthenticated,
  isSubscribed,
  initialProgress,
  captionTracks,
  burnedInCaptions = false,
  otherSeries = [],
}: FeedProps) {
  const tr = useT();
  const initialIndex = Math.max(
    0,
    episodes.findIndex((ep) => ep.id === initialEpisodeId)
  );
  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [useFeed, setUseFeed] = useState(false);
  const [ready, setReady] = useState(false);
  const progressSeedRef = useRef({ id: initialEpisodeId, seconds: initialProgress });
  const captionEpisodeIdRef = useRef(initialEpisodeId);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const sync = () => {
      setUseFeed(!mq.matches && isMobileViewport());
      setReady(true);
    };
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const active = episodes[activeIndex] ?? episodes[0];

  // Captions ship with the opening episode only; fetch the rest on arrival.
  const [fetchedCaptions, setFetchedCaptions] = useState<Record<string, CaptionTrack[]>>({});
  const activeCaptionId =
    active && !active.locked && active.videoUrl && !active.captionTracks && active.id !== captionEpisodeIdRef.current
      ? active.id
      : null;
  useEffect(() => {
    if (!activeCaptionId || fetchedCaptions[activeCaptionId]) return;
    let cancelled = false;
    fetch(`/api/episodes/${activeCaptionId}/caption-tracks`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { tracks: [] }))
      .then((body: { tracks?: CaptionTrack[] }) => {
        if (!cancelled) setFetchedCaptions((prev) => ({ ...prev, [activeCaptionId]: body.tracks ?? [] }));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeCaptionId, fetchedCaptions]);

  const nextUnlocked = useMemo(() => {
    for (let i = activeIndex + 1; i < episodes.length; i++) {
      if (!episodes[i].locked && episodes[i].videoUrl) return episodes[i];
    }
    return null;
  }, [activeIndex, episodes]);

  const nextEpisodeForPlayer = useMemo((): NextEpisodeData | null => {
    const next = episodes[activeIndex + 1];
    if (!next) return null;
    return {
      id: next.id,
      episodeNumber: next.episodeNumber,
      title: next.title,
      description: next.description,
      thumbnailUrl: next.thumbnailUrl,
      locked: next.locked || !next.videoUrl,
    };
  }, [activeIndex, episodes]);

  const goToIndex = useCallback(
    (index: number, opts?: { binge?: boolean; reason?: string }) => {
      if (index < 0 || index >= episodes.length) return false;
      const target = episodes[index];
      if (opts?.binge) markBingeContinuation();
      setActiveIndex(index);
      softReplaceWatchUrl(target.id);
      fsLog("binge-advance", {
        reason: opts?.reason ?? "go-to-index",
        fromIndex: activeIndex,
        toIndex: index,
        episodeId: target.id,
        locked: target.locked,
        hasUrl: !!target.videoUrl,
      });
      return true;
    },
    [activeIndex, episodes]
  );

  /** Unlocked step — same VideoPlayer, new src. Locked → paywall slide only. */
  const stepEpisode = useCallback(
    (delta: number, reason: string): "ok" | "paywall" | "noop" => {
      const nextIndex = activeIndex + delta;
      if (nextIndex < 0 || nextIndex >= episodes.length) return "noop";
      const target = episodes[nextIndex];

      if (target.locked || !target.videoUrl) {
        if (delta < 0) return "noop";
        goToIndex(nextIndex, { binge: true, reason: `${reason}-paywall` });
        return "paywall";
      }

      goToIndex(nextIndex, { binge: true, reason });
      return "ok";
    },
    [activeIndex, episodes, goToIndex]
  );

  const onFeedAdvance = useCallback(() => {
    stepEpisode(1, "ended");
  }, [stepEpisode]);

  const onFeedLockedNext = useCallback(() => {
    stepEpisode(1, "locked-end");
  }, [stepEpisode]);

  const onFeedStep = useCallback(
    (delta: number) => stepEpisode(delta, delta > 0 ? "swipe-up" : "swipe-down"),
    [stepEpisode]
  );

  const onFeedJumpTo = useCallback(
    (index: number): "ok" | "paywall" | "noop" => {
      if (index < 0 || index >= episodes.length) return "noop";
      if (index === activeIndex) return "noop";
      const target = episodes[index];
      if (target.locked || !target.videoUrl) {
        goToIndex(index, { binge: true, reason: "episode-list-paywall" });
        return "paywall";
      }
      goToIndex(index, { binge: true, reason: "episode-list" });
      return "ok";
    },
    [activeIndex, episodes, goToIndex]
  );

  const feedNavEpisodes = useMemo(
    () =>
      episodes.map((ep) => ({
        id: ep.id,
        episodeNumber: ep.episodeNumber,
        title: ep.title ?? "",
        locked: ep.locked || !ep.videoUrl,
      })),
    [episodes]
  );

  if (!ready) {
    return (
      <div className="mx-auto aspect-[9/16] w-full max-w-md rounded-xl bg-zinc-950" />
    );
  }

  // Desktop / tablet: classic single player
  if (!useFeed) {
    const ep = episodes.find((e) => e.id === initialEpisodeId) ?? episodes[initialIndex];
    if (ep && !ep.locked && !ep.videoUrl) {
      const after = episodes[episodes.indexOf(ep) + 1];
      return (
        <EpisodeUnavailable
          seriesTitle={seriesTitle}
          episodeNumber={ep.episodeNumber}
          posterUrl={ep.thumbnailUrl}
          nextHref={after ? `/watch/${after.id}` : null}
          className="aspect-[9/16] max-w-md rounded-xl"
        />
      );
    }
    if (!ep || ep.locked || !ep.videoUrl) {
      return (
        <WatchPaywall
          episodeId={ep?.id ?? initialEpisodeId}
          seriesSlug={seriesSlug}
          posterUrl={ep?.thumbnailUrl ?? seriesPosterUrl}
          seriesTitle={seriesTitle}
          episodeNumber={ep?.episodeNumber ?? 1}
          showPaywall
          isAuthenticated={isAuthenticated}
        />
      );
    }
    const next = episodes[episodes.findIndex((e) => e.id === ep.id) + 1];
    return (
      <VideoPlayer
        src={ep.videoUrl}
        poster={ep.thumbnailUrl}
        captionTracks={captionTracks}
        burnedInCaptions={burnedInCaptions}
        episodeId={ep.id}
        episodeNumber={ep.episodeNumber}
        seriesId={seriesId}
        seriesSlug={seriesSlug}
        seriesTitle={seriesTitle}
        seriesOrientation={seriesOrientation}
        isFreeEpisode={!ep.locked}
        isSubscribed={isSubscribed}
        nextEpisode={
          next
            ? {
                id: next.id,
                episodeNumber: next.episodeNumber,
                title: next.title,
                description: next.description,
                thumbnailUrl: next.thumbnailUrl,
                locked: next.locked,
              }
            : null
        }
        otherSeries={otherSeries}
        initialProgress={
          progressSeedRef.current.id === ep.id ? progressSeedRef.current.seconds : 0
        }
        autoPlay
        isAuthenticated={isAuthenticated}
      />
    );
  }

  const activeLocked = !active || active.locked || !active.videoUrl;
  const playerCaptions =
    active && !active.locked
      ? active.captionTracks ??
        fetchedCaptions[active.id] ??
        (active.id === captionEpisodeIdRef.current ? captionTracks : [])
      : [];
  const slideHeightClass = "h-[100dvh] max-h-[100dvh]";

  return (
    <div
      className={`relative isolate w-full overflow-hidden bg-black ${slideHeightClass}`}
    >
      <Link
        href={`/series/${seriesSlug}`}
        data-feed-chrome
        className="absolute left-3 top-[max(0.75rem,env(safe-area-inset-top))] z-50 inline-flex min-h-11 min-w-11 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm"
        aria-label={tr("Back to series")}
      >
        ←
      </Link>

      {active && !active.locked && !active.videoUrl ? (
        <EpisodeUnavailable
          seriesTitle={seriesTitle}
          episodeNumber={active.episodeNumber}
          posterUrl={active.thumbnailUrl}
          nextHref={episodes[activeIndex + 1] ? `/watch/${episodes[activeIndex + 1].id}` : null}
          className="absolute inset-0 h-full"
        />
      ) : activeLocked ? (
        <div className="absolute inset-0 flex h-full w-full items-center justify-center bg-black px-4">
          <WatchPaywall
            episodeId={active?.id ?? initialEpisodeId}
            seriesSlug={seriesSlug}
            posterUrl={active?.thumbnailUrl ?? seriesPosterUrl}
            seriesTitle={seriesTitle}
            episodeNumber={active?.episodeNumber ?? 1}
            showPaywall
            isAuthenticated={isAuthenticated}
          />
        </div>
      ) : (
        <div className="absolute inset-0 h-full w-full overflow-hidden bg-black">
          {/* Stable key — never remount across episode advances */}
          <VideoPlayer
            key="rw-feed-player"
            src={active.videoUrl!}
            poster={active.thumbnailUrl}
            captionTracks={playerCaptions}
            burnedInCaptions={burnedInCaptions}
            episodeId={active.id}
            episodeNumber={active.episodeNumber}
            seriesId={seriesId}
            seriesSlug={seriesSlug}
            seriesTitle={seriesTitle}
            seriesOrientation={seriesOrientation}
            isFreeEpisode
            isSubscribed={isSubscribed}
            nextEpisode={nextEpisodeForPlayer}
            otherSeries={otherSeries}
            initialProgress={
              progressSeedRef.current.id === active.id
                ? progressSeedRef.current.seconds
                : 0
            }
            autoPlay
            isAuthenticated={isAuthenticated}
            feedMode
            fillContainer
            onFeedAdvance={onFeedAdvance}
            onFeedLockedNext={onFeedLockedNext}
            onFeedStep={onFeedStep}
            onFeedJumpTo={onFeedJumpTo}
            feedEpisodes={feedNavEpisodes}
            feedEpisodeIndex={activeIndex}
          />
        </div>
      )}

      {nextUnlocked?.videoUrl && !activeLocked ? (
        <NextEpisodePreload src={nextUnlocked.videoUrl} />
      ) : null}
    </div>
  );
}
