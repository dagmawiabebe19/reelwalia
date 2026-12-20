import { expect, test, type Page } from "@playwright/test";
import { HORIZONTAL_EP, VERTICAL_EP, expectOneSound, gotoWatch, setHidden, snapshot, waitForPlaying } from "./helpers";

const currentEpisode = (page: Page) =>
  page.locator('[data-episode-sidebar] [data-episode-grid] [aria-current="true"]').getAttribute("aria-label");

async function stageBox(page: Page) {
  return (await page.locator("[data-stage-shape]").boundingBox())!;
}

test.describe("desktop", () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "desktop project only"));

  test("vertical: tall 9:16 stage, keyboard shortcuts, one sound", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await expect(page.locator("[data-new-player-desktop]")).toBeVisible();
    await waitForPlaying(page, 1);
    await expect(page.locator("[data-stage-shape]")).toHaveAttribute("data-stage-shape", "vertical");
    const box = await stageBox(page);
    expect(box.height / box.width).toBeGreaterThan(1.6);

    await page.keyboard.press("Space");
    await expect.poll(async () => (await snapshot(page)).active?.paused).toBe(true);
    await page.keyboard.press("k");
    await expect.poll(async () => (await snapshot(page)).active?.paused).toBe(false);

    const t0 = (await snapshot(page)).active!.time;
    await page.keyboard.press("l");
    await expect.poll(async () => (await snapshot(page)).active!.time).toBeGreaterThan(t0 + 8);
    await page.keyboard.press("j");
    await expect.poll(async () => (await snapshot(page)).active!.time).toBeLessThan(t0 + 6);

    const mutedBefore = (await snapshot(page)).active!.muted;
    await page.keyboard.press("m");
    await expect.poll(async () => (await snapshot(page)).active!.muted).toBe(!mutedBefore);
    await page.keyboard.press("m");

    await page.keyboard.press("ArrowDown");
    await expect.poll(() => currentEpisode(page)).toBe("Episode 2");
    await waitForPlaying(page, 0.2);
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => currentEpisode(page)).toBe("Episode 1");
    await waitForPlaying(page, 0.2);

    await page.keyboard.press("Shift+Slash");
    await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeHidden();
    await expectOneSound(page);
  });

  test("captions toggle with C and draw inside the picture", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await waitForPlaying(page, 0.5);
    const button = page.getByRole("button", { name: "Captions (C)" });
    await expect(button).toBeAttached({ timeout: 20_000 });
    const before = await button.getAttribute("aria-pressed");
    await page.keyboard.press("c");
    await expect.poll(() => button.getAttribute("aria-pressed")).not.toBe(before);
    if ((await button.getAttribute("aria-pressed")) !== "true") await page.keyboard.press("c");
    await expect(page.locator("[data-caption-overlay]")).toBeVisible({ timeout: 30_000 });
    const caption = (await page.locator("[data-caption-overlay]").boundingBox())!;
    const stage = await stageBox(page);
    expect(caption.x).toBeGreaterThanOrEqual(stage.x);
    expect(caption.x + caption.width).toBeLessThanOrEqual(stage.x + stage.width + 1);
  });

  test("wheel changes episodes over a vertical player only", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await waitForPlaying(page, 0.5);
    const box = await stageBox(page);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
    await page.mouse.wheel(0, 240);
    await expect.poll(() => currentEpisode(page)).toBe("Episode 2");
    await waitForPlaying(page, 0.2);
    const sidebar = (await page.locator("[data-episode-sidebar]").boundingBox())!;
    await page.mouse.move(sidebar.x + sidebar.width / 2, sidebar.y + 40);
    await page.mouse.wheel(0, 240);
    await page.waitForTimeout(900);
    expect(await currentEpisode(page)).toBe("Episode 2");
  });

  test("horizontal: wide stage, wheel scrolls the page, theater mode moves the sidebar below", async ({ page }) => {
    await gotoWatch(page, HORIZONTAL_EP);
    await waitForPlaying(page, 0.5);
    await expect(page.locator("[data-stage-shape]")).toHaveAttribute("data-stage-shape", "horizontal");
    const box = await stageBox(page);
    expect(box.width / box.height).toBeGreaterThan(1.7);

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 240);
    await page.waitForTimeout(900);
    expect(await currentEpisode(page)).toBe("Episode 1");

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.getByRole("button", { name: "Theater mode" }).click();
    await expect(page.locator("[data-stage-shape]")).toHaveAttribute("data-theater", "1");
    const wide = await stageBox(page);
    const sidebar = (await page.locator("[data-episode-sidebar]").boundingBox())!;
    expect(wide.width).toBeGreaterThan(box.width);
    expect(sidebar.y).toBeGreaterThan(wide.y + wide.height - 1);
    await expectOneSound(page);
  });

  test("fullscreen: episodes change inside fullscreen", async ({ page }) => {
    await gotoWatch(page, HORIZONTAL_EP);
    await waitForPlaying(page, 0.5);
    await page.keyboard.press("f");
    await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => currentEpisode(page)).toBe("Episode 2");
    await waitForPlaying(page, 0.2);
    expect(await page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
    await page.keyboard.press("f");
    await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
  });

  test("controls fade after 3 seconds of no movement while playing", async ({ page }) => {
    await gotoWatch(page, HORIZONTAL_EP);
    await waitForPlaying(page, 0.5);
    const box = await stageBox(page);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2);
    await expect(page.locator("[data-desktop-controls]")).toHaveClass(/opacity-100/);
    await page.waitForTimeout(3600);
    await expect(page.locator("[data-desktop-controls]")).toHaveClass(/opacity-0/);
  });

  test("grid jump, locked episode opens the paywall with no sound", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await waitForPlaying(page, 0.5);
    const grid = page.locator("[data-episode-sidebar] [data-episode-grid]");
    await grid.getByRole("button", { name: "Episode 3", exact: true }).click();
    await expect.poll(() => currentEpisode(page)).toBe("Episode 3");
    await waitForPlaying(page, 0.2);
    await grid.getByRole("button", { name: "Episode 5 (locked)" }).click();
    await expect(page.locator("[data-locked-slide]").first()).toBeVisible();
    await expect(page.getByRole("dialog").first()).toBeVisible();
    const s = await snapshot(page);
    expect(s.audible).toBe(0);
    expect(s.playing).toBe(0);
  });

  test("tab switch pauses and resumes; leaving leaves no sound", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await waitForPlaying(page, 0.5);
    await setHidden(page, true);
    await expect.poll(async () => (await snapshot(page)).playing).toBe(0);
    await setHidden(page, false);
    await waitForPlaying(page, 0.2);
    await page.locator("a[href^='/series/'], header a[href='/']").first().click();
    await page.waitForURL((url) => !url.pathname.startsWith("/watch/"));
    await page.waitForTimeout(800);
    expect((await snapshot(page)).audible).toBe(0);
  });
});

test.describe("tablet", () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== "tablet", "tablet project only"));

  test("portrait uses the swipe feed, landscape uses the desktop stage", async ({ page }) => {
    await gotoWatch(page, HORIZONTAL_EP);
    await expect(page.locator("[data-new-player-phone]")).toBeVisible();
    await waitForPlaying(page, 0.5);
    const vp = page.viewportSize()!;
    await page.setViewportSize({ width: vp.height, height: vp.width });
    await expect(page.locator("[data-new-player-desktop]")).toBeVisible();
    await waitForPlaying(page, 0.2);
  });

  test("vertical episode in portrait fills the screen and swipes", async ({ page }) => {
    await gotoWatch(page, VERTICAL_EP);
    await waitForPlaying(page, 0.5);
    const vp = page.viewportSize()!;
    await page.mouse.move(vp.width * 0.4, vp.height * 0.7);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(vp.width * 0.4, vp.height * 0.7 - (vp.height * 0.4 * i) / 8);
    await page.mouse.up();
    await expect(page.locator('[data-slot-role="current"] [data-rail-item="episodes"]')).toContainText("2/");
    await waitForPlaying(page, 0.2);
  });
});
