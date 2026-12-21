"use client";

import Hls from "hls.js";
import { useRouter } from "next/navigation";
import screenfull from "screenfull";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { ReelWaliaLogo } from "@/components/brand/ReelWaliaLogo";
import { AutoplayOverlay } from "@/components/watch/AutoplayOverlay";
import { EndOfSeriesOverlay } from "@/components/watch/EndOfSeriesOverlay";
import { PaywallModal } from "@/components/PaywallModal";
import { usePaywallOpen, useSyncPaywallOpen } from "@/components/watch/PaywallOpenContext";
import {
  FeedSwipeHint,
  hasLearnedFeedSwipeUp,
  markFeedSwipeUpLearned,
} from "@/components/watch/FeedSwipeHint";
import { FeedEpisodeSheet } from "@/components/watch/FeedEpisodeSheet";
import type { Series } from "@/lib/types/database";
import { readForceCaptionsParam, resolveCaptionChoice } from "@/lib/captions/player-choice";
import { captionBottomOffset } from "@/lib/captions/player-layout";
import { signedUrlExpiresAt, signedUrlExpiresSoon } from "@/lib/video/signed-url";
import { fetchFreshStreamUrl } from "@/lib/video/stream-client";
import {
  consumeUnmutedIntent,
  markBingeContinuation,
  persistAudioPreference,
  readPreferUnmuted,
  watchEpisodeHref,
} from "@/lib/watch-playback";
import {
  trackEpisodeAdvanced,
  trackEpisodeCompleted,
  trackEpisodeStarted,
} from "@/lib/analytics/funnel";
import { reportAnalyticsEvent } from "@/lib/analytics/client-event";
import {
  isEpisodeWatchComplete,
  resolvePlaybackDuration,
} from "@/lib/analytics/episode-complete";
import type { SeriesOrientation } from "@/lib/types/database";
import {
  applyNativeFullscreenClass,
  canAutoRotateFullscreen,
  clearFullscreenClasses,
  confirmNativeOrCssFallback,
  enterCssFullscreenPortal,
  enterLandscapeRotateFullscreen,
  enterPlayerFullscreen,
  exitLandscapeRotateFullscreen,
  exitPlayerFullscreen,
  fsLog,
  isDeviceLandscape,
  isLandscapeRotateFullscreenActive,
  isMobileViewport,
  isNativeVideoFullscreen,
  restorePlayerFromBody,
  togglePlayerFullscreen,
  tryEnterNativeVideoFullscreen,
} from "@/lib/landscape-rotate-fullscreen";

const autoplayLog = (...args: unknown[]) => {
  if (process.env.NODE_ENV === "development") {
    console.log(...args);
  }
};

const AUToplay_THRESHOLD = 5;
const FULLSCREEN_STORAGE_KEY = "rw-maintain-fullscreen";

export interface NextEpisodeData {
  id: string;
  episodeNumber: number;
  title: string;
  description?: string | null;
  thumbnailUrl?: string | null;
  locked: boolean;
}

type OtherSeriesData = Pick<
  Series,
  "id" | "title" | "slug" | "tagline" | "poster_url" | "genre"
>;

export interface CaptionTrack {
  languageCode: string;
  languageLabel: string;
  src: string;
}

interface VideoPlayerProps {
  src: string;
  poster?: string | null;
  /** @deprecated Use captionTracks */
  subtitleUrl?: string | null;
  captionTracks?: CaptionTrack[];
  burnedInCaptions?: boolean;
  episodeId: string;
  episodeNumber: number;
  seriesId: string;
  seriesSlug: string;
  seriesTitle: string;
  isFreeEpisode?: boolean;
  isSubscribed?: boolean;
  nextEpisode?: NextEpisodeData | null;
  otherSeries?: OtherSeriesData[];
  initialProgress?: number;
  autoPlay?: boolean;
  isAuthenticated?: boolean;
  seriesOrientation?: SeriesOrientation;
  /**
   * When true, end-of-episode advances via onFeedAdvance instead of router.push.
   * Used by the mobile vertical episode feed.
   */
  feedMode?: boolean;
  /** Called when the episode ends and the next unlocked episode should play (feed mode). */
  onFeedAdvance?: () => void;
  /** Called when the episode ends on a locked next episode (feed mode). */
  onFeedLockedNext?: () => void;
  /**
   * Feed swipe / step: +1 next, -1 previous.
   * Parent swaps episode props on the same player (no remount).
   * Returns "paywall" when the step hit a locked episode.
   */
  onFeedStep?: (delta: number) => "ok" | "paywall" | "noop";
  /** Jump to a specific feed episode index (paywall if locked). */
  onFeedJumpTo?: (index: number) => "ok" | "paywall" | "noop";
  /** Episodes for the in-player list (feed mode). */
  feedEpisodes?: Array<{
    id: string;
    episodeNumber: number;
    title: string;
    locked: boolean;
  }>;
  /** Active index in feedEpisodes. */
  feedEpisodeIndex?: number;
  /** Fill the parent slide (100% height) instead of aspect-ratio box. */
  fillContainer?: boolean;
}

const SPEEDS = [0.5, 1, 1.25, 1.5, 2] as const;
const CAPTION_LANG_STORAGE_KEY = "rw-caption-lang";

function buildCaptionTracks(
  captionTracks: CaptionTrack[] | undefined,
  subtitleUrl: string | null | undefined
): CaptionTrack[] {
  if (captionTracks?.length) return captionTracks;
  if (subtitleUrl) {
    return [
      {
        languageCode: "en",
        languageLabel: "English",
        src: subtitleUrl,
      },
    ];
  }
  return [];
}

function readStoredCaptionLang(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return (
      localStorage.getItem(CAPTION_LANG_STORAGE_KEY) ??
      sessionStorage.getItem(CAPTION_LANG_STORAGE_KEY)
    );
  } catch {
    return null;
  }
}

function persistCaptionLang(languageCode: string | null) {
  if (typeof window === "undefined") return;
  try {
    const value = languageCode ?? "off";
    localStorage.setItem(CAPTION_LANG_STORAGE_KEY, value);
    sessionStorage.setItem(CAPTION_LANG_STORAGE_KEY, value);
  } catch {
    // ignore storage errors
  }
}

function applyCaptionSelection(
  video: HTMLVideoElement,
  languageCode: string | null,
  tracks: CaptionTrack[],
  useMobileOverlay: boolean
) {
  for (let i = 0; i < video.textTracks.length; i++) {
    const track = video.textTracks[i];
    const expectedCode = tracks[i]?.languageCode ?? null;
    const matches =
      Boolean(languageCode) &&
      (track.language === languageCode ||
        expectedCode === languageCode ||
        track.label === tracks.find((t) => t.languageCode === languageCode)?.languageLabel);
    // Mobile overlay mode renders cue text ourselves for deterministic placement.
    track.mode = matches ? (useMobileOverlay ? "hidden" : "showing") : "hidden";
  }
}

function extractActiveCueText(track: TextTrack | null, currentTime: number): string {
  if (!track) return "";

  const active = track.activeCues;
  if (active && active.length > 0) {
    const cue = active[0] as (TextTrackCue & { text?: string }) | undefined;
    if (cue?.text) return cue.text;
  }

  const cues = track.cues;
  if (!cues || cues.length === 0) return "";
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i] as (TextTrackCue & { text?: string }) | undefined;
    if (!cue) continue;
    if (cue.startTime <= currentTime && currentTime < cue.endTime) {
      return cue.text ?? "";
    }
  }
  return "";
}

function findSelectedTextTrack(
  video: HTMLVideoElement,
  languageCode: string | null,
  tracks: CaptionTrack[]
): TextTrack | null {
  if (!languageCode) return null;
  const selectedLabel = tracks.find((t) => t.languageCode === languageCode)?.languageLabel;

  for (let i = 0; i < video.textTracks.length; i++) {
    const track = video.textTracks[i];
    const expectedCode = tracks[i]?.languageCode ?? null;
    if (
      track.language === languageCode ||
      expectedCode === languageCode ||
      (selectedLabel && track.label === selectedLabel)
    ) {
      return track;
    }
  }
  return null;
}

/** False when the player is display:none (e.g. the other layout's copy). */
const AUTOPLAY_BLOCKED = Symbol("autoplay-blocked");

