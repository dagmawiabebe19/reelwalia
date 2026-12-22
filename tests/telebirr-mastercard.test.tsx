import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  checkoutProviderFor,
  paywallProviderState,
  resolveInitialProvider,
  type PaywallOption,
} from "@/lib/paywall/provider-state";
import { PaywallProviderPicker } from "@/components/paywall/PaywallProviderPicker";
import { PaywallCheckoutCta } from "@/components/paywall/PaywallCheckoutCta";
import { DEFAULT_PAYWALL_PLAN, PaywallPlanList } from "@/components/paywall/PaywallPlanList";
import {
  TELEBIRR_STEP_COPY,
  TelebirrMastercardStep,
} from "@/components/paywall/TelebirrMastercardStep";
import {
  MPESA_GLOBALPAY_HINT,
  TELEBIRR_MASTERCARD_HINT,
  checkoutRetryQuery,
  parseStripePaymentHint,
  readCheckoutRetryGuide,
} from "@/lib/stripe/checkout-hints";
import { formatUsd, getPlanDisplay } from "@/lib/stripe/plans";
import type { PaymentAvailability } from "@/lib/payments/pricing";

const sessionCalls: Array<Record<string, unknown>> = [];

vi.mock("stripe", () => ({
  default: class FakeStripe {
    checkout = {
      sessions: {
        create: async (params: Record<string, unknown>) => {
          sessionCalls.push(params);
          return { id: "cs_test", url: "https://checkout.stripe.test/cs_test" };
        },
      },
    };
    customers = { create: async () => ({ id: "cus_test" }) };
  },
}));

vi.mock("@/lib/stripe/prices", async () => {
  const actual = await vi.importActual<typeof import("@/lib/stripe/prices")>("@/lib/stripe/prices");
  return { ...actual, resolveVerifiedCheckoutPrice: async () => ({ priceId: "price_test" }) };
});

vi.mock("@/lib/analytics/log-event", () => ({
  resolveSeriesIdFromEpisode: async () => ({ seriesId: "series-1" }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.update = () => q;
      q.eq = () => q;
      q.maybeSingle = async () => ({ data: { stripe_customer_id: "cus_saved" } });
      return q;
    },
  }),
}));

const noop = () => {};
const BOTH: PaymentAvailability = { stripe: true, chapa: true, mpesa: false };
const NO_CHAPA: PaymentAvailability = { stripe: true, chapa: false, mpesa: false };

function renderPaywall(availability: PaymentAvailability, country: string | null, preferred: PaywallOption) {
  const state = paywallProviderState({
    availability,
    selected: resolveInitialProvider(preferred, availability, country),
    country,
  });
  const html = renderToStaticMarkup(
    <>
      <PaywallProviderPicker
        heading="Pay with"
        tabs={state.tabs}
        selected={state.selected}
        onSelect={noop}
        country={country}
      />
      <PaywallPlanList
        provider={checkoutProviderFor(state.selected) ?? "stripe"}
        selected={DEFAULT_PAYWALL_PLAN}
        onSelect={noop}
      />
      <PaywallCheckoutCta
        state={state}
        plan={DEFAULT_PAYWALL_PLAN}
        loading={false}
        error={null}
        isAuthenticated={false}
        onCheckout={noop}
      />
    </>
  );
  return { state, html };
}

