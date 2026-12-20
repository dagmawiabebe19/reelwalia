"use client";

import { useEffect, useRef } from "react";
import { usePlayer } from "@/components/player/PlayerContext";
import { isTypingTarget, keyToAction, type PlayerKeyAction } from "@/lib/player/keyboard";

/** Page-level shortcuts. Ignored while typing or while a dialog (paywall, sheet) is open. */
export function useKeyboardShortcuts(options?: { onAction?: (action: PlayerKeyAction) => void }) {
  const player = usePlayer();
  const ref = useRef(player);
  ref.current = player;
  const onAction = useRef(options?.onAction);
  onAction.current = options?.onAction;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const p = ref.current;
      if (isTypingTarget(event.target)) return;
      const action = keyToAction(event);
      if (!action) return;
      if (action === "close") {
        if (p.shortcutsOpen) p.setShortcutsOpen(false);
        return;
      }
      if (p.paywall || p.sheet || document.querySelector('[role="dialog"][aria-modal="true"]:not([data-player-dialog])')) {
        return;
      }
      if (p.shortcutsOpen && action !== "shortcuts") return;
      const video = p.activeVideo;
      const skip = (delta: number) => {
        if (!video || !Number.isFinite(video.duration)) return;
        video.currentTime = Math.max(0, Math.min(video.duration - 0.25, video.currentTime + delta));
      };
      event.preventDefault();
      switch (action) {
        case "toggle-play":
          p.controller.togglePlay();
          break;
        case "back-10":
          skip(-10);
          break;
        case "forward-10":
          skip(10);
          break;
        case "back-5":
          skip(-5);
          break;
        case "forward-5":
          skip(5);
          break;
        case "fullscreen":
          void p.toggleFullscreen();
          break;
        case "mute":
          p.setMuted(p.ctrl.soundOn);
          break;
        case "captions":
          p.toggleCaptions();
          break;
        case "prev-episode":
          p.goTo(p.index - 1, "key");
          break;
        case "next-episode":
          p.goTo(p.index + 1, "key");
          break;
        case "shortcuts":
          p.setShortcutsOpen(!p.shortcutsOpen);
          break;
      }
      onAction.current?.(action);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
