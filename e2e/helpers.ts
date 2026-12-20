import { expect, type Page, type TestInfo } from "@playwright/test";

/** Wedded To The Enemy, episode 1 (vertical 720x1280; episodes 1–4 free, 5+ locked for guests). */
export const VERTICAL_EP = "08add11f-6629-4b49-9132-3b1224e918f2";
/** The Age of Princes, episode 1 (horizontal 1920x1080). */
export const HORIZONTAL_EP = "cfefdc87-2dfc-4f6c-9908-9ac9e30e8182";

export const PHONES = ["iphone-se", "iphone-15-pro", "android"];

export function isPhone(info: TestInfo) {
  return PHONES.includes(info.project.name);
}

export interface PlayerSnapshot {
  activeEpisode: string | null;
  mode: string | null;
  videos: number;
  audible: number;
  playing: number;
  active: { paused: boolean; muted: boolean; time: number; rate: number; ready: number } | null;
}

export async function snapshot(page: Page): Promise<PlayerSnapshot> {
  return page.evaluate(() => {
    const videos = Array.from(document.querySelectorAll("video"));
    const active = document.querySelector<HTMLVideoElement>('video[data-player-video="active"]');
    const slot = active?.closest("[data-episode-id]");
    return {
      activeEpisode: slot?.getAttribute("data-episode-id") || null,
      mode: document.querySelector("[data-layout-mode]")?.getAttribute("data-layout-mode") ?? null,
      videos: videos.length,
      audible: videos.filter((v) => !v.paused && !v.muted && v.volume > 0).length,
      playing: videos.filter((v) => !v.paused).length,
      active: active
        ? { paused: active.paused, muted: active.muted, time: active.currentTime, rate: active.playbackRate, ready: active.readyState }
        : null,
    };
  });
}

/** The core guarantee: never more than one element making sound, never more than one playing. */
export async function expectOneSound(page: Page) {
  const s = await snapshot(page);
  expect(s.audible, "audible elements").toBeLessThanOrEqual(1);
  expect(s.playing, "playing elements").toBeLessThanOrEqual(1);
  expect(s.videos, "mounted players").toBeLessThanOrEqual(3);
  return s;
}

export async function waitForPlaying(page: Page, minTime = 0.3) {
  await expect
    .poll(async () => {
      const s = await snapshot(page);
      return Boolean(s.active && !s.active.paused && s.active.time > minTime);
    }, { timeout: 45_000 })
    .toBe(true);
  return expectOneSound(page);
}

export async function activeEpisodeNumber(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const slot = document.querySelector('video[data-player-video="active"]')?.closest("[data-episode-id]");
    return slot?.querySelector("[data-rail-item='episodes'] span:last-child")?.textContent ?? null;
  });
}

export async function swipe(page: Page, direction: "up" | "down", opts?: { fast?: boolean }) {
  const vp = page.viewportSize()!;
  const x = vp.width * 0.4;
  const from = direction === "up" ? vp.height * 0.7 : vp.height * 0.3;
  const delta = direction === "up" ? -vp.height * 0.4 : vp.height * 0.4;
  const steps = opts?.fast ? 4 : 8;
  await page.mouse.move(x, from);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x, from + (delta * i) / steps);
    await page.waitForTimeout(opts?.fast ? 8 : 14);
  }
  await page.mouse.up();
}

/** Single tap in the middle of the player (waits out the double-tap window). */
export async function tapCenter(page: Page) {
  const vp = page.viewportSize()!;
  await page.mouse.click(vp.width / 2, vp.height * 0.4);
  await page.waitForTimeout(450);
}

export async function gotoWatch(page: Page, episodeId: string) {
  await page.goto(`/watch/${episodeId}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("video", { state: "attached" });
}

export async function setHidden(page: Page, hidden: boolean) {
  await page.evaluate((h) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (h ? "hidden" : "visible") });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
}

export async function fixtureAvailable(page: Page): Promise<boolean> {
  const res = await page.request.get(`/dev/player-fixture?v=${VERTICAL_EP}&h=${HORIZONTAL_EP}`);
  return res.ok();
}
