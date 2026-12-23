"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "#i18n";

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/**
 * Scrubbable progress bar. "thin" is the phone feed bar that thickens while
 * dragging and shows the time; "full" is the landscape / desktop bar.
 */
export function ProgressBar({
  video,
  variant,
  emphasized = false,
  onScrubChange,
  className,
}: {
  video: HTMLVideoElement | null;
  variant: "thin" | "full";
  emphasized?: boolean;
  onScrubChange?: (scrubbing: boolean) => void;
  className?: string;
}) {
  const tr = useT();
  const trackRef = useRef<HTMLDivElement>(null);
  const playedRef = useRef<HTMLDivElement>(null);
  const bufferedRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const scrubRef = useRef<number | null>(null);
  scrubRef.current = scrub;

  useEffect(() => {
    if (!video) return;
    let raf = 0;
    const paint = () => {
      const duration = video.duration;
      const fraction =
        scrubRef.current ?? (Number.isFinite(duration) && duration > 0 ? video.currentTime / duration : 0);
      const pct = `${Math.max(0, Math.min(1, fraction)) * 100}%`;
      if (playedRef.current) playedRef.current.style.width = pct;
      if (thumbRef.current) thumbRef.current.style.left = pct;
      if (bufferedRef.current && Number.isFinite(duration) && duration > 0 && video.buffered.length) {
        const end = video.buffered.end(video.buffered.length - 1);
        bufferedRef.current.style.width = `${Math.min(1, end / duration) * 100}%`;
      }
    };
    const loop = () => {
      paint();
      raf = requestAnimationFrame(loop);
    };
    const start = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(loop);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      paint();
    };
    video.addEventListener("play", start);
    video.addEventListener("pause", stop);
    video.addEventListener("seeked", paint);
    video.addEventListener("loadedmetadata", paint);
    video.addEventListener("progress", paint);
    video.addEventListener("emptied", paint);
    if (!video.paused) start();
    else paint();
    return () => {
      cancelAnimationFrame(raf);
      video.removeEventListener("play", start);
      video.removeEventListener("pause", stop);
      video.removeEventListener("seeked", paint);
      video.removeEventListener("loadedmetadata", paint);
      video.removeEventListener("progress", paint);
      video.removeEventListener("emptied", paint);
    };
  }, [video]);

  const fractionAt = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const seekTo = (fraction: number) => {
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;
    const t = fraction * video.duration;
    const fast = (video as HTMLVideoElement & { fastSeek?: (t: number) => void }).fastSeek;
    if (typeof fast === "function") fast.call(video, t);
    else video.currentTime = t;
  };

  const duration = video && Number.isFinite(video.duration) ? video.duration : 0;
  const thick = scrub !== null || emphasized;
  const barHeight = variant === "thin" ? (thick ? 6 : 2) : thick ? 6 : 4;

  return (
    <div
      className={`relative touch-none select-none ${className ?? ""}`}
      style={{ paddingTop: variant === "thin" ? 14 : 10, paddingBottom: variant === "thin" ? 10 : 10 }}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        const f = fractionAt(e.clientX);
        setScrub(f);
        onScrubChange?.(true);
      }}
      onPointerMove={(e) => {
        const f = fractionAt(e.clientX);
        if (scrubRef.current !== null) {
          e.stopPropagation();
          setScrub(f);
          seekTo(f);
        } else if (e.pointerType === "mouse" && duration > 0) {
          const rect = trackRef.current?.getBoundingClientRect();
          setHover({ x: rect ? e.clientX - rect.left : 0, t: f * duration });
        }
      }}
      onPointerUp={(e) => {
        if (scrubRef.current === null) return;
        e.stopPropagation();
        seekTo(fractionAt(e.clientX));
        setScrub(null);
        onScrubChange?.(false);
      }}
      onPointerCancel={() => {
        setScrub(null);
        onScrubChange?.(false);
      }}
      onPointerLeave={() => setHover(null)}
      onClick={(e) => e.stopPropagation()}
      role="slider"
      aria-label={tr("Seek")}
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round((scrub ?? 0) * duration || (video?.currentTime ?? 0))}
      tabIndex={-1}
      data-progress-bar={variant}
    >
      <div
        ref={trackRef}
        className="relative w-full overflow-visible rounded-full bg-white/25 transition-[height] duration-150"
        style={{ height: barHeight }}
      >
        <div ref={bufferedRef} className="absolute inset-y-0 left-0 rounded-full bg-white/30" style={{ width: 0 }} />
        <div ref={playedRef} className="absolute inset-y-0 left-0 rounded-full bg-obsidian-red" style={{ width: 0 }} />
        <div
          ref={thumbRef}
          className={`absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow transition-opacity ${
            thick ? "opacity-100" : "opacity-0"
          }`}
          style={{ left: 0 }}
        />
      </div>
      {scrub !== null && duration > 0 && (
        <div className="pointer-events-none absolute -top-9 left-1/2 -translate-x-1/2 rounded-md bg-black/80 px-2.5 py-1 text-sm font-semibold tabular-nums text-white">
          {formatTime(scrub * duration)} / {formatTime(duration)}
        </div>
      )}
      {hover && scrub === null && (
        <div
          className="pointer-events-none absolute -top-7 -translate-x-1/2 rounded bg-black/80 px-1.5 py-0.5 text-xs tabular-nums text-white"
          style={{ left: hover.x }}
        >
          {formatTime(hover.t)}
        </div>
      )}
    </div>
  );
}
