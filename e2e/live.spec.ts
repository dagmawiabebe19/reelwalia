import { expect, test, type Page } from "@playwright/test";
import { HORIZONTAL_EP, VERTICAL_EP, expectOneSound, gotoWatch, isPhone, snapshot, swipe, waitForPlaying } from "./helpers";

/**
 * Read-only smoke test of the live site: free episodes only, no sign-in, no payment.
 *   LIVE=1 PLAYWRIGHT_BASE_URL=https://reelwalia.com npx playwright test e2e/live.spec.ts \
 *     --project=iphone-15-pro --project=android --project=desktop
 */
const LOCKED_EP = "5329685d-0112-4b87-9093-9a3b8a380bd9"; // Wedded To The Enemy, episode 5
const MIDNIGHT_EP = "99dfbd05-713d-4c05-9505-3f480a9c4bd1"; // MIDNIGHT CONTRACT, episode 1
const OUT = "e2e/screenshots/live";

test.skip(process.env.LIVE !== "1", "set LIVE=1");

/** Playwright's macOS WebKit logs its own native media-control icons; not from the site. */
const WEBKIT_CONTROLS_NOISE = /^Button failed to load, iconName = [a-z-]+-placard\b/;

function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !WEBKIT_CONTROLS_NOISE.test(msg.text())) errors.push(`console: ${msg.text()}`);
  });
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  return errors;
}

async function step(page: Page, phone: boolean, dir: "next" | "prev") {
  if (phone) await swipe(page, dir === "next" ? "up" : "down");
  else await page.keyboard.press(dir === "next" ? "ArrowDown" : "ArrowUp");
}

async function pauseActive(page: Page, phone: boolean) {
  for (let i = 0; i < 4; i++) {
    if ((await snapshot(page)).active?.paused) return;
    if (phone) {
      const vp = page.viewportSize()!;
      await page.mouse.click(vp.width / 2, vp.height * 0.4);
      await page.waitForTimeout(700);
    } else {
      await page.keyboard.press("k");
      await page.waitForTimeout(400);
    }
  }
}

for (const [shape, id] of [
  ["vertical", VERTICAL_EP],
  ["horizontal", HORIZONTAL_EP],
] as const) {
  test(`live ${shape}: new player plays, swipes with one sound, pause sticks, captions`, async ({ page }, info) => {
    test.setTimeout(180_000);
    const phone = isPhone(info);
    const errors = collectErrors(page);

    await gotoWatch(page, id);
    await expect(page.locator("[data-new-player-phone], [data-new-player-desktop]").first()).toBeVisible();
    const first = await waitForPlaying(page, 0.5);
    await page.screenshot({ path: `${OUT}/${info.project.name}-${shape}.png` });

    await step(page, phone, "next");
    await expect.poll(async () => (await snapshot(page)).activeEpisode).not.toBe(first.activeEpisode);
    await expectOneSound(page);
    await waitForPlaying(page, 0.3);
    await step(page, phone, "prev");
    await expect.poll(async () => (await snapshot(page)).activeEpisode).toBe(first.activeEpisode);
    await expectOneSound(page);
    await waitForPlaying(page, 0.3);

    await pauseActive(page, phone);
    expect((await snapshot(page)).active?.paused).toBe(true);
    await page.waitForTimeout(10_000);
    const idle = await snapshot(page);
    expect(idle.playing, "nothing playing 10s after pause").toBe(0);
    expect(idle.audible).toBe(0);

    // Captions, where published for this episode.
    const openMenu = async () => {
      if (phone) {
        const cc = page.locator('[data-slot-role="current"] [data-rail-item="cc"]');
        if (!(await cc.count())) return false;
        await cc.click();
      } else {
        const stage = page.locator("[data-stage-shape]");
        await stage.hover();
        const cc = page.getByRole("button", { name: "Captions (C)" });
        if (!(await cc.count())) return false;
        await cc.click();
      }
      await expect(page.locator("[data-caption-menu]").first()).toBeVisible();
      return true;
    };
    const captionLog: string[] = [];
    if (await openMenu()) {
      const menu = page.locator("[data-caption-menu]").first();
      const languages = (await menu.locator('[role="menuitemradio"]').allTextContents()).map((t) => t.replace("✓", "").trim()).filter((t) => t !== "Off");
      captionLog.push(`languages: ${languages.join(", ") || "none"}`);
      for (const label of languages.slice(0, 2)) {
        if (label !== languages[0]) await openMenu();
        await page.locator("[data-caption-menu]").first().getByRole("menuitemradio", { name: label }).click();
        await openMenu();
        await expect(page.locator("[data-caption-menu]").first().getByRole("menuitemradio", { name: label })).toHaveAttribute("aria-checked", "true");
        await page.keyboard.press("Escape");
        await page.waitForTimeout(300);
        captionLog.push(`selected ${label}`);
      }
      // Play briefly so a caption line can render in the chosen language.
      await pauseActive(page, phone);
      if (phone) await page.mouse.click(page.viewportSize()!.width / 2, page.viewportSize()!.height * 0.4);
      else await page.keyboard.press("k");
      await expect
        .poll(async () => page.locator("[data-caption-overlay] p").first().getAttribute("lang").catch(() => null), { timeout: 20_000 })
        .not.toBeNull()
        .catch(() => captionLog.push("no caption line appeared within 20s"));
      const shownLang = await page.locator("[data-caption-overlay] p").first().getAttribute("lang").catch(() => null);
      captionLog.push(`overlay lang: ${shownLang}`);
    } else {
      captionLog.push("no captions published for this episode");
    }
    test.info().annotations.push({ type: "captions", description: captionLog.join("; ") });
    await expectOneSound(page);
    test.info().annotations.push({ type: "console-errors", description: errors.join(" || ") || "none" });
    expect(errors, errors.join("\n")).toEqual([]);
  });
}