describe("Ethiopia paywall: telebirr first, card second", () => {
  it("Chapa configured: telebirr card path first and selected, card second, Chapa kept as an option", () => {
    // The server default for Ethiopia with Chapa on is "chapa"; the paywall still opens on telebirr.
    const { state, html } = renderPaywall(BOTH, "ET", "chapa");
    expect(state.tabs.map((t) => t.id)).toEqual(["telebirr", "stripe", "chapa", "mpesa"]);
    expect(state.selected).toBe("telebirr");
    expect(html.indexOf("Pay with telebirr")).toBeLessThan(html.indexOf("Pay with card"));
    expect(html).toContain("Telebirr one-time");
    expect(html).not.toContain("unavailable");
    const cta = html.match(/<button[^>]*data-provider="telebirr"[^>]*>[^<]*<\/button>/g)?.pop() ?? "";
    expect(cta).toContain(`Continue · ${formatUsd(getPlanDisplay(DEFAULT_PAYWALL_PLAN).amount)}`);
    expect(html).toContain("virtual Mastercard in the telebirr SuperApp");
  });

  it("Chapa not configured: never says unavailable, uses the card path", () => {
    const { state, html } = renderPaywall(NO_CHAPA, "ET", "stripe");
    expect(state.tabs.map((t) => t.id)).toEqual(["telebirr", "stripe", "mpesa"]);
    expect(state.selected).toBe("telebirr");
    expect(html).not.toMatch(/unavailable/i);
    expect(html).not.toContain('data-provider="chapa"');
    expect(html).not.toContain("ETB");
  });

  it("Stripe down but Chapa up: falls back to Chapa telebirr checkout and hides the card path", () => {
    const { state } = renderPaywall({ stripe: false, chapa: true, mpesa: false }, "ET", "chapa");
    expect(state.selected).toBe("chapa");
    expect(state.tabs.some((t) => t.id === "telebirr")).toBe(false);
  });
});

describe("other countries", () => {
  it("non-Ethiopia: card stays first and selected, telebirr sits beside M-Pesa with an 'In Ethiopia?' cue", () => {
    const { state, html } = renderPaywall(NO_CHAPA, "US", "stripe");
    expect(state.tabs.map((t) => t.id)).toEqual(["stripe", "telebirr", "mpesa"]);
    expect(state.selected).toBe("stripe");
    expect(html).toContain("In Ethiopia? Virtual card");
    expect(html.indexOf('data-provider="telebirr"')).toBeLessThan(html.indexOf('data-provider="mpesa"'));
    expect(html).toContain("Get Full Access");
    expect(html).toContain("Auto-renews at");
  });

  it("Kenya is unchanged: M-Pesa first, card second, no telebirr", () => {
    const { state } = renderPaywall(BOTH, "KE", "mpesa");
    expect(state.tabs.map((t) => t.id)).toEqual(["mpesa", "stripe"]);
    expect(state.selected).toBe("mpesa");
  });
});

describe("telebirr step", () => {
  const render = (props: Partial<Parameters<typeof TelebirrMastercardStep>[0]> = {}) =>
    renderToStaticMarkup(
      <TelebirrMastercardStep
        plan="1month"
        loading={false}
        error={null}
        showRetry={false}
        onContinue={noop}
        onBack={noop}
        {...props}
      />
    );

  it("opens in Amharic with an English toggle, plan price and period", () => {
    const html = render();
    const am = TELEBIRR_STEP_COPY.am;
    expect(html).toContain('lang="am"');
    expect(html).toContain(am.title);
    for (const step of am.steps) expect(html).toContain(step);
    expect(html).toContain(`${am.plans["1month"].label} · ${formatUsd(getPlanDisplay("1month").amount)}${am.plans["1month"].suffix}`);
    expect(html).toContain(am.plans["1month"].renewal);
    expect(html).toContain(">English</button>");
  });

  it("English copy matches the brief exactly", () => {
    const html = render({ initialLanguage: "en" });
    expect(html).toContain("Pay with your telebirr balance");
    expect(html).toContain("Open the telebirr SuperApp and find the virtual Mastercard.");
    expect(html).toContain("Get your free card. Already have one? Skip this.");
    expect(html).toContain(
      "Make sure your balance covers the plan. It renews automatically, so keep it topped up."
    );
    expect(html).toContain(
      "Tap Continue and enter the card number, expiry date and CVV. Approve the payment if asked."
    );
    expect(html).toContain("Renews monthly");
    expect(html).toContain(">አማርኛ</button>");
  });

  it("shows the cancel message in both languages", () => {
    expect(render({ showRetry: true, initialLanguage: "en" })).toContain(
      "Payment not completed. Check your telebirr balance and try again."
    );
    expect(render({ showRetry: true })).toContain(TELEBIRR_STEP_COPY.am.retry);
  });

  it("collects no card details and shows no brand logos", () => {
    for (const html of [render(), render({ initialLanguage: "en" })]) {
      expect(html).not.toMatch(/<input|<form|<img|<svg[^>]*logo/i);
      expect(html).not.toMatch(/ethiotelecom|dashen|mastercard\.com|telebirr\.com/i);
    }
  });
});

