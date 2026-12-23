"use client";

import Link from "next/link";
import screenfull from "screenfull";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EndOfSeriesOverlay } from "@/components/watch/EndOfSeriesOverlay";
import { CaptionOverlay } from "@/components/player/CaptionOverlay";
import { EpisodeMedia } from "@/components/player/EpisodeMedia";
import { useAutoHide, useMediaPlaying, useMediaTime, useSafeArea, useViewport } from "@/components/player/hooks";
import {
  BackIcon,
  BookmarkIcon,
  CcIcon,
  ChatIcon,
  ExitFullscreenIcon,
  FullscreenIcon,
  GridIcon,
  HeartIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  ShareIcon,
  SkipBackIcon,
  SkipForwardIcon,
} from "@/components/player/icons";
import {
  CaptionMenu,
  CenterFlash,
  ChatList,
  CountdownPill,
  EpisodeGrid,
  HeartBurst,
  LockedOverlay,
  Sheet,
  ShortcutHelp,
  SkipFlash,
  SpeedMenu,
  TapForSound,
} from "@/components/player/parts";
import { usePlayer } from "@/components/player/PlayerContext";
import { ProgressBar, formatTime } from "@/components/player/ProgressBar";
import { useKeyboardShortcuts } from "@/components/player/useKeyboardShortcuts";
import { trackPlayerEvent } from "@/lib/analytics/player-events";
import { isIOSDevice } from "@/lib/landscape-rotate-fullscreen";
import { GestureRecognizer, tapZone } from "@/lib/player/gestures";
import { decidePhoneLayout, shapeOf, type PhoneLayout } from "@/lib/player/orientation";
import { windowFor, WINDOW_SIZE, type SlotRole } from "@/lib/player/player-window";
import { decideSnap, dragOffset, settleDurationMs } from "@/lib/player/swipe-physics";
import { episodeLabel, lastInSeason, seasonEpisodeNumbers } from "@/lib/player/season-label";
import type { PlayerEpisode } from "@/lib/player/types";
import { useT } from "#i18n";

const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
const RAIL_WIDTH = 64;

function isInteractive(target: EventTarget | null): boolean {
  const el = target as Element | null;
  return Boolean(el?.closest?.("button, a, input, select, textarea, [data-no-gesture]"));
}

