import { devices, expect, test } from "@playwright/test";
import { VERTICAL_EP, waitForPlaying } from "./helpers";

/**
 * Chrome pretending to be an iPhone (native HLS, no hls.js) with the two iOS rules that
 * stopped episodes from starting: nothing loads until play(), and Low Power Mode refuses
 * every play() that isn't a tap. Not a replacement for a check on a real iPhone.
 */
const { defaultBrowserType: _ignored, ...iphone } = devices["iPhone 15 Pro"];
test.use({ ...iphone, userAgent: `${iphone.userAgent} playwright` });

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== "android", "Chrome only");
});

test("starts when the phone loads nothing before play()", async ({ page }) => {
  await page.addInitScript(() => {
    const proto = HTMLMediaElement.prototype;
    const src = Object.getOwnPropertyDescriptor(proto, "src")!;
    const play = proto.play;
    const waiting = new WeakMap<HTMLMediaElement, string>();
    Object.defineProperty(proto, "src", {
      configurable: true,
      get() {
        return waiting.get(this) ?? src.get!.call(this);
      },
      set(value: string) {
        waiting.set(this, value);
      },
    });
    proto.play = function () {
      const url = waiting.get(this);
      if (url) {
        waiting.delete(this);
        src.set!.call(this, url);
      }
      return play.call(this);
    };
  });
  await page.goto(`/watch/${VERTICAL_EP}`);
  await waitForPlaying(page);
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
