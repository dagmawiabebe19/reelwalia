"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type TouchEvent,
} from "react";
import { PlayIcon } from "@/components/commercials/CommercialIcons";
import { useCommercialPlayback } from "@/components/commercials/CommercialPlayback";
import { MutedIcon, SoundOnIcon } from "@/components/video/SoundIcons";
import {
  COMMERCIAL_HERO_SOUND_ID,
  commercialClientLabel,
  type Commercial,
} from "@/lib/commercials/constants";
import { useT } from "#i18n";

const SWIPE_MIN_PX = 48;
const HINT_MS = 3500;
const FADE_MS = 300;

/** 40px glass face; outer hit area is 44px via the padding wrapper. */
const glassBtn =
  "flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-[rgba(0,0,0,0.35)] text-white backdrop-blur-[12px] transition hover:bg-black/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60";
const glassHit = "flex h-11 w-11 items-center justify-center";

function ArrowIcon({ direction }: { direction: "left" | "right" }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2.4} aria-hidden>
      {direction === "left" ? (
        <path strokeLinecap="round" strokeLinejoin="round" d="M15 5l-7 7 7 7" />
      ) : (
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
      )}
    </svg>
  );
}

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

/**
 * Cinematic featured-ads stage: blurred thumbnail backdrop, contain-fit video,
 * progress segments, glass mute/arrows, and playlist auto-advance.
 */