export function PhoneFeed() {
  const tr = useT();
  const player = usePlayer();
  const { episodes, index, current, data, controller, reducedMotion } = player;
  const { width: W, height: H } = useViewport();
  const safe = useSafeArea();
  const rootRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const video = player.activeVideo;
  const playing = useMediaPlaying(video);
  const controls = useAutoHide(playing);
  const [flash, setFlash] = useState<{ kind: "play" | "pause" | null; nonce: number }>({ kind: null, nonce: 0 });
  const [skip, setSkip] = useState<{ side: "left" | "right" | null; nonce: number }>({ side: null, nonce: 0 });
  const [hearts, setHearts] = useState<Array<{ id: number; x: number; y: number }>>([]);
  const [boost, setBoost] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [infoHeight, setInfoHeight] = useState(0);
  const pendingTransition = useRef<string | null>(null);
  const lastIndex = useRef(index);
  const lastHeight = useRef(H);

  useEffect(() => {
    player.setFullscreenHost(rootRef.current);
    return () => player.setFullscreenHost(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useKeyboardShortcuts();

  const layoutFor = useCallback(
    (episode: PlayerEpisode): PhoneLayout =>
      decidePhoneLayout({
        videoAspect: player.aspectFor(episode),
        viewportWidth: W,
        viewportHeight: H,
        burnedInCaptions: data.burnedInCaptions,
        safeTop: safe.top,
      }),
    [H, W, data.burnedInCaptions, player, safe.top]
  );
  const layout = layoutFor(current);
  const landscape = layout.mode === "landscape-video";
  const canPrev = index > 0;
  const canNext = index < episodes.length - 1;

  // ---- track position ---------------------------------------------------------
  useLayoutEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    let transition = pendingTransition.current;
    pendingTransition.current = null;
    if (transition == null) {
      const adjacent = Math.abs(index - lastIndex.current) === 1 && lastHeight.current === H;
      transition = adjacent && !reducedMotion ? `transform 320ms ${EASE}` : "none";
    }
    lastIndex.current = index;
    lastHeight.current = H;
    el.style.transition = transition;
    el.style.transform = `translate3d(0, ${-index * H}px, 0)`;
  }, [index, H, reducedMotion]);

  // ---- gestures ------------------------------------------------------------------
  const live = useRef({ index, H, canPrev, canNext, swipe: layout.swipeEnabled, layout, landscape });
  live.current = { index, H, canPrev, canNext, swipe: layout.swipeEnabled && !scrubbing, layout, landscape };
  const recognizerRef = useRef<GestureRecognizer | null>(null);
  if (!recognizerRef.current) {
    recognizerRef.current = new GestureRecognizer({}, { dragEnabled: () => live.current.swipe });
  }
  useEffect(() => () => recognizerRef.current?.dispose(), []);

  const setTrack = (offset: number, transition: string) => {
    const el = trackRef.current;
    if (!el) return;
    el.style.transition = transition;
    el.style.transform = `translate3d(0, ${-live.current.index * live.current.H + offset}px, 0)`;
  };

  const heartId = useRef(0);
  recognizerRef.current.setHandlers({
    onTap: () => {
      if (current.locked || current.unavailable || player.endOfSeries) return;
      if (live.current.landscape) {
        if (controls.visible) controls.hide();
        else controls.show();
        return;
      }
      if (player.ctrl.needsTapForSound && video && !video.paused) {
        player.enableSound();
        controls.show();
        return;
      }
      const wasPaused = !video || video.paused;
      controller.togglePlay();
      setFlash((f) => ({ kind: wasPaused ? "play" : "pause", nonce: f.nonce + 1 }));
      controls.show();
    },
    onDoubleTap: (x, y) => {
      if (current.locked || player.endOfSeries) return;
      const rect = rootRef.current?.getBoundingClientRect();
      const localX = x - (rect?.left ?? 0);
      const localY = y - (rect?.top ?? 0);
      const pic = live.current.layout.picture;
      if (live.current.layout.doubleTapSkips && video) {
        const zone = tapZone(localX, pic.x, pic.width);
        if (zone !== "middle") {
          const delta = zone === "left" ? -10 : 10;
          video.currentTime = Math.max(0, Math.min((video.duration || 0) - 0.25, video.currentTime + delta));
          setSkip((s) => ({ side: zone, nonce: s.nonce + 1 }));
          controls.show();
          return;
        }
      }
      player.toggleLike(current.id, "double_tap");
      const id = ++heartId.current;
      setHearts((list) => [...list, { id, x: localX, y: localY }]);
      setTimeout(() => setHearts((list) => list.filter((h) => h.id !== id)), 800);
    },
    onLongPressStart: () => {
      if (!video || video.paused || current.locked || current.unavailable) return;
      video.playbackRate = 2;
      setBoost(true);
      trackPlayerEvent("long_press_speed", {
        episode_id: current.id,
        series_slug: data.series.slug,
        episode_number: current.number,
        orientation: shapeOf(player.aspectFor(current)),
        surface: "phone",
      });
    },
    onLongPressEnd: () => {
      if (video) video.playbackRate = player.speed;
      setBoost(false);
    },
    onDragStart: () => {
      setDragging(true);
      setTrack(0, "none");
    },
    onDrag: (dy) => {
      const { H: height, canPrev: p, canNext: n } = live.current;
      setTrack(dragOffset({ dy, height, canPrev: p, canNext: n }), "none");
    },
    onDragEnd: (dy, velocity) => {
      setDragging(false);
      const { H: height, canPrev: p, canNext: n, index: i } = live.current;
      const offset = dragOffset({ dy, height, canPrev: p, canNext: n });
      const dir = decideSnap({ dy, velocity, height, canPrev: p, canNext: n });
      const remaining = dir === 0 ? Math.abs(offset) : height - Math.abs(offset);
      const ms = settleDurationMs({ remaining, velocity, reducedMotion });
      const transition = ms > 0 ? `transform ${ms}ms ${EASE}` : "none";
      if (dir === 0) {
        setTrack(0, transition);
        return;
      }
      pendingTransition.current = transition;
      player.goTo(i + dir, "swipe");
    },
  });

  const pointerId = useRef<number | null>(null);
  const surfaceHandlers = {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (isInteractive(e.target) || pointerId.current !== null) return;
      pointerId.current = e.pointerId;
      try {
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      recognizerRef.current?.down(e.clientX, e.clientY, performance.now());
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (e.pointerId !== pointerId.current) return;
      if (recognizerRef.current?.move(e.clientX, e.clientY, performance.now())) e.preventDefault();
    },
    onPointerUp: (e: React.PointerEvent) => {
      if (e.pointerId !== pointerId.current) return;
      pointerId.current = null;
      recognizerRef.current?.up(e.clientX, e.clientY, performance.now());
    },
    onPointerCancel: (e: React.PointerEvent) => {
      if (e.pointerId !== pointerId.current) return;
      pointerId.current = null;
      recognizerRef.current?.cancel();
      setDragging(false);
      setTrack(0, reducedMotion ? "none" : `transform 200ms ${EASE}`);
    },
  };

  // ---- rotation -------------------------------------------------------------------
  const rotateFs = useRef(false);
  const liveCurrent = useRef(current);
  liveCurrent.current = current;
  useEffect(() => {
    const orientation = typeof screen !== "undefined" ? screen.orientation : undefined;
    const onChange = () => {
      const type = orientation?.type ?? (Math.abs(Number(window.orientation ?? 0)) === 90 ? "landscape-primary" : "portrait-primary");
      const isLandscape = type.startsWith("landscape");
      const ep = liveCurrent.current;
      const horizontal = !ep.locked && shapeOf(player.aspectFor(ep)) === "horizontal";
      if (isLandscape && horizontal) {
        trackPlayerEvent("rotate_to_landscape", {
          episode_id: ep.id,
          series_slug: data.series.slug,
          episode_number: ep.number,
          orientation: "horizontal",
          surface: "phone",
          source: "rotate",
        });
        // Fullscreen may be requested from a user-generated orientation change.
        if (screenfull.isEnabled && !screenfull.isFullscreen && rootRef.current && !isIOSDevice()) {
          screenfull
            .request(rootRef.current, { navigationUI: "hide" })
            .then(() => {
              rotateFs.current = true;
            })
            .catch(() => undefined);
        }
      } else if (!isLandscape && rotateFs.current) {
        rotateFs.current = false;
        if (screenfull.isEnabled && screenfull.isFullscreen) void screenfull.exit().catch(() => undefined);
      }
    };
    if (orientation?.addEventListener) {
      orientation.addEventListener("change", onChange);
      return () => orientation.removeEventListener("change", onChange);
    }
    window.addEventListener("orientationchange", onChange);
    return () => window.removeEventListener("orientationchange", onChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Long-press boost must not survive an episode change.
  useEffect(() => {
    setBoost(false);
  }, [current.id]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 1800);
    return () => clearTimeout(t);
  }, [toast]);

  const openSheet = (sheet: "episodes" | "chat" | "captions" | "speed") => {
    player.setSheet(sheet);
    if (sheet === "episodes") {
      trackPlayerEvent("episode_sheet_opened", {
        episode_id: current.id,
        series_slug: data.series.slug,
        episode_number: current.number,
        surface: "phone",
      });
    }
  };

  const onShare = async () => {
    const result = await player.share();
    if (result === "copied") setToast("Link copied");
  };

  // ---- slots ------------------------------------------------------------------------
  const slots = useMemo(() => {
    const assignments = windowFor(index, episodes.length);
    return Array.from({ length: WINDOW_SIZE }, (_, slot) => {
      const assignment = assignments.find((a) => a.slot === slot);
      return {
        slot,
        episodeIndex: assignment?.episodeIndex ?? -1,
        episode: assignment ? episodes[assignment.episodeIndex] : null,
        role: (assignment?.role ?? "next") as SlotRole,
      };
    });
  }, [episodes, index]);

  // ---- caption placement ---------------------------------------------------------------
  const pic = layout.picture;
  const overlayOnPicture = layout.mode === "portrait-fill" || (layout.mode === "portrait-letterbox" && !layout.showFullscreenButton);
  const bottomChrome = safe.bottom + 30;
  let captionLift: number;
  if (landscape) captionLift = controls.visible ? 104 + safe.bottom : Math.round(pic.height * 0.06) + safe.bottom;
  else if (overlayOnPicture) captionLift = Math.max(0, bottomChrome + infoHeight + 10 - (H - (pic.y + pic.height))) + (controls.visible ? 18 : 0);
  else if (layout.mode === "landscape-vertical") captionLift = Math.round(pic.height * 0.07) + (controls.visible ? 30 : 0);
  else captionLift = Math.round(pic.height * 0.06) + (controls.visible ? 40 : 0);
  const captionInsetRight = overlayOnPicture ? RAIL_WIDTH : 12;

  const sheetSide = landscape ? "right" : "bottom";

  return (
    <div
      ref={rootRef}
      data-new-player-phone
      data-layout-mode={layout.mode}
      className="fixed inset-0 z-[1] select-none overflow-hidden bg-black text-white [-webkit-touch-callout:none]"
      style={{ height: H }}
    >
      <div
        className="absolute inset-0 touch-none"
        data-gesture-surface
        onContextMenu={(e) => e.preventDefault()}
        {...surfaceHandlers}
      >
        <div ref={trackRef} className="absolute inset-x-0 top-0 will-change-transform" style={{ height: H }} data-feed-track>
          {slots.map(({ slot, episode, episodeIndex, role }) => {
            const slideLayout = episode ? layoutFor(episode) : layout;
            const isCurrent = Boolean(episode) && episodeIndex === index;
            return (
              <EpisodeMedia
                key={slot}
                episode={episode}
                role={episode ? role : "next"}
                fit={slideLayout.fit}
                picture={slideLayout.picture}
                style={{
                  top: Math.max(0, episodeIndex) * H,
                  left: 0,
                  width: W,
                  height: H,
                  visibility: episode ? "visible" : "hidden",
                }}
              >
                {episode && (
                  <SlideOverlay
                    episode={episode}
                    layout={slideLayout}
                    isCurrent={isCurrent}
                    safeBottom={safe.bottom}
                    onInfoHeight={isCurrent ? setInfoHeight : undefined}
                    onOpenSheet={openSheet}
                    onShare={onShare}
                    hideChrome={isCurrent && landscape}
                  />
                )}
              </EpisodeMedia>
            );
          })}
        </div>

        {!current.locked && !current.unavailable && (
          <CaptionOverlay
            video={video}
            lang={player.captionLangFor(current.id)}
            picture={pic}
            boxHeight={H}
            liftPx={captionLift}
            insetRight={captionInsetRight}
            hidden={dragging || player.endOfSeries}
          />
        )}

        <CenterFlash kind={flash.kind} nonce={flash.nonce} />
        <SkipFlash side={skip.side} nonce={skip.nonce} />
        <HeartBurst bursts={hearts} />

        {boost && (
          <div className="pointer-events-none absolute left-1/2 z-30 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-xs font-bold" style={{ top: safe.top + 56 }}>
            2x ▸▸
          </div>
        )}

        <div className="pointer-events-none absolute inset-x-0 z-30 flex justify-center" style={{ top: safe.top + 58 }}>
          <TapForSound />
        </div>

        {!landscape && (
          <PortraitChrome
            visible={controls.visible}
            safeTop={safe.top}
            safeBottom={safe.bottom}
            layout={layout}
            onScrub={(on) => {
              setScrubbing(on);
              controls.pin(on);
            }}
          />
        )}

        {landscape && (
          <LandscapeControls
            visible={controls.visible}
            onActivity={controls.show}
            onPin={controls.pin}
            onOpenSheet={openSheet}
          />
        )}

        <div
          className={`absolute z-30 ${landscape ? "right-4" : "right-3"}`}
          style={landscape ? { bottom: (controls.visible ? 96 : 20) + safe.bottom } : { top: safe.top + 56 }}
        >
          <CountdownPill />
        </div>

        {player.endOfSeries && (
          <div data-no-gesture>
            <EndOfSeriesOverlay seriesTitle={data.series.title} seriesSlug={data.series.slug} otherSeries={data.otherSeries} episodeNumbers={seasonEpisodeNumbers(data.series.orientation, episodes)} />
          </div>
        )}

        {toast && (
          <div className="pointer-events-none absolute left-1/2 top-1/3 z-40 -translate-x-1/2 rounded-full bg-black/75 px-4 py-2 text-sm">{tr.maybe(toast)}</div>
        )}
      </div>

      <Sheet open={player.sheet === "episodes"} onClose={() => player.setSheet(null)} title={tr("Episodes · {0}", [data.series.title])} side={sheetSide}>
        <EpisodeGrid method="sheet" onPicked={() => player.setSheet(null)} columns={landscape ? 4 : 5} />
      </Sheet>
      <Sheet open={player.sheet === "captions"} onClose={() => player.setSheet(null)} title={tr("Captions")} side={sheetSide}>
        <CaptionMenu onDone={() => player.setSheet(null)} />
      </Sheet>
      <Sheet open={player.sheet === "speed"} onClose={() => player.setSheet(null)} title={tr("Playback speed")} side={sheetSide}>
        <SpeedMenu onDone={() => player.setSheet(null)} />
      </Sheet>
      <Sheet open={player.sheet === "chat"} onClose={() => player.setSheet(null)} title={tr("Chat with the characters")} side={sheetSide}>
        <ChatList />
      </Sheet>
      <ShortcutHelp />
    </div>
  );
}

/** Info + rail for one slide. Horizontal pictures keep both below the picture. */
function SlideOverlay({
  episode,
  layout,
  isCurrent,
  safeBottom,
  onInfoHeight,
  onOpenSheet,
  onShare,
  hideChrome,
}: {
  episode: PlayerEpisode;
  layout: PhoneLayout;
  isCurrent: boolean;
  safeBottom: number;
  onInfoHeight?: (h: number) => void;
  onOpenSheet: (sheet: "episodes" | "chat" | "captions") => void;
  onShare: () => void;
  hideChrome: boolean;
}) {
  const tr = useT();
  const player = usePlayer();
  const { data } = player;
  const infoRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!onInfoHeight || !infoRef.current) return;
    const el = infoRef.current;
    const measure = () => onInfoHeight(el.getBoundingClientRect().height);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [onInfoHeight]);

  if (episode.locked) {
    return <LockedOverlay episodeId={episode.id} episodeNumber={episode.number} posterUrl={episode.thumbnailUrl} />;
  }
  if (hideChrome) return null;

  const pic = layout.picture;
  const info = (
    <>
      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-obsidian-red">{data.series.title}</p>
      <p className="mt-0.5 font-display text-base uppercase tracking-wide text-white">{episodeLabel(tr, data.series, player.episodes, episode.number)}</p>
      {(episode.description || data.series.description) && (
        <p className="mt-1 line-clamp-2 text-[13px] leading-snug text-white/80">{tr.maybe(episode.description) || tr.maybe(data.series.description)}</p>
      )}
    </>
  );

  if (layout.mode === "portrait-letterbox" && layout.showFullscreenButton) {
    const below = pic.y + pic.height;
    return (
      <>
        {isCurrent && (
          <button
            type="button"
            onClick={() => void player.toggleFullscreen()}
            className="absolute z-20 flex min-h-11 items-center gap-2 rounded-full bg-white px-4 text-sm font-bold text-black shadow-[0_4px_18px_rgba(0,0,0,0.55)] transition active:scale-95"
            style={{ top: below - 64, right: 10 }}
            data-fullscreen-button
            aria-label={tr("Full screen")}
          >
            <FullscreenIcon className="h-5 w-5" />
            {tr("Full screen")}
          </button>
        )}
        <div className="absolute inset-x-0 z-10 px-4" style={{ top: below + 10 }}>
          <Rail episode={episode} orientation="row" onOpenSheet={onOpenSheet} onShare={onShare} />
          {layout.infoBelowPicture && (
            <div ref={infoRef} className="mt-3">
              {info}
            </div>
          )}
        </div>
      </>
    );
  }

  const landscapeVertical = layout.mode === "landscape-vertical";
  return (
    <>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[1] h-56 bg-gradient-to-t from-black/75 via-black/30 to-transparent" />
      <div
        ref={infoRef}
        className="absolute left-4 z-10"
        style={{
          bottom: safeBottom + 30,
          right: landscapeVertical ? undefined : RAIL_WIDTH + 8,
          maxWidth: landscapeVertical ? Math.max(160, pic.x - 24) : undefined,
        }}
      >
        {info}
      </div>
      <div className="absolute right-2 z-10" style={{ bottom: safeBottom + 34, width: RAIL_WIDTH - 8 }}>
        <Rail episode={episode} orientation="column" onOpenSheet={onOpenSheet} onShare={onShare} />
      </div>
    </>
  );
}

