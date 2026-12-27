"use client";

import type Hls from "hls.js";
import { maxLevelForPlayer, startLevelFor } from "@/lib/player/quality";
import { fetchFreshStreamUrl } from "@/lib/video/stream-client";
import { signedUrlExpiresAt, signedUrlExpiresSoon } from "@/lib/video/signed-url";

export type SlotRole = "current" | "next" | "prev";

type HlsCtor = typeof Hls;

/** Apple WebKit plays HLS natively (and iOS has no MSE on iPhone before 17.1). */
export function prefersNativeHls(): boolean {
  if (typeof window === "undefined") return false;
  const ua = navigator.userAgent;
  const isIOS = /iP(hone|od|ad)/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
  const isSafari = /^((?!chrome|chromium|crios|fxios|android|edg).)*safari/i.test(ua);
  return isIOS || isSafari;
}

let hlsModule: Promise<HlsCtor | null> | null = null;

/** Start fetching hls.js as early as possible (module scope), never on Safari/iOS. */
export function loadHls(): Promise<HlsCtor | null> {
  if (!hlsModule) {
    hlsModule = prefersNativeHls()
      ? Promise.resolve(null)
      : import("hls.js/light")
          .then((mod) => (mod.default.isSupported() ? mod.default : null))
          .catch(() => null);
  }
  return hlsModule;
}

if (typeof window !== "undefined") void loadHls();

const BUFFER_BY_ROLE: Record<SlotRole, number> = { current: 30, next: 8, prev: 4 };

export interface SourceCallbacks {
  onFatal?: () => void;
}

/**
 * Owns the source of one recycled <video>. Switching episodes tears down the
 * previous hls.js instance and clears the element before attaching the next.
 */
export class MediaSourceManager {
  private hls: Hls | null = null;
  private url: string | null = null;
  private episodeId: string | null = null;
  private role: SlotRole = "next";
  private generation = 0;
  private lastRefreshAt = 0;
  private size = { width: 0, height: 0 };
  private onError = () => void this.recover();

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly callbacks: SourceCallbacks = {}
  ) {
    video.addEventListener("error", this.onError);
  }

  /** Playing HLS through the browser itself (Safari and every iPhone browser). */
  get usesNativePlayback() {
    return Boolean(this.url) && !this.hls;
  }

  get currentEpisodeId() {
    return this.episodeId;
  }

  async load(episodeId: string, url: string, role: SlotRole, startAt = 0): Promise<void> {
    if (this.episodeId === episodeId && this.url) {
      this.setRole(role);
      return;
    }
    this.clear();
    const generation = ++this.generation;
    this.episodeId = episodeId;
    this.role = role;

    let src = url;
    if (signedUrlExpiresSoon(src, 30)) {
      src = (await fetchFreshStreamUrl(episodeId)) ?? src;
      if (generation !== this.generation) return;
    }
    this.url = src;
    await this.attach(src, generation, startAt);
  }

  private async attach(src: string, generation: number, startAt: number) {
    const video = this.video;
    const HlsClass = await loadHls();
    if (generation !== this.generation) return;

    if (startAt > 0) {
      const seek = () => {
        if (generation === this.generation && video.duration > startAt) video.currentTime = startAt;
      };
      video.addEventListener("loadedmetadata", seek, { once: true });
    }

    if (!HlsClass) {
      video.preload = this.role === "prev" ? "metadata" : "auto";
      video.src = src;
      video.load();
      return;
    }

    const hls = new HlsClass({
      enableWorker: true,
      startLevel: -1,
      capLevelToPlayerSize: true,
      maxBufferLength: BUFFER_BY_ROLE[this.role],
      maxMaxBufferLength: 60,
      backBufferLength: 20,
      abrEwmaFastVoD: 2,
      abrEwmaSlowVoD: 6,
      abrEwmaDefaultEstimate: 1_200_000,
      startFragPrefetch: true,
      startPosition: startAt > 0 ? startAt : -1,
    });
    this.hls = hls;
    hls.on(HlsClass.Events.MANIFEST_PARSED, (_event, data) => {
      const levels = data.levels.map((level) => ({ width: level.width, height: level.height }));
      const start = startLevelFor(levels);
      if (start >= 0) hls.startLevel = start;
      this.applyCap();
    });
    hls.on(HlsClass.Events.ERROR, (_event, data) => {
      if (!data.fatal || generation !== this.generation) return;
      if (data.type === HlsClass.ErrorTypes.MEDIA_ERROR) {
        hls.recoverMediaError();
        return;
      }
      void this.recover();
    });
    hls.loadSource(src);
    hls.attachMedia(video);
  }

  setRole(role: SlotRole) {
    this.role = role;
    if (this.hls) {
      this.hls.config.maxBufferLength = BUFFER_BY_ROLE[role];
      if (role !== "prev") this.hls.startLoad(-1);
    } else if (this.url) {
      this.video.preload = role === "prev" ? "metadata" : "auto";
    }
  }

  /** Cap quality to the size the picture is actually shown at. */
  setDisplaySize(width: number, height: number) {
    this.size = { width, height };
    this.applyCap();
  }

  private applyCap() {
    const hls = this.hls;
    if (!hls || !hls.levels?.length || !this.size.width) return;
    const cap = maxLevelForPlayer({
      levels: hls.levels.map((level) => ({ width: level.width, height: level.height })),
      playerWidth: this.size.width,
      playerHeight: this.size.height,
      devicePixelRatio: window.devicePixelRatio || 1,
    });
    hls.autoLevelCapping = cap;
  }

  /** Expired signed URL or network failure: re-sign and resume where we were. */
  private async recover(): Promise<void> {
    const episodeId = this.episodeId;
    const failed = this.url;
    if (!episodeId || !failed) return;
    const generation = this.generation;
    if (signedUrlExpiresAt(failed) == null || Date.now() - this.lastRefreshAt < 15_000) {
      if (this.hls) {
        this.hls.startLoad(-1);
        return;
      }
      this.callbacks.onFatal?.();
      return;
    }
    this.lastRefreshAt = Date.now();
    const resumeAt = this.video.currentTime;
    const fresh = await fetchFreshStreamUrl(episodeId);
    if (!fresh || generation !== this.generation) {
      if (!fresh) this.callbacks.onFatal?.();
      return;
    }
    const wasPlaying = !this.video.paused;
    this.teardownMedia();
    this.url = fresh;
    const nextGeneration = ++this.generation;
    await this.attach(fresh, nextGeneration, resumeAt);
    if (wasPlaying) void this.video.play().catch(() => undefined);
  }

  private teardownMedia() {
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
    const video = this.video;
    if (!video.paused) video.pause();
    video.removeAttribute("src");
    video.load();
  }

  /** Leave the slot empty: destroy hls.js and release the decoder. */
  clear() {
    this.generation += 1;
    if (this.url || this.hls) this.teardownMedia();
    this.url = null;
    this.episodeId = null;
  }

  destroy() {
    this.clear();
    this.video.removeEventListener("error", this.onError);
  }
}
