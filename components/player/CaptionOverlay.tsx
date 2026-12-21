"use client";

import { useEffect, useState } from "react";
import type { Rect } from "@/lib/player/orientation";

function activeCueText(track: TextTrack | null, time: number): string {
  if (!track) return "";
  const active = track.activeCues;
  if (active && active.length > 0) {
    for (let i = active.length - 1; i >= 0; i--) {
      const cue = active[i] as TextTrackCue & { text?: string };
      if (cue?.text && cue.startTime <= time && time < cue.endTime) {
        return cue.text;
      }
    }
    const last = active[active.length - 1] as (TextTrackCue & { text?: string }) | undefined;
    if (last?.text) return last.text;
  }
  const cues = track.cues;
  if (!cues) return "";
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i] as TextTrackCue & { text?: string };
    if (cue.startTime <= time && time < cue.endTime) return cue.text ?? "";
  }
  return "";
}

function stripTags(text: string): string {
  return text.replace(/<[^>]+>/g, "");
}

/**
 * Captions drawn by us, inside the visible picture (not the screen), lowered
 * by default and lifted above the controls when they show.
 */
export function CaptionOverlay({
  video,
  lang,
  picture,
  boxHeight,
  liftPx,
  insetLeft = 0,
  insetRight = 0,
  hidden,
}: {
  video: HTMLVideoElement | null;
  lang: string | null;
  picture: Rect;
  boxHeight: number;
  /** Distance from the picture's bottom edge to keep clear (controls, home indicator). */
  liftPx: number;
  insetLeft?: number;
  insetRight?: number;
  hidden?: boolean;
}) {
  const [text, setText] = useState("");

  useEffect(() => {
    setText("");
    if (!video || !lang) return;
    let track: TextTrack | null = null;
    const find = () => {
      for (let i = 0; i < video.textTracks.length; i++) {
        if (video.textTracks[i].language === lang) return video.textTracks[i];
      }
      return null;
    };
    const update = () => {
      track = track ?? find();
      setText(stripTags(activeCueText(track, video.currentTime)));
    };
    const attach = () => {
      track?.removeEventListener("cuechange", update);
      track = find();
      track?.addEventListener("cuechange", update);
      update();
    };
    attach();
    video.textTracks.addEventListener?.("addtrack", attach);
    video.textTracks.addEventListener?.("change", attach);
    video.addEventListener("seeked", update);
    video.addEventListener("timeupdate", update);
    return () => {
      track?.removeEventListener("cuechange", update);
      video.textTracks.removeEventListener?.("addtrack", attach);
      video.textTracks.removeEventListener?.("change", attach);
      video.removeEventListener("seeked", update);
      video.removeEventListener("timeupdate", update);
    };
  }, [lang, video]);

  if (hidden || !lang || !text) return null;

  const fontSize = Math.round(Math.max(13, Math.min(26, Math.min(picture.width, picture.height) * 0.055)));
  const left = picture.x + Math.max(12, insetLeft);
  const width = Math.max(120, picture.width - Math.max(12, insetLeft) - Math.max(12, insetRight));
  const bottom = boxHeight - (picture.y + picture.height) + liftPx;

  return (
    <div
      className="pointer-events-none absolute z-[25] flex justify-center text-center transition-[bottom] duration-300 ease-out motion-reduce:transition-none"
      style={{ left, width, bottom }}
      aria-live="polite"
      data-caption-overlay
    >
      <p
        lang={lang}
        className="inline-block max-w-full whitespace-pre-line rounded-md bg-black/70 px-2.5 py-1 font-bold leading-[1.34] text-white"
        style={{ fontSize, fontFamily: "var(--font-caption), var(--font-sans), sans-serif" }}
      >
        {text}
      </p>
    </div>
  );
}
