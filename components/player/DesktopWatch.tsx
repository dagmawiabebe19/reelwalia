"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MeetTheCharacters } from "@/components/chat/MeetTheCharacters";
import { EndOfSeriesOverlay } from "@/components/watch/EndOfSeriesOverlay";
import { CaptionOverlay } from "@/components/player/CaptionOverlay";
import { EpisodeMedia } from "@/components/player/EpisodeMedia";
import { useAutoHide, useElementSize, useMediaPlaying, useMediaTime, useViewport } from "@/components/player/hooks";
import {
  BookmarkIcon,
  CcIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ExitFullscreenIcon,
  FullscreenIcon,
  HeartIcon,
  KeyboardIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  ShareIcon,
  SkipBackIcon,
  SkipForwardIcon,
  TheaterIcon,
  VolumeIcon,
} from "@/components/player/icons";
import {
  CaptionMenu,
  CenterFlash,
  CountdownPill,
  EpisodeGrid,
  LockedOverlay,
  ShortcutHelp,
  SpeedMenu,
  TapForSound,
} from "@/components/player/parts";
import { usePlayer } from "@/components/player/PlayerContext";
import { ProgressBar, formatTime } from "@/components/player/ProgressBar";
import { useKeyboardShortcuts } from "@/components/player/useKeyboardShortcuts";
import { trackPlayerEvent } from "@/lib/analytics/player-events";
import { decideDesktopStage, decideFit, pictureRect, shapeOf } from "@/lib/player/orientation";
import { windowFor, WINDOW_SIZE, type SlotRole } from "@/lib/player/player-window";
import { episodeLabel, seasonEpisodeNumbers } from "@/lib/player/season-label";
import { readTheater, saveTheater } from "@/lib/player/settings";
import { useT } from "#i18n";

const SIDEBAR_WIDTH = 360;
const WHEEL_THRESHOLD = 60;
const WHEEL_COOLDOWN_MS = 650;

