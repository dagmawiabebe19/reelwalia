import { test, type Page } from "@playwright/test";
import { HORIZONTAL_EP, VERTICAL_EP, gotoWatch, waitForPlaying } from "./helpers";

/** Opt-in: SCREENSHOTS=1 npx playwright test e2e/screenshots.spec.ts --project=iphone-15-pro --project=desktop */
const OUT = "e2e/screenshots/after";
const shapes = [
  { shape: "vertical", id: VERTICAL_EP },
  { shape: "horizontal", id: HORIZONTAL_EP },
] as const;

async function idle(page: Page, ms = 3800) {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(ms);
}

/**
 * Rollout preview on every device project (needs NEW_PLAYER_ENABLED=true PLAYER_TEST_FIXTURES=1 on the server):
 *   SCREENSHOTS=rollout npx playwright test e2e/screenshots.spec.ts
 */
const ROLLOUT_OUT = "e2e/screenshots/rollout";
const fixtureUrl = (params: string) => `/dev/player-fixture?v=${VERTICAL_EP}&h=${HORIZONTAL_EP}&${params}`;

test.describe("rollout preview", () => {
  test.skip(process.env.SCREENSHOTS !== "rollout", "set SCREENSHOTS=rollout");

  test("every case on this device", async ({ page }, info) => {
    test.setTimeout(240_000);
    const shot = (name: string) => page.screenshot({ path: `${ROLLOUT_OUT}/${info.project.name}-${name}.png` });
    const vp = page.viewportSize()!;

    for (const { shape, id } of shapes) {
      await gotoWatch(page, id);
      await waitForPlaying(page, 1);
      await idle(page, 3000);
      await shot(`${shape}`);
      if (vp.width < vp.height) {
        await page.setViewportSize({ width: vp.height, height: vp.width });
        await page.waitForTimeout(2500);
        await shot(`${shape}-rotated`);
        await page.setViewportSize(vp);
      }
    }

    await page.goto(fixtureUrl("lockFrom=2&start=2"), { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-locked-slide]");
    await page.waitForTimeout(1500);
    await shot("locked");

    await page.goto(fixtureUrl("missing=1&start=1"), { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-episode-unavailable]");
    await page.waitForTimeout(800);
    await shot("unavailable");
  });
});

for (const { shape, id } of shapes) {
  test(`phone ${shape}`, async ({ page }, info) => {
    test.skip(process.env.SCREENSHOTS !== "1" || info.project.name !== "iphone-15-pro");
    await gotoWatch(page, id);
    await waitForPlaying(page, 1);
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${OUT}/phone-portrait-${shape}-controls-hidden.png` });
    const vp = page.viewportSize()!;
    await page.mouse.click(vp.width / 2, vp.height * 0.3);
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${OUT}/phone-portrait-${shape}-controls-shown.png` });
    await page.mouse.click(vp.width / 2, vp.height * 0.3);
    await page.waitForTimeout(500);

    await page.setViewportSize({ width: vp.height, height: vp.width });
    await page.waitForTimeout(3800);
    await page.screenshot({ path: `${OUT}/phone-landscape-${shape}-controls-hidden.png` });
    await page.mouse.click(vp.height / 2, vp.width / 2);
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${OUT}/phone-landscape-${shape}-controls-shown.png` });
  });

  test(`desktop ${shape}`, async ({ page }, info) => {
    test.skip(process.env.SCREENSHOTS !== "1" || info.project.name !== "desktop");
    await gotoWatch(page, id);
    await waitForPlaying(page, 1);
    const stage = (await page.locator("[data-stage-shape]").boundingBox())!;
    await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
    await page.mouse.move(stage.x + stage.width / 2 + 8, stage.y + stage.height / 2);
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${OUT}/desktop-${shape}-controls-shown.png` });
    await idle(page);
    await page.screenshot({ path: `${OUT}/desktop-${shape}-controls-hidden.png` });
    if (shape === "horizontal") {
      await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
      await page.getByRole("button", { name: "Theater mode" }).click();
      await page.waitForTimeout(800);
      await page.screenshot({ path: `${OUT}/desktop-horizontal-theater.png` });
    }
  });
}