describe("telebirr checkout through Stripe", () => {
  const env = { ...process.env };
  beforeEach(() => {
    sessionCalls.length = 0;
    process.env.STRIPE_SECRET_KEY = "sk_test_fake";
  });
  afterEach(() => {
    process.env = { ...env };
  });

  it("parses only known hints and maps cancel returns to the right guide", () => {
    expect(parseStripePaymentHint("telebirr_mastercard")).toBe(TELEBIRR_MASTERCARD_HINT);
    expect(parseStripePaymentHint("mpesa_globalpay")).toBe(MPESA_GLOBALPAY_HINT);
    expect(parseStripePaymentHint("free_money")).toBeNull();
    expect(checkoutRetryQuery(TELEBIRR_MASTERCARD_HINT)).toBe("?telebirr_retry=1");
    expect(checkoutRetryQuery(MPESA_GLOBALPAY_HINT)).toBe("?mpesa_retry=1");
    expect(checkoutRetryQuery(null)).toBe("");
    expect(readCheckoutRetryGuide(new URLSearchParams("telebirr_retry=1"))).toBe("telebirr");
    expect(readCheckoutRetryGuide(new URLSearchParams("mpesa_retry=1"))).toBe("mpesa");
    expect(readCheckoutRetryGuide(new URLSearchParams("subscribed=true"))).toBeNull();
  });

  it("signed-in: same plan and price, adds payment_hint, keeps webhook metadata, returns to the same episode", async () => {
    const { createCheckoutSession } = await import("@/lib/stripe/server");
    await createCheckoutSession({
      userId: "user-1",
      email: "viewer@example.test",
      plan: "1month",
      baseUrl: "https://reelwalia.test",
      episodeId: "ep-7",
      paymentHint: TELEBIRR_MASTERCARD_HINT,
    });
    await createCheckoutSession({
      userId: "user-1",
      email: "viewer@example.test",
      plan: "1month",
      baseUrl: "https://reelwalia.test",
      episodeId: "ep-7",
    });
    const [telebirr, card] = sessionCalls as Array<{
      line_items: unknown;
      metadata: Record<string, string>;
      subscription_data: { metadata: Record<string, string> };
      success_url: string;
      cancel_url: string;
    }>;
    expect(telebirr.line_items).toEqual(card.line_items);
    for (const meta of [telebirr.metadata, telebirr.subscription_data.metadata]) {
      expect(meta).toEqual({
        app: "reelwalia",
        user_id: "user-1",
        plan: "1month",
        episode_id: "ep-7",
        series_id: "series-1",
        payment_hint: "telebirr_mastercard",
      });
    }
    expect(telebirr.success_url).toBe("https://reelwalia.test/watch/ep-7?subscribed=true");
    expect(telebirr.cancel_url).toBe("https://reelwalia.test/watch/ep-7?telebirr_retry=1");

    expect(card.metadata.payment_hint).toBeUndefined();
    expect(card.subscription_data.metadata.payment_hint).toBeUndefined();
    expect(card.success_url).toBe(telebirr.success_url);
    expect(card.cancel_url).toBe("https://reelwalia.test/watch/ep-7");
  });

  it("logged-out: guest checkout carries the hint and returns to the same episode", async () => {
    const { createGuestCheckoutSession } = await import("@/lib/stripe/server");
    await createGuestCheckoutSession({
      plan: "1week",
      baseUrl: "https://reelwalia.test",
      episodeId: "ep-7",
      paymentHint: TELEBIRR_MASTERCARD_HINT,
    });
    const session = sessionCalls[0] as {
      metadata: Record<string, string>;
      subscription_data: { metadata: Record<string, string> };
      success_url: string;
      cancel_url: string;
    };
    expect(session.metadata).toMatchObject({ app: "reelwalia", plan: "1week", payment_hint: "telebirr_mastercard" });
    expect(session.subscription_data.metadata.payment_hint).toBe("telebirr_mastercard");
    expect(session.success_url).toContain("/auth/checkout-success?session_id={CHECKOUT_SESSION_ID}&episodeId=ep-7");
    expect(session.cancel_url).toBe("https://reelwalia.test/watch/ep-7?telebirr_retry=1");
  });
});
