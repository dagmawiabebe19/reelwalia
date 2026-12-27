/**
 * One controller per page. Only the active episode may play or make sound;
 * every other registered element is kept paused and muted. A user pause wins
 * over autoplay, and play() calls that resolve after a newer request (or after
 * a pause) are paused again.
 */

export interface MediaLike {
  play(): Promise<void> | void;
  pause(): void;
  muted: boolean;
  paused: boolean;
  volume: number;
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

export type BlockReason = "paywall" | "hidden" | "chat" | "rotate" | "sheet" | "leaving" | "native";

export interface ControllerState {
  activeId: string | null;
  userPaused: boolean;
  soundOn: boolean;
  needsTapForSound: boolean;
  /** The browser refused even muted autoplay (iPhone Low Power Mode): show a play button. */
  needsTapToPlay: boolean;
  blockedBy: BlockReason[];
}

type Listener = (state: ControllerState) => void;

interface Entry {
  media: MediaLike;
  onPlay: () => void;
}

export class PlaybackController {
  private entries = new Map<string, Entry>();
  private activeId: string | null = null;
  private userPaused = false;
  private soundOn: boolean;
  private needsTapForSound = false;
  private needsTapToPlay = false;
  private blocked = new Set<BlockReason>();
  private token = 0;
  private wantPlay = false;
  private inflight = 0;
  private listeners = new Set<Listener>();

  constructor(options?: { soundOn?: boolean }) {
    this.soundOn = options?.soundOn ?? false;
  }

