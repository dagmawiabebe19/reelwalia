import type Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MpesaGlobalPayStep } from "@/components/paywall/MpesaGlobalPayStep";
import { PaywallCheckoutCta } from "@/components/paywall/PaywallCheckoutCta";
import { PaywallProviderPicker } from "@/components/paywall/PaywallProviderPicker";
import { SeasonPassOptions } from "@/components/paywall/SeasonPassOptions";
import { TelebirrMastercardStep } from "@/components/paywall/TelebirrMastercardStep";
import { paywallProviderState } from "@/lib/paywall/provider-state";
import { paywallVersionForVisitor, seasonPassSubhead } from "@/lib/paywall/season-pass";
import {
  fulfillSeasonPass,
  hasSeriesPass,
  resolvePaywallExperiment,
  revokeRefundedSeasonPass,
  seasonPassPriceId,
  verifySeasonPassPrice,
} from "@/lib/payments/season-pass";
import { sessionUnlocksSeries } from "@/lib/stripe/server";

const h = vi.hoisted(() => ({
  passes: [] as Record<string, unknown>[],
  tableMissing: false,
  visitor: "visitor-0" as string | null,
  billing: vi.fn(),
  purchase: vi.fn(),
  ensureUser: vi.fn(async () => "guest-user"),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const missing = { data: null, error: { message: 'relation "series_passes" does not exist' } };
      const filters: [string, unknown][] = [];
      let patch: Record<string, unknown> | null = null;
      const match = () => h.passes.filter((r) => filters.every(([k, v]) => r[k] === v));
      const q = {
        select: () => q,
        limit: () => q,
        update: (p: Record<string, unknown>) => ((patch = p), q),
        eq: (k: string, v: unknown) => (filters.push([k, v]), q),
        insert: async (row: Record<string, unknown>) => {
          if (h.tableMissing) return missing;
          if (h.passes.some((r) => r.stripe_session_id === row.stripe_session_id)) {
            return { error: { code: "23505", message: "duplicate key" } };
          }
          h.passes.push(row);
          return { error: null };
        },
        then: (resolve: (v: unknown) => void) => {
          if (h.tableMissing) return resolve(missing);
          if (patch) match().forEach((r) => Object.assign(r, patch));
          resolve({ data: match(), error: null });
        },
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/analytics/log-event", () => ({
  logBillingEvent: h.billing,
  logEpisodeEvent: h.purchase,
  resolveSeriesIdFromEpisode: vi.fn(),
}));
vi.mock("@/lib/analytics/request-context", () => ({ visitorIdFromCookies: () => h.visitor }));
vi.mock("@/lib/stripe/guest-auth", () => ({ ensureUserFromEmail: h.ensureUser }));

const SLUG = "the-age-of-princes";
const episodes = Array.from({ length: 12 }, (_, i) => ({ episode_number: i + 1, duration_seconds: 180 }));

function stripeStub(refunded = false) {
  return {
    paymentIntents: {
      retrieve: async () => ({
        latest_charge: { id: "ch_1", created: 1_780_000_000, refunded, balance_transaction: { fee: 39 } },
      }),
    },
  } as unknown as Stripe;
}
function paidSession(over: Record<string, unknown> = {}) {
  return {
    id: "cs_1",
    mode: "payment",
    payment_status: "paid",
    payment_intent: "pi_1",
    amount_total: 299,
    currency: "usd",
    customer_details: { email: "guest@example.com" },
    metadata: { app: "reelwalia", plan: "season_pass", series_id: "princes", user_id: "u1" },
    ...over,
  } as unknown as Stripe.Checkout.Session;
}

beforeEach(() => {
  h.passes.length = 0;
  h.tableMissing = false;
  h.visitor = "visitor-0";
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllEnvs());

describe("granting", () => {
  it("grants one series once when the webhook repeats", async () => {
    await fulfillSeasonPass(stripeStub(), paidSession());
    await fulfillSeasonPass(stripeStub(), paidSession());
    expect(h.passes).toHaveLength(1);
    expect(h.purchase).toHaveBeenCalledTimes(1);
    expect(h.billing.mock.calls[0][0]).toMatchObject({ stripeInvoiceId: "charge:ch_1", amountGrossCents: 299 });
    expect(await hasSeriesPass("u1", "princes")).toBe(true);
    expect(await hasSeriesPass("u1", "wedded")).toBe(false);
    expect(await hasSeriesPass("u2", "princes")).toBe(false);
  });
  it("creates the account for a guest buyer", async () => {
    const metadata = { app: "reelwalia", plan: "season_pass", series_id: "princes" };
    expect(await fulfillSeasonPass(stripeStub(), paidSession({ metadata }))).toBe("guest-user");
    expect(await hasSeriesPass("guest-user", "princes")).toBe(true);
  });
  it.each([
    ["unpaid", { payment_status: "unpaid" }],
    ["another app", { metadata: { app: "other", plan: "season_pass", series_id: "princes" } }],
  ])("grants nothing when %s", async (_n, over) => {
    expect(await fulfillSeasonPass(stripeStub(), paidSession(over))).toBeNull();
    expect(h.passes).toHaveLength(0);
  });
  it("throws if the pass cannot be saved, so Stripe retries", async () => {
    h.tableMissing = true;
    await expect(fulfillSeasonPass(stripeStub(), paidSession())).rejects.toThrow("grant failed");
  });
});

describe("refunds", () => {
  const charge = (refunded: boolean) => ({ refunded, payment_intent: "pi_1" }) as unknown as Stripe.Charge;
  it("full refund ends access, partial does not", async () => {
    await fulfillSeasonPass(stripeStub(), paidSession());
    await revokeRefundedSeasonPass(charge(false));
    expect(await hasSeriesPass("u1", "princes")).toBe(true);
    await revokeRefundedSeasonPass(charge(true));
    expect(await hasSeriesPass("u1", "princes")).toBe(false);
  });
  it("gives no access when the refund arrives first", async () => {
    await fulfillSeasonPass(stripeStub(true), paidSession());
    expect(await hasSeriesPass("u1", "princes")).toBe(false);
  });
});

it("a pass checkout link opens only its own series", () => {
  const base = { active: true, email: null, episodeId: null, customerId: null };
  expect(sessionUnlocksSeries({ ...base, seriesId: "princes" }, "princes")).toBe(true);
  expect(sessionUnlocksSeries({ ...base, seriesId: "princes" }, "wedded")).toBe(false);
  expect(sessionUnlocksSeries({ ...base, seriesId: null }, "wedded")).toBe(true);
  expect(sessionUnlocksSeries({ ...base, active: false, seriesId: null }, "wedded")).toBe(false);
});

describe("offer", () => {
  const on = () => {
    vi.stubEnv("SEASON_PASS_ENABLED", "true");
    vi.stubEnv("STRIPE_PRICE_SEASON_PASS_PRINCES", "price_1");
  };
  const ask = (over = {}) => resolvePaywallExperiment({ slug: SLUG, hasAccess: false, episodes, ...over });

  it("is off by default and without a price", async () => {
    expect(await ask()).toBeNull();
    vi.stubEnv("SEASON_PASS_ENABLED", "true");
    expect(seasonPassPriceId(SLUG)).toBeNull();
  });
  it("is hidden from owners, other shows, and before migration 042", async () => {
    on();
    expect(await ask({ hasAccess: true })).toBeNull();
    expect(await ask({ slug: "wedded-to-the-enemy" })).toBeNull();
    h.tableMissing = true;
    expect(await ask()).toBeNull();
  });
  it("counts the real locked episodes", async () => {
    on();
    h.visitor = Array.from({ length: 50 }, (_, i) => `visitor-${i}`).find(
      (v) => paywallVersionForVisitor(v) === "season_pass"
    )!;
    expect((await ask())?.pass?.subhead).toBe("8 more episodes, 24 minutes. Ready now.");
  });
  it("splits visitors about evenly and keeps each one in place", () => {
    const ids = Array.from({ length: 4000 }, (_, i) => `00000000-0000-4000-8000-${i}`);
    const share = ids.filter((id) => paywallVersionForVisitor(id) === "season_pass").length / ids.length;
    expect(share).toBeGreaterThan(0.46);
    expect(share).toBeLessThan(0.54);
    expect(paywallVersionForVisitor(ids[7])).toBe(paywallVersionForVisitor(ids[7]));
  });
  it("omits minutes when a duration is missing", () => {
    expect(seasonPassSubhead([{ durationSeconds: null }])).toBe("1 more episode. Ready now.");
  });
});

describe("price guard", () => {
  const stripe = (over = {}) =>
    ({
      prices: { retrieve: async () => ({ active: true, currency: "usd", unit_amount: 299, type: "one_time", ...over }) },
    }) as unknown as Stripe;
  it("accepts only $2.99 one-time", async () => {
    await expect(verifySeasonPassPrice(stripe(), "p")).resolves.toBeUndefined();
    for (const bad of [{ unit_amount: 399 }, { type: "recurring" }, { active: false }, { currency: "eur" }]) {
      await expect(verifySeasonPassPrice(stripe(bad), "p")).rejects.toThrow("blocked");
    }
  });
});

it("never says a pass renews, in any payment method", () => {
  const noop = () => {};
  const common = { plan: "1month" as const, pass: true, loading: false, error: null };
  const html = [
    renderToStaticMarkup(<MpesaGlobalPayStep {...common} onContinue={noop} onBack={noop} />),
    renderToStaticMarkup(<TelebirrMastercardStep {...common} showRetry={false} onContinue={noop} onBack={noop} />),
    ...(["stripe", "mpesa", "telebirr"] as const).map((selected) =>
      renderToStaticMarkup(
        <PaywallCheckoutCta
          {...common}
          state={paywallProviderState({ availability: { stripe: true, chapa: false, mpesa: false }, selected })}
          isAuthenticated
          onCheckout={noop}
        />
      )
    ),
  ];
  for (const page of html) {
    expect(page).toContain("$2.99");
    expect(page).not.toMatch(/auto-?renews|renews (automatically|until|monthly)|ይታደሳል/i);
  }
  const tabs = (["mpesa", "telebirr", "stripe"] as const).map((id) => ({ id, disabled: false, note: null }));
  const picker = (oneTime: boolean) =>
    renderToStaticMarkup(
      <PaywallProviderPicker heading="Pay" tabs={tabs} selected="mpesa" onSelect={noop} country="ET" oneTime={oneTime} />
    );
  expect(picker(true)).not.toContain("auto-renew");
  expect(picker(false)).toContain("auto-renew");
  expect(renderToStaticMarkup(<SeasonPassOptions passSelected onSelect={noop} />)).toContain("Renews monthly");
});
