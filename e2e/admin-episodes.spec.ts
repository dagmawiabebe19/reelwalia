import { expect, test } from "@playwright/test";

/** Needs ADMIN_TEST_FIXTURES=1. Every admin and Bunny request is faked, so nothing is uploaded. */
const files = (...names: string[]) => names.map((name) => ({ name, mimeType: "video/mp4", buffer: Buffer.from("video") }));

test("uploads ten files in episode order, survives one failure and retries only that one", async ({ page }, info) => {
  const saved: { episodeNumber: number; title: string }[] = [];
  let created = 0;
  let failNext = true;
  await page.route("**/api/admin/episodes/create-upload", (route) =>
    route.fulfill({ json: { videoId: `v${++created}`, libraryId: "1", signature: "s", expirationTime: 9999999999 } })
  );
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "*",
    "access-control-expose-headers": "*",
    "tus-resumable": "1.0.0",
  };
  await page.route("https://video.bunnycdn.com/**", (route) => {
    const method = route.request().method();
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (method === "POST") {
      return route.fulfill({ status: 201, headers: { ...cors, location: "https://video.bunnycdn.com/tusupload/x" } });
    }
    return route.fulfill({ status: 204, headers: { ...cors, "upload-offset": "5" } });
  });
  await page.route("**/api/admin/episodes/finalize", async (route) => {
    const body = route.request().postDataJSON();
    if (body.episodeNumber === 3 && failNext) {
      failNext = false;
      return route.fulfill({ status: 500, json: { error: "Connection dropped" } });
    }
    saved.push(body);
    return route.fulfill({ json: { episode: { id: `e${body.episodeNumber}` } } });
  });

  await page.goto("/dev/episodes-fixture?view=upload");
  await page.waitForLoadState("networkidle");
  await page.getByTestId("episode-files").setInputFiles(files(...[10, 2, 1, 3, 4, 5, 6, 7, 8, 9].map((n) => `show ep${n}.mp4`)));
  const rows = page.locator("ol > li");
  await expect(rows).toHaveCount(10);
  await expect(rows.nth(1)).toContainText("show ep2.mp4");
  await expect(rows.nth(9)).toContainText("show ep10.mp4");

  await page.getByRole("button", { name: "Move show ep2.mp4 up" }).click();
  await expect(rows.nth(0)).toContainText("show ep2.mp4");
  await page.getByRole("button", { name: "Move show ep2.mp4 down" }).click();
  await page.getByLabel("Title for show ep2.mp4").fill("The Key");
  await page.screenshot({ path: `/tmp/shots/${info.project.name}-queue.png`, fullPage: true });

  await page.getByRole("button", { name: "Upload 10 episodes" }).click();
  await expect(page.getByText("9 uploaded, 1 failed. The others are saved.")).toBeVisible();
  await expect(rows.nth(2)).toContainText("Connection dropped");
  await page.screenshot({ path: `/tmp/shots/${info.project.name}-failed.png`, fullPage: true });
  await page.getByRole("button", { name: "Retry 1 failed" }).click();
  await expect(page.getByText("All 10 uploaded.")).toBeVisible();

  expect(created).toBe(10);
  expect(saved.map((s) => s.episodeNumber)).toEqual([1, 2, 4, 5, 6, 7, 8, 9, 10, 3]);
  expect(saved[1].title).toBe("The Key");
});

test("changes the episode order", async ({ page }, info) => {
  let sent: string[] = [];
  await page.route("**/api/admin/series/fixture/episodes/order", (route) => {
    sent = route.request().postDataJSON().episodeIds;
    return route.fulfill({
      json: { episodes: sent.map((id, i) => ({ id, episode_number: i + 1, title: id === "ep-2" ? "The Key" : `Episode ${i + 1}` })) },
    });
  });
  await page.goto("/dev/episodes-fixture");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Change Order" }).click();
  const rows = page.locator("ol > li");
  await expect(page.getByRole("button", { name: "Save order" })).toBeDisabled();
  if (info.project.name === "desktop") {
    await rows.nth(1).dragTo(rows.nth(3));
  } else {
    await page.getByRole("button", { name: "Move episode 2 down" }).click();
    await page.getByRole("button", { name: "Move episode 3 down" }).click();
  }
  await expect(rows.nth(3)).toContainText("The Key");
  await page.screenshot({ path: `/tmp/shots/${info.project.name}-order.png` });
  await page.getByRole("button", { name: "Save order" }).click();
  await expect(page.getByRole("button", { name: "Save order" })).toHaveCount(0);
  expect(sent.slice(0, 5)).toEqual(["ep-1", "ep-3", "ep-4", "ep-2", "ep-5"]);
  await expect(page.locator("ul > li").nth(3)).toContainText("#4 The Key");
});
