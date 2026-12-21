import { expect, test } from "@playwright/test";
import {
  HORIZONTAL_EP,
  VERTICAL_EP,
  expectOneSound,
  gotoWatch,
  isPhone,
  setHidden,
  snapshot,
  swipe,
  tapCenter,
  waitForPlaying,
} from "./helpers";
import { decideFit } from "../lib/player/orientation";

test.describe("phone feed — vertical episodes", () => {
  test.beforeEach(({}, info) => test.skip(!isPhone(info), "phone projects only"));

  test("plays full screen with one sound and at most three players", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await expect(page.locator("[data-new-player-phone]")).toBeVisible();
    const s = await waitForPlaying(page);
    const vp = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    const fills = decideFit({ videoAspect: 9 / 16, boxWidth: vp.width, boxHeight: vp.height }) === "cover";
    expect(s.mode).toBe(fills ? "portrait-fill" : "portrait-letterbox");
    const box = await page.locator('video[data-player-video="active"]').boundingBox();
    if (fills) {
      expect(box!.width).toBeGreaterThanOrEqual(vp.width - 1);
      expect(box!.height).toBeGreaterThanOrEqual(vp.height - 1);
    } else {
      // Fitted: the whole picture is visible, never cropped, over the blurred backdrop.
      expect(box!.width).toBeLessThanOrEqual(vp.width + 1);
      expect(box!.height).toBeLessThanOrEqual(vp.height + 1);
      expect(Math.max(box!.width / vp.width, box!.height / vp.height)).toBeGreaterThan(0.99);
      await expect(page.locator('[data-slot-role="current"] img.blur-2xl, [data-slot-role="current"] canvas.blur-2xl').first()).toBeAttached();
    }
  });

  test("fast repeated swiping lands on the right episode with one sound at every step", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await waitForPlaying(page);
    const seen = new Set<string>();
    for (let i = 0; i < 3; i++) {
      await swipe(page, "up", { fast: true });
      await page.waitForTimeout(120);
      const s = await expectOneSound(page);
      if (s.activeEpisode) seen.add(s.activeEpisode);
    }
    await waitForPlaying(page, 0.2);
    await expect(page.locator('[data-slot-role="current"] [data-rail-item="episodes"]')).toContainText("4/");
    expect(seen.size).toBeGreaterThanOrEqual(2);
  });

  test("swiping while the first episode is still loading", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await page.waitForSelector("[data-gesture-surface]");
    await swipe(page, "up");
    await expectOneSound(page);
    await waitForPlaying(page, 0.2);
    await expect(page.locator('[data-slot-role="current"] [data-rail-item="episodes"]')).toContainText("2/");
  });

  test("pause, then swipe: the next episode plays and nothing else sounds", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await waitForPlaying(page);
    await tapCenter(page);
    await expect.poll(async () => (await snapshot(page)).active?.paused).toBe(true);
    await expectOneSound(page);
    await swipe(page, "up");
    await waitForPlaying(page, 0.2);
    await swipe(page, "down");
    await waitForPlaying(page, 0.2);
    await expect(page.locator('[data-slot-role="current"] [data-rail-item="episodes"]')).toContainText("1/");
  });

  test("rubber-band at the first episode does not move", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await waitForPlaying(page);
    await swipe(page, "down");
    await page.waitForTimeout(500);
    await expect(page.locator('[data-slot-role="current"] [data-rail-item="episodes"]')).toContainText("1/");
    await expectOneSound(page);
  });

  test("long-press plays at 2x while held", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await waitForPlaying(page);
    const vp = page.viewportSize()!;
    await page.mouse.move(vp.width / 2, vp.height * 0.4);
    await page.mouse.down();
    await page.waitForTimeout(800);
    expect((await snapshot(page)).active?.rate).toBe(2);
    await expect(page.getByText("2x ▸▸")).toBeVisible();
    await page.mouse.up();
    await page.waitForTimeout(100);
    expect((await snapshot(page)).active?.rate).toBe(1);
    expect((await snapshot(page)).active?.paused).toBe(false);
  });

  test("double-tap likes with a heart and keeps playing", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await waitForPlaying(page);
    const vp = page.viewportSize()!;
    await page.mouse.click(vp.width / 2, vp.height * 0.4);
    await page.waitForTimeout(90);
    await page.mouse.click(vp.width / 2, vp.height * 0.4);
    await expect(page.locator('[data-slot-role="current"] [data-rail-item="like"]')).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(400);
    expect((await snapshot(page)).active?.paused).toBe(false);
  });

  test("episode sheet jumps to an episode", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await waitForPlaying(page);
    await page.locator('[data-slot-role="current"] [data-rail-item="episodes"]').click();
    const sheet = page.locator('[data-sheet^="Episodes"]');
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Episode 3", exact: true }).click();
    await waitForPlaying(page, 0.2);
    await expect(page.locator('[data-slot-role="current"] [data-rail-item="episodes"]')).toContainText("3/");
    await expect(page).toHaveURL(/\/watch\/[0-9a-f-]{36}$/);
  });

  test("captions can be chosen and are drawn inside the picture", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await waitForPlaying(page);
    const cc = page.locator('[data-slot-role="current"] [data-rail-item="cc"]');
    await expect(cc).toBeVisible({ timeout: 20_000 });
    await cc.click();
    const menu = page.locator("[data-caption-menu]");
    await expect(menu).toBeVisible();
    const choice = menu.getByRole("menuitemradio").nth(1);
    await choice.click();
    await expect(page.locator("[data-caption-overlay]")).toBeVisible({ timeout: 30_000 });
    const caption = await page.locator("[data-caption-overlay]").boundingBox();
    const rail = await page.locator('[data-slot-role="current"] [data-rail="column"]').boundingBox();
    expect(caption!.x + caption!.width).toBeLessThanOrEqual(rail!.x + 1);
  });

  test("auto-advances to the next episode at the end", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await waitForPlaying(page);
    await page.evaluate(() => {
      const v = document.querySelector<HTMLVideoElement>('video[data-player-video="active"]')!;
      v.currentTime = Math.max(0, v.duration - 2);
    });
    await expect(page.locator("[data-next-countdown]")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('[data-slot-role="current"] [data-rail-item="episodes"]')).toContainText("2/", { timeout: 20_000 });
    await waitForPlaying(page, 0.2);
  });

  test("locked episode shows the blurred poster and unlock sheet, with no sound", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await waitForPlaying(page);
    await page.locator('[data-slot-role="current"] [data-rail-item="episodes"]').click();
    await page.locator('[data-sheet^="Episodes"]').getByRole("button", { name: "Episode 4", exact: true }).click();
    await waitForPlaying(page, 0.2);
    await swipe(page, "up");
    await expect(page.locator('[data-slot-role="current"] [data-locked-slide]')).toBeVisible();
    await expect(page.getByRole("dialog").first()).toBeVisible();
    const s = await snapshot(page);
    expect(s.audible).toBe(0);
    expect(s.playing).toBe(0);
  });

  test("switching tabs pauses and coming back resumes", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await waitForPlaying(page);
    await setHidden(page, true);
    await expect.poll(async () => (await snapshot(page)).playing).toBe(0);
    await setHidden(page, false);
    await waitForPlaying(page, 0.2);
  });

  test("leaving the page leaves no sound behind", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await waitForPlaying(page);
    await page.getByRole("link", { name: "Back to series" }).click();
    await page.waitForURL(/\/series\//);
    await page.waitForTimeout(800);
    const s = await snapshot(page);
    expect(s.audible).toBe(0);
  });
});