function Rail({
  episode,
  orientation,
  onOpenSheet,
  onShare,
}: {
  episode: PlayerEpisode;
  orientation: "column" | "row";
  onOpenSheet: (sheet: "episodes" | "chat" | "captions") => void;
  onShare: () => void;
}) {
  const tr = useT();
  const player = usePlayer();
  const liked = player.liked.has(episode.id);
  const hasCaptions = player.captionTracksFor(episode.id).length > 0;
  const captionsOn = Boolean(player.captionLangFor(episode.id));
  const items: Array<{ key: string; label: string; icon: React.ReactNode; onClick: () => void; active?: boolean }> = [
    {
      key: "like",
      label: tr("Like"),
      icon: <HeartIcon className={`h-7 w-7 ${liked ? "text-obsidian-red" : "text-white"}`} />,
      onClick: () => player.toggleLike(episode.id, "button"),
      active: liked,
    },
    {
      key: "list",
      label: tr("My List"),
      icon: <BookmarkIcon filled={player.inWatchlist} className={`h-7 w-7 ${player.inWatchlist ? "text-obsidian-red" : "text-white"}`} />,
      onClick: player.toggleWatchlist,
      active: player.inWatchlist,
    },
    {
      key: "episodes",
      label: `${episode.number}/${lastInSeason(player.data.series.slug, player.episodes, episode.number)}`,
      icon: <GridIcon className="h-6 w-6" />,
      onClick: () => onOpenSheet("episodes"),
    },
  ];
  if (hasCaptions) {
    items.push({
      key: "cc",
      label: captionsOn ? tr("CC on") : "CC",
      icon: <CcIcon className={`h-7 w-7 ${captionsOn ? "text-obsidian-red" : "text-white"}`} />,
      onClick: () => onOpenSheet("captions"),
      active: captionsOn,
    });
  }
  items.push({ key: "share", label: tr("Share"), icon: <ShareIcon className="h-6 w-6" />, onClick: onShare });
  if (player.data.characters.length > 0) {
    items.push({ key: "chat", label: tr("Chat"), icon: <ChatIcon className="h-6 w-6" />, onClick: () => onOpenSheet("chat") });
  }

  return (
    <div
      className={orientation === "column" ? "flex flex-col items-center gap-3" : "flex items-start justify-between gap-1"}
      data-rail={orientation}
    >
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          onClick={item.onClick}
          aria-pressed={item.active}
          aria-label={item.key === "episodes" ? tr("Episodes") : item.label}
          data-rail-item={item.key}
          className="flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.7)] transition active:scale-90"
        >
          <span className="flex h-9 w-9 items-center justify-center">{item.icon}</span>
          <span className="text-[10px] font-semibold tabular-nums">{item.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Portrait: top bar and progress bar (thin at rest, thick with time while controls show). */
function PortraitChrome({
  visible,
  safeTop,
  safeBottom,
  layout,
  onScrub,
}: {
  visible: boolean;
  safeTop: number;
  safeBottom: number;
  layout: PhoneLayout;
  onScrub: (on: boolean) => void;
}) {
  const tr = useT();
  const player = usePlayer();
  const { current, data } = player;
  const { time, duration } = useMediaTime(player.activeVideo);
  const horizontal = layout.mode === "portrait-letterbox" && layout.showFullscreenButton;
  const pic = layout.picture;

  return (
    <>
      <div
        className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center gap-2 bg-gradient-to-b from-black/60 to-transparent px-2 pb-6"
        style={{ paddingTop: safeTop + 6 }}
      >
        <Link
          href={`/series/${data.series.slug}`}
          className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full text-white"
          aria-label={tr("Back to series")}
        >
          <BackIcon className="h-6 w-6" />
        </Link>
        <p
          className={`min-w-0 flex-1 truncate text-sm font-semibold text-white/90 transition-opacity duration-300 ${
            visible ? "opacity-100" : "opacity-0"
          }`}
        >
          {data.series.title}
        </p>
      </div>
      {!current.locked && !current.unavailable && (
        <div
          className="absolute z-30"
          data-no-gesture
          style={
            horizontal
              ? { left: pic.x, width: pic.width, top: pic.y + pic.height - 18 }
              : { left: 0, right: 0, bottom: safeBottom }
          }
        >
          {visible && duration > 0 && !horizontal && (
            <div className="pointer-events-none flex justify-between px-3 text-[11px] font-semibold tabular-nums text-white/85">
              <span>{formatTime(time)}</span>
              <span>{formatTime(duration)}</span>
            </div>
          )}
          <ProgressBar video={player.activeVideo} variant="thin" emphasized={visible} onScrubChange={onScrub} className="px-2" />
        </div>
      )}
    </>
  );
}

/** Landscape (horizontal episode, phone sideways): full controls, no vertical swiping. */
function LandscapeControls({
  visible,
  onActivity,
  onPin,
  onOpenSheet,
}: {
  visible: boolean;
  onActivity: () => void;
  onPin: (on: boolean) => void;
  onOpenSheet: (sheet: "episodes" | "captions" | "speed") => void;
}) {
  const tr = useT();
  const player = usePlayer();
  const { current, data, index, episodes, controller } = player;
  const video = player.activeVideo;
  const playing = useMediaPlaying(video);
  const { time, duration } = useMediaTime(video);
  const hasCaptions = player.captionTracksFor(current.id).length > 0;
  const captionsOn = Boolean(player.captionLangFor(current.id));
  const inFullscreen = player.isFullscreen || player.nativeFullscreen;

  const skipBy = (delta: number) => {
    if (!video) return;
    video.currentTime = Math.max(0, Math.min((video.duration || 0) - 0.25, video.currentTime + delta));
    onActivity();
  };

  return (
    <div
      data-landscape-controls={visible ? "visible" : "hidden"}
      className={`pointer-events-none absolute inset-0 z-30 transition-opacity duration-300 motion-reduce:transition-none ${
        visible ? "opacity-100" : "opacity-0"
      }`}
      aria-hidden={!visible}
    >
      <div
        className={`absolute inset-x-0 top-0 flex items-center gap-3 bg-gradient-to-b from-black/70 to-transparent px-4 pb-8 pt-3 ${
          visible ? "pointer-events-auto" : ""
        }`}
        style={{ paddingLeft: "max(1rem, env(safe-area-inset-left))", paddingRight: "max(1rem, env(safe-area-inset-right))" }}
      >
        {inFullscreen ? (
          <button type="button" onClick={() => void player.exitFullscreen()} aria-label={tr("Exit full screen")} className="rounded-full p-1.5">
            <BackIcon className="h-6 w-6" />
          </button>
        ) : (
          <Link href={`/series/${data.series.slug}`} aria-label={tr("Back to series")} className="rounded-full p-1.5">
            <BackIcon className="h-6 w-6" />
          </Link>
        )}
        <p className="min-w-0 truncate text-sm font-semibold">{`${data.series.title} · ${episodeLabel(tr, data.series, episodes, current.number)}`}</p>
      </div>

      {!current.locked && !current.unavailable && (
        <div
          className={`absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-10 ${visible ? "pointer-events-auto" : ""}`}
        >
          <button type="button" aria-label={tr("Back 10 seconds")} onClick={() => skipBy(-10)} className="rounded-full bg-black/40 p-3">
            <SkipBackIcon className="h-7 w-7" />
          </button>
          <button
            type="button"
            aria-label={playing ? tr("Pause") : tr("Play")}
            onClick={() => {
              controller.togglePlay();
              onActivity();
            }}
            className="rounded-full bg-black/50 p-4"
          >
            {playing ? <PauseIcon className="h-9 w-9" /> : <PlayIcon className="ml-0.5 h-9 w-9" />}
          </button>
          <button type="button" aria-label={tr("Forward 10 seconds")} onClick={() => skipBy(10)} className="rounded-full bg-black/40 p-3">
            <SkipForwardIcon className="h-7 w-7" />
          </button>
        </div>
      )}

      <div
        className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent pt-10 ${visible ? "pointer-events-auto" : ""}`}
        style={{
          paddingLeft: "max(1rem, env(safe-area-inset-left))",
          paddingRight: "max(1rem, env(safe-area-inset-right))",
          paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))",
        }}
        data-no-gesture
      >
        {!current.locked && !current.unavailable && <ProgressBar video={video} variant="full" emphasized onScrubChange={onPin} />}
        <div className="flex items-center gap-1 text-white">
          <button type="button" aria-label={tr("Previous episode")} disabled={index === 0} onClick={() => player.goTo(index - 1, "button")} className="rounded-full p-2 disabled:opacity-30">
            <PrevIcon className="h-5 w-5" />
          </button>
          <button type="button" aria-label={tr("Next episode")} disabled={index >= episodes.length - 1} onClick={() => player.goTo(index + 1, "button")} className="rounded-full p-2 disabled:opacity-30">
            <NextIcon className="h-5 w-5" />
          </button>
          <span className="ml-2 text-xs tabular-nums text-white/85">
            {formatTime(time)} / {formatTime(duration)}
          </span>
          <span className="flex-1" />
          {hasCaptions && (
            <button type="button" aria-label={tr("Captions")} aria-pressed={captionsOn} onClick={() => onOpenSheet("captions")} className={`rounded-full p-2 ${captionsOn ? "text-obsidian-red" : ""}`}>
              <CcIcon className="h-6 w-6" />
            </button>
          )}
          <button type="button" aria-label={tr("Playback speed")} onClick={() => onOpenSheet("speed")} className="rounded-full px-2 py-1 text-xs font-bold tabular-nums">
            {player.speed}x
          </button>
          <button type="button" aria-label={tr("Episodes")} onClick={() => onOpenSheet("episodes")} className="rounded-full p-2">
            <GridIcon className="h-5 w-5" />
          </button>
          <button
            type="button"
            aria-label={inFullscreen ? tr("Exit full screen") : tr("Full screen")}
            onClick={() => void player.toggleFullscreen()}
            className="rounded-full p-2"
          >
            {inFullscreen ? <ExitFullscreenIcon className="h-5 w-5" /> : <FullscreenIcon className="h-5 w-5" />}
          </button>
        </div>
      </div>
    </div>
  );
}
