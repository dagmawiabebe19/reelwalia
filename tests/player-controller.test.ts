import { describe, expect, it } from "vitest";
import { PlaybackController, type MediaLike } from "@/lib/player/playback-controller";

class FakeMedia implements MediaLike {
  muted = false;
  paused = true;
  volume = 1;
  autoplayBlockedUnmuted = false;
  private listeners = new Map<string, Set<() => void>>();
  private pending: Array<{ resolve: () => void; reject: (e: unknown) => void }> = [];
  manual = false;

  play(): Promise<void> {
    if (this.autoplayBlockedUnmuted && !this.muted) {
      const error = Object.assign(new Error("blocked"), { name: "NotAllowedError" });
      return Promise.reject(error);
    }
    if (this.manual) {
      return new Promise<void>((resolve, reject) => {
        this.pending.push({
          resolve: () => {
            this.paused = false;
            this.fire("play");
            resolve();
          },
          reject,
        });
      });
    }
    this.paused = false;
    this.fire("play");
    return Promise.resolve();
  }

  resolveNext() {
    this.pending.shift()?.resolve();
  }

  pause() {
    this.paused = true;
  }

  /** Something outside the controller (native controls, a stray autoplay) starts playback. */
  externalPlay() {
    this.paused = false;
    this.fire("play");
  }

  addEventListener(type: string, listener: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }

  removeEventListener(type: string, listener: () => void) {
    this.listeners.get(type)?.delete(listener);
  }

