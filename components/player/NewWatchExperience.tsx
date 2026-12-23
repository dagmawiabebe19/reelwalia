"use client";

import { useT } from "#i18n";
import { useRouter } from "next/navigation";
import screenfull from "screenfull";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PaywallModal } from "@/components/PaywallModal";
import { useSyncPaywallOpen, usePaywallOpen } from "@/components/watch/PaywallOpenContext";
import { DesktopWatch } from "@/components/player/DesktopWatch";
import { PhoneFeed } from "@/components/player/PhoneFeed";
import {
  PlayerContext,
  type NavMethod,
  type PaywallState,
  type PlayerApi,
} from "@/components/player/PlayerContext";
import { isEpisodeFree, resolveViewerFreeEpisodeCount } from "@/lib/access";
import { reportAnalyticsEvent } from "@/lib/analytics/client-event";
import { isEpisodeWatchComplete, resolvePlaybackDuration } from "@/lib/analytics/episode-complete";
import { trackEpisodeAdvanced, trackEpisodeCompleted, trackEpisodeStarted } from "@/lib/analytics/funnel";
import { trackPlayerEvent } from "@/lib/analytics/player-events";
import {
  CAPTION_LANG_STORAGE_KEY,
  readForceCaptionsParam,
  resolveCaptionChoice,
  captionPreferences,
} from "@/lib/captions/player-choice";
import { canUseWebkitVideoFullscreen, isIOSDevice, isNativeVideoFullscreen } from "@/lib/landscape-rotate-fullscreen";
import { seasonEpisodeNumbers } from "@/lib/player/season-label";
import { resolveEpisodeAspect, shapeOf } from "@/lib/player/orientation";
import { PlaybackController, type ControllerState } from "@/lib/player/playback-controller";
import { readEpisodePositions, resumePosition, saveEpisodePosition } from "@/lib/player/resume";
import {
  readLikes,
  readSoundChoice,
  readSpeed,
  readVolume,
  saveLikes,
  saveSoundChoice,
  saveSpeed,
  saveVolume,
} from "@/lib/player/settings";
import type { NewWatchData, PlayerCaptionTrack, PlayerEpisode } from "@/lib/player/types";
import { consumeUnmutedIntent, persistAudioPreference } from "@/lib/watch-playback";
import { readCheckoutRetryGuide, type CheckoutRetryGuide } from "@/lib/stripe/checkout-hints";

const COUNTDOWN_SECONDS = 5;
const ACCESS_POLL_INTERVAL_MS = 2000;
const ACCESS_POLL_LIMIT_MS = 45_000;

type Surface = "phone" | "desktop";

function detectSurface(): Surface {
  const width = window.innerWidth;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  if (width < 768) return "phone";
  if (coarse && width < 1024) return "phone";
  return "desktop";
}

