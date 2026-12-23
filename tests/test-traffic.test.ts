import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { ADMIN_USER_ID, isAdminUserId } from "@/lib/admin-id";
import { TEAM_USER_IDS } from "@/lib/analytics/internal-users";
import { logEpisodeEvent } from "@/lib/analytics/log-event";
import { isTestTraffic } from "@/lib/analytics/test-traffic";
import { logCheckoutWebhookEvent, logFunnelEvent } from "@/lib/analytics/funnel-event";
import { buildFunnelTable } from "@/lib/admin/funnel-stats";
import { classifyTrafficFromLanding } from "@/lib/traffic-source";

const insert = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: () => ({ insert }) }),
}));

const live = { VERCEL_ENV: "production" };
const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1";

describe("test traffic", () => {
  it("records a normal viewer on the live site", () => {
    expect(isTestTraffic({ userAgent: iphone, env: live })).toBe(false);
  });
  it.each([
    ["local dev", { userAgent: iphone, env: {} }],
    ["preview build", { userAgent: iphone, env: { VERCEL_ENV: "preview" } }],
    ["admin account", { userAgent: iphone, userId: ADMIN_USER_ID, env: live }],
    ["team account", { userAgent: iphone, userId: TEAM_USER_IDS[0], env: live }],
    ["admin browser signed out", { userAgent: iphone, internalCookie: "1", env: live }],
    ["headless browser", { userAgent: "HeadlessChrome/120", env: live }],
    ["no user agent", { userAgent: null, env: live }],
  ])("skips %s", (_name, params) => {
    expect(isTestTraffic(params)).toBe(true);
  });
  it("keeps Instagram and TikTok in-app browsers", () => {
    for (const ua of ["Mozilla/5.0 (iPhone) Instagram 300.0", "Mozilla/5.0 (Linux; Android 14) musical_ly BytedanceWebview"]) {
      expect(isTestTraffic({ userAgent: ua, env: live })).toBe(false);
    }
  });
});

describe("funnel writes", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    insert.mockReset().mockResolvedValue({ error: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("writes nothing outside production or for the admin", async () => {
    await logFunnelEvent({ eventType: "checkout_started", userId: ADMIN_USER_ID });
    vi.stubEnv("VERCEL_ENV", "preview");
    await logFunnelEvent({ eventType: "checkout_started" });
    expect(insert).not.toHaveBeenCalled();
  });
  it("does not record team views, but still records other viewers", async () => {
    const view = { seriesId: "s", episodeId: "e", eventType: "start" } as const;
    await logEpisodeEvent({ ...view, userId: TEAM_USER_IDS[0] });
    expect(insert).not.toHaveBeenCalled();
    await logEpisodeEvent({ ...view, userId: "someone-else" });
    expect(insert).toHaveBeenCalledTimes(1);
  });
  it("gives team accounts no admin rights", () => {
    expect(TEAM_USER_IDS.some((id) => isAdminUserId(id))).toBe(false);
  });
  it("gives webhook retries the same key and keeps attribution", async () => {
    const session = { id: "cs_1", metadata: { visitor_id: "visitor-1", country: "ke", plan: "1month" } };
    await logCheckoutWebhookEvent("checkout_completed", session, null);
    await logCheckoutWebhookEvent("checkout_completed", session, null);
    expect(insert.mock.calls.map((c) => c[0].dedupe_key)).toEqual([
      "cs_1:checkout_completed",
      "cs_1:checkout_completed",
    ]);
    expect(insert.mock.calls[0][0]).toMatchObject({ visitor_id: "visitor-1", country: "KE", plan: "1month" });
  });
  it("skips checkouts marked internal", async () => {
    await logCheckoutWebhookEvent("checkout_completed", { id: "cs_2", metadata: { internal: "1" } });
    expect(insert).not.toHaveBeenCalled();
  });
  it("never throws when the database fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    insert.mockRejectedValue(new Error("down"));
    await expect(logFunnelEvent({ eventType: "checkout_started" })).resolves.toBeUndefined();
  });
});

describe("ad classification", () => {
  it("does not call ordinary social clicks ads", () => {
    expect(classifyTrafficFromLanding({ fbclid: "x", utmSource: "instagram" })).toBe("organic");
    expect(classifyTrafficFromLanding({ ttclid: "x" })).toBe("organic");
  });
  it("trusts paid mediums and Google click IDs", () => {
    expect(classifyTrafficFromLanding({ utmMedium: "Paid_Social" })).toBe("ad");
    expect(classifyTrafficFromLanding({ gclid: "x" })).toBe("ad");
  });
});

it("keeps unknown country separate and last", () => {
  const row = (country: string, viewers: number) => ({ country, stage: "started", viewers, events: viewers });
  const table = buildFunnelTable([row("unknown", 507), row("KE", 10), row("ALL", 537), row("US", 20)]);
  expect(table.countries.map((c) => c.country)).toEqual(["ALL", "US", "KE", "unknown"]);
});