function isRendered(el: HTMLElement | null): boolean {
  return Boolean(el && el.getClientRects().length > 0);
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function ControlButton({
  label,
  onClick,
  children,
  active,
}: {
  label: string;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition md:h-10 md:w-10 ${
        active ? "bg-white/25" : "hover:bg-white/20 active:bg-white/30"
      }`}
    >
      {children}
    </button>
  );
}

export function VideoPlayer({
  src,
  poster,
  subtitleUrl,
  captionTracks,
  burnedInCaptions = false,
  episodeId,
  episodeNumber,
  seriesId,
  seriesSlug,
  seriesTitle,
  isFreeEpisode = false,
  isSubscribed = false,
  nextEpisode = null,
  otherSeries = [],
  initialProgress = 0,
  autoPlay = false,
  isAuthenticated = false,
  seriesOrientation = "vertical",
  feedMode = false,
  onFeedAdvance,
  onFeedLockedNext,
  onFeedStep,
  onFeedJumpTo,
  feedEpisodes = [],
  feedEpisodeIndex = 0,
  fillContainer = false,
}: VideoPlayerProps) {
  const isLandscapeSeries = seriesOrientation === "landscape";
  const tracks = useMemo(
    () => buildCaptionTracks(captionTracks, subtitleUrl),
    [captionTracks, subtitleUrl]
  );
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef(0);
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownStartedRef = useRef(false);
  const navigatedRef = useRef(false);
  const autoPlayStartedRef = useRef(false);
  const autoPlayInFlightRef = useRef(false);
  const playbackReadyRef = useRef(false);
  const episodeStartedTrackedRef = useRef(false);
  const episodeCompletedTrackedRef = useRef(false);
  const fsConfirmCancelRef = useRef<(() => void) | null>(null);
  /** Keep / restore CSS fullscreen across in-place episode src swaps. */
  const maintainFsAcrossEpisodeRef = useRef(false);
  const fsSessionRef = useRef(false);

  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [selectedCaptionLang, setSelectedCaptionLang] = useState<string | null>(null);
  const [showCaptionMenu, setShowCaptionMenu] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [isInitialLoad, setIsInitialLoad] = useState(true);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [cssFullscreen, setCssFullscreen] = useState(false);
  const [fitToScreen, setFitToScreen] = useState(false);
  const [isLandscapeMobile, setIsLandscapeMobile] = useState(false);
  const [countdownVisible, setCountdownVisible] = useState(false);
  const [countdownSeconds, setCountdownSeconds] = useState(AUToplay_THRESHOLD);
  const [autoplayCanceled, setAutoplayCanceled] = useState(false);
  const [showEndOfSeries, setShowEndOfSeries] = useState(false);
  const [showEndPaywall, setShowEndPaywall] = useState(false);
  const [showEndCatalogPaywall, setShowEndCatalogPaywall] = useState(false);
  const [showTapForSound, setShowTapForSound] = useState(false);
  const [nativeCaptionFullscreen, setNativeCaptionFullscreen] = useState(false);
  const [captionText, setCaptionText] = useState("");
  const [captionBottom, setCaptionBottom] = useState("calc(7% + env(safe-area-inset-bottom))");
  const customCaptionOverlay = !nativeCaptionFullscreen;
  const [swipeHintVisible, setSwipeHintVisible] = useState(false);
  const [swipeHintLearned, setSwipeHintLearned] = useState(false);
  const [showFeedEpisodeSheet, setShowFeedEpisodeSheet] = useState(false);
  const swipeIntroTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swipeSurfaceRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fsSessionRef.current =
      isFullscreen ||
      cssFullscreen ||
      (videoRef.current ? isNativeVideoFullscreen(videoRef.current) : false);
  }, [isFullscreen, cssFullscreen]);

  const { isPaywallOpen } = usePaywallOpen();
  /** Set when the viewer pauses; nothing automatic may restart playback until they play again. */
  const userPausedRef = useRef(false);
  const autoplayEpisodeRef = useRef(episodeId);
  autoplayEpisodeRef.current = episodeId;
  const paywallBlocksRef = useRef(false);
  paywallBlocksRef.current = isPaywallOpen || showEndPaywall || showEndCatalogPaywall;

  const mayAutoPlay = useCallback(
    (forEpisode: string) =>
      !userPausedRef.current &&
      !paywallBlocksRef.current &&
      autoplayEpisodeRef.current === forEpisode &&
      isRendered(containerRef.current),
    []
  );

  useEffect(() => {
    const video = videoRef.current;
    if (isPaywallOpen && video && !video.paused) video.pause();
  }, [isPaywallOpen]);

  const attemptAutoPlay = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !autoPlay || loadError || autoPlayStartedRef.current || autoPlayInFlightRef.current) {
      return false;
    }
    const forEpisode = autoplayEpisodeRef.current;
    if (!mayAutoPlay(forEpisode)) return false;

    autoPlayInFlightRef.current = true;

    const preferUnmuted = readPreferUnmuted() || consumeUnmutedIntent();
    video.muted = !preferUnmuted;
    setMuted(!preferUnmuted);
    setShowTapForSound(false);

    const tryPlay = async () => {
      if (!mayAutoPlay(forEpisode)) throw AUTOPLAY_BLOCKED;
      await video.play();
      if (!mayAutoPlay(forEpisode)) {
        video.pause();
        throw AUTOPLAY_BLOCKED;
      }
    };

    try {
      await tryPlay();
      autoPlayStartedRef.current = true;
      setPlaying(true);
      setIsInitialLoad(false);
      autoplayLog("[autoplay] play_succeeded");
      return true;
    } catch (firstError) {
      if (firstError === AUTOPLAY_BLOCKED) return false;
      await new Promise((resolve) => setTimeout(resolve, 100));
      try {
        await tryPlay();
        autoPlayStartedRef.current = true;
        setPlaying(true);
        setIsInitialLoad(false);
        autoplayLog("[autoplay] play_succeeded");
        return true;
      } catch (secondError) {
        if (secondError === AUTOPLAY_BLOCKED) return false;
        try {
          video.muted = true;
          setMuted(true);
          await tryPlay();
          autoPlayStartedRef.current = true;
          setPlaying(true);
          setIsInitialLoad(false);
          setShowTapForSound(true);
          autoplayLog("[autoplay] play_blocked", { fallback: "muted" });
          return true;
        } catch (mutedError) {
          setPlaying(false);
          if (mutedError === AUTOPLAY_BLOCKED) return false;
          autoplayLog("[autoplay] play_blocked", { fallback: "manual" });
          return false;
        }
      }
    } finally {
      autoPlayInFlightRef.current = false;
    }
  }, [autoPlay, loadError, mayAutoPlay]);

  const saveProgress = useCallback(
    async (progressSeconds: number, completed: boolean) => {
      try {
        await fetch("/api/watch/progress", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            episodeId,
            seriesId,
            progressSeconds: Math.floor(progressSeconds),
            completed,
          }),
        });
      } catch {
        // Non-blocking
      }
    },
    [episodeId, seriesId]
  );

  const markEpisodeComplete = useCallback(
    (watchTime?: number, totalDuration?: number, force = false) => {
      if (episodeCompletedTrackedRef.current) return;
      const video = videoRef.current;
      const time = watchTime ?? video?.currentTime ?? 0;
      const total = resolvePlaybackDuration(
        totalDuration ?? video?.duration ?? 0,
        duration
      );
      if (!force && !isEpisodeWatchComplete(time, total)) return;

      episodeCompletedTrackedRef.current = true;
      trackEpisodeCompleted({
        episode_id: episodeId,
        series_slug: seriesSlug,
        episode_number: episodeNumber,
        watch_time_seconds: Math.floor(time),
        total_duration_seconds: Math.floor(total),
        completion_percentage:
          total > 0 ? Math.min(100, Math.round((time / total) * 100)) : 100,
      });
      reportAnalyticsEvent({ eventType: "complete", episodeId, seriesId });
    },
    [duration, episodeId, episodeNumber, seriesId, seriesSlug]
  );

  const maybeMarkEpisodeComplete = useCallback(
    (watchTime: number, totalDuration: number) => {
      const total = resolvePlaybackDuration(totalDuration, duration);
      if (isEpisodeWatchComplete(watchTime, total)) {
        markEpisodeComplete(watchTime, total);
      }
    },
    [duration, markEpisodeComplete]
  );

  const persistProgressBeforeLeave = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const total = resolvePlaybackDuration(video.duration, duration);
    const completed = isEpisodeWatchComplete(video.currentTime, total);
    if (completed) {
      markEpisodeComplete(video.currentTime, total, true);
    }
    void saveProgress(video.currentTime, completed);
  }, [duration, markEpisodeComplete, saveProgress]);

  const bumpControls = useCallback(
    (autoHide = true) => {
      if (loadError) return;
      setShowControls(true);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      // Feed mode: keep controls visible so the fullscreen control stays reachable
      // (do not auto-hide).
      if (autoHide && playing && !feedMode) {
        hideTimerRef.current = setTimeout(() => setShowControls(false), 3000);
      }
    },
    [feedMode, loadError, playing]
  );

  const selectCaptionLang = useCallback((languageCode: string | null) => {
    setSelectedCaptionLang(languageCode);
    persistCaptionLang(languageCode);
    const video = videoRef.current;
    if (video) {
      applyCaptionSelection(
        video,
        languageCode,
        tracks,
        customCaptionOverlay
      );
    }
    if (!languageCode) setCaptionText("");
    setShowCaptionMenu(false);
    bumpControls();
  }, [bumpControls, tracks, customCaptionOverlay]);

  useEffect(() => {
    if (!tracks.length) {
      setSelectedCaptionLang(null);
      return;
    }

    const stored = readStoredCaptionLang();
    const browserLanguages =
      typeof navigator === "undefined"
        ? []
        : Array.from(navigator.languages ?? []).concat(navigator.language).filter(Boolean);
    const initial = resolveCaptionChoice({
      available: tracks.map((track) => track.languageCode),
      saved: stored,
      browserLanguages,
      burnedIn: burnedInCaptions,
      forceCaptions: readForceCaptionsParam(),
    });
    setSelectedCaptionLang(initial);
  }, [episodeId, tracks, burnedInCaptions]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !tracks.length) return;

    const syncTracks = () =>
      applyCaptionSelection(
        video,
        selectedCaptionLang,
        tracks,
        customCaptionOverlay
      );

    syncTracks();
    video.textTracks.addEventListener("addtrack", syncTracks);
    return () => video.textTracks.removeEventListener("addtrack", syncTracks);
  }, [tracks, selectedCaptionLang, src, customCaptionOverlay]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const update = () => {
      const videoHeight = container.getBoundingClientRect().height || container.clientHeight;
      if (!showControls) {
        const offset = captionBottomOffset({
          videoHeight,
          controlsVisible: false,
          controlsTopFromBottom: 0,
        });
        setCaptionBottom(`calc(${offset}px + env(safe-area-inset-bottom))`);
        return;
      }
      const bar =
        container.querySelector("[data-player-controls] .pointer-events-auto") ??
        container.querySelector("[data-player-controls]");
      const containerRect = container.getBoundingClientRect();
      const barRect = bar?.getBoundingClientRect();
      const controlsTopFromBottom = barRect ? Math.max(0, containerRect.bottom - barRect.top) : 72;
      const offset = captionBottomOffset({
        videoHeight,
        controlsVisible: true,
        controlsTopFromBottom,
      });
      setCaptionBottom(`${offset}px`);
    };
    update();
    const frame = window.requestAnimationFrame(update);
    window.addEventListener("resize", update);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", update);
    };
  }, [showControls, isFullscreen, cssFullscreen, feedMode, captionText]);

  const skip = useCallback(
    (delta: number) => {
      const video = videoRef.current;
      if (!video) return;
      video.currentTime = Math.max(
        0,
        Math.min(video.duration || 0, video.currentTime + delta)
      );
      bumpControls();
    },
    [bumpControls]
  );

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      userPausedRef.current = false;
      void video.play().then(() => {
        setPlaying(true);
        if (!video.muted) persistAudioPreference(true);
      });
    } else {
      userPausedRef.current = true;
      video.pause();
      setPlaying(false);
    }
    bumpControls(false);
  }, [bumpControls]);

  // Signed playback URLs are short-lived; the loaded URL can differ from `src`.
  const currentUrlRef = useRef(src);
  const episodeIdRef = useRef(episodeId);
  episodeIdRef.current = episodeId;
  const refreshingRef = useRef(false);
  const lastRefreshAtRef = useRef(0);
  const recoverStreamRef = useRef<() => Promise<boolean>>(async () => false);

  const attachUrl = useCallback((url: string) => {
    const video = videoRef.current;
    if (!video) return;
    currentUrlRef.current = url;

    const canNativeHls =
      video.canPlayType("application/vnd.apple.mpegurl") !== "";

    if (canNativeHls) {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.src = url;
      video.load();
    } else if (Hls.isSupported()) {
      if (hlsRef.current) {
        hlsRef.current.loadSource(url);
      } else {
        const hls = new Hls({ enableWorker: true });
        hlsRef.current = hls;
        hls.loadSource(url);
        hls.attachMedia(video);
        hls.on(Hls.Events.ERROR, (_, data) => {
          if (!data.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            void recoverStreamRef.current().then((recovered) => {
              if (!recovered) {
                console.error("HLS fatal error:", data);
                setLoadError(true);
              }
            });
            return;
          }
          console.error("HLS fatal error:", data);
          setLoadError(true);
        });
      }
    } else {
      video.src = url;
      video.load();
    }
  }, []);

  /** Expired signed URL mid-playback → fetch a fresh one and resume where we were. */
  recoverStreamRef.current = async () => {
    const video = videoRef.current;
    const failedUrl = currentUrlRef.current;
    if (!video || refreshingRef.current) return false;
    if (signedUrlExpiresAt(failedUrl) == null) return false;
    if (Date.now() - lastRefreshAtRef.current < 15_000) return false;

    refreshingRef.current = true;
    lastRefreshAtRef.current = Date.now();
    const resumeAt = video.currentTime;
    const resume = !video.paused;
    const fresh = await fetchFreshStreamUrl(episodeIdRef.current);
    refreshingRef.current = false;
    if (!fresh || videoRef.current !== video || currentUrlRef.current !== failedUrl) {
      return false;
    }

    if (resumeAt > 0) {
      video.addEventListener(
        "loadedmetadata",
        () => {
          video.currentTime = resumeAt;
        },
        { once: true }
      );
    }
    attachUrl(fresh);
    if (resume && mayAutoPlay(episodeIdRef.current)) void video.play().catch(() => undefined);
    return true;
  };

  const retryLoad = useCallback(() => {
    setLoadError(false);
    setIsInitialLoad(true);
    setIsBuffering(true);
    const video = videoRef.current;
    if (!video) return;
    const url = currentUrlRef.current;
    if (signedUrlExpiresSoon(url, 30)) {
      void fetchFreshStreamUrl(episodeIdRef.current).then((fresh) => attachUrl(fresh ?? url));
      return;
    }
    video.load();
    attachUrl(url);
  }, [attachUrl]);

  useEffect(() => {
    setLoadError(false);
    setIsInitialLoad(true);
    setIsBuffering(true);
    const video = videoRef.current;
    if (!video) return;
    let cancelled = false;

    if (signedUrlExpiresSoon(src)) {
      // Server-signed URL went stale (e.g. long binge in the feed). Clear the old
      // episode first so autoplay waits for the fresh source's metadata.
      hlsRef.current?.destroy();
      hlsRef.current = null;
      video.removeAttribute("src");
      video.load();
      void fetchFreshStreamUrl(episodeIdRef.current).then((fresh) => {
        if (!cancelled) attachUrl(fresh ?? src);
      });
    } else {
      attachUrl(src);
    }

    const onVideoError = () => {
      void recoverStreamRef.current().then((recovered) => {
        if (!recovered) setLoadError(true);
      });
    };
    video.addEventListener("error", onVideoError);

    return () => {
      cancelled = true;
      video.removeEventListener("error", onVideoError);
    };
  }, [src, attachUrl]);

  // Destroy HLS only on unmount (src swaps reuse the instance)
  useEffect(() => {
    return () => {
      hlsRef.current?.destroy();
      hlsRef.current = null;
    };
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || initialProgress <= 0) return;

    const onMeta = () => {
      if (video.duration > initialProgress) {
        video.currentTime = initialProgress;
      }
    };

    video.addEventListener("loadedmetadata", onMeta);
    return () => video.removeEventListener("loadedmetadata", onMeta);
  }, [initialProgress]);

  const navigateToNext = useCallback(
    (immediate: boolean) => {
      if (!nextEpisode || nextEpisode.locked || autoplayCanceled || navigatedRef.current) {
        return;
      }
      navigatedRef.current = true;
      const video = videoRef.current;
      if (video) {
        if (!video.muted) {
          persistAudioPreference(true);
        }
        const total = resolvePlaybackDuration(video.duration, duration);
        const completed = isEpisodeWatchComplete(video.currentTime, total);
        if (completed) {
          markEpisodeComplete(video.currentTime, total, true);
        }
        void saveProgress(video.currentTime, completed);
      }

      const inFs =
        (screenfull.isEnabled && screenfull.isFullscreen) ||
        isFullscreen ||
        cssFullscreen ||
        (video ? isNativeVideoFullscreen(video) : false);

      markBingeContinuation();
      trackEpisodeAdvanced({
        from_episode_id: episodeId,
        to_episode_id: nextEpisode.id,
        series_slug: seriesSlug,
        method: "autoplay",
      });

      if (feedMode) {
        // Same <video> element — keep FS via CSS handoff if iOS native drops
        if (inFs) {
          maintainFsAcrossEpisodeRef.current = true;
          fsLog("binge-advance", {
            reason: "ended-keep-fs",
            fromEpisode: episodeId,
            toEpisode: nextEpisode.id,
            wasNative: video ? isNativeVideoFullscreen(video) : false,
            cssFullscreen,
          });
        }
        autoplayLog("[autoplay] feed_advanced", {
          fromEpisode: episodeId,
          toEpisode: nextEpisode.id,
          immediate,
        });
        onFeedAdvance?.();
        return;
      }

      if (inFs) {
        sessionStorage.setItem(FULLSCREEN_STORAGE_KEY, "1");
      }

      autoplayLog("[autoplay] auto_navigated", {
        fromEpisode: episodeId,
        toEpisode: nextEpisode.id,
        immediate,
      });
      router.push(watchEpisodeHref(nextEpisode.id));
    },
    [
      autoplayCanceled,
      cssFullscreen,
      duration,
      episodeId,
      feedMode,
      isFullscreen,
      markEpisodeComplete,
      nextEpisode,
      onFeedAdvance,
      router,
      saveProgress,
      seriesSlug,
    ]
  );

  const exitFullscreenForPaywall = useCallback(async () => {
    const container = containerRef.current;
    const video = videoRef.current;
    if (!container || !video) return;
    maintainFsAcrossEpisodeRef.current = false;
    fsLog("exit", { reason: "paywall-hard-stop", episodeId });
    await exitPlayerFullscreen(video, container);
    setIsFullscreen(false);
    setCssFullscreen(false);
  }, [episodeId]);

  const handleCancelAutoplay = useCallback(() => {
    setAutoplayCanceled(true);
    setCountdownVisible(false);
    countdownStartedRef.current = false;
    autoplayLog("[autoplay] countdown_canceled", { episodeId });
  }, [episodeId]);

  useSyncPaywallOpen(showEndCatalogPaywall);

  useEffect(() => {
    setAutoplayCanceled(false);
    setCountdownVisible(false);
    setCountdownSeconds(AUToplay_THRESHOLD);
    setShowEndOfSeries(false);
    setShowEndPaywall(false);
    setShowEndCatalogPaywall(false);
    setShowTapForSound(false);
    navigatedRef.current = false;
    countdownStartedRef.current = false;
    autoPlayStartedRef.current = false;
    autoPlayInFlightRef.current = false;
    userPausedRef.current = false;
    playbackReadyRef.current = false;
    episodeStartedTrackedRef.current = false;
    episodeCompletedTrackedRef.current = false;
  }, [episodeId]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onPlaying = () => {
      if (episodeStartedTrackedRef.current) return;
      episodeStartedTrackedRef.current = true;
      trackEpisodeStarted({
        episode_id: episodeId,
        series_slug: seriesSlug,
        episode_number: episodeNumber,
        is_free: isFreeEpisode,
        is_authenticated: isAuthenticated,
        is_subscribed: isSubscribed,
      });
      reportAnalyticsEvent({ eventType: "start", episodeId, seriesId });
    };

    video.addEventListener("playing", onPlaying);
    return () => video.removeEventListener("playing", onPlaying);
  }, [
    episodeId,
    episodeNumber,
    isAuthenticated,
    isFreeEpisode,
    isSubscribed,
    seriesId,
    seriesSlug,
  ]);

  useEffect(() => {
    const container = containerRef.current;
    const video = videoRef.current;
    if (!container || !video) return;

    // In-place feed binge: stay/restore CSS fullscreen after src swap
    if (feedMode && (maintainFsAcrossEpisodeRef.current || fsSessionRef.current)) {
      const handoff = () => {
        if (isNativeVideoFullscreen(video)) {
          fsLog("native-ios", {
            reason: "binge-still-native-after-src",
            episodeId,
          });
          setIsFullscreen(true);
          setCssFullscreen(false);
          applyNativeFullscreenClass();
          maintainFsAcrossEpisodeRef.current = false;
          return;
        }
        if (screenfull.isEnabled && screenfull.isFullscreen) {
          fsLog("native-requestFullscreen", {
            reason: "binge-still-screenfull-after-src",
            episodeId,
          });
          setIsFullscreen(true);
          setCssFullscreen(false);
          applyNativeFullscreenClass();
          maintainFsAcrossEpisodeRef.current = false;
          return;
        }
        enterCssFullscreenPortal(container, "binge-continuous");
        setIsFullscreen(true);
        setCssFullscreen(true);
        maintainFsAcrossEpisodeRef.current = false;
        fsLog("css-fallback", {
          reason: "binge-continuous",
          episodeId,
        });
      };

      const t = window.setTimeout(handoff, 80);
      return () => window.clearTimeout(t);
    }

    // Classic remount binge restore (router.push)
    if (sessionStorage.getItem(FULLSCREEN_STORAGE_KEY) !== "1") return;
    sessionStorage.removeItem(FULLSCREEN_STORAGE_KEY);

    const restore = async () => {
      const mode = await enterPlayerFullscreen(video, container);
      if (mode === "webkit" || mode === "screenfull") {
        setIsFullscreen(true);
        setCssFullscreen(false);
        applyNativeFullscreenClass();
      } else {
        enterCssFullscreenPortal(container, "binge-restore");
        setIsFullscreen(true);
        setCssFullscreen(true);
      }
    };

    const t = window.setTimeout(() => {
      void restore();
    }, 120);
    return () => window.clearTimeout(t);
  }, [src, feedMode, episodeId]);

  // Sync isFullscreen with native WebKit video fullscreen (iOS)
  useEffect(() => {
    const video = videoRef.current;
    const container = containerRef.current;
    if (!video) return;

    const onBegin = () => {
      fsConfirmCancelRef.current?.();
      fsConfirmCancelRef.current = null;
      setNativeCaptionFullscreen(true);
      setIsFullscreen(true);
      setCssFullscreen(false);
      applyNativeFullscreenClass();
      fsSessionRef.current = true;
    };
    const onEnd = () => {
      fsConfirmCancelRef.current?.();
      fsConfirmCancelRef.current = null;

      // iOS often exits native FS on src change / ended — keep seamless binge in CSS FS
      if (maintainFsAcrossEpisodeRef.current || (feedMode && fsSessionRef.current && navigatedRef.current)) {
        if (container) {
          enterCssFullscreenPortal(container, "ios-native-exit-binge-handoff");
        }
        setIsFullscreen(true);
        setCssFullscreen(true);
        maintainFsAcrossEpisodeRef.current = false;
        fsLog("css-fallback", {
          reason: "ios-native-exit-binge-handoff",
          episodeId,
        });
        return;
      }

      if (container) restorePlayerFromBody(container);
      clearFullscreenClasses();
      setNativeCaptionFullscreen(false);
      setIsFullscreen(false);
      setCssFullscreen(false);
      fsSessionRef.current = false;
    };

    video.addEventListener("webkitbeginfullscreen", onBegin);
    video.addEventListener("webkitendfullscreen", onEnd);
    return () => {
      video.removeEventListener("webkitbeginfullscreen", onBegin);
      video.removeEventListener("webkitendfullscreen", onEnd);
    };
  }, [src, feedMode, episodeId]);

  useEffect(() => {
    return () => {
      fsConfirmCancelRef.current?.();
      fsConfirmCancelRef.current = null;
    };
  }, []);

  useEffect(() => {
    setShowFeedEpisodeSheet(false);
  }, [episodeId]);

  // Feed: controls stay visible (including fullscreen) for the whole slide.
  useEffect(() => {
    if (!feedMode) return;
    setShowControls(true);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
  }, [feedMode, episodeId]);

  // First-load swipe hint (session: hide forever after first successful swipe-up)
  useEffect(() => {
    if (!feedMode || !nextEpisode || hasLearnedFeedSwipeUp() || swipeHintLearned) {
      return;
    }
    setSwipeHintVisible(true);
    if (swipeIntroTimerRef.current) clearTimeout(swipeIntroTimerRef.current);
    swipeIntroTimerRef.current = setTimeout(() => {
      setSwipeHintVisible(false);
      swipeIntroTimerRef.current = null;
    }, 3500);
    return () => {
      if (swipeIntroTimerRef.current) clearTimeout(swipeIntroTimerRef.current);
    };
    // Only on feed mount / when next becomes available — not every episodeId
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedMode]);
  useEffect(() => {
    if (!autoPlay) return;

    let cancelled = false;

    const startAutoPlay = () => {
      if (cancelled || autoPlayStartedRef.current) return;

      const video = videoRef.current;
      if (!video) {
        requestAnimationFrame(startAutoPlay);
        return;
      }

      const onReady = () => {
        if (cancelled) return;
        void attemptAutoPlay();
      };

      if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
        onReady();
      } else {
        video.addEventListener("loadedmetadata", onReady, { once: true });
      }

      video.addEventListener(
        "canplay",
        () => {
          if (cancelled || !video.paused) return;
          void attemptAutoPlay();
        },
        { once: true }
      );
    };

    startAutoPlay();

    return () => {
      cancelled = true;
    };
  }, [autoPlay, src, episodeId, attemptAutoPlay]);

  useEffect(() => {
    if (!autoPlay) return;

    const container = containerRef.current;
    if (!container) return;

    let touchHandler: (() => void) | null = null;

    const timeoutId = setTimeout(() => {
      const video = videoRef.current;
      if (!video || !video.paused) return;

      touchHandler = () => {
        void attemptAutoPlay();
      };

      container.addEventListener("touchstart", touchHandler, { once: true, passive: true });
      container.addEventListener("click", touchHandler, { once: true });
    }, 500);

    return () => {
      clearTimeout(timeoutId);
      if (touchHandler) {
        container.removeEventListener("touchstart", touchHandler);
        container.removeEventListener("click", touchHandler);
      }
    };
  }, [autoPlay, src, episodeId, attemptAutoPlay]);

  useEffect(() => {
    if (
      !countdownVisible ||
      autoplayCanceled ||
      !nextEpisode ||
      nextEpisode.locked ||
      countdownSeconds > 0
    ) {
      return;
    }
    navigateToNext(false);
  }, [
    autoplayCanceled,
    countdownSeconds,
    countdownVisible,
    navigateToNext,
    nextEpisode,
  ]);

  useEffect(() => {
    if (!playing && countdownVisible) {
      setCountdownVisible(false);
      setCountdownSeconds(AUToplay_THRESHOLD);
      countdownStartedRef.current = false;
    }
  }, [countdownVisible, playing]);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      const video = videoRef.current;
      if (!video || video.paused) return;
      const total = resolvePlaybackDuration(video.duration, duration);
      const completed = isEpisodeWatchComplete(video.currentTime, total);
      if (completed) {
        markEpisodeComplete(video.currentTime, total, true);
      }
      void saveProgress(video.currentTime, completed);
    }, 5000);
    return () => clearInterval(interval);
  }, [duration, markEpisodeComplete, saveProgress]);

  useEffect(() => {
    if (!playing) setShowControls(true);
  }, [playing]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = playbackRate;
  }, [playbackRate]);

  useEffect(() => {
    if (isLandscapeSeries) return;

    const updateOrientation = () => {
      const mobile = window.matchMedia("(max-width: 768px)").matches;
      setIsLandscapeMobile(mobile && window.innerWidth > window.innerHeight);
    };
    updateOrientation();
    window.addEventListener("resize", updateOrientation);
    window.addEventListener("orientationchange", updateOrientation);
    return () => {
      window.removeEventListener("resize", updateOrientation);
      window.removeEventListener("orientationchange", updateOrientation);
    };
  }, [isLandscapeSeries]);

  useEffect(() => {
    if (!isLandscapeSeries) return;

    const container = containerRef.current;
    const video = videoRef.current;
    if (!container || !video) return;

    let syncTimer: ReturnType<typeof setTimeout> | null = null;
    let enterInFlight = false;
    let disposed = false;

    const applyFullscreenState = (active: boolean) => {
      if (disposed) return;
      setIsFullscreen(active);
      document.body.classList.toggle("player-fullscreen", active);
    };

    const syncRotateFullscreen = () => {
      if (syncTimer) clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        if (disposed) return;

        const mobile = isMobileViewport();
        const landscape = isDeviceLandscape();
        const active = isLandscapeRotateFullscreenActive(video, container);

        // Desktop: manual fullscreen only — never auto-enter or auto-exit on resize.
        if (!mobile) {
          return;
        }

        if (landscape) {
          if (active || enterInFlight || !canAutoRotateFullscreen(video)) {
            return;
          }
          enterInFlight = true;
          void enterLandscapeRotateFullscreen(video, container)
            .then((entered) => {
              if (!entered && !disposed) {
                applyFullscreenState(false);
              }
            })
            .finally(() => {
              enterInFlight = false;
            });
          return;
        }

        // Mobile portrait: exit rotate-triggered fullscreen.
        if (active) {
          void exitLandscapeRotateFullscreen(video, container).then(() => {
            if (!disposed && !isLandscapeRotateFullscreenActive(video, container)) {
              applyFullscreenState(false);
            }
          });
        }
      }, 200);
    };

    const onWebkitBeginFullscreen = () => applyFullscreenState(true);
    const onWebkitEndFullscreen = () => applyFullscreenState(false);

    video.addEventListener("webkitbeginfullscreen", onWebkitBeginFullscreen);
    video.addEventListener("webkitendfullscreen", onWebkitEndFullscreen);

    syncRotateFullscreen();
    window.addEventListener("orientationchange", syncRotateFullscreen);
    window.addEventListener("resize", syncRotateFullscreen);

    return () => {
      disposed = true;
      if (syncTimer) clearTimeout(syncTimer);
      window.removeEventListener("orientationchange", syncRotateFullscreen);
      window.removeEventListener("resize", syncRotateFullscreen);
      video.removeEventListener("webkitbeginfullscreen", onWebkitBeginFullscreen);
      video.removeEventListener("webkitendfullscreen", onWebkitEndFullscreen);
      void exitLandscapeRotateFullscreen(video, container).finally(() => {
        document.body.classList.remove("player-fullscreen");
      });
    };
  }, [isLandscapeSeries, episodeId, src]);

  useEffect(() => {
    if (!screenfull.isEnabled) return;

    const onChange = () => {
      const active = screenfull.isFullscreen;
      setIsFullscreen(active);
      setCssFullscreen(false);
      document.body.classList.toggle("player-fullscreen", active);
      if (!active) document.body.classList.remove("player-css-fullscreen");
    };

    screenfull.on("change", onChange);
    return () => {
      screenfull.off("change", onChange);
      document.body.classList.remove("player-fullscreen");
    };
  }, []);

  const toggleFullscreen = useCallback(() => {
    const container = containerRef.current;
    const video = videoRef.current;
    if (!container || !video) return;

    fsConfirmCancelRef.current?.();
    fsConfirmCancelRef.current = null;

    // EXIT
    if (
      cssFullscreen ||
      isNativeVideoFullscreen(video) ||
      (screenfull.isEnabled && screenfull.isFullscreen)
    ) {
      maintainFsAcrossEpisodeRef.current = false;
      fsSessionRef.current = false;
      void (async () => {
        await exitPlayerFullscreen(video, container);
        setIsFullscreen(false);
        setCssFullscreen(false);
      })();
      return;
    }

    // ENTER — WebKit fullscreen MUST stay synchronous with the tap (user gesture)
    if (tryEnterNativeVideoFullscreen(video)) {
      fsSessionRef.current = true;
      fsConfirmCancelRef.current = confirmNativeOrCssFallback(
        video,
        container,
        () => {
          setIsFullscreen(true);
          setCssFullscreen(false);
          fsSessionRef.current = true;
          fsConfirmCancelRef.current = null;
        },
        () => {
          setIsFullscreen(true);
          setCssFullscreen(true);
          fsSessionRef.current = true;
          fsConfirmCancelRef.current = null;
        }
      );
      return;
    }

    // Screenfull / CSS fallback (async OK — not iOS native gesture-bound)
    void (async () => {
      const result = await togglePlayerFullscreen(video, container, false);
      if (result.mode === "exit") {
        setIsFullscreen(false);
        setCssFullscreen(false);
        fsSessionRef.current = false;
        return;
      }
      setIsFullscreen(true);
      setCssFullscreen(result.custom);
      fsSessionRef.current = true;
    })();
  }, [cssFullscreen]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;

      const video = videoRef.current;
      if (!video || loadError) return;
      if (!fsSessionRef.current && !isRendered(containerRef.current)) return;

      switch (event.key) {
        case " ":
          event.preventDefault();
          togglePlay();
          break;
        case "ArrowLeft":
          event.preventDefault();
          skip(-5);
          break;
        case "ArrowRight":
          event.preventDefault();
          skip(5);
          break;
        case "ArrowUp":
          event.preventDefault();
          video.volume = Math.min(1, video.volume + 0.1);
          setVolume(video.volume);
          video.muted = false;
          setMuted(false);
          persistAudioPreference(true);
          setShowTapForSound(false);
          break;
        case "ArrowDown":
          event.preventDefault();
          video.volume = Math.max(0, video.volume - 0.1);
          setVolume(video.volume);
          break;
        case "m":
        case "M": {
          const nextMuted = !video.muted;
          video.muted = nextMuted;
          setMuted(nextMuted);
          if (nextMuted) {
            persistAudioPreference(false);
          } else {
            persistAudioPreference(true);
            setShowTapForSound(false);
          }
          break;
        }
        case "f":
        case "F":
          void toggleFullscreen();
          break;
        default:
          if (/^[0-9]$/.test(event.key)) {
            const pct = Number(event.key) / 10;
            if (video.duration) {
              video.currentTime = video.duration * pct;
            }
          }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [loadError, skip, togglePlay, toggleFullscreen]);

  // A hidden (display:none) or fully off-screen player must never be heard.
  useEffect(() => {
    const video = videoRef.current;
    const container = containerRef.current;
    if (!video || !container) return;
    const inFullscreen = () => fsSessionRef.current || isNativeVideoFullscreen(video);
    const onPlay = () => {
      if (!inFullscreen() && !isRendered(container)) video.pause();
    };
    video.addEventListener("play", onPlay);
    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver((entries) => {
        const entry = entries[entries.length - 1];
        if (entry && !entry.isIntersecting && !video.paused && !inFullscreen()) video.pause();
      });
      observer.observe(container);
    }
    if (!video.paused && !inFullscreen() && !isRendered(container)) video.pause();
    return () => {
      video.removeEventListener("play", onPlay);
      observer?.disconnect();
    };
  }, [loadError]);

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !video.muted;
    video.muted = nextMuted;
    setMuted(nextMuted);
    if (nextMuted) {
      persistAudioPreference(false);
    } else {
      persistAudioPreference(true);
      setShowTapForSound(false);
    }
  };

  const unmuteFromTap = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = false;
    setMuted(false);
    persistAudioPreference(true);
    setShowTapForSound(false);
  };

  const handleSeek = (value: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = value;
    setCurrentTime(value);
    if (duration - value > AUToplay_THRESHOLD && !autoplayCanceled) {
      setCountdownVisible(false);
      setCountdownSeconds(AUToplay_THRESHOLD);
      countdownStartedRef.current = false;
    }
  };

  const handleTimeUpdate = (time: number, total: number) => {
    setCurrentTime(time);

    if (customCaptionOverlay) {
      const video = videoRef.current;
      if (video && selectedCaptionLang) {
        const track = findSelectedTextTrack(video, selectedCaptionLang, tracks);
        setCaptionText(extractActiveCueText(track, time));
      } else {
        setCaptionText("");
      }
    }

    maybeMarkEpisodeComplete(time, total);

    if (
      !playing ||
      !playbackReadyRef.current ||
      autoplayCanceled ||
      !nextEpisode ||
      loadError ||
      showEndOfSeries ||
      showEndCatalogPaywall ||
      !Number.isFinite(total) ||
      total <= AUToplay_THRESHOLD + 1 ||
      !Number.isFinite(time) ||
      time < 1
    ) {
      return;
    }

    const remaining = total - time;
    if (remaining > AUToplay_THRESHOLD) {
      if (countdownVisible) {
        setCountdownVisible(false);
        setCountdownSeconds(AUToplay_THRESHOLD);
        countdownStartedRef.current = false;
      }
      // Drop near-end swipe nudge once we're no longer in the last 5s
      // (keep intro hint on its own timer).
      if (
        feedMode &&
        !hasLearnedFeedSwipeUp() &&
        !swipeHintLearned &&
        !swipeIntroTimerRef.current
      ) {
        setSwipeHintVisible(false);
      }
      return;
    }

    // Near episode end — nudge swipe if user hasn't learned it yet
    if (
      feedMode &&
      nextEpisode &&
      !hasLearnedFeedSwipeUp() &&
      !swipeHintLearned
    ) {
      setSwipeHintVisible(true);
    }

    if (remaining <= 0) return;

    const secs = Math.ceil(remaining);
    if (!countdownVisible) {
      setCountdownVisible(true);
      if (!countdownStartedRef.current && !nextEpisode.locked) {
        countdownStartedRef.current = true;
        autoplayLog("[autoplay] countdown_started", {
          episodeId,
          nextEpisodeId: nextEpisode.id,
        });
      }
    }
    if (!nextEpisode.locked) {
      setCountdownSeconds(secs);
    }
  };

  const handleEnded = () => {
    setPlaying(false);
    markEpisodeComplete(undefined, undefined, true);
    void saveProgress(duration, true);

    if (nextEpisode && !autoplayCanceled && !navigatedRef.current) {
      if (nextEpisode.locked) {
        setCountdownVisible(false);
        if (feedMode) {
          navigatedRef.current = true;
          maintainFsAcrossEpisodeRef.current = false;
          void (async () => {
            await exitFullscreenForPaywall();
            onFeedLockedNext?.();
          })();
        } else {
          setShowEndPaywall(true);
        }
        autoplayLog("[autoplay] paywall_before_locked_episode", {
          episodeId,
          nextEpisodeId: nextEpisode.id,
        });
        return;
      }
      setCountdownVisible(false);
      navigateToNext(false);
      return;
    }

    setCountdownVisible(false);

    if (!nextEpisode) {
      if (isSubscribed) {
        setShowEndOfSeries(true);
        autoplayLog("[autoplay] series_completed", { seriesSlug });
      } else {
        navigatedRef.current = true;
        maintainFsAcrossEpisodeRef.current = false;
        void (async () => {
          if (feedMode) {
            await exitFullscreenForPaywall();
          }
          setShowEndCatalogPaywall(true);
        })();
        autoplayLog("[autoplay] end_catalog_paywall", { episodeId, seriesSlug });
      }
      return;
    }
  };

  const handleSurfaceTap = (clientX: number, width: number, left: number) => {
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
      const isLeft = clientX < left + width / 2;
      skip(isLeft ? -10 : 10);
      lastTapRef.current = 0;
      return;
    }

    lastTapRef.current = now;
    tapTimerRef.current = setTimeout(() => {
      if (feedMode) {
        setShowControls(true);
        return;
      }
      setShowControls((visible) => {
        const next = !visible;
        if (next && playing) {
          hideTimerRef.current = setTimeout(() => setShowControls(false), 3000);
        }
        return next;
      });
    }, 280);
  };
  const handleSurfaceTapRef = useRef(handleSurfaceTap);
  handleSurfaceTapRef.current = handleSurfaceTap;

  const requestFeedNavigate = useCallback(
    async (
      deltaOrIndex: number,
      reason: string,
      mode: "step" | "jump" = "step"
    ) => {
      const video = videoRef.current;
      if (video && !video.muted) persistAudioPreference(true);
      if (video) persistProgressBeforeLeave();

      const inFs =
        isFullscreen ||
        cssFullscreen ||
        (video ? isNativeVideoFullscreen(video) : false);

      if (mode === "jump") {
        const target = feedEpisodes[deltaOrIndex];
        if (!target) return;
        if (target.locked) {
          maintainFsAcrossEpisodeRef.current = false;
          await exitFullscreenForPaywall();
          onFeedJumpTo?.(deltaOrIndex);
          setShowFeedEpisodeSheet(false);
          return;
        }
        if (inFs) {
          maintainFsAcrossEpisodeRef.current = true;
          fsLog("binge-advance", { reason, episodeId, index: deltaOrIndex });
        }
        const result = onFeedJumpTo?.(deltaOrIndex) ?? "noop";
        if (result === "paywall") {
          maintainFsAcrossEpisodeRef.current = false;
          await exitFullscreenForPaywall();
        }
        setShowFeedEpisodeSheet(false);
        return;
      }

      const delta = deltaOrIndex;
      if (delta > 0 && nextEpisode?.locked) {
        markFeedSwipeUpLearned();
        setSwipeHintLearned(true);
        setSwipeHintVisible(false);
        maintainFsAcrossEpisodeRef.current = false;
        await exitFullscreenForPaywall();
        onFeedStep?.(1);
        return;
      }

      if (inFs) {
        maintainFsAcrossEpisodeRef.current = true;
        fsLog("binge-advance", {
          reason,
          episodeId,
          delta,
        });
      }

      const result = onFeedStep?.(delta) ?? "noop";
      if (delta > 0 && result !== "noop") {
        markFeedSwipeUpLearned();
        setSwipeHintLearned(true);
        setSwipeHintVisible(false);
      }
      if (result === "paywall") {
        maintainFsAcrossEpisodeRef.current = false;
        await exitFullscreenForPaywall();
      }
    },
    [
      cssFullscreen,
      episodeId,
      exitFullscreenForPaywall,
      feedEpisodes,
      isFullscreen,
      nextEpisode?.locked,
      onFeedJumpTo,
      onFeedStep,
      persistProgressBeforeLeave,
    ]
  );

  // Reliable feed swipe: non-passive touchmove + touch-action:none on the surface
  useEffect(() => {
    if (!feedMode) return;
    const el = swipeSurfaceRef.current;
    if (!el) return;

    let start: { x: number; y: number } | null = null;
    let tracking = false;

    const onStart = (e: globalThis.TouchEvent) => {
      const touch = e.touches[0];
      if (!touch) return;
      start = { x: touch.clientX, y: touch.clientY };
      tracking = true;
    };

    const onMove = (e: globalThis.TouchEvent) => {
      if (!tracking || !start) return;
      const touch = e.touches[0];
      if (!touch) return;
      const dy = touch.clientY - start.y;
      const dx = touch.clientX - start.x;
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
        e.preventDefault();
      }
    };

    const onEnd = (e: globalThis.TouchEvent) => {
      const touch = e.changedTouches[0];
      const from = start;
      start = null;
      tracking = false;
      if (!touch || !from) return;

      const dx = touch.clientX - from.x;
      const dy = touch.clientY - from.y;
      if (Math.abs(dy) > 40 && Math.abs(dy) > Math.abs(dx) * 1.1) {
        if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
        void requestFeedNavigate(
          dy < 0 ? 1 : -1,
          dy < 0 ? "swipe-up" : "swipe-down"
        );
        return;
      }

      const rect = el.getBoundingClientRect();
      handleSurfaceTapRef.current(touch.clientX, rect.width, rect.left);
    };

    const onCancel = () => {
      start = null;
      tracking = false;
    };

    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd, { passive: true });
    el.addEventListener("touchcancel", onCancel, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onCancel);
    };
  }, [feedMode, requestFeedNavigate]);

  const onSurfaceClick = (event: MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    handleSurfaceTap(event.clientX, rect.width, rect.left);
  };

  const objectFitClass = isLandscapeSeries
    ? isFullscreen
      ? "object-cover"
      : "object-contain"
    : feedMode || (fitToScreen && isLandscapeMobile)
      ? "object-cover"
      : "object-contain";

  const iconClass = "h-6 w-6 fill-white md:h-5 md:w-5";

  const containerClassName = [
    "rw-player-fs-root",
    fillContainer
      ? `relative h-full min-h-full w-full overflow-hidden bg-black ${
          isFullscreen || cssFullscreen ? "fixed inset-0 z-[2147483646]" : ""
        }`
      : isLandscapeSeries
        ? `relative mx-auto w-full overflow-hidden rounded-xl bg-black ${
            isFullscreen || cssFullscreen
              ? "fixed inset-0 z-[2147483646] max-h-none max-w-none rounded-none"
              : "aspect-video"
          }`
        : `relative mx-auto w-full max-w-md overflow-hidden rounded-xl bg-black ${
            isFullscreen || cssFullscreen
              ? "fixed inset-0 z-[2147483646] max-h-none max-w-none rounded-none"
              : "max-h-[calc(100dvh-5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] aspect-[9/16]"
          }`,
  ].join(" ");

  const playerContent = (
    <>
      {loadError ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black p-6 text-center">
          <p className="text-base text-gray-300">
            Connection issue. Tap to retry.
          </p>
          <button type="button" onClick={retryLoad} className="rw-btn-primary min-h-11 px-6 text-sm">
            Try again
          </button>
        </div>
      ) : (
        <>
          <div
            ref={swipeSurfaceRef}
            className={`absolute inset-0 z-10 ${feedMode ? "touch-none" : ""}`}
            onClick={onSurfaceClick}
            aria-hidden
          />

          {feedMode && (
            <div className="pointer-events-none absolute right-2 top-1/2 z-40 flex -translate-y-1/2 flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => void requestFeedNavigate(-1, "prev-button")}
                disabled={feedEpisodeIndex <= 0}
                className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur-sm transition enabled:active:scale-95 disabled:opacity-30"
                aria-label="Previous episode"
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5 fill-current" aria-hidden>
                  <path d="M12 8l6 6H6l6-6z" />
                </svg>
              </button>
              <button
                type="button"
                onClick={() => void requestFeedNavigate(1, "next-button")}
                disabled={feedEpisodeIndex >= Math.max(feedEpisodes.length - 1, 0)}
                className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur-sm transition enabled:active:scale-95 disabled:opacity-30"
                aria-label="Next episode"
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5 fill-current" aria-hidden>
                  <path d="M12 16l-6-6h12l-6 6z" />
                </svg>
              </button>
              {feedEpisodes.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowFeedEpisodeSheet(true)}
                  className="pointer-events-auto mt-1 flex min-h-11 items-center justify-center rounded-full border border-white/15 bg-black/55 px-3 text-[11px] font-semibold uppercase tracking-wide text-white backdrop-blur-sm transition active:scale-95"
                  aria-label="Episodes list"
                >
                  Eps
                </button>
              )}
            </div>
          )}

          <video
            ref={videoRef}
            className={`rw-video-element relative z-0 h-full w-full bg-black ${objectFitClass}`}
            poster={poster ?? undefined}
            crossOrigin="anonymous"
            playsInline
            preload="metadata"
            onTimeUpdate={(e) =>
              handleTimeUpdate(e.currentTarget.currentTime, e.currentTarget.duration)
            }
            onLoadedMetadata={(e) => {
              setDuration(e.currentTarget.duration);
              setIsInitialLoad(false);
              if (autoPlay) {
                void attemptAutoPlay();
              }
            }}
            onWaiting={() => setIsBuffering(true)}
            onPlaying={() => {
              setIsBuffering(false);
              setIsInitialLoad(false);
              playbackReadyRef.current = true;
              const video = videoRef.current;
              if (video && !video.muted) {
                persistAudioPreference(true);
              }
            }}
            onCanPlay={() => setIsBuffering(false)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={handleEnded}
          >
            {tracks.map((track) => (
              <track
                key={track.languageCode}
                kind="subtitles"
                src={track.src}
                srcLang={track.languageCode}
                label={track.languageLabel}
              />
            ))}
          </video>

          {(isInitialLoad || isBuffering) && (
            <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-5 bg-black/50">
              <ReelWaliaLogo variant="lockup" scale="loading" className="animate-pulse" />
              <LoadingSpinner className="h-7 w-7" label="Loading video" />
            </div>
          )}

          {showTapForSound && (
            <button
              type="button"
              onClick={unmuteFromTap}
              className="pointer-events-auto absolute left-1/2 top-[max(1rem,env(safe-area-inset-top))] z-40 -translate-x-1/2 rounded-full border border-white/15 bg-black/50 px-3 py-1.5 text-xs text-white backdrop-blur-md"
            >
              Tap for sound
            </button>
          )}

          {!playing && !isInitialLoad && !showEndOfSeries && !showEndCatalogPaywall && (
            <button
              type="button"
              onClick={togglePlay}
              className="absolute inset-0 z-20 flex items-center justify-center"
              aria-label="Play episode"
            >
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-black/60 ring-2 ring-white/30">
                <svg viewBox="0 0 24 24" className="ml-1 h-8 w-8 fill-white">
                  <path d="M8 5v14l11-7z" />
                </svg>
              </span>
            </button>
          )}

          {(countdownVisible || showEndPaywall) &&
            nextEpisode &&
            !showEndOfSeries &&
            !showEndCatalogPaywall && (
            <AutoplayOverlay
              nextEpisode={nextEpisode}
              seriesSlug={seriesSlug}
              countdownSeconds={countdownSeconds}
              isAuthenticated={isAuthenticated}
              autoOpenPaywall={showEndPaywall}
              onCancel={handleCancelAutoplay}
            />
          )}

          {showEndOfSeries && (
            <EndOfSeriesOverlay
              seriesTitle={seriesTitle}
              seriesSlug={seriesSlug}
              otherSeries={otherSeries}
            />
          )}

          {customCaptionOverlay &&
            selectedCaptionLang &&
            captionText &&
            !showEndPaywall &&
            !showEndOfSeries &&
            !showEndCatalogPaywall &&
            !showCaptionMenu &&
            !showSpeedMenu && (
            <div
              className={`pointer-events-none absolute left-1/2 z-[51] -translate-x-1/2 text-center transition-[bottom] duration-300 ease-out ${
                feedMode ? "w-[min(78%,calc(100%-5.75rem))]" : "w-[min(86%,28rem)]"
              }`}
              style={{ bottom: captionBottom }}
              aria-live="polite"
              data-caption-overlay
            >
              <p
                className="inline-block max-w-full whitespace-pre-line rounded-md bg-black/70 px-2.5 py-1 text-[clamp(15px,3.9vh,21px)] font-bold leading-[1.34] text-white"
                style={{
                  fontFamily: "var(--font-caption), var(--font-sans), sans-serif",
                }}
              >
                {captionText}
              </p>
            </div>
          )}

          {feedMode && nextEpisode && (
            <FeedSwipeHint
              visible={swipeHintVisible && !hasLearnedFeedSwipeUp() && !swipeHintLearned}
              lockedNext={!!nextEpisode.locked}
            />
          )}

          {feedMode && (
            <FeedEpisodeSheet
              open={showFeedEpisodeSheet}
              episodes={feedEpisodes}
              currentEpisodeId={episodeId}
              onClose={() => setShowFeedEpisodeSheet(false)}
              onSelect={(index) => {
                void requestFeedNavigate(index, "episode-list", "jump");
              }}
            />
          )}

          <div
            data-player-controls
            className={`pointer-events-none absolute inset-x-0 bottom-0 z-50 bg-gradient-to-t from-black/95 via-black/60 to-transparent pt-16 transition-opacity duration-300 ${
              showControls ? "opacity-100" : "opacity-0"
            }`}
          >
            <div className="pointer-events-auto px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
              <input
                type="range"
                min={0}
                max={duration || 0}
                step={0.1}
                value={currentTime}
                onChange={(e) => handleSeek(Number(e.target.value))}
                className="rw-player-progress mb-3 w-full"
                aria-label="Seek"
              />

              <div className="flex items-center justify-between gap-1 text-white">
                <div className="flex items-center gap-0.5">
                  <ControlButton label={playing ? "Pause" : "Play"} onClick={togglePlay}>
                    {playing ? (
                      <svg viewBox="0 0 24 24" className={iconClass}>
                        <path d="M6 5h4v14H6V5zm8 0h4v14h-4V5z" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 24 24" className={iconClass}>
                        <path d="M8 5v14l11-7z" />
                      </svg>
                    )}
                  </ControlButton>

                  <ControlButton label="Skip back 10 seconds" onClick={() => skip(-10)}>
                    <svg viewBox="0 0 24 24" className={iconClass}>
                      <path d="M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z" />
                    </svg>
                  </ControlButton>

                  <ControlButton label="Skip forward 10 seconds" onClick={() => skip(10)}>
                    <svg viewBox="0 0 24 24" className={iconClass}>
                      <path d="M12 5V1l5 5-5 5V7c-3.31 0-6 2.69-6 6s2.69 6 6 6 6-2.69 6-6h2c0 4.42-3.58 8-8 8s-8-3.58-8-8 3.58-8 8-8z" />
                    </svg>
                  </ControlButton>

                  <ControlButton
                    label={muted ? "Unmute" : "Mute"}
                    onClick={toggleMute}
                  >
                    {muted ? (
                      <svg viewBox="0 0 24 24" className={iconClass}>
                        <path d="M16.5 12A4.5 4.5 0 0014 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.796 8.796 0 0021 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 003.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 24 24" className={iconClass}>
                        <path d="M3 10v4h4l5 5V5L7 10H3zm13.5 2A4.5 4.5 0 0014 7.97v8.06c1.48-.73 2.5-2.25 2.5-4.03z" />
                      </svg>
                    )}
                  </ControlButton>

                  <span className="hidden min-w-[4.5rem] text-sm tabular-nums text-gray-200 sm:inline">
                    {formatTime(currentTime)} / {formatTime(duration)}
                  </span>
                </div>

                <div className="flex items-center gap-0.5">
                  <span className="text-sm tabular-nums text-gray-200 sm:hidden">
                    {formatTime(currentTime)}
                  </span>

                  <div className="relative hidden items-center gap-2 md:flex">
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={muted ? 0 : volume}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        const video = videoRef.current;
                        if (!video) return;
                        video.volume = v;
                        video.muted = v === 0;
                        setVolume(v);
                        setMuted(v === 0);
                        if (v > 0) {
                          persistAudioPreference(true);
                          setShowTapForSound(false);
                        }
                      }}
                      className="rw-player-progress w-20"
                      aria-label="Volume"
                    />
                  </div>

                  {isLandscapeMobile && !isLandscapeSeries && (
                    <ControlButton
                      label={fitToScreen ? "Fit video" : "Fill screen"}
                      onClick={() => setFitToScreen((v) => !v)}
                      active={fitToScreen}
                    >
                      <span className="text-xs font-bold">{fitToScreen ? "FIT" : "FILL"}</span>
                    </ControlButton>
                  )}

                  <div className="relative">
                    <ControlButton
                      label="Playback speed"
                      onClick={() => setShowSpeedMenu((v) => !v)}
                      active={playbackRate !== 1}
                    >
                      <span className="text-xs font-bold">{playbackRate}x</span>
                    </ControlButton>
                    {showSpeedMenu && (
                      <div className="absolute bottom-12 right-0 min-w-[5rem] rounded-lg border border-white/10 bg-black/95 py-1 shadow-lg">
                        {SPEEDS.map((speed) => (
                          <button
                            key={speed}
                            type="button"
                            onClick={() => {
                              setPlaybackRate(speed);
                              setShowSpeedMenu(false);
                            }}
                            className={`block w-full px-4 py-2 text-left text-sm hover:bg-white/10 ${
                              playbackRate === speed ? "text-obsidian-red" : "text-white"
                            }`}
                          >
                            {speed}x
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {tracks.length > 0 && (
                    <div className="relative">
                      <ControlButton
                        label="Subtitles"
                        onClick={() => {
                          setShowCaptionMenu((v) => !v);
                          setShowSpeedMenu(false);
                        }}
                        active={!!selectedCaptionLang}
                      >
                        <span className="text-xs font-bold">CC</span>
                      </ControlButton>
                      {showCaptionMenu && (
                        <div className="absolute bottom-12 right-0 min-w-[9rem] rounded-lg border border-white/10 bg-black/95 py-1 shadow-lg">
                          <button
                            type="button"
                            onClick={() => selectCaptionLang(null)}
                            className={`block w-full px-4 py-2 text-left text-sm hover:bg-white/10 ${
                              !selectedCaptionLang ? "text-obsidian-red" : "text-white"
                            }`}
                          >
                            Off
                          </button>
                          {tracks.map((track) => (
                            <button
                              key={track.languageCode}
                              type="button"
                              onClick={() => selectCaptionLang(track.languageCode)}
                              className={`block w-full px-4 py-2 text-left text-sm hover:bg-white/10 ${
                                selectedCaptionLang === track.languageCode
                                  ? "text-obsidian-red"
                                  : "text-white"
                              }`}
                            >
                              {track.languageLabel}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <ControlButton
                    label="Fullscreen"
                    onClick={(event) => {
                      event.stopPropagation();
                      toggleFullscreen();
                    }}
                  >
                    <svg viewBox="0 0 24 24" className={iconClass}>
                      <path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z" />
                    </svg>
                  </ControlButton>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );

  return (
    <>
      <div
        ref={containerRef}
        className={containerClassName}
        onMouseMove={() => bumpControls()}
      >
        {playerContent}
      </div>

      <PaywallModal
        open={showEndCatalogPaywall}
        onClose={() => setShowEndCatalogPaywall(false)}
        episodeId={episodeId}
        seriesSlug={seriesSlug}
        trigger="end_of_final_episode"
        copyVariant="end_of_final_episode"
        isAuthenticated={isAuthenticated}
      />
    </>
  );
}
