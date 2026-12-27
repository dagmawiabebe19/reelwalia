"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { MediaSourceManager, type SlotRole } from "@/components/player/media-source";
import { PlayIcon } from "@/components/player/icons";
import { usePlayer } from "@/components/player/PlayerContext";
import { EpisodeUnavailable } from "@/components/watch/EpisodeUnavailable";
import type { FitMode, Rect } from "@/lib/player/orientation";
import type { PlayerEpisode } from "@/lib/player/types";
import { useT } from "#i18n";

export interface EpisodeMediaProps {
  episode: PlayerEpisode | null;
  role: SlotRole;
  fit: FitMode;
  picture: Rect;
  className?: string;
  style?: CSSProperties;
  /** Show the blurred copy of the picture behind letterboxed video. */
  backdrop?: boolean;
  children?: ReactNode;
}

const BACKDROP_INTERVAL_MS = 250;

/**
 * One recycled player slot. The <video> element lives as long as the slot;
 * changing `episode` swaps its source (and destroys the previous hls.js).
 */
export function EpisodeMedia({ episode, role, fit, picture, className, style, backdrop = true, children }: EpisodeMediaProps) {
  const tr = useT();
  const player = usePlayer();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const managerRef = useRef<MediaSourceManager | null>(null);
  const [ready, setReady] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [failed, setFailed] = useState(false);
  const active = role === "current" && Boolean(episode) && episode?.id === player.current.id;
  const episodeId = episode?.id ?? null;
  const videoUrl = episode && !episode.locked ? episode.videoUrl : null;
  const { registerVideo, reportMeasured, startPositionFor, controller } = player;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const manager = new MediaSourceManager(video, { onFatal: () => setFailed(true) });
    managerRef.current = manager;
    return () => {
      manager.destroy();
      managerRef.current = null;
    };
  }, []);

  // Register with the shared controller under the episode id.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !episodeId || !videoUrl) return;
    return registerVideo(episodeId, video);
  }, [episodeId, registerVideo, videoUrl]);

  // Neighbours wait until the active episode can play, so they never compete
  // with its first segment for bandwidth (2.5s fallback for stalled starts).
  const primary = player.activeVideo;
  const currentLocked = player.current.locked;
  const [primaryReady, setPrimaryReady] = useState(false);
  useEffect(() => {
    if (role === "current") return;
    if (currentLocked || (primary && primary.readyState >= 3)) {
      setPrimaryReady(true);
      return;
    }
    setPrimaryReady(false);
    if (!primary) return;
    const go = () => setPrimaryReady(true);
    primary.addEventListener("canplay", go);
    primary.addEventListener("playing", go);
    const timer = window.setTimeout(go, 2500);
    return () => {
      primary.removeEventListener("canplay", go);
      primary.removeEventListener("playing", go);
      window.clearTimeout(timer);
    };
  }, [role, primary, currentLocked]);

  // Load / swap / clear the source.
  const startRef = useRef(startPositionFor);
  startRef.current = startPositionFor;
  const episodeRef = useRef(episode);
  episodeRef.current = episode;
  const activeRef = useRef(active);
  activeRef.current = active;
  useEffect(() => {
    const manager = managerRef.current;
    if (!manager) return;
    if (!episodeId || !videoUrl) {
      manager.clear();
      setReady(false);
      return;
    }
    const swapping = manager.currentEpisodeId !== episodeId;
    if (swapping) {
      setReady(false);
      setFailed(false);
      if (role !== "current" && !primaryReady) {
        manager.clear();
        return;
      }
    }
    const ep = episodeRef.current;
    void manager.load(episodeId, videoUrl, role, ep ? startRef.current(ep) : 0).then(() => {
      // iPhones may download nothing until play() is called (mobile data, Low Power
      // Mode), so waiting for "loadeddata" before playing would wait forever.
      if (!swapping || !activeRef.current || manager.currentEpisodeId !== episodeId) return;
      if (manager.usesNativePlayback && videoRef.current?.paused) void controller.requestPlay("auto");
    });
    // A new signed URL for the same episode must not restart playback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeId, Boolean(videoUrl), role, primaryReady]);

  useEffect(() => {
    managerRef.current?.setDisplaySize(picture.width, picture.height);
  }, [picture.width, picture.height]);

  // First frame, dimensions, buffering; kick playback once the active slot is ready.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !episodeId) return;
    const onMeta = () => reportMeasured(episodeId, video.videoWidth, video.videoHeight);
    const onData = () => {
      setReady(true);
      if (active && video.paused && !video.ended) void controller.requestPlay("auto");
    };
    const onWaiting = () => setBuffering(true);
    const onPlaying = () => {
      setBuffering(false);
      setReady(true);
    };
    const onEmptied = () => setReady(false);
    video.addEventListener("loadedmetadata", onMeta);
    video.addEventListener("loadeddata", onData);
    video.addEventListener("canplay", onData);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("emptied", onEmptied);
    if (video.readyState >= 1) onMeta();
    if (video.readyState >= 2) onData();
    return () => {
      video.removeEventListener("loadedmetadata", onMeta);
      video.removeEventListener("loadeddata", onData);
      video.removeEventListener("canplay", onData);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("emptied", onEmptied);
    };
  }, [active, controller, episodeId, reportMeasured]);

  // Captions: the selected track is "hidden" (we draw it) or "showing" in iOS native fullscreen.
  const tracks = episodeId ? player.captionTracksFor(episodeId) : [];
  const lang = active && episodeId ? player.captionLangFor(episodeId) : null;
  const { nativeFullscreen } = player;
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const apply = () => {
      for (let i = 0; i < video.textTracks.length; i++) {
        const track = video.textTracks[i];
        const selected = Boolean(lang) && track.language === lang;
        const mode: TextTrackMode = selected ? (nativeFullscreen ? "showing" : "hidden") : "disabled";
        if (track.mode !== mode) track.mode = mode;
      }
    };
    apply();
    video.textTracks.addEventListener?.("addtrack", apply);
    return () => video.textTracks.removeEventListener?.("addtrack", apply);
  }, [lang, nativeFullscreen, tracks.length, episodeId]);

  // Ambient backdrop sampled from the playing picture (cheap 32px canvas).
  const sampleBackdrop = backdrop && active && fit === "contain" && !player.reducedMotion;
  useEffect(() => {
    if (!sampleBackdrop) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d", { alpha: false });
    if (!video || !canvas || !ctx) return;
    const timer = window.setInterval(() => {
      if (video.readyState < 2 || video.paused) return;
      try {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.dataset.live = "1";
      } catch {
        // not drawable yet
      }
    }, BACKDROP_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [sampleBackdrop, episodeId]);

  const poster = episode?.thumbnailUrl ?? null;
  const needsTap = active && player.ctrl.needsTapToPlay && !failed && !episode?.unavailable;
  const pictureStyle: CSSProperties = {
    left: picture.x,
    top: picture.y,
    width: picture.width,
    height: picture.height,
    objectFit: fit,
  };

  return (
    <div className={`absolute overflow-hidden bg-black ${className ?? ""}`} style={style} data-slot-role={role} data-episode-id={episodeId ?? ""}>
      {backdrop && fit === "contain" && poster && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={poster}
          alt=""
          aria-hidden
          className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-70 blur-2xl brightness-[0.55]"
        />
      )}
      {backdrop && fit === "contain" && (
        <canvas
          ref={canvasRef}
          width={32}
          height={18}
          aria-hidden
          className="pointer-events-none absolute inset-0 h-full w-full scale-125 opacity-80 blur-2xl brightness-[0.6] saturate-150"
          style={{ display: sampleBackdrop ? undefined : "none" }}
        />
      )}
      <video
        ref={videoRef}
        className="absolute bg-transparent"
        style={pictureStyle}
        poster={poster ?? undefined}
        crossOrigin="anonymous"
        playsInline
        muted
        preload="auto"
        disableRemotePlayback
        controls={false}
        data-player-video={active ? "active" : role}
        aria-hidden={!active}
      >
        {episodeId &&
          tracks.map((track) => (
            <track
              key={`${episodeId}-${track.languageCode}`}
              kind="subtitles"
              src={track.src}
              srcLang={track.languageCode}
              label={track.languageLabel}
            />
          ))}
      </video>
      {poster && !ready && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={poster}
          alt=""
          aria-hidden
          className="pointer-events-none absolute"
          style={pictureStyle}
          fetchPriority={role === "current" ? "high" : "low"}
        />
      )}
      {episode?.unavailable && (
        <EpisodeUnavailable
          seriesTitle={player.data.series.title}
          episodeNumber={episode.number}
          posterUrl={poster}
          className="absolute inset-0 z-[4] h-full"
        />
      )}
      {needsTap && (
        <div className="pointer-events-none absolute inset-0 z-[3] flex items-center justify-center">
          <button
            type="button"
            aria-label={tr("Play")}
            data-tap-to-play
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              void controller.userPlay();
            }}
            className="pointer-events-auto flex h-20 w-20 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/30"
          >
            <PlayIcon className="ml-1 h-10 w-10" />
          </button>
        </div>
      )}
      {active && (buffering || !ready) && !needsTap && !failed && !episode?.unavailable && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="h-9 w-9 animate-spin rounded-full border-2 border-white/25 border-t-white/90" aria-label={tr("Loading video")} />
        </div>
      )}
      {active && failed && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/60 text-center text-sm text-white">
          <p>{tr("This episode could not be loaded.")}</p>
          <button
            type="button"
            className="rounded-full bg-white/15 px-4 py-2 text-xs font-semibold"
            onClick={() => {
              const resumeAt = videoRef.current?.currentTime ?? 0;
              setFailed(false);
              managerRef.current?.clear();
              if (episodeId && videoUrl) void managerRef.current?.load(episodeId, videoUrl, role, resumeAt);
            }}
          >
            {tr("Try again")}
          </button>
        </div>
      )}
      {children}
    </div>
  );
}
