import type Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sync = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/stripe/sync", () => ({ syncSubscriptionToDatabase: sync }));
vi.mock("@/lib/stripe/guest-auth", () => ({ ensureUserFromEmail: async () => "guest-user" }));
vi.mock("@/lib/analytics/log-event", () => ({ resolveSeriesIdFromEpisode: async () => null }));

import { confirmRegionalCheckout, createRegionalSetupSession } from "@/lib/stripe/regional-checkout";
import { getInvoiceSubscriptionId, getSubscriptionPeriod } from "@/lib/stripe/helpers";
import { getPlanDisplay, isOfferedPlan } from "@/lib/stripe/plans";
import { priceRegionForCountry } from "@/lib/stripe/regions";

const PRICES: Record<string, number> = { price_std: 399, price_reg: 99 };
process.env.STRIPE_PRICE_MONTHLY_STANDARD_399 = "price_std";
process.env.STRIPE_PRICE_MONTHLY_REGIONAL_099 = "price_reg";

type Outcome = "active" | "declined" | "requires_action";

function fakeStripe(opts: {
  cardCountry: string | null;
  outcome?: Outcome;
  session?: Record<string, unknown>;
  metadata?: Record<string, string>;
  existing?: Array<Record<string, unknown>>;
}) {
  const subs = [...(opts.existing ?? [])];
  const created: Array<{ params: Record<string, any>; key?: string }> = [];
  const sessions: Array<Record<string, any>> = [];
  const canceled: string[] = [];
  const stripe = {
    prices: {
      retrieve: async (id: string) => ({
        id,
        active: true,
        currency: "usd",
        unit_amount: PRICES[id],
        recurring: { interval: "month", interval_count: 1 },
      }),
    },
    checkout: {
      sessions: {
        create: async (p: Record<string, any>) => (sessions.push(p), { id: "cs_new", url: "https://stripe.test" }),
        retrieve: async () => ({
          id: "cs_1",
          mode: "setup",
          status: "complete",
          created: Date.now() / 1000 - 60,
          customer: "cus_1",
          customer_details: { email: "viewer@example.test" },
          metadata: { app: "reelwalia", flow: "regional", plan: "1month", episode_id: "ep-4", ...opts.metadata },
          setup_intent: { status: "succeeded", payment_method: { id: "pm_1", card: { country: opts.cardCountry } } },
          ...opts.session,
        }),
      },
    },
    subscriptions: {
      list: async () => ({ data: subs }),
      create: async (params: Record<string, any>, o?: { idempotencyKey?: string }) => {
        created.push({ params, key: o?.idempotencyKey });
        const sub = {
          id: "sub_1",
          status: (opts.outcome ?? "active") === "active" ? "active" : "incomplete",
          metadata: params.metadata,
          latest_invoice: "in_1",
          items: { data: [{ price: { unit_amount: PRICES[params.items[0].price] } }] },
        };
        subs.push(sub);
        return sub;
      },
      cancel: async (id: string) => void canceled.push(id),
    },
    invoices: {
      retrieve: async () => ({
        hosted_invoice_url: "https://invoice.test",
        payment_intent: {
          status: opts.outcome === "requires_action" ? "requires_action" : "requires_payment_method",
        },
      }),
    },
  } as unknown as Stripe;
  return { stripe, created, canceled, sessions };
}

beforeEach(() => sync.mockClear());

describe("regional price rules", () => {
  it("only Ethiopia and Kenya get the regional price", () => {
    expect(["ET", "ke"].map(priceRegionForCountry)).toEqual(["regional", "regional"]);
    expect(["US", "GB", "NG", "", null, undefined].map(priceRegionForCountry)).toEqual(Array(6).fill("standard"));
    expect(getPlanDisplay("1month").amountCents).toBe(399);
    expect(getPlanDisplay("1month", "regional").amountCents).toBe(99);
    expect(["1month", "1week", "2week"].map(isOfferedPlan)).toEqual([true, false, false]);
  });
});