export function DesktopWatch() {
  const tr = useT();
  const player = usePlayer();
  const { data, episodes, index, current } = player;
  const viewport = useViewport();
  const [columnRef, column] = useElementSize<HTMLDivElement>();
  const headerRef = useRef<HTMLDivElement>(null);
  const [headerHeight, setHeaderHeight] = useState(64);
  const [theater, setTheater] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => setTheater(readTheater()), []);
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const measure = () => setHeaderHeight(el.getBoundingClientRect().height);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 1800);
    return () => clearTimeout(t);
  }, [toast]);

  const aspect = player.aspectFor(current);
  const shape = shapeOf(aspect);
  const theaterActive = theater && shape === "horizontal";
  const availableHeight = Math.max(320, viewport.height - headerHeight - 32);
  const stage = decideDesktopStage({
    videoAspect: aspect,
    availableWidth: column.width || Math.max(320, viewport.width - SIDEBAR_WIDTH - 96),
    availableHeight,
    theater: theaterActive,
  });

  const toggleTheater = () => {
    const next = !theater;
    setTheater(next);
    saveTheater(next);
    trackPlayerEvent("theater_mode", {
      episode_id: current.id,
      series_slug: data.series.slug,
      episode_number: current.number,
      orientation: shape,
      surface: "desktop",
      enabled: next,
    });
  };

  const onShare = async () => {
    const result = await player.share();
    if (result === "copied") setToast("Link copied");
  };

  const liked = player.liked.has(current.id);
  const sideInfo = shape !== "horizontal" && column.width >= stage.width + 340;

  const infoBlock = (
    <div className={sideInfo ? "flex w-full max-w-sm flex-col gap-4 pt-2" : "flex flex-wrap items-start justify-between gap-4"}>
      <div className="min-w-0">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-obsidian-red">{data.series.title}</p>
        <h1 className="mt-1 font-display text-xl uppercase leading-tight tracking-wide sm:text-2xl">
          {episodeLabel(tr, data.series.orientation, episodes, current.number)}
          {current.title && current.title !== `Episode ${current.number}` ? ` · ${current.title}` : ""}
        </h1>
        {current.description && <p className="rw-body mt-2 max-w-3xl">{tr.maybe(current.description)}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ActionButton label={tr("Previous episode")} disabled={index === 0} onClick={() => player.goTo(index - 1, "button")}>
          <ChevronUpIcon className="h-5 w-5" />
        </ActionButton>
        <ActionButton label={tr("Next episode")} disabled={index >= episodes.length - 1} onClick={() => player.goTo(index + 1, "button")}>
          <ChevronDownIcon className="h-5 w-5" />
        </ActionButton>
        <ActionButton label={liked ? tr("Liked") : tr("Like")} pressed={liked} onClick={() => player.toggleLike(current.id, "button")}>
          <HeartIcon className={`h-5 w-5 ${liked ? "text-obsidian-red" : ""}`} />
        </ActionButton>
        <ActionButton label={tr("My List")} pressed={player.inWatchlist} onClick={player.toggleWatchlist}>
          <BookmarkIcon filled={player.inWatchlist} className={`h-5 w-5 ${player.inWatchlist ? "text-obsidian-red" : ""}`} />
        </ActionButton>
        <ActionButton label={tr("Share")} onClick={() => void onShare()}>
          <ShareIcon className="h-5 w-5" />
        </ActionButton>
      </div>
      {sideInfo && shape === "vertical" && (
        <p className="text-xs text-white/50">{tr("Scroll over the player or press ↑ / ↓ to change episodes.")}</p>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-black text-white" data-new-player-desktop>
      <div ref={headerRef}>{player.header}</div>
      <main
        className={`mx-auto flex w-full gap-6 px-4 pb-10 pt-4 lg:px-6 ${
          theaterActive ? "max-w-[1800px] flex-col" : "max-w-[1500px] flex-col lg:flex-row"
        }`}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <div ref={columnRef} className="w-full">
            <div className={`flex w-full justify-center ${sideInfo ? "items-start gap-8" : ""}`}>
              <Stage width={stage.width} height={stage.height} theater={theaterActive} onToggleTheater={toggleTheater} />
              {sideInfo && infoBlock}
            </div>
          </div>

          {!sideInfo && infoBlock}

          {data.characters.length > 0 && (
            <div className="w-full">
              <MeetTheCharacters
                characters={data.characters}
                seriesSlug={data.series.slug}
                seriesPosterUrl={data.series.posterUrl}
                seriesTitle={data.series.title}
                episodeNumber={current.number}
                isAuthenticated={data.isAuthenticated}
              />
            </div>
          )}
        </div>

        <aside className={theaterActive ? "w-full" : "w-full shrink-0 lg:w-[360px]"} data-episode-sidebar>
          <div className="rounded-2xl border border-white/[0.08] bg-white/[0.02] p-4">
            <h2 className="font-display text-lg uppercase tracking-wide">{data.series.title}</h2>
            {data.series.genre.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {data.series.genre.map((genre) => (
                  <span key={genre} className="rounded-full border border-obsidian-red/40 px-2 py-0.5 text-xs uppercase tracking-wide text-obsidian-red">
                    {tr.maybe(genre)}
                  </span>
                ))}
              </div>
            )}
            {data.series.description && <p className="mt-3 line-clamp-4 text-sm leading-relaxed text-gray-300">{tr.maybe(data.series.description)}</p>}
            <div className="mt-4 flex items-center justify-between">
              <h3 className="rw-section-title text-sm">{tr("Episodes")}</h3>
              <span className="text-xs text-white/60">
                {episodes.filter((e) => e.locked).length > 0 ? tr("🔒 Subscribe to unlock all") : tr("{0} episodes", [episodes.length])}
              </span>
            </div>
            <div className="mt-3">
              <EpisodeGrid method="grid" columns={theaterActive ? 10 : 5} />
            </div>
          </div>
        </aside>
      </main>
      {toast && <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-black/80 px-4 py-2 text-sm">{tr.maybe(toast)}</div>}
      <ShortcutHelp />
    </div>
  );
}

function ActionButton({
  label,
  onClick,
  disabled,
  pressed,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className="flex h-10 min-w-10 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] px-3 text-white transition hover:bg-white/[0.12] disabled:opacity-30"
    >
      {children}
    </button>
  );
}

function Stage({
  width,
  height,
  theater,
  onToggleTheater,
}: {
  width: number;
  height: number;
  theater: boolean;
  onToggleTheater: () => void;
}) {
  const tr = useT();
  const player = usePlayer();
  const { episodes, index, current, controller, data } = player;
  const hostRef = useRef<HTMLDivElement>(null);
  const [boxRef, box] = useElementSize<HTMLDivElement>();
  const video = player.activeVideo;
  const playing = useMediaPlaying(video);
  const controls = useAutoHide(playing);
  const [menu, setMenu] = useState<"captions" | "speed" | null>(null);
  const [flash, setFlash] = useState<{ kind: "play" | "pause" | null; nonce: number }>({ kind: null, nonce: 0 });
  const fullscreen = player.isFullscreen;

  useEffect(() => {
    player.setFullscreenHost(hostRef.current);
    return () => player.setFullscreenHost(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useKeyboardShortcuts({
    onAction: (action) => {
      if (action === "toggle-play") {
        setFlash((f) => ({ kind: video?.paused ? "play" : "pause", nonce: f.nonce + 1 }));
      }
      controls.show();
    },
  });

  useEffect(() => controls.pin(menu !== null), [menu]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mouse wheel changes episodes only over a vertical player.
  const shape = shapeOf(player.aspectFor(current));
  const live = useRef({ index, shape, goTo: player.goTo });
  live.current = { index, shape, goTo: player.goTo };
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    let accumulated = 0;
    let lockedUntil = 0;
    let resetTimer: ReturnType<typeof setTimeout> | null = null;
    const onWheel = (event: WheelEvent) => {
      if (live.current.shape !== "vertical") return;
      if ((event.target as Element | null)?.closest?.("[data-no-wheel]")) return;
      event.preventDefault();
      const now = performance.now();
      if (now < lockedUntil) return;
      accumulated += event.deltaMode === 1 ? event.deltaY * 32 : event.deltaY;
      if (resetTimer) clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        accumulated = 0;
      }, 180);
      if (Math.abs(accumulated) >= WHEEL_THRESHOLD) {
        const dir = accumulated > 0 ? 1 : -1;
        accumulated = 0;
        lockedUntil = now + WHEEL_COOLDOWN_MS;
        live.current.goTo(live.current.index + dir, "wheel");
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      if (resetTimer) clearTimeout(resetTimer);
    };
  }, []);

  const slots = useMemo(() => {
    const assignments = windowFor(index, episodes.length);
    return Array.from({ length: WINDOW_SIZE }, (_, slot) => {
      const assignment = assignments.find((a) => a.slot === slot);
      return {
        slot,
        episode: assignment ? episodes[assignment.episodeIndex] : null,
        role: (assignment?.role ?? "next") as SlotRole,
      };
    });
  }, [episodes, index]);

  const boxW = box.width || width;
  const boxH = box.height || height;
  const compact = boxW < 520;
  const layoutFor = (aspect: number) => {
    const fit = decideFit({ videoAspect: aspect, boxWidth: boxW, boxHeight: boxH, burnedInCaptions: data.burnedInCaptions });
    return { fit, picture: pictureRect({ boxWidth: boxW, boxHeight: boxH, videoAspect: aspect, fit }) };
  };
  const currentLayout = layoutFor(player.aspectFor(current));

  const togglePlay = () => {
    if (current.locked || current.unavailable) return;
    const wasPaused = !video || video.paused;
    controller.togglePlay();
    setFlash((f) => ({ kind: wasPaused ? "play" : "pause", nonce: f.nonce + 1 }));
    controls.show();
  };

  return (
    <div
      ref={hostRef}
      className={`group/stage relative overflow-hidden bg-black ${fullscreen ? "" : "rounded-xl"} ${
        controls.visible || !playing ? "" : "cursor-none"
      }`}
      style={fullscreen ? { width: "100vw", height: "100vh" } : { width, height }}
      onMouseMove={controls.show}
      onMouseLeave={() => {
        if (playing && menu === null) controls.hide();
      }}
      data-stage-shape={shape}
      data-theater={theater ? "1" : "0"}
    >
      <div ref={boxRef} className="absolute inset-0" onClick={togglePlay} onDoubleClick={() => void player.toggleFullscreen()}>
        {slots.map(({ slot, episode, role }) => {
          const layout = episode ? layoutFor(player.aspectFor(episode)) : currentLayout;
          const visible = episode?.id === current.id;
          return (
            <EpisodeMedia
              key={slot}
              episode={episode}
              role={role}
              fit={layout.fit}
              picture={layout.picture}
              className="inset-0"
              style={{ visibility: visible ? "visible" : "hidden", zIndex: visible ? 1 : 0 }}
            >
              {episode?.locked && visible && (
                <LockedOverlay episodeId={episode.id} episodeNumber={episode.number} posterUrl={episode.thumbnailUrl} />
              )}
            </EpisodeMedia>
          );
        })}
      </div>

      {!current.locked && !current.unavailable && (
        <CaptionOverlay
          video={video}
          lang={player.captionLangFor(current.id)}
          picture={currentLayout.picture}
          boxHeight={boxH}
          liftPx={controls.visible ? 84 : Math.round(currentLayout.picture.height * 0.07)}
          hidden={player.endOfSeries}
        />
      )}

      <CenterFlash kind={flash.kind} nonce={flash.nonce} />

      <div className="pointer-events-none absolute inset-x-0 top-3 z-30 flex justify-center">
        <TapForSound />
      </div>
      <div className="absolute right-3 top-3 z-30">
        <CountdownPill />
      </div>

      {player.endOfSeries && <EndOfSeriesOverlay seriesTitle={data.series.title} seriesSlug={data.series.slug} otherSeries={data.otherSeries} episodeNumbers={seasonEpisodeNumbers(data.series.orientation, episodes)} />}

      {fullscreen && (
        <div
          className={`pointer-events-none absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-black/70 to-transparent px-6 pb-10 pt-4 transition-opacity duration-300 ${
            controls.visible ? "opacity-100" : "opacity-0"
          }`}
        >
          <p className="text-sm font-semibold">{`${data.series.title} · ${episodeLabel(tr, data.series.orientation, episodes, current.number)}`}</p>
        </div>
      )}

      <div
        className={`absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-3 pb-2 pt-10 transition-opacity duration-300 motion-reduce:transition-none ${
          controls.visible ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        data-desktop-controls
        data-no-wheel
      >
        {!current.locked && !current.unavailable && <ProgressBar video={video} variant="full" emphasized={false} onScrubChange={controls.pin} />}
        <div className="flex items-center gap-0.5 text-white">
          <IconButton label={playing ? tr("Pause (K)") : tr("Play (K)")} onClick={togglePlay} disabled={current.locked || current.unavailable}>
            {playing ? <PauseIcon className="h-6 w-6" /> : <PlayIcon className="h-6 w-6" />}
          </IconButton>
          <IconButton label={tr("Previous episode (↑)")} onClick={() => player.goTo(index - 1, "button")} disabled={index === 0}>
            <PrevIcon className="h-5 w-5" />
          </IconButton>
          <IconButton label={tr("Next episode (↓)")} onClick={() => player.goTo(index + 1, "button")} disabled={index >= episodes.length - 1}>
            <NextIcon className="h-5 w-5" />
          </IconButton>
          {!compact && (
            <>
              <IconButton label={tr("Back 10 seconds (J)")} onClick={() => video && (video.currentTime = Math.max(0, video.currentTime - 10))} disabled={current.locked || current.unavailable}>
                <SkipBackIcon className="h-6 w-6" />
              </IconButton>
              <IconButton
                label={tr("Forward 10 seconds (L)")}
                onClick={() => video && (video.currentTime = Math.min((video.duration || 0) - 0.25, video.currentTime + 10))}
                disabled={current.locked || current.unavailable}
              >
                <SkipForwardIcon className="h-6 w-6" />
              </IconButton>
            </>
          )}
          <VolumeControl />
          <TimeLabel compact={compact} />
          <span className="flex-1" />
          {player.captionTracksFor(current.id).length > 0 && (
            <div className="relative">
              <IconButton
                label={tr("Captions (C)")}
                pressed={Boolean(player.captionLangFor(current.id))}
                onClick={() => setMenu(menu === "captions" ? null : "captions")}
              >
                <CcIcon className={`h-6 w-6 ${player.captionLangFor(current.id) ? "text-obsidian-red" : ""}`} />
              </IconButton>
              {menu === "captions" && (
                <Popover onClose={() => setMenu(null)}>
                  <CaptionMenu onDone={() => setMenu(null)} />
                </Popover>
              )}
            </div>
          )}
          <div className="relative">
            <IconButton label={tr("Playback speed")} onClick={() => setMenu(menu === "speed" ? null : "speed")}>
              <span className="text-xs font-bold tabular-nums">{player.speed}x</span>
            </IconButton>
            {menu === "speed" && (
              <Popover onClose={() => setMenu(null)}>
                <SpeedMenu onDone={() => setMenu(null)} />
              </Popover>
            )}
          </div>
          {shape === "horizontal" && !fullscreen && (
            <IconButton label={theater ? tr("Default view") : tr("Theater mode")} pressed={theater} onClick={onToggleTheater}>
              <TheaterIcon className="h-6 w-6" />
            </IconButton>
          )}
          {!compact && (
            <IconButton label={tr("Keyboard shortcuts (?)")} onClick={() => player.setShortcutsOpen(true)}>
              <KeyboardIcon className="h-5 w-5" />
            </IconButton>
          )}
          <IconButton label={fullscreen ? tr("Exit full screen (F)") : tr("Full screen (F)")} onClick={() => void player.toggleFullscreen()}>
            {fullscreen ? <ExitFullscreenIcon className="h-6 w-6" /> : <FullscreenIcon className="h-6 w-6" />}
          </IconButton>
        </div>
      </div>
      {fullscreen && <ShortcutHelp />}
    </div>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  pressed,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className="flex h-10 min-w-10 items-center justify-center rounded-full px-2 transition hover:bg-white/10 disabled:opacity-30"
    >
      {children}
    </button>
  );
}

function Popover({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const t = setTimeout(() => window.addEventListener("pointerdown", onDown), 0);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [onClose]);
  return (
    <div
      ref={ref}
      className="absolute bottom-12 right-0 z-40 overflow-hidden rounded-xl border border-white/10 bg-zinc-950/95 shadow-2xl backdrop-blur-xl"
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </div>
  );
}

function VolumeControl() {
  const tr = useT();
  const player = usePlayer();
  const muted = !player.ctrl.soundOn;
  return (
    <div className="group/vol flex items-center">
      <IconButton label={muted ? tr("Unmute (M)") : tr("Mute (M)")} onClick={() => player.setMuted(!muted)}>
        <VolumeIcon muted={muted} className="h-6 w-6" />
      </IconButton>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={muted ? 0 : player.volume}
        onChange={(e) => player.setVolume(Number(e.target.value))}
        onClick={(e) => e.stopPropagation()}
        aria-label={tr("Volume")}
        className="w-0 cursor-pointer accent-obsidian-red opacity-0 transition-all duration-200 group-hover/vol:w-20 group-hover/vol:opacity-100 focus:w-20 focus:opacity-100"
      />
    </div>
  );
}

function TimeLabel({ compact }: { compact?: boolean }) {
  const { activeVideo } = usePlayer();
  const { time, duration } = useMediaTime(activeVideo);
  return (
    <span className={`whitespace-nowrap text-xs tabular-nums text-white/85 ${compact ? "ml-1" : "ml-2"}`}>
      {formatTime(time)}
      {!compact && ` / ${formatTime(duration)}`}
    </span>
  );
}
