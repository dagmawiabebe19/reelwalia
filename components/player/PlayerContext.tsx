"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { PaywallTrigger } from "@/lib/analytics/funnel";
import type { PlaybackController, ControllerState } from "@/lib/player/playback-controller";
import type { NewWatchData, PlayerCaptionTrack, PlayerEpisode } from "@/lib/player/types";

export type NavMethod = "swipe" | "button" | "key" | "wheel" | "grid" | "sheet" | "auto";

export interface PaywallState {
  episodeId: string;
  trigger: PaywallTrigger;
  copyVariant?: "end_of_final_episode";
}

export interface PlayerApi {
  data: NewWatchData;
  episodes: PlayerEpisode[];
  index: number;
  current: PlayerEpisode;
  controller: PlaybackController;
  ctrl: ControllerState;
  reducedMotion: boolean;

  goTo(target: number, method: NavMethod): void;
  aspectFor(episode: PlayerEpisode): number;
  reportMeasured(episodeId: string, width: number, height: number): void;

  registerVideo(episodeId: string, video: HTMLVideoElement): () => void;
  activeVideo: HTMLVideoElement | null;
  startPositionFor(episode: PlayerEpisode): number;

  captionTracksFor(episodeId: string): PlayerCaptionTrack[];
  captionLangFor(episodeId: string): string | null;
  setCaptionLang(lang: string | null): void;
  toggleCaptions(): void;

  speed: number;
  setSpeed(speed: number): void;
  volume: number;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  enableSound(): void;

  liked: Set<string>;
  toggleLike(episodeId: string, source: "double_tap" | "button"): void;
  inWatchlist: boolean;
  toggleWatchlist(): void;

  paywall: PaywallState | null;
  openPaywall(state: PaywallState): void;
  closePaywall(): void;

  countdown: number | null;
  cancelCountdown(): void;
  endOfSeries: boolean;

  isFullscreen: boolean;
  nativeFullscreen: boolean;
  setFullscreenHost(el: HTMLElement | null): void;
  toggleFullscreen(): Promise<void>;
  exitFullscreen(): Promise<void>;

  shortcutsOpen: boolean;
  setShortcutsOpen(open: boolean): void;
  sheet: "episodes" | "chat" | "captions" | "speed" | null;
  setSheet(sheet: "episodes" | "chat" | "captions" | "speed" | null): void;

  share(): Promise<"shared" | "copied" | "failed">;
  awaitingAccess: boolean;
  /** Site header (server-rendered), shown on the desktop layout only. */
  header: ReactNode;
}

export const PlayerContext = createContext<PlayerApi | null>(null);

export function usePlayer(): PlayerApi {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error("usePlayer outside NewWatchExperience");
  return ctx;
}