describe("regional checkout", () => {
  it("saves a card without charging and records nothing a browser could use to set the price", async () => {
    const f = fakeStripe({ cardCountry: "KE" });
    await createRegionalSetupSession({ stripe: f.stripe, baseUrl: "https://x.test", episodeId: "ep-4", submitMessage: "m" });
    expect(f.sessions[0]).toMatchObject({ mode: "setup", payment_method_types: ["card"], customer_creation: "always" });
    expect(f.sessions[0].line_items).toBeUndefined();
  });

  it.each(["ET", "KE"])("%s card: starts at $0.99 and grants access", async (country) => {
    const f = fakeStripe({ cardCountry: country });
    const result = await confirmRegionalCheckout({ stripe: f.stripe, sessionId: "cs_1" });
    expect(result).toMatchObject({ status: "active", amount: "$0.99" });
    expect(f.created).toHaveLength(1);
    expect(f.created[0].params).toMatchObject({
      items: [{ price: "price_reg" }],
      default_payment_method: "pm_1",
      metadata: { card_country: country, price_region: "regional", user_id: "guest-user" },
    });
    expect(sync).toHaveBeenCalledOnce();
  });

  it.each(["US", null])("card from %s: charges nothing until $3.99 is accepted", async (country) => {
    const f = fakeStripe({ cardCountry: country });
    expect(await confirmRegionalCheckout({ stripe: f.stripe, sessionId: "cs_1" })).toEqual({
      status: "needs_acceptance",
      amount: "$3.99",
    });
    expect(f.created).toHaveLength(0);
    const accepted = await confirmRegionalCheckout({ stripe: f.stripe, sessionId: "cs_1", acceptStandard: true });
    expect(accepted).toMatchObject({ status: "active", amount: "$3.99" });
    expect(f.created[0].params.items).toEqual([{ price: "price_std" }]);
  });

  it("refreshing the page never creates a second subscription", async () => {
    const f = fakeStripe({ cardCountry: "KE" });
    await confirmRegionalCheckout({ stripe: f.stripe, sessionId: "cs_1" });
    await confirmRegionalCheckout({ stripe: f.stripe, sessionId: "cs_1" });
    expect(f.created).toHaveLength(1);
    expect(f.created[0].key).toBe("rw-regional-cs_1");
  });

  it("an existing subscriber keeps their subscription and price", async () => {
    const f = fakeStripe({
      cardCountry: "KE",
      existing: [
        { id: "sub_old", status: "active", metadata: { app: "reelwalia" }, items: { data: [{ price: { unit_amount: 400 } }] } },
      ],
    });
    expect(await confirmRegionalCheckout({ stripe: f.stripe, sessionId: "cs_1" })).toMatchObject({ amount: "$4.00" });
    expect(f.created).toHaveLength(0);
  });

  it("declined: closes the unpaid subscription and grants nothing", async () => {
    const f = fakeStripe({ cardCountry: "ET", outcome: "declined" });
    expect(await confirmRegionalCheckout({ stripe: f.stripe, sessionId: "cs_1" })).toEqual({
      status: "declined",
      next: "/watch/ep-4",
    });
    expect(f.canceled).toEqual(["sub_1"]);
    expect(sync).not.toHaveBeenCalled();
  });

  it("bank approval needed: sends the viewer to Stripe and grants nothing yet", async () => {
    const f = fakeStripe({ cardCountry: "KE", outcome: "requires_action" });
    expect(await confirmRegionalCheckout({ stripe: f.stripe, sessionId: "cs_1" })).toEqual({
      status: "action_required",
      url: "https://invoice.test",
    });
    expect(sync).not.toHaveBeenCalled();
  });

  it.each([
    ["another app", { metadata: { app: "other" } }],
    ["an unfinished checkout", { session: { status: "open" } }],
    ["a payment checkout", { session: { mode: "subscription" } }],
    ["an old link", { session: { created: 1 } }],
    ["someone else's account", { metadata: { user_id: "owner" } }],
  ])("rejects %s", async (_name, over) => {
    const f = fakeStripe({ cardCountry: "KE", ...(over as object) });
    expect(await confirmRegionalCheckout({ stripe: f.stripe, sessionId: "cs_1", signedInUserId: "intruder" })).toEqual({
      status: "invalid",
    });
    expect(f.created).toHaveLength(0);
  });
});

describe("Stripe API versions", () => {
  it("reads the billing period and invoice subscription in the old and new shapes", () => {
    const period = { current_period_start: 1, current_period_end: 2 };
    const old = { ...period, items: { data: [{}] } } as unknown as Stripe.Subscription;
    const current = { items: { data: [period] } } as unknown as Stripe.Subscription;
    expect(getSubscriptionPeriod(old)).toEqual(period);
    expect(getSubscriptionPeriod(current)).toEqual(period);
    expect(getInvoiceSubscriptionId({ subscription: "sub_a" } as unknown as Stripe.Invoice)).toBe("sub_a");
    expect(
      getInvoiceSubscriptionId({ parent: { subscription_details: { subscription: "sub_b" } } } as unknown as Stripe.Invoice)
    ).toBe("sub_b");
    expect(getInvoiceSubscriptionId({} as Stripe.Invoice)).toBeNull();
  });
});