  private fire(type: string) {
    this.listeners.get(type)?.forEach((listener) => listener());
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("PlaybackController", () => {
  it("lets only the active episode play and make sound", async () => {
    const controller = new PlaybackController({ soundOn: true });
    const a = new FakeMedia();
    const b = new FakeMedia();
    controller.register("a", a);
    controller.register("b", b);
    controller.setActive("a");
    await tick();
    expect(a.paused).toBe(false);
    expect(a.muted).toBe(false);
    expect(b.muted).toBe(true);
    controller.setActive("b");
    await tick();
    expect(a.paused).toBe(true);
    expect(a.muted).toBe(true);
    expect(b.paused).toBe(false);
    expect(controller.audibleCount()).toBe(1);
  });

  it("stops a preloaded or hidden player that starts on its own (the audio bug)", async () => {
    const controller = new PlaybackController({ soundOn: true });
    const visible = new FakeMedia();
    const hidden = new FakeMedia();
    controller.register("visible", visible);
    controller.register("hidden", hidden);
    controller.setActive("visible");
    await tick();
    hidden.muted = false;
    hidden.externalPlay();
    expect(hidden.paused).toBe(true);
    expect(hidden.muted).toBe(true);
    controller.userPause();
    expect(visible.paused).toBe(true);
    expect(controller.audibleCount()).toBe(0);
  });

  it("a user pause wins over a play() that resolves later", async () => {
    const controller = new PlaybackController({ soundOn: true });
    const media = new FakeMedia();
    media.manual = true;
    controller.register("a", media);
    controller.setActive("a");
    controller.userPause();
    media.resolveNext();
    await tick();
    await tick();
    expect(media.paused).toBe(true);
    expect(controller.getState().userPaused).toBe(true);
  });

  it("cancels an outdated play() when the active episode changes", async () => {
    const controller = new PlaybackController({ soundOn: true });
    const a = new FakeMedia();
    const b = new FakeMedia();
    a.manual = true;
    controller.register("a", a);
    controller.register("b", b);
    controller.setActive("a");
    controller.setActive("b");
    a.resolveNext();
    await tick();
    await tick();
    expect(a.paused).toBe(true);
    expect(b.paused).toBe(false);
    expect(controller.audibleCount()).toBe(1);
  });

  it("autoplay does not override a user pause, but a user play does", async () => {
    const controller = new PlaybackController({ soundOn: true });
    const media = new FakeMedia();
    controller.register("a", media);
    controller.setActive("a");
    await tick();
    controller.userPause();
    expect(await controller.requestPlay("auto")).toBe(false);
    expect(media.paused).toBe(true);
    expect(await controller.userPlay()).toBe(true);
    expect(media.paused).toBe(false);
  });

  it("falls back to muted autoplay and asks for a tap for sound", async () => {
    const controller = new PlaybackController({ soundOn: true });
    const media = new FakeMedia();
    media.autoplayBlockedUnmuted = true;
    controller.register("a", media);
    controller.setActive("a");
    await tick();
    await tick();
    expect(media.paused).toBe(false);
    expect(media.muted).toBe(true);
    expect(controller.getState().needsTapForSound).toBe(true);
    controller.setSoundOn(true);
    expect(media.muted).toBe(false);
    expect(controller.getState().needsTapForSound).toBe(false);
  });

  it("paywall, chat, hidden tab and rotation blocks pause everything and resume after", async () => {
    const controller = new PlaybackController({ soundOn: true });
    const media = new FakeMedia();
    controller.register("a", media);
    controller.setActive("a");
    await tick();
    for (const reason of ["paywall", "chat", "hidden", "rotate"] as const) {
      controller.block(reason);
      expect(media.paused).toBe(true);
      media.externalPlay();
      expect(media.paused).toBe(true);
      controller.unblock(reason);
      await tick();
      expect(media.paused).toBe(false);
    }
  });

  it("does not resume after a block when the user had paused", async () => {
    const controller = new PlaybackController({ soundOn: true });
    const media = new FakeMedia();
    controller.register("a", media);
    controller.setActive("a");
    await tick();
    controller.userPause();
    controller.block("paywall");
    controller.unblock("paywall");
    await tick();
    expect(media.paused).toBe(true);
  });

  it("treats a native-controls play on the active episode as the user's choice", async () => {
    const controller = new PlaybackController({ soundOn: true });
    const media = new FakeMedia();
    controller.register("a", media);
    controller.setActive("a");
    await tick();
    controller.userPause();
    media.externalPlay();
    expect(media.paused).toBe(false);
    expect(controller.getState().userPaused).toBe(false);
  });

  it("priming neighbours inside a gesture never makes them audible", async () => {
    const controller = new PlaybackController({ soundOn: true });
    const a = new FakeMedia();
    const b = new FakeMedia();
    controller.register("a", a);
    controller.register("b", b);
    controller.setActive("a");
    await tick();
    controller.primeForGesture();
    await tick();
    expect(b.paused).toBe(true);
    expect(b.muted).toBe(true);
    expect(a.paused).toBe(false);
    expect(controller.audibleCount()).toBe(1);
  });

  it("never has more than one audible element across rapid switches", async () => {
    const controller = new PlaybackController({ soundOn: true });
    const media = ["a", "b", "c"].map((id) => {
      const m = new FakeMedia();
      controller.register(id, m);
      return m;
    });
    for (let i = 0; i < 30; i++) {
      controller.setActive(["a", "b", "c"][i % 3]);
      if (i % 4 === 0) controller.userPause();
      if (i % 5 === 0) void controller.userPlay();
      await tick();
      expect(controller.audibleCount()).toBeLessThanOrEqual(1);
      expect(media.filter((m) => !m.paused).length).toBeLessThanOrEqual(1);
    }
  });
});

describe("browser refuses autoplay completely (iPhone Low Power Mode)", () => {
  it("asks for a tap, then clears once the viewer starts it", async () => {
    const controller = new PlaybackController({ soundOn: true });
    const media = new FakeMedia();
    const play = media.play.bind(media);
    let refuse = true;
    media.play = () =>
      refuse ? Promise.reject(Object.assign(new Error("blocked"), { name: "NotAllowedError" })) : play();
    controller.register("a", media);
    controller.setActive("a", { autoplay: false });
    expect(await controller.requestPlay("auto")).toBe(false);
    expect(controller.getState().needsTapToPlay).toBe(true);

    refuse = false;
    expect(await controller.userPlay()).toBe(true);
    expect(controller.getState().needsTapToPlay).toBe(false);
    expect(media.muted).toBe(false);
  });

  it("does not carry the prompt over to another episode", async () => {
    const controller = new PlaybackController();
    const media = new FakeMedia();
    media.play = () => Promise.reject(Object.assign(new Error("blocked"), { name: "NotAllowedError" }));
    controller.register("a", media);
    controller.register("b", new FakeMedia());
    controller.setActive("a", { autoplay: false });
    await controller.requestPlay("auto");
    controller.setActive("b");
    expect(controller.getState().needsTapToPlay).toBe(false);
  });
});
