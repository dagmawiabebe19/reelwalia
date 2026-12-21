import { expect, test } from "@playwright/test";
import { HORIZONTAL_EP, VERTICAL_EP, expectOneSound, fixtureAvailable, isPhone, snapshot, swipe, waitForPlaying } from "./helpers";
import { decideFit } from "../lib/player/orientation";

/**
 * Uses /dev/player-fixture (localhost + PLAYER_TEST_FIXTURES=1 only): episodes 1–3 are
 * vertical, 4–6 horizontal. lockFrom locks the rest; the rw_fixture_unlocked cookie plus
 * a router.refresh stands in for a completed payment.
 */
const fixture = (params: string) => `/dev/player-fixture?v=${VERTICAL_EP}&h=${HORIZONTAL_EP}&${params}`;

test.beforeEach(async ({ page }) => {
  test.skip(!(await fixtureAvailable(page)), "fixture route disabled (set PLAYER_TEST_FIXTURES=1)");
});

test("mixed-orientation series: the layout follows each episode", async ({ page }, info) => {
  test.skip(!isPhone(info) && info.project.name !== "desktop", "phones and desktop");
  await page.goto(fixture("start=3"), { waitUntil: "domcontentloaded" });
  await waitForPlaying(page, 0.3);

  if (isPhone(info)) {
    const vp = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    const verticalMode =
      decideFit({ videoAspect: 9 / 16, boxWidth: vp.width, boxHeight: vp.height }) === "cover" ? "portrait-fill" : "portrait-letterbox";
    expect((await snapshot(page)).mode).toBe(verticalMode);
    await expect(page.locator("[data-fullscreen-button]")).toHaveCount(0);
    await swipe(page, "up");
    await expect(page.locator("[data-fullscreen-button]")).toBeVisible();
    expect((await snapshot(page)).mode).toBe("portrait-letterbox");
    await waitForPlaying(page, 0.2);
    await swipe(page, "down");
    await expect(page.locator("[data-fullscreen-button]")).toHaveCount(0);
    await expect.poll(async () => (await snapshot(page)).mode).toBe(verticalMode);
    await waitForPlaying(page, 0.2);
  } else {
    await expect(page.locator("[data-stage-shape]")).toHaveAttribute("data-stage-shape", "vertical");
    await page.keyboard.press("ArrowDown");
    await expect(page.locator("[data-stage-shape]")).toHaveAttribute("data-stage-shape", "horizontal");
    await waitForPlaying(page, 0.2);
    await page.keyboard.press("ArrowUp");
    await expect(page.locator("[data-stage-shape]")).toHaveAttribute("data-stage-shape", "vertical");
    await waitForPlaying(page, 0.2);
  }
  await expectOneSound(page);
});

test("locked episode, then a successful unlock plays in place", async ({ page, context }, info) => {
  test.skip(!isPhone(info) && info.project.name !== "desktop", "phones and desktop");
  await context.clearCookies({ name: "rw_fixture_unlocked" });
  // Arriving back from checkout on a locked horizontal episode (episode 4).
  await page.goto(fixture("lockFrom=4&start=4&subscribed=true"), { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Activating your subscription…").first()).toBeVisible();
  const modeBefore = (await snapshot(page)).mode;
  expect((await snapshot(page)).audible).toBe(0);

  await context.addCookies([{ name: "rw_fixture_unlocked", value: "1", url: new URL(page.url()).origin }]);
  await expect(page.locator('[data-slot-role="current"] [data-locked-slide], [data-stage-shape] [data-locked-slide]')).toHaveCount(0, {
    timeout: 30_000,
  });
  await waitForPlaying(page, 0.3);
  expect((await snapshot(page)).mode).toBe(modeBefore);
  if (info.project.name === "desktop") {
    await expect(page.locator("[data-stage-shape]")).toHaveAttribute("data-stage-shape", "horizontal");
  }
});

test("an episode with no video shows Unavailable, never a spinner or second sound", async ({ page }, info) => {
  test.skip(info.project.name !== "android" && info.project.name !== "desktop", "one phone + desktop");
  await page.goto(fixture("missing=2&start=1"), { waitUntil: "domcontentloaded" });
  await waitForPlaying(page, 0.3);
  if (isPhone(info)) await swipe(page, "up");
  else await page.keyboard.press("ArrowDown");
  const current = page.locator('[data-slot-role="current"] [data-episode-unavailable]');
  await expect(current).toBeVisible();
  await expect(current).toContainText("Unavailable");
  await expect(page.locator('[data-slot-role="current"] [aria-label="Loading video"]')).toHaveCount(0);
  await expect(page.locator("[data-progress-bar]")).toHaveCount(0);
  const s = await snapshot(page);
  expect(s.playing).toBe(0);
  expect(s.audible).toBe(0);
});

test("auto-advance into a locked episode stops and shows the paywall", async ({ page }, info) => {
  test.skip(info.project.name !== "android" && info.project.name !== "desktop", "one phone + desktop");
  await page.goto(fixture("lockFrom=2&start=1"), { waitUntil: "domcontentloaded" });
  await waitForPlaying(page, 0.3);
  await page.evaluate(() => {
    const v = document.querySelector<HTMLVideoElement>('video[data-player-video="active"]')!;
    v.currentTime = Math.max(0, v.duration - 1);
  });
  await expect(page.getByRole("dialog").first()).toBeVisible({ timeout: 30_000 });
  const s = await snapshot(page);
  expect(s.audible).toBe(0);
  expect(s.playing).toBe(0);
});