function readStoredCaptionLang(): string | null {
  try {
    return localStorage.getItem(CAPTION_LANG_STORAGE_KEY) ?? sessionStorage.getItem(CAPTION_LANG_STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeCaptionLang(lang: string | null) {
  try {
    const value = lang ?? "off";
    localStorage.setItem(CAPTION_LANG_STORAGE_KEY, value);
    sessionStorage.setItem(CAPTION_LANG_STORAGE_KEY, value);
  } catch {
    // private mode
  }
}

function sessionQuery(): string {
  if (typeof window === "undefined") return "";
  const sessionId = new URLSearchParams(window.location.search).get("session_id");
  return sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : "";
}

function postProgress(episodeId: string, seriesId: string, seconds: number, completed: boolean) {
  try {
    void fetch("/api/watch/progress", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ episodeId, seriesId, progressSeconds: Math.floor(seconds), completed }),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // non-blocking
  }
}

export function NewWatchExperience({
  header,
  syncUrl = true,
  ...props
}: NewWatchData & { header?: ReactNode; syncUrl?: boolean }) {
  const siteLocale = useT().locale;
  const router = useRouter();
  const { series, episodes, isAuthenticated, isSubscribed } = props;
  const [surface, setSurface] = useState<Surface | null>(null);
  const [index, setIndex] = useState(() =>
    Math.max(0, episodes.findIndex((ep) => ep.id === props.initialEpisodeId))
  );
  const current = episodes[index] ?? episodes[0];
  const indexRef = useRef(index);
  indexRef.current = index;
  const episodesRef = useRef(episodes);
  episodesRef.current = episodes;

  const [controller] = useState(() => new PlaybackController({ soundOn: false }));
  const [ctrl, setCtrl] = useState<ControllerState>(() => controller.getState());
  const [reducedMotion, setReducedMotion] = useState(false);
  const [measured, setMeasured] = useState<Record<string, { width: number; height: number }>>({});
  const [captions, setCaptions] = useState<Record<string, PlayerCaptionTrack[]>>(() => ({
    [props.initialEpisodeId]: props.initialCaptionTracks,
  }));
  const [savedCaptionLang, setSavedCaptionLang] = useState<string | null | undefined>(undefined);
  const [forceCaptions, setForceCaptions] = useState<string | boolean | null>(null);
  const [speed, setSpeedState] = useState(1);
  const [volume, setVolumeState] = useState(1);
  const [liked, setLiked] = useState<Set<string>>(() => new Set());
  const [inWatchlist, setInWatchlist] = useState(props.inWatchlist);
  const [paywall, setPaywall] = useState<PaywallState | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [countdownCanceled, setCountdownCanceled] = useState(false);
  const [endOfSeries, setEndOfSeries] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [sheet, setSheet] = useState<PlayerApi["sheet"]>(null);
  const [videos, setVideos] = useState<Map<string, HTMLVideoElement>>(() => new Map());
  const fullscreenHostRef = useRef<HTMLElement | null>(null);
  const positionsRef = useRef<Record<string, { seconds: number; duration: number }>>({});
  const [retryGuide, setRetryGuide] = useState<CheckoutRetryGuide | null>(null);
  const [awaitingAccess, setAwaitingAccess] = useState(false);

  const activeVideo = current && !current.locked ? videos.get(current.id) ?? null : null;
  const videosRef = useRef(videos);
  videosRef.current = videos;
  const countdownCanceledRef = useRef(countdownCanceled);
  countdownCanceledRef.current = countdownCanceled;
  const goToRef = useRef<(target: number, method: NavMethod) => void>(() => undefined);
  const exitFullscreenRef = useRef<() => Promise<void>>(async () => undefined);

  useLayoutEffect(() => {
    setSurface(detectSurface());
    positionsRef.current = readEpisodePositions();
    setLiked(readLikes());
    setSpeedState(readSpeed());
    setVolumeState(readVolume());
    setSavedCaptionLang(readStoredCaptionLang());
    setForceCaptions(readForceCaptionsParam());
    // Sound by default (browsers fall back to muted + "Tap for sound"); an explicit mute sticks.
    consumeUnmutedIntent();
    controller.setSoundOn(readSoundChoice() !== "off");
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(motion.matches);
    const onMotion = () => setReducedMotion(motion.matches);
    motion.addEventListener?.("change", onMotion);
    const onResize = () => setSurface(detectSurface());
    window.addEventListener("resize", onResize);
    return () => {
      motion.removeEventListener?.("change", onMotion);
      window.removeEventListener("resize", onResize);
    };
  }, [controller]);

  useEffect(() => controller.subscribe(setCtrl), [controller]);
  useEffect(() => () => controller.destroy(), [controller]);

  // ---- paywall / blocks -------------------------------------------------
  const { isPaywallOpen } = usePaywallOpen();
  useSyncPaywallOpen(Boolean(paywall));
  useEffect(() => {
    if (isPaywallOpen) controller.block("paywall");
    else controller.unblock("paywall");
  }, [controller, isPaywallOpen]);

  useEffect(() => {
    if (sheet === "chat") controller.block("chat");
    else controller.unblock("chat");
  }, [controller, sheet]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") controller.block("hidden");
      else controller.unblock("hidden");
    };
    const onPageHide = () => controller.block("leaving");
    const onPageShow = () => controller.unblock("leaving", { resume: false });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [controller]);

  // Opening episode is locked: same behaviour as the classic page.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const retry = readCheckoutRetryGuide(params);
    const pendingCheckout = params.get("subscribed") === "true" || Boolean(params.get("session_id"));
    setRetryGuide(retry);
    const opening = episodesRef.current[indexRef.current];
    if (!opening?.locked) return;
    if (pendingCheckout && !retry) {
      setAwaitingAccess(true);
      return;
    }
    setPaywall({ episodeId: opening.id, trigger: "direct_navigation" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Back from checkout but access not visible yet: poll the stream endpoint until the
  // payment lands, then refresh the server data in place so playback starts without a reload.
  useEffect(() => {
    if (!awaitingAccess) return;
    if (!current.locked) {
      setAwaitingAccess(false);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    let attempts = 0;
    const check = async () => {
      attempts += 1;
      let granted = false;
      try {
        const res = await fetch(`/api/episodes/${current.id}/stream${sessionQuery()}`, {
          credentials: "same-origin",
          cache: "no-store",
        });
        granted = res.ok;
      } catch {
        // network blip: try again
      }
      if (cancelled) return;
      if (granted) {
        router.refresh();
        return;
      }
      if (Date.now() - started < ACCESS_POLL_LIMIT_MS) {
        // Access can also arrive through a path the stream check doesn't see.
        if (attempts % 3 === 0) router.refresh();
        timer = setTimeout(check, ACCESS_POLL_INTERVAL_MS);
        return;
      }
      setAwaitingAccess(false);
      router.refresh();
    };
    timer = setTimeout(check, 1200);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [awaitingAccess, current.id, current.locked, router]);

  // Unlocked in place (refresh after payment): close the sheet and play.
  useEffect(() => {
    if (paywall && !current.locked && paywall.episodeId === current.id && paywall.trigger !== "end_of_final_episode") {
      setPaywall(null);
    }
  }, [current.id, current.locked, paywall]);

  // ---- active episode -----------------------------------------------------
  useEffect(() => {
    if (current.locked) controller.setActive(null, { autoplay: false });
    else if (controller.getState().activeId !== current.id) controller.setActive(current.id);
  }, [controller, current.id, current.locked]);

  const registerVideo = useCallback(
    (episodeId: string, video: HTMLVideoElement) => {
      const unregister = controller.register(episodeId, video);
      setVideos((prev) => {
        if (prev.get(episodeId) === video) return prev;
        const next = new Map(prev);
        next.set(episodeId, video);
        return next;
      });
      return () => {
        unregister();
        setVideos((prev) => {
          if (prev.get(episodeId) !== video) return prev;
          const next = new Map(prev);
          next.delete(episodeId);
          return next;
        });
      };
    },
    [controller]
  );

  const startPositionFor = useCallback(
    (episode: PlayerEpisode) => {
      if (episode.id === props.initialEpisodeId && props.isBinge) return 0;
      const saved = positionsRef.current[episode.id]?.seconds ?? null;
      const server =
        episode.id === props.initialEpisodeId
          ? props.initialProgress
          : episode.completed
            ? 0
            : episode.progressSeconds;
      return resumePosition({ saved, server, duration: episode.durationSeconds });
    },
    [props.initialEpisodeId, props.initialProgress, props.isBinge]
  );

  const persistPosition = useCallback(
    (episode: PlayerEpisode, video: HTMLVideoElement | null, sendServer: boolean) => {
      if (!video || episode.locked) return;
      const t = video.currentTime;
      if (!Number.isFinite(t) || t <= 0) return;
      const duration = resolvePlaybackDuration(video.duration, episode.durationSeconds ?? 0);
      saveEpisodePosition(episode.id, t, duration);
      positionsRef.current[episode.id] = { seconds: t, duration };
      if (sendServer && isAuthenticated) postProgress(episode.id, series.id, t, isEpisodeWatchComplete(t, duration));
    },
    [isAuthenticated, series.id]
  );

  const goTo = useCallback(
    (target: number, method: NavMethod) => {
      const list = episodesRef.current;
      const from = list[indexRef.current];
      const to = list[target];
      if (!to || target === indexRef.current) return;
      persistPosition(from, videos.get(from.id) ?? null, true);
      if (method !== "auto") controller.primeForGesture();
      // Inside the gesture: start the next episode now so iOS allows sound.
      if (to.locked) controller.setActive(null, { autoplay: false });
      else controller.setActive(to.id);
      indexRef.current = target;
      setIndex(target);
      setCountdown(null);
      setCountdownCanceled(false);
      setEndOfSeries(false);
      trackEpisodeAdvanced({
        from_episode_id: from.id,
        to_episode_id: to.id,
        series_slug: series.slug,
        method: method === "auto" ? "autoplay" : "manual_tap",
      });
      if (method === "swipe") {
        trackPlayerEvent(target > list.indexOf(from) ? "swipe_next" : "swipe_previous", {
          episode_id: to.id,
          series_slug: series.slug,
          episode_number: to.number,
          surface: "phone",
        });
      }
      if (to.locked) {
        setPaywall({
          episodeId: to.id,
          trigger:
            method === "auto" ? "end_of_free_trial" : method === "grid" || method === "sheet" ? "locked_episode_click" : "direct_navigation",
        });
      } else {
        setPaywall(null);
      }
    },
    [controller, persistPosition, series.slug, videos]
  );
  goToRef.current = goTo;

  // Keep the address bar on the episode being watched (no navigation).
  const firstUrlSync = useRef(true);
  useEffect(() => {
    if (firstUrlSync.current || !syncUrl) {
      firstUrlSync.current = false;
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const keep = new URLSearchParams();
    for (const key of ["session_id", "player"]) {
      const value = params.get(key);
      if (value) keep.set(key, value);
    }
    const query = keep.toString();
    window.history.replaceState(null, "", `/watch/${current.id}${query ? `?${query}` : ""}`);
  }, [current.id, syncUrl]);

  // ---- per-episode playback bookkeeping -----------------------------------
  useEffect(() => {
    const video = activeVideo;
    if (!video) return;
    const episode = current;
    let started = false;
    let completed = false;
    let lastLocalSave = 0;
    let lastServerSave = 0;

    const markComplete = (force: boolean) => {
      if (completed) return;
      const total = resolvePlaybackDuration(video.duration, episode.durationSeconds ?? 0);
      const t = force ? video.currentTime || total : video.currentTime;
      if (!force && !isEpisodeWatchComplete(t, total)) return;
      completed = true;
      trackEpisodeCompleted({
        episode_id: episode.id,
        series_slug: series.slug,
        episode_number: episode.number,
        watch_time_seconds: Math.floor(t),
        total_duration_seconds: Math.floor(total),
        completion_percentage: total > 0 ? Math.min(100, Math.round((t / total) * 100)) : 100,
      });
      reportAnalyticsEvent({ eventType: "complete", episodeId: episode.id, seriesId: series.id });
    };

    const onPlaying = () => {
      if (!video.muted) persistAudioPreference(true);
      if (started) return;
      started = true;
      trackEpisodeStarted({
        episode_id: episode.id,
        series_slug: series.slug,
        episode_number: episode.number,
        is_free: isEpisodeFree(episode.number, resolveViewerFreeEpisodeCount()),
        is_authenticated: isAuthenticated,
        is_subscribed: isSubscribed,
      });
      reportAnalyticsEvent({ eventType: "start", episodeId: episode.id, seriesId: series.id });
    };

    const onTime = () => {
      const now = Date.now();
      const t = video.currentTime;
      if (now - lastLocalSave > 2000) {
        lastLocalSave = now;
        persistPosition(episode, video, false);
      }
      if (now - lastServerSave > 5000 && !video.paused) {
        lastServerSave = now;
        const total = resolvePlaybackDuration(video.duration, episode.durationSeconds ?? 0);
        if (isAuthenticated) postProgress(episode.id, series.id, t, isEpisodeWatchComplete(t, total));
      }
      markComplete(false);
      const total = resolvePlaybackDuration(video.duration, episode.durationSeconds ?? 0);
      const remaining = total - t;
      const next = episodesRef.current[indexRef.current + 1];
      if (next && !next.locked && total > 0 && remaining <= COUNTDOWN_SECONDS && remaining > 0) {
        setCountdown(Math.max(1, Math.ceil(remaining)));
      } else {
        setCountdown(null);
      }
    };

    const onEnded = () => {
      markComplete(true);
      const total = resolvePlaybackDuration(video.duration, episode.durationSeconds ?? 0);
      if (isAuthenticated) postProgress(episode.id, series.id, total, true);
      saveEpisodePosition(episode.id, 0, total);
      positionsRef.current[episode.id] = { seconds: 0, duration: total };
      setCountdown(null);
      const nextIndex = indexRef.current + 1;
      const next = episodesRef.current[nextIndex];
      if (next) {
        if (countdownCanceledRef.current) return;
        if (next.locked) void exitFullscreenRef.current();
        goToRef.current(nextIndex, "auto");
        return;
      }
      // Nothing left to unlock in this series: never sell a next episode that doesn't exist.
      void exitFullscreenRef.current().then(() => setEndOfSeries(true));
    };

    // A real view = 10 seconds actually played (seeks and autoplay starts don't count).
    let playedSeconds = 0;
    let lastTime: number | null = null;
    let viewReported = false;
    const onViewTick = () => {
      const delta = lastTime == null ? 0 : video.currentTime - lastTime;
      lastTime = video.currentTime;
      if (delta > 0 && delta < 2) playedSeconds += delta;
      if (!viewReported && playedSeconds >= 10) {
        viewReported = true;
        reportAnalyticsEvent({
          eventType: "view_10s",
          episodeId: episode.id,
          seriesId: series.id,
          playerVersion: "new",
        });
      }
    };
    video.addEventListener("timeupdate", onViewTick);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("timeupdate", onTime);
    video.addEventListener("ended", onEnded);
    return () => {
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("timeupdate", onViewTick);
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("ended", onEnded);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeVideo, current.id]);

  // Save position when leaving the page.
  useEffect(() => {
    const onLeave = () => {
      const episode = episodesRef.current[indexRef.current];
      if (episode) persistPosition(episode, videosRef.current.get(episode.id) ?? null, true);
    };
    window.addEventListener("pagehide", onLeave);
    return () => {
      window.removeEventListener("pagehide", onLeave);
      onLeave();
    };
  }, [persistPosition]);

  // Speed + volume follow the active element.
  useEffect(() => {
    if (!activeVideo) return;
    activeVideo.playbackRate = speed;
  }, [activeVideo, speed]);
  useEffect(() => {
    videos.forEach((video) => {
      video.volume = volume;
    });
  }, [videos, volume]);

  // ---- captions -------------------------------------------------------------
  useEffect(() => {
    const want = [index - 1, index, index + 1]
      .map((i) => episodes[i])
      .filter((ep): ep is PlayerEpisode => Boolean(ep && !ep.locked && !(ep.id in captions)));
    if (!want.length) return;
    let cancelled = false;
    want.forEach((ep) => {
      void fetch(`/api/episodes/${ep.id}/caption-tracks${sessionQuery()}`, { credentials: "same-origin" })
        .then((res) => (res.ok ? res.json() : { tracks: [] }))
        .then((json: { tracks?: PlayerCaptionTrack[] }) => {
          if (cancelled) return;
          setCaptions((prev) => (ep.id in prev ? prev : { ...prev, [ep.id]: json.tracks ?? [] }));
        })
        .catch(() => undefined);
    });
    return () => {
      cancelled = true;
    };
  }, [captions, episodes, index]);

  const captionTracksFor = useCallback((episodeId: string) => captions[episodeId] ?? [], [captions]);

  const captionLangFor = useCallback(
    (episodeId: string) => {
      if (savedCaptionLang === undefined) return null;
      const tracks = captions[episodeId] ?? [];
      return resolveCaptionChoice({
        available: tracks.map((t) => t.languageCode),
        saved: savedCaptionLang,
        browserLanguages: typeof navigator !== "undefined" ? captionPreferences(siteLocale, navigator.languages) : [],
        burnedIn: props.burnedInCaptions,
        forceCaptions,
      });
    },
    [captions, forceCaptions, props.burnedInCaptions, savedCaptionLang, siteLocale]
  );

  const lastCaptionLang = useRef<string | null>(null);
  const setCaptionLang = useCallback((lang: string | null) => {
    if (lang) lastCaptionLang.current = lang;
    setForceCaptions(null);
    storeCaptionLang(lang);
    setSavedCaptionLang(lang ?? "off");
  }, []);

  const toggleCaptions = useCallback(() => {
    const currentLang = captionLangFor(current.id);
    if (currentLang) {
      lastCaptionLang.current = currentLang;
      setCaptionLang(null);
      return;
    }
    const available = (captions[current.id] ?? []).map((t) => t.languageCode);
    const pick =
      (lastCaptionLang.current && available.includes(lastCaptionLang.current) && lastCaptionLang.current) ||
      resolveCaptionChoice({
        available,
        saved: null,
        browserLanguages: captionPreferences(siteLocale, navigator.languages),
        burnedIn: false,
      });
    if (pick) setCaptionLang(pick);
  }, [captionLangFor, captions, current.id, setCaptionLang, siteLocale]);

  // ---- settings ---------------------------------------------------------------
  const setSpeed = useCallback((value: number) => {
    setSpeedState(value);
    saveSpeed(value);
  }, []);

  const setVolume = useCallback(
    (value: number) => {
      const clamped = Math.max(0, Math.min(1, value));
      if (clamped === 0) {
        controller.setSoundOn(false);
        saveSoundChoice(false);
        return;
      }
      setVolumeState(clamped);
      saveVolume(clamped);
      if (!controller.getState().soundOn) {
        controller.setSoundOn(true);
        saveSoundChoice(true);
      }
    },
    [controller]
  );

  const setMuted = useCallback(
    (muted: boolean) => {
      controller.setSoundOn(!muted);
      saveSoundChoice(!muted);
      persistAudioPreference(!muted);
    },
    [controller]
  );

  const enableSound = useCallback(() => setMuted(false), [setMuted]);

  const toggleLike = useCallback(
    (episodeId: string, source: "double_tap" | "button") => {
      setLiked((prev) => {
        const next = new Set(prev);
        const adding = source === "double_tap" ? true : !next.has(episodeId);
        if (adding) next.add(episodeId);
        else next.delete(episodeId);
        saveLikes(next);
        return next;
      });
      if (source === "double_tap") {
        const ep = episodesRef.current.find((e) => e.id === episodeId);
        trackPlayerEvent("double_tap_like", {
          episode_id: episodeId,
          series_slug: series.slug,
          episode_number: ep?.number ?? 0,
        });
      }
    },
    [series.slug]
  );

  const toggleWatchlist = useCallback(() => {
    if (!isAuthenticated) {
      window.location.href = `/auth/sign-in?next=${encodeURIComponent(`/watch/${current.id}`)}`;
      return;
    }
    setInWatchlist((prev) => !prev);
    void fetch("/api/watchlist/toggle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seriesId: series.id }),
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("toggle failed"))))
      .then((json: { added?: boolean }) => setInWatchlist(Boolean(json.added)))
      .catch(() => setInWatchlist((prev) => !prev));
  }, [current.id, isAuthenticated, series.id]);

  // ---- fullscreen ---------------------------------------------------------------
  useEffect(() => {
    if (!screenfull.isEnabled) return;
    const onChange = () => setIsFullscreen(Boolean(screenfull.isFullscreen));
    screenfull.on("change", onChange);
    return () => screenfull.off("change", onChange);
  }, []);

  useEffect(() => {
    const video = activeVideo;
    if (!video) return;
    const onBegin = () => setNativeFullscreen(true);
    const onEnd = () => {
      setNativeFullscreen(false);
      // iOS pauses on exit; continue unless the viewer paused inside.
      if (!controller.getState().userPaused) void controller.requestPlay("auto");
    };
    video.addEventListener("webkitbeginfullscreen", onBegin);
    video.addEventListener("webkitendfullscreen", onEnd);
    setNativeFullscreen(isNativeVideoFullscreen(video));
    return () => {
      video.removeEventListener("webkitbeginfullscreen", onBegin);
      video.removeEventListener("webkitendfullscreen", onEnd);
    };
  }, [activeVideo, controller]);

  const setFullscreenHost = useCallback((el: HTMLElement | null) => {
    fullscreenHostRef.current = el;
  }, []);

  const exitFullscreen = useCallback(async () => {
    try {
      if (screenfull.isEnabled && screenfull.isFullscreen) await screenfull.exit();
    } catch {
      // ignore
    }
    try {
      (screen.orientation as ScreenOrientation & { unlock?: () => void })?.unlock?.();
    } catch {
      // unsupported
    }
    const video = videosRef.current.get(episodesRef.current[indexRef.current]?.id ?? "");
    if (video && isNativeVideoFullscreen(video)) {
      (video as HTMLVideoElement & { webkitExitFullscreen?: () => void }).webkitExitFullscreen?.();
    }
  }, []);
  exitFullscreenRef.current = exitFullscreen;

  const toggleFullscreen = useCallback(async () => {
    const host = fullscreenHostRef.current;
    if (isFullscreen || nativeFullscreen) {
      await exitFullscreen();
      return;
    }
    const aspect = resolveEpisodeAspect({
      stored: { width: current.width ?? 0, height: current.height ?? 0 },
      measured: measured[current.id],
      seriesOrientation: series.orientation,
    });
    if (host && screenfull.isEnabled) {
      try {
        await screenfull.request(host, { navigationUI: "hide" });
        if (surface === "phone" && shapeOf(aspect) === "horizontal") {
          const orientation = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
          await orientation?.lock?.("landscape").catch(() => undefined);
          trackPlayerEvent("rotate_to_landscape", {
            episode_id: current.id,
            series_slug: series.slug,
            episode_number: current.number,
            orientation: "horizontal",
            surface: "phone",
            source: "button",
          });
        }
        return;
      } catch {
        // fall through to native video fullscreen
      }
    }
    const video = activeVideo;
    if (video && (isIOSDevice() || !screenfull.isEnabled) && canUseWebkitVideoFullscreen(video)) {
      const webkitVideo = video as HTMLVideoElement & { webkitEnterFullscreen?: () => void };
      for (let i = 0; i < video.textTracks.length; i++) {
        const track = video.textTracks[i];
        if (track.mode === "hidden") track.mode = "showing";
      }
      webkitVideo.webkitEnterFullscreen?.();
    }
  }, [activeVideo, current, exitFullscreen, isFullscreen, measured, nativeFullscreen, series.orientation, series.slug, surface]);

  // ---- misc ---------------------------------------------------------------------
  const share = useCallback(async (): Promise<"shared" | "copied" | "failed"> => {
    const url = `${window.location.origin}/watch/${current.id}`;
    const title = `${series.title} · Episode ${current.number}`;
    try {
      if (navigator.share) {
        await navigator.share({ title, url });
        return "shared";
      }
      await navigator.clipboard.writeText(url);
      return "copied";
    } catch {
      return "failed";
    }
  }, [current.id, current.number, series.title]);

  const aspectFor = useCallback(
    (episode: PlayerEpisode) =>
      resolveEpisodeAspect({
        stored: { width: episode.width ?? 0, height: episode.height ?? 0 },
        measured: measured[episode.id],
        seriesOrientation: series.orientation,
      }),
    [measured, series.orientation]
  );

  const reportMeasured = useCallback((episodeId: string, width: number, height: number) => {
    if (!(width > 0 && height > 0)) return;
    setMeasured((prev) =>
      prev[episodeId]?.width === width && prev[episodeId]?.height === height
        ? prev
        : { ...prev, [episodeId]: { width, height } }
    );
  }, []);

  const api: PlayerApi = useMemo(
    () => ({
      data: props,
      episodes,
      index,
      current,
      controller,
      ctrl,
      reducedMotion,
      goTo,
      aspectFor,
      reportMeasured,
      registerVideo,
      activeVideo,
      startPositionFor,
      captionTracksFor,
      captionLangFor,
      setCaptionLang,
      toggleCaptions,
      speed,
      setSpeed,
      volume,
      setVolume,
      setMuted,
      enableSound,
      liked,
      toggleLike,
      inWatchlist,
      toggleWatchlist,
      paywall,
      openPaywall: setPaywall,
      closePaywall: () => setPaywall(null),
      countdown: countdownCanceled ? null : countdown,
      cancelCountdown: () => {
        setCountdownCanceled(true);
        setCountdown(null);
      },
      endOfSeries,
      isFullscreen,
      nativeFullscreen,
      setFullscreenHost,
      toggleFullscreen,
      exitFullscreen,
      shortcutsOpen,
      setShortcutsOpen,
      sheet,
      setSheet,
      share,
      awaitingAccess,
      header,
    }),
    [
      header,
      activeVideo,
      aspectFor,
      awaitingAccess,
      captionLangFor,
      captionTracksFor,
      controller,
      countdown,
      countdownCanceled,
      ctrl,
      current,
      enableSound,
      endOfSeries,
      episodes,
      exitFullscreen,
      goTo,
      inWatchlist,
      index,
      isFullscreen,
      liked,
      nativeFullscreen,
      paywall,
      props,
      reducedMotion,
      registerVideo,
      reportMeasured,
      setCaptionLang,
      setFullscreenHost,
      setMuted,
      setSpeed,
      setVolume,
      share,
      sheet,
      shortcutsOpen,
      speed,
      startPositionFor,
      toggleCaptions,
      toggleFullscreen,
      toggleLike,
      toggleWatchlist,
      volume,
    ]
  );

  const paywallEpisode = paywall ? episodes.find((ep) => ep.id === paywall.episodeId) : null;

  return (
    <PlayerContext.Provider value={api}>
      {surface === null ? (
        <PosterSkeleton episode={current} />
      ) : surface === "phone" ? (
        <PhoneFeed />
      ) : (
        <DesktopWatch />
      )}
      <PaywallModal
        open={Boolean(paywall)}
        onClose={() => setPaywall(null)}
        episodeId={paywallEpisode?.id ?? current.id}
        seriesSlug={series.slug}
        trigger={paywall?.trigger}
        copyVariant={paywall?.copyVariant ?? "default"}
        episodeNumbers={seasonEpisodeNumbers(series.orientation, episodes)}
        isAuthenticated={isAuthenticated}
        retryGuide={paywall?.trigger === "direct_navigation" ? retryGuide : null}
      />
    </PlayerContext.Provider>
  );
}

function PosterSkeleton({ episode }: { episode: PlayerEpisode }) {
  return (
    <div className="fixed inset-0 z-0 flex items-center justify-center bg-black md:static md:min-h-[70vh]">
      {episode.thumbnailUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={episode.thumbnailUrl}
          alt=""
          className="absolute inset-0 h-full w-full scale-110 object-cover opacity-60 blur-2xl"
        />
      )}
      {episode.thumbnailUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={episode.thumbnailUrl} alt="" className="relative max-h-full max-w-full object-contain" />
      )}
    </div>
  );
}
