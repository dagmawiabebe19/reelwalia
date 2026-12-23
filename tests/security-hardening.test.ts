import { beforeEach, describe, expect, it, vi } from "vitest";
import { safeRedirectPath } from "@/lib/safe-redirect";
import { escapeHtml } from "@/lib/escape-html";

const retrieve = vi.fn();
vi.mock("stripe", () => ({
  default: class {
    checkout = { sessions: { retrieve } };
  },
}));

type Call = { table: string; values: Record<string, unknown>; filters: [string, string, unknown][] };
const calls: Call[] = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      update: (values: Record<string, unknown>) => {
        const call: Call = { table, values, filters: [] };
        calls.push(call);
        const q = {
          eq: (c: string, v: unknown) => (call.filters.push(["eq", c, v]), q),
          in: (c: string, v: unknown) => (call.filters.push(["in", c, v]), q),
          then: (done: (r: { error: null }) => unknown) => done({ error: null }),
        };
        return q;
      },
    }),
  }),
}));

describe("safeRedirectPath", () => {
  it.each([
    "//evil.example",
    "/\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "/..//evil.example",
    "/.//evil.example",
    "/%2e%2e//evil.example",
    "https://evil.example",
    "javascript:alert(1)",
    "",
    null,
    undefined,
  ])("never leaves the site for %j", (value) => {
    const out = safeRedirectPath(value);
    expect(new URL(out, "https://reelwalia.com").origin).toBe("https://reelwalia.com");
    expect(out).toBe("/");
  });

  it.each(["/", "/account", "/watch/abc?subscribed=true", "/chat/1?episode=2&from=x#end"])("keeps %s", (value) => {
    expect(safeRedirectPath(value)).toBe(value);
  });
});

it("escapes markup in emails", () => {
  expect(escapeHtml(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
});

describe("verifyCheckoutSession", () => {
  const session = (over: object = {}) => ({
    status: "complete",
    created: Math.floor(Date.now() / 1000) - 60,
    metadata: { app: "reelwalia" },
    subscription: { status: "active" },
    customer: "cus_1",
    customer_details: { email: "a@b.co" },
    ...over,
  });
  beforeEach(() => vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x"));

  it("accepts a fresh ReelWalia checkout", async () => {
    const { verifyCheckoutSession } = await import("@/lib/stripe/server");
    retrieve.mockResolvedValue(session());
    expect((await verifyCheckoutSession("cs_1"))?.active).toBe(true);
  });
  it("rejects old checkouts and other apps", async () => {
    const { verifyCheckoutSession } = await import("@/lib/stripe/server");
    retrieve.mockResolvedValue(session({ created: Math.floor(Date.now() / 1000) - 3 * 86400 }));
    expect(await verifyCheckoutSession("cs_1")).toBeNull();
    retrieve.mockResolvedValue(session({ metadata: { app: "other" } }));
    expect(await verifyCheckoutSession("cs_1")).toBeNull();
  });
});

it("ends only the subscription that Stripe ended", async () => {
  const { deactivateSubscription } = await import("@/lib/stripe/sync");
  await deactivateSubscription("user", "sub_old");
  expect(calls).toHaveLength(3);
  for (const call of calls) {
    const column = call.table === "profiles" ? "subscription_id" : "stripe_subscription_id";
    expect(call.filters).toContainEqual(["eq", column, "sub_old"]);
  }
});