  getState(): ControllerState {
    return {
      activeId: this.activeId,
      userPaused: this.userPaused,
      soundOn: this.soundOn,
      needsTapForSound: this.needsTapForSound,
      needsTapToPlay: this.needsTapToPlay,
      blockedBy: Array.from(this.blocked),
    };
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() {
    const state = this.getState();
    this.listeners.forEach((listener) => listener(state));
  }

  register(id: string, media: MediaLike): () => void {
    this.unregister(id);
    const onPlay = () => this.enforce(id);
    media.addEventListener?.("play", onPlay);
    this.entries.set(id, { media, onPlay });
    if (id !== this.activeId) this.silence(media);
    else this.applySound(media);
    return () => {
      if (this.entries.get(id)?.media === media) this.unregister(id);
    };
  }

  unregister(id: string) {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.media.removeEventListener?.("play", entry.onPlay);
    this.entries.delete(id);
  }

  private silence(media: MediaLike) {
    media.muted = true;
    if (!media.paused) media.pause();
  }

  private applySound(media: MediaLike) {
    media.muted = !this.soundOn;
  }

  /**
   * Any element that starts playing while it is not allowed to is stopped at once.
   * A play on the active element that we did not request (native fullscreen
   * controls, OS media keys) is the user's own choice and clears the pause.
   */
  private enforce(id: string) {
    const entry = this.entries.get(id);
    if (!entry) return;
    if (id !== this.activeId) {
      this.silence(entry.media);
      return;
    }
    if (this.blocked.size > 0) {
      entry.media.pause();
      return;
    }
    this.setNeedsTapToPlay(false);
    if (this.inflight > 0) {
      if (!this.wantPlay) entry.media.pause();
      return;
    }
    if (this.userPaused) {
      this.userPaused = false;
      this.emit();
    }
  }

  private setNeedsTapToPlay(value: boolean) {
    if (this.needsTapToPlay === value) return;
    this.needsTapToPlay = value;
    this.emit();
  }

  get active(): MediaLike | null {
    return this.activeId ? this.entries.get(this.activeId)?.media ?? null : null;
  }

  /** Switch the active episode. New episodes start un-paused unless the user paused this one. */
  setActive(id: string | null, options?: { autoplay?: boolean; keepUserPause?: boolean }) {
    const changed = id !== this.activeId;
    this.activeId = id;
    if (changed && !options?.keepUserPause) this.userPaused = false;
    if (changed) this.needsTapToPlay = false;
    this.token += 1;
    this.wantPlay = false;
    this.entries.forEach((entry, entryId) => {
      if (entryId !== id) this.silence(entry.media);
    });
    const media = this.active;
    if (media) this.applySound(media);
    this.emit();
    if (options?.autoplay !== false && id) void this.requestPlay("auto");
  }

  async requestPlay(source: "auto" | "user" = "auto"): Promise<boolean> {
    if (source === "user") this.userPaused = false;
    const id = this.activeId;
    const media = this.active;
    if (!id || !media) return false;
    if (this.blocked.size > 0) return false;
    if (source === "auto" && this.userPaused) return false;

    const token = ++this.token;
    this.wantPlay = true;
    this.applySound(media);
    const stillWanted = () =>
      token === this.token && this.activeId === id && this.blocked.size === 0 && !this.userPaused;

    const attempt = async (): Promise<"ok" | "blocked" | "error"> => {
      this.inflight += 1;
      try {
        await media.play();
        return "ok";
      } catch (error) {
        const name = (error as { name?: string })?.name;
        return name === "NotAllowedError" ? "blocked" : "error";
      } finally {
        this.inflight -= 1;
      }
    };

    let result = await attempt();
    if (result === "blocked" && !media.muted) {
      media.muted = true;
      if (!stillWanted()) {
        this.wantPlay = false;
        this.silence(media);
        return false;
      }
      result = await attempt();
      if (result === "ok") {
        this.needsTapForSound = true;
        this.emit();
      }
    }

    if (!stillWanted()) {
      if (token === this.token) this.wantPlay = false;
      if (this.activeId !== id || this.blocked.size > 0 || this.userPaused) {
        if (this.activeId !== id) this.silence(media);
        else if (!media.paused) media.pause();
      }
      return false;
    }
    this.wantPlay = false;
    this.setNeedsTapToPlay(result === "blocked");
    return result === "ok";
  }

  userPause() {
    this.userPaused = true;
    this.token += 1;
    this.wantPlay = false;
    const media = this.active;
    if (media && !media.paused) media.pause();
    this.emit();
  }

  userPlay() {
    this.userPaused = false;
    this.emit();
    return this.requestPlay("user");
  }

  togglePlay() {
    const media = this.active;
    if (!media) return;
    if (media.paused) void this.userPlay();
    else this.userPause();
  }

  /** User chose sound (tap for sound, unmute). Remembered by the caller. */
  setSoundOn(on: boolean) {
    this.soundOn = on;
    this.needsTapForSound = false;
    const media = this.active;
    if (media) this.applySound(media);
    this.entries.forEach((entry, id) => {
      if (id !== this.activeId) entry.media.muted = true;
    });
    this.emit();
  }

  block(reason: BlockReason) {
    const wasEmpty = this.blocked.size === 0;
    this.blocked.add(reason);
    this.token += 1;
    this.wantPlay = false;
    this.entries.forEach((entry) => {
      if (!entry.media.paused) entry.media.pause();
    });
    if (wasEmpty) this.emit();
  }

  unblock(reason: BlockReason, options?: { resume?: boolean }) {
    if (!this.blocked.delete(reason)) return;
    this.emit();
    if (this.blocked.size === 0 && options?.resume !== false && !this.userPaused) {
      void this.requestPlay("auto");
    }
  }

  /**
   * Call inside a user gesture: a muted play()+pause() lets iOS start the
   * preloaded neighbours with sound later, outside a gesture (auto-advance).
   */
  primeForGesture() {
    this.entries.forEach((entry, id) => {
      if (id === this.activeId || !entry.media.paused) return;
      entry.media.muted = true;
      try {
        const attempt = entry.media.play();
        entry.media.pause();
        if (attempt && typeof (attempt as Promise<void>).catch === "function") {
          (attempt as Promise<void>).catch(() => undefined);
        }
      } catch {
        // not ready yet
      }
    });
  }

  isBlocked(): boolean {
    return this.blocked.size > 0;
  }

  pauseAll() {
    this.token += 1;
    this.wantPlay = false;
    this.entries.forEach((entry) => {
      if (!entry.media.paused) entry.media.pause();
    });
  }

  audibleCount(): number {
    let count = 0;
    this.entries.forEach((entry) => {
      if (!entry.media.paused && !entry.media.muted && entry.media.volume > 0) count += 1;
    });
    return count;
  }

  destroy() {
    this.pauseAll();
    Array.from(this.entries.keys()).forEach((id) => this.unregister(id));
    this.listeners.clear();
  }
}