export function CommercialHeroStage({
  slides,
  index,
  onIndexChange,
  className = "",
}: {
  slides: Commercial[];
  index: number;
  onIndexChange: (index: number) => void;
  className?: string;
}) {
  const tr = useT();
  const count = slides.length;
  const multi = count > 1;
  const active = slides[index] ?? null;
  const next = multi ? slides[(index + 1) % count] ?? null : null;

  const playback = useCommercialPlayback();
  const { autoplay, soundId, playerOpen, register, reportVisibility, toggleSound, openPlayer } = playback;
  const unmuted = soundId === COMMERCIAL_HERO_SOUND_ID;

  const rootRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const inViewRef = useRef(false);
  const touchX = useRef<number | null>(null);
  const hintShown = useRef(false);
  const activeRef = useRef(false);

  const [stageActive, setStageActive] = useState(false);
  const [progress, setProgress] = useState(0);
  const [started, setStarted] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [hintVisible, setHintVisible] = useState(false);
  const [fadeIn, setFadeIn] = useState(true);
  const [backdropUrl, setBackdropUrl] = useState(active?.thumbnail_url ?? null);

  // Keep getVideo stable across slide changes so sound preference survives.
  useEffect(
    () =>
      register(COMMERCIAL_HERO_SOUND_ID, {
        getVideo: () => videoRef.current,
        setActive: (v) => {
          activeRef.current = v;
          setStageActive(v);
        },
      }),
    [register]
  );

  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([entry]) => {
        inViewRef.current = entry.isIntersecting && entry.intersectionRatio >= 0.35;
        reportVisibility(COMMERCIAL_HERO_SOUND_ID, entry.isIntersecting ? entry.intersectionRatio : 0);
      },
      { threshold: [0, 0.25, 0.35, 0.5, 0.75, 1] }
    );
    io.observe(root);
    return () => io.disconnect();
  }, [reportVisibility]);

  const goTo = useCallback(
    (nextIndex: number) => {
      if (count === 0) return;
      const wrapped = ((nextIndex % count) + count) % count;
      if (wrapped === index) return;
      setFadeIn(false);
      window.setTimeout(() => {
        onIndexChange(wrapped);
        setProgress(0);
        setStarted(false);
        setBlocked(false);
        setFadeIn(true);
      }, FADE_MS / 2);
    },
    [count, index, onIndexChange]
  );

  const goNext = useCallback(() => goTo(index + 1), [goTo, index]);
  const goPrev = useCallback(() => goTo(index - 1), [goTo, index]);

  // Crossfade the blurred backdrop image when the slide changes.
  useEffect(() => {
    const url = active?.thumbnail_url ?? null;
    if (!url) {
      setBackdropUrl(null);
      return;
    }
    const timer = window.setTimeout(() => setBackdropUrl(url), FADE_MS / 2);
    return () => window.clearTimeout(timer);
  }, [active?.thumbnail_url, active?.id]);

  const tryPlay = useCallback(() => {
    const video = videoRef.current;
    if (!video || !autoplay) return;
    video.muted = soundId !== COMMERCIAL_HERO_SOUND_ID;
    void video.play().catch((err: unknown) => {
      if (isAbort(err)) return;
      if (!video.muted) {
        video.muted = true;
        void video.play().catch((retry: unknown) => {
          if (!isAbort(retry)) setBlocked(true);
        });
        return;
      }
      setBlocked(true);
    });
  }, [autoplay, soundId]);

  // Drive play/pause from the coordinator + modal state.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !active) return;
    const shouldPlay = stageActive && autoplay && !playerOpen && !blocked;
    if (shouldPlay) tryPlay();
    else if (!video.paused) video.pause();
  }, [stageActive, autoplay, playerOpen, blocked, active, tryPlay]);

  // Sync mute from shared sound owner whenever the video or soundId changes.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = soundId !== COMMERCIAL_HERO_SOUND_ID;
  }, [soundId, active?.id, started]);

  useEffect(() => {
    if (!started || hintShown.current || !autoplay) return;
    hintShown.current = true;
    setHintVisible(true);
    const timer = window.setTimeout(() => setHintVisible(false), HINT_MS);
    return () => window.clearTimeout(timer);
  }, [started, autoplay]);

  // Keyboard when the stage is in view.
  useEffect(() => {
    if (!multi) return;
    const onKey = (e: KeyboardEvent) => {
      if (!inViewRef.current) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goNext();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [multi, goPrev, goNext]);

  const onTouchStart = (e: TouchEvent) => {
    touchX.current = e.changedTouches[0]?.clientX ?? null;
  };
  const onTouchEnd = (e: TouchEvent) => {
    const start = touchX.current;
    touchX.current = null;
    if (start == null || !multi) return;
    const end = e.changedTouches[0]?.clientX;
    if (end == null) return;
    const delta = end - start;
    if (Math.abs(delta) < SWIPE_MIN_PX) return;
    if (delta < 0) goNext();
    else goPrev();
  };

  const onToggleSound = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setHintVisible(false);
    const video = videoRef.current;
    const nowOn = toggleSound(COMMERCIAL_HERO_SOUND_ID);
    if (video) {
      video.muted = !nowOn;
      if (nowOn && video.paused && stageActive && autoplay) tryPlay();
    }
  };

  const onVideoClick = () => {
    if (!active) return;
    openPlayer(active);
  };

  const onEnded = () => {
    if (multi) goNext();
    else {
      const video = videoRef.current;
      if (video) {
        video.currentTime = 0;
        tryPlay();
      }
    }
  };

  if (!active) return null;

  const idle = !autoplay || blocked;
  const showVideo = started && !blocked && autoplay;

  return (
    <div
      ref={rootRef}
      className={`relative isolate ${className}`}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      {/* Desktop ambient glow — outside overflow so colors spill onto the page */}
      {backdropUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={`glow-${backdropUrl}`}
          src={backdropUrl}
          alt=""
          aria-hidden
          className="pointer-events-none absolute -inset-[60px] -z-10 hidden object-cover opacity-45 transition-opacity duration-[400ms] lg:block"
          style={{ filter: "blur(80px)" }}
        />
      )}

      <div className="commercial-hero-stage absolute inset-0 overflow-hidden rounded-[inherit] bg-black">
        {/* Blurred thumbnail backdrop */}
        <div className="absolute inset-0 overflow-hidden" aria-hidden>
          {backdropUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={backdropUrl}
              src={backdropUrl}
              alt=""
              className="absolute inset-0 h-full w-full object-cover transition-opacity duration-[400ms]"
              style={{ filter: "blur(40px) brightness(0.5) saturate(1.2)", transform: "scale(1.15)" }}
            />
          ) : (
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(245,165,36,0.25),#0A0A0A_70%)]" />
          )}
          <div className="absolute inset-0 bg-black/20" />
        </div>

        {/* Sharp video — contain so every aspect ratio stays uncropped */}
        <div
          className={`absolute inset-0 transition-opacity duration-300 ${fadeIn ? "opacity-100" : "opacity-0"}`}
        >
          {autoplay && (
            <video
              key={active.id}
              ref={videoRef}
              src={active.video_url}
              poster={active.thumbnail_url ?? undefined}
              muted
              playsInline
              loop={!multi}
              preload="auto"
              aria-hidden
              tabIndex={-1}
              onPlaying={() => {
                setStarted(true);
                setBlocked(false);
              }}
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                if (v.duration && Number.isFinite(v.duration) && v.duration > 0) {
                  setProgress(v.currentTime / v.duration);
                }
              }}
              onEnded={onEnded}
              onError={() => setBlocked(true)}
              onClick={onVideoClick}
              className={`absolute inset-0 h-full w-full cursor-pointer object-contain ${
                showVideo ? "opacity-100" : "opacity-0"
              }`}
            />
          )}

          {/* Poster when reduced-motion / blocked */}
          {idle && active.thumbnail_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={active.thumbnail_url}
              alt=""
              className="absolute inset-0 h-full w-full object-contain"
            />
          )}
        </div>

        {/* Prefetch only the next clip */}
        {next && autoplay && (
          <video
            key={`preload-${next.id}`}
            src={next.video_url}
            preload="auto"
            muted
            playsInline
            aria-hidden
            className="pointer-events-none absolute h-0 w-0 opacity-0"
          />
        )}

        {/* Bottom melt into page (mobile / tablet) */}
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[35%] bg-gradient-to-t from-commercial-bg via-commercial-bg/70 to-transparent lg:hidden"
          aria-hidden
        />
        {/* Soft bottom scrim for caption readability on desktop stage */}
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 hidden h-[40%] bg-gradient-to-t from-black/70 via-black/25 to-transparent lg:block"
          aria-hidden
        />

        {/* Progress segments */}
        {multi && (
          <div
            className="absolute inset-x-3 top-3 z-30 flex gap-1"
            role="tablist"
            aria-label={tr("Featured advertisements")}
          >
            {slides.map((slide, i) => {
              const filled = i < index ? 1 : i === index ? progress : 0;
              return (
                <button
                  key={slide.id}
                  type="button"
                  role="tab"
                  aria-label={tr("Show {0}", [slide.title])}
                  aria-current={i === index ? "true" : undefined}
                  onClick={(e) => {
                    e.stopPropagation();
                    goTo(i);
                  }}
                  className="relative h-[3px] min-w-0 flex-1 overflow-hidden rounded-full bg-white/25"
                >
                  <span
                    className="absolute inset-y-0 left-0 rounded-full bg-white transition-[width] duration-100 ease-linear"
                    style={{ width: `${Math.min(1, Math.max(0, filled)) * 100}%` }}
                  />
                </button>
              );
            })}
          </div>
        )}

        {/* Mute — top-right under the progress bars */}
        {autoplay && !blocked && (
          <>
            <button
              type="button"
              onClick={onToggleSound}
              aria-label={unmuted ? tr("Mute {0}", [active.title]) : tr("Unmute {0}", [active.title])}
              aria-pressed={unmuted}
              className={`commercial-sound-toggle absolute right-3 z-30 ${glassHit} ${
                multi ? "top-8" : "top-3"
              }`}
            >
              <span className={glassBtn}>
                {unmuted ? <SoundOnIcon className="h-5 w-5" /> : <MutedIcon className="h-5 w-5" />}
              </span>
            </button>
            <span
              className={`pointer-events-none absolute right-16 z-30 rounded-full bg-black/55 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-white ring-1 ring-white/15 backdrop-blur-sm transition-opacity duration-700 ${
                multi ? "top-9" : "top-4"
              } ${hintVisible ? "opacity-100" : "opacity-0"}`}
              aria-hidden
            >
              {tr("Tap for sound")}
            </span>
          </>
        )}

        {/* Arrows — inset 12px inside the stage; never overlap mute */}
        {multi && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                goPrev();
              }}
              aria-label={tr("Previous featured advertisement")}
              className={`absolute left-3 top-1/2 z-30 -translate-y-1/2 ${glassHit}`}
            >
              <span className={glassBtn}>
                <ArrowIcon direction="left" />
              </span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                goNext();
              }}
              aria-label={tr("Next featured advertisement")}
              className={`absolute right-3 top-1/2 z-30 -translate-y-1/2 ${glassHit}`}
            >
              <span className={glassBtn}>
                <ArrowIcon direction="right" />
              </span>
            </button>
          </>
        )}

        {/* Caption — above the mobile text-overlap zone */}
        <div className="pointer-events-none absolute inset-x-0 bottom-[38%] z-20 px-4 sm:bottom-6 lg:bottom-5">
          <p className="line-clamp-1 text-base font-semibold text-white drop-shadow-[0_1px_8px_rgba(0,0,0,0.65)]">
            {active.title}
          </p>
          <p className="mt-0.5 text-[13px] text-white/65">
            {tr.maybe(commercialClientLabel(active))}
            {multi ? ` · ${index + 1} / ${count}` : ""}
          </p>
        </div>

        {/* Reduced-motion / blocked play affordance */}
        {idle && (
          <button
            type="button"
            onClick={onVideoClick}
            aria-label={tr("Play {0}", [active.title])}
            className="absolute left-1/2 top-1/2 z-30 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-brand-gold text-brand-ink shadow-[0_10px_30px_rgba(245,165,36,0.45)] ring-1 ring-white/25"
          >
            <PlayIcon className="ml-0.5 h-6 w-6" />
          </button>
        )}
      </div>
    </div>
  );
}