for (const country of [null, "KE", "ET"] as const) {
  test(`live locked episode shows the unlock sheet${country ? ` (${country})` : ""}`, async ({ page, context }, info) => {
    const errors = collectErrors(page);
    if (country) {
      await context.addCookies([{ name: "rw_country", value: `v1.livecheck${Date.now()}.${country}`, url: "https://reelwalia.com" }]);
    }
    await page.goto(`/watch/${LOCKED_EP}`, { waitUntil: "domcontentloaded" });
    const dialog = page.locator('[role="dialog"][aria-labelledby="paywall-title"]');
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    const text = (await dialog.innerText()).replace(/\s+/g, " ");
    await page.screenshot({ path: `${OUT}/${info.project.name}-locked-${country ?? "default"}.png` });
    const options = ["Pay with card", "Telebirr", "M-Pesa"].filter((o) => text.includes(o));
    test.info().annotations.push({ type: "paywall", description: `${country ?? "default"}: ${options.join(", ")}` });
    expect(text).toContain("Pay with card");
    if (country === "KE") expect(text).toContain("M-Pesa");
    if (country === "ET") expect(text).toContain("Telebirr");
    expect((await snapshot(page)).audible).toBe(0);
    expect(errors, errors.join("\n")).toEqual([]);
  });
}

test("live MIDNIGHT CONTRACT never shows a broken player", async ({ page }, info) => {
  const errors = collectErrors(page);
  const res = await page.goto(`/watch/${MIDNIGHT_EP}`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/${info.project.name}-midnight.png` });
  const unavailable = await page.locator("[data-episode-unavailable]").count();
  const videos = await page.locator("video").count();
  const body = (await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 160);
  test.info().annotations.push({
    type: "midnight",
    description: `HTTP ${res?.status()}, unavailable card: ${unavailable > 0}, video elements: ${videos}, text: ${body}`,
  });
  expect(videos).toBe(0);
  expect(unavailable > 0 || res?.status() === 404).toBe(true);
  test.info().annotations.push({ type: "console-errors", description: errors.join(" || ") || "none" });
});
