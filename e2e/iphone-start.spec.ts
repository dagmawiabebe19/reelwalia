import { devices, expect, test } from "@playwright/test";
import { VERTICAL_EP, waitForPlaying } from "./helpers";

/**
 * Browsers pretending to be an iPhone: Apple's own player must not fetch the video (it may
 * send no Referer), and Low Power Mode refuses every play() that isn't a tap.
 * Not a replacement for a check on a real iPhone.
 */
const { defaultBrowserType: _ignored, ...iphone } = devices["iPhone 15 Pro"];
test.use({ ...iphone, userAgent: `${iphone.userAgent} playwright` });

test.beforeEach(({}, info) => {
  test.skip(!["android", "iphone-15-pro"].includes(info.project.name), "phones only");
});

test("every video request carries our Referer (Bunny answers 403 without it)", async ({ page }) => {
  const missing: string[] = [];
  let seen = 0;
  page.on("request", (request) => {
    if (!/b-cdn\.net\/.*\.(m3u8|ts)/.test(request.url())) return;
    seen += 1;
    if (!request.headers()["referer"]) missing.push(request.url().split("?")[0]);
  });
  await page.goto(`/watch/${VERTICAL_EP}`);
  await waitForPlaying(page);
  // hls.js is in charge, not the phone's built-in player.
  const src = await page.evaluate(() => document.querySelector<HTMLVideoElement>('video[data-player-video="active"]')?.currentSrc);
  expect(src).toMatch(/^blob:/);
  expect(seen).toBeGreaterThan(1);
  expect(missing).toEqual([]);
});

test("shows a play button when the phone refuses autoplay", async ({ page }) => {
  await page.addInitScript(() => {
    // Not navigator.userActivation: Playwright's own checks count as user activity there.
    let tapped = false;
    window.addEventListener("click", () => (tapped = true), true);
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (!tapped) return Promise.reject(new DOMException("refused", "NotAllowedError"));
      return play.call(this);
    };
  });
  await page.goto(`/watch/${VERTICAL_EP}`);
  const button = page.locator("[data-tap-to-play]");
  await expect(button).toBeVisible();
  await button.tap();
  await waitForPlaying(page);
  await expect(button).toHaveCount(0);
});
