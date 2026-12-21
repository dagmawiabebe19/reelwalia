import { expect, test } from "@playwright/test";
import { HORIZONTAL_EP, VERTICAL_EP, snapshot } from "./helpers";

test("old phone feed: next episode gets its captions on arrival", async ({ page }, info) => {
  test.skip(info.project.name !== "android");
  await page.goto(`/watch/${VERTICAL_EP}?player=old`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("video");
  await expect.poll(() => page.evaluate(() => document.querySelectorAll("video track").length)).toBeGreaterThan(0);
  const firstSrc = await page.evaluate(() => document.querySelector("video track")?.getAttribute("src"));
  const captionRequest = page.waitForRequest(/\/api\/episodes\/[^/]+\/caption-tracks/);
  await page.getByRole("button", { name: "Next episode" }).first().click();
  await captionRequest;
  await expect
    .poll(() => page.evaluate(() => document.querySelector("video track")?.getAttribute("src") ?? null))
    .not.toBe(firstSrc);
  expect(await page.evaluate(() => document.querySelectorAll("video").length)).toBe(1);
});

test("old player: a pause sticks — nothing automatic restarts playback", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop");
  await page.goto(`/watch/${HORIZONTAL_EP}?player=old`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("video");
  await expect.poll(() => page.evaluate(() => !document.querySelector("video")!.paused), { timeout: 30_000 }).toBe(true);
  await page.locator("body").press("Space");
  await expect.poll(() => page.evaluate(() => document.querySelector("video")!.paused)).toBe(true);
  // Fire the events the autoplay paths listen to; none may resume a viewer's pause.
  await page.evaluate(() => {
    const v = document.querySelector("video")!;
    v.dispatchEvent(new Event("loadedmetadata"));
    v.dispatchEvent(new Event("canplay"));
  });
  await page.waitForTimeout(10_000);
  const s = await snapshot(page);
  expect(s.playing).toBe(0);
  expect(s.audible).toBe(0);
});

/** The current (old) player: exactly one mounted player, never a hidden second sound. */
for (const [shape, id] of [
  ["vertical", VERTICAL_EP],
  ["horizontal", HORIZONTAL_EP],
] as const) {
  test(`old player, ${shape}: one player, one sound, keyboard controls it`, async ({ page }, info) => {
    test.skip(!["android", "desktop", "iphone-15-pro"].includes(info.project.name));
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error" && /hydrat|did not match|server rendered/i.test(msg.text())) errors.push(msg.text());
    });
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto(`/watch/${id}?player=old`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("video", { state: "attached" });
    await page.waitForTimeout(4000);

    const counts = await page.evaluate(() => {
      const videos = Array.from(document.querySelectorAll("video"));
      return {
        total: videos.length,
        hidden: videos.filter((v) => v.getClientRects().length === 0).length,
      };
    });
    expect(counts.total).toBe(1);
    expect(counts.hidden).toBe(0);
    expect((await snapshot(page)).audible).toBeLessThanOrEqual(1);

    if (info.project.name === "desktop") {
      const isPaused = () => page.evaluate(() => document.querySelector("video")!.paused);
      const before = await isPaused();
      await page.locator("body").press("Space");
      await expect.poll(isPaused).toBe(!before);
      await page.locator("body").press("Space");
      await expect.poll(isPaused).toBe(before);
    }

    // Crossing the breakpoint swaps the player instead of keeping a hidden one.
    const vp = page.viewportSize()!;
    await page.setViewportSize(info.project.name === "desktop" ? { width: 390, height: 844 } : { width: 1280, height: 800 });
    await page.waitForTimeout(1500);
    const after = await page.evaluate(() => Array.from(document.querySelectorAll("video")).length);
    expect(after).toBeLessThanOrEqual(1);
    expect((await snapshot(page)).audible).toBeLessThanOrEqual(1);
    await page.setViewportSize(vp);

    expect(errors, errors.join("\n")).toEqual([]);
  });
}