test.describe("phone feed — horizontal episodes", () => {
  test.beforeEach(({}, info) => test.skip(!isPhone(info), "phone projects only"));

  test("portrait: full width picture, blurred backdrop, full-screen button, info below", async ({ page }) => {
    await gotoWatch(page, HORIZONTAL_EP);
    const s = await waitForPlaying(page);
    expect(s.mode).toBe("portrait-letterbox");
    const vp = page.viewportSize()!;
    const video = await page.locator('video[data-player-video="active"]').boundingBox();
    expect(Math.round(video!.width)).toBe(vp.width);
    expect(video!.height).toBeLessThan(vp.height / 2);
    const fsButton = page.locator("[data-fullscreen-button]");
    await expect(fsButton).toBeVisible();
    await expect(fsButton).toHaveText(/Full screen/);
    const fsBox = await fsButton.boundingBox();
    expect(fsBox!.height).toBeGreaterThanOrEqual(44);
    expect(fsBox!.y + fsBox!.height).toBeLessThanOrEqual(video!.y + video!.height);
    expect(await fsButton.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(255, 255, 255)");
    const rail = await page.locator('[data-slot-role="current"] [data-rail="row"]').boundingBox();
    expect(rail!.y).toBeGreaterThanOrEqual(video!.y + video!.height - 1);
  });

  test("rotating during playback enters landscape viewing at the same moment", async ({ page }) => {
    await gotoWatch(page, HORIZONTAL_EP);
    await waitForPlaying(page, 1);
    const before = await snapshot(page);
    const vp = page.viewportSize()!;
    await page.setViewportSize({ width: vp.height, height: vp.width });
    await expect.poll(async () => (await snapshot(page)).mode).toBe("landscape-video");
    const after = await snapshot(page);
    expect(after.activeEpisode).toBe(before.activeEpisode);
    expect(after.active!.time).toBeGreaterThanOrEqual(before.active!.time);
    await expectOneSound(page);
    // vertical swiping is off in landscape
    await swipe(page, "up");
    await page.waitForTimeout(500);
    expect((await snapshot(page)).activeEpisode).toBe(before.activeEpisode);
    await page.setViewportSize(vp);
    await expect.poll(async () => (await snapshot(page)).mode).toBe("portrait-letterbox");
    expect((await snapshot(page)).active!.time).toBeGreaterThanOrEqual(after.active!.time);
    await expectOneSound(page);
  });

  test("rotating while paused stays paused", async ({ page }) => {
    await gotoWatch(page, HORIZONTAL_EP);
    await waitForPlaying(page, 1);
    await tapCenter(page);
    await expect.poll(async () => (await snapshot(page)).active?.paused).toBe(true);
    const t = (await snapshot(page)).active!.time;
    const vp = page.viewportSize()!;
    await page.setViewportSize({ width: vp.height, height: vp.width });
    await expect.poll(async () => (await snapshot(page)).mode).toBe("landscape-video");
    await page.waitForTimeout(600);
    const s = await snapshot(page);
    expect(s.active!.paused).toBe(true);
    expect(Math.abs(s.active!.time - t)).toBeLessThan(0.5);
    await page.setViewportSize(vp);
    await page.waitForTimeout(400);
    expect((await snapshot(page)).active!.paused).toBe(true);
    expect((await snapshot(page)).audible).toBe(0);
  });

  test("landscape: double-tap on the sides skips 10 seconds; next button changes episode", async ({ page }) => {
    await gotoWatch(page, HORIZONTAL_EP);
    await waitForPlaying(page, 1);
    const vp = page.viewportSize()!;
    await page.setViewportSize({ width: vp.height, height: vp.width });
    await expect.poll(async () => (await snapshot(page)).mode).toBe("landscape-video");
    const land = page.viewportSize()!;
    const t0 = (await snapshot(page)).active!.time;
    await page.mouse.click(land.width * 0.88, land.height / 2);
    await page.waitForTimeout(90);
    await page.mouse.click(land.width * 0.88, land.height / 2);
    await expect.poll(async () => (await snapshot(page)).active!.time).toBeGreaterThan(t0 + 8);
    if ((await page.locator("[data-landscape-controls]").getAttribute("data-landscape-controls")) !== "visible") {
      await tapCenter(page);
    }
    const next = page.locator('[data-landscape-controls="visible"]').getByRole("button", { name: "Next episode" });
    await expect(next).toBeVisible();
    const firstEpisode = (await snapshot(page)).activeEpisode;
    await next.click();
    await expect.poll(async () => (await snapshot(page)).activeEpisode).not.toBe(firstEpisode);
    await waitForPlaying(page, 0.2);
    expect((await snapshot(page)).mode).toBe("landscape-video");
  });
});
