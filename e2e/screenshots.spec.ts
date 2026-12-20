import { test, type Page } from "@playwright/test";
import { HORIZONTAL_EP, VERTICAL_EP, gotoWatch, waitForPlaying } from "./helpers";

/** Opt-in: SCREENSHOTS=1 npx playwright test e2e/screenshots.spec.ts --project=iphone-15-pro --project=desktop */
const OUT = "e2e/screenshots/after";
const shapes = [
  { shape: "vertical", id: VERTICAL_EP },
  { shape: "horizontal", id: HORIZONTAL_EP },
] as const;

test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1");

async function idle(page: Page, ms = 3800) {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(ms);
}

for (const { shape, id } of shapes) {
  test(`phone ${shape}`, async ({ page }, info) => {
    test.skip(info.project.name !== "iphone-15-pro");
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
    test.skip(info.project.name !== "desktop");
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
