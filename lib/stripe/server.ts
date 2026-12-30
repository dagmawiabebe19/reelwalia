import Stripe from "stripe";
import { resolveSeriesIdFromEpisode } from "@/lib/analytics/log-event";
import type { TrafficSource } from "@/lib/traffic-source";
import { createAdminClient } from "@/lib/supabase/admin";
import { type StripePlanKey } from "@/lib/stripe/plans";
import { getPlanPriceIds, resolveVerifiedCheckoutPrice } from "@/lib/stripe/prices";
import {
  getSubscriptionPeriod,
  unwrapStripeResponse,
} from "@/lib/stripe/helpers";
import { findCheckoutSubscription } from "@/lib/stripe/regional-checkout";
import { REELWALIA_APP } from "@/lib/stripe/webhook-filter";
import {
  MPESA_GLOBALPAY_HINT,
  TELEBIRR_MASTERCARD_HINT,
  checkoutRetryQuery,
  parseStripePaymentHint,
} from "@/lib/stripe/checkout-hints";

export { MPESA_GLOBALPAY_HINT, TELEBIRR_MASTERCARD_HINT };

/** Stripe keeps a checkout page open for up to 24h, so allow that plus a day to sign in. */
const CHECKOUT_SESSION_MAX_AGE_SECONDS = 48 * 60 * 60;

let stripeSingleton: Stripe | null = null;

export function getStripe(): Stripe {
  if (!stripeSingleton) {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new Error("Missing STRIPE_SECRET_KEY");
    stripeSingleton = new Stripe(key, {
      // User-specified API version; cast for SDK type pin
      apiVersion: "2024-12-18.acacia" as "2026-05-27.dahlia",
      typescript: true,
    });
  }
  return stripeSingleton;
}

export async function getOrCreateCustomer(
  userId: string,
  email: string
): Promise<string> {
  const admin = createAdminClient();
  const stripe = getStripe();

  const { data: profile } = await admin
    .from("profiles")
    .select("stripe_customer_id")
    .eq("id", userId)
    .maybeSingle();

  if (profile?.stripe_customer_id) {
    return profile.stripe_customer_id;
  }

  const customer = await stripe.customers.create({
    email,
    metadata: { user_id: userId },
  });

  await admin
    .from("profiles")
    .update({ stripe_customer_id: customer.id })
    .eq("id", userId);

  return customer.id;
}

export async function createCheckoutSession(params: {
  userId: string;
  email: string;
  plan: StripePlanKey;
  baseUrl: string;
  episodeId?: string;
  trafficSource?: TrafficSource | null;
  /** Optional analytics hint — never replaces required webhook metadata. */
  paymentHint?: string | null;
  /** visitor_id, country, paywall_version: lets webhooks attribute the sale. */
  trackingMeta?: Record<string, string>;
  /** Language of Stripe's own checkout page. */
  locale?: Stripe.Checkout.SessionCreateParams.Locale;
}): Promise<Stripe.Checkout.Session> {
  const stripe = getStripe();
  const { priceId } = await resolveVerifiedCheckoutPrice({ stripe, plan: params.plan });
  const customerId = await getOrCreateCustomer(params.userId, params.email);
  const resolved = await resolveSeriesIdFromEpisode(params.episodeId);
  const titleMeta = {
    ...(params.episodeId ? { episode_id: params.episodeId } : {}),
    ...(resolved?.seriesId ? { series_id: resolved.seriesId } : {}),
  };
  const trafficMeta: Record<string, string> =
    params.trafficSource && params.trafficSource !== "unknown"
      ? { traffic_source: params.trafficSource }
      : {};
  const paymentHint = parseStripePaymentHint(params.paymentHint);
  const hintMeta: Record<string, string> = paymentHint ? { payment_hint: paymentHint } : {};

  const successUrl = params.episodeId
    ? `${params.baseUrl}/watch/${params.episodeId}?subscribed=true`
    : `${params.baseUrl}/account?subscribed=true`;
  const cancelUrl = params.episodeId
    ? `${params.baseUrl}/watch/${params.episodeId}${checkoutRetryQuery(paymentHint)}`
    : `${params.baseUrl}/`;

  return stripe.checkout.sessions.create({
    mode: "subscription",
    ...(params.locale ? { locale: params.locale } : {}),
    customer: customerId,
    line_items: [{ price: priceId, quantity: 1 }],
    subscription_data: {
      metadata: {
        app: "reelwalia",
        user_id: params.userId,
        plan: params.plan,
        ...titleMeta,
        ...trafficMeta,
        ...hintMeta,
        ...params.trackingMeta,
      },
    },
    success_url: successUrl,
    cancel_url: cancelUrl,
    allow_promotion_codes: true,
    metadata: {
      app: "reelwalia",
      user_id: params.userId,
      plan: params.plan,
      ...titleMeta,
      ...trafficMeta,
      ...hintMeta,
      ...params.trackingMeta,
    },
  });
}

export async function createGuestCheckoutSession(params: {
  plan: StripePlanKey;
  baseUrl: string;
  episodeId?: string;
  trafficSource?: TrafficSource | null;
  paymentHint?: string | null;
  /** visitor_id, country, paywall_version: lets webhooks attribute the sale. */
  trackingMeta?: Record<string, string>;
  /** Language of Stripe's own checkout page. */
  locale?: Stripe.Checkout.SessionCreateParams.Locale;
}): Promise<Stripe.Checkout.Session> {
  const stripe = getStripe();
  const { priceId } = await resolveVerifiedCheckoutPrice({ stripe, plan: params.plan });
  const resolved = await resolveSeriesIdFromEpisode(params.episodeId);
  const titleMeta = {
    ...(params.episodeId ? { episode_id: params.episodeId } : {}),
    ...(resolved?.seriesId ? { series_id: resolved.seriesId } : {}),
  };
  const trafficMeta: Record<string, string> =
    params.trafficSource && params.trafficSource !== "unknown"
      ? { traffic_source: params.trafficSource }
      : {};
  const paymentHint = parseStripePaymentHint(params.paymentHint);
  const hintMeta: Record<string, string> = paymentHint ? { payment_hint: paymentHint } : {};

  const episodeQuery = params.episodeId
    ? `&episodeId=${encodeURIComponent(params.episodeId)}`
    : "";
  const successUrl = `${params.baseUrl}/auth/checkout-success?session_id={CHECKOUT_SESSION_ID}${episodeQuery}`;
  const cancelUrl = params.episodeId
    ? `${params.baseUrl}/watch/${params.episodeId}${checkoutRetryQuery(paymentHint)}`
    : `${params.baseUrl}/`;

  return stripe.checkout.sessions.create({
    mode: "subscription",
    ...(params.locale ? { locale: params.locale } : {}),
    line_items: [{ price: priceId, quantity: 1 }],
    subscription_data: {
      metadata: {
        app: "reelwalia",
        plan: params.plan,
        ...titleMeta,
        ...trafficMeta,
        ...hintMeta,
        ...params.trackingMeta,
      },
    },
    success_url: successUrl,
    cancel_url: cancelUrl,
    allow_promotion_codes: true,
    metadata: {
      app: "reelwalia",
      plan: params.plan,
      ...titleMeta,
      ...trafficMeta,
      ...hintMeta,
      ...params.trackingMeta,
    },
  });
}

export interface VerifiedCheckoutSession {
  active: boolean;
  email: string | null;
  episodeId: string | null;
  customerId: string | null;
}

export async function verifyCheckoutSession(
  sessionId: string
): Promise<VerifiedCheckoutSession | null> {
  if (!sessionId?.trim()) return null;

  try {
    const stripe = getStripe();

    const session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ["subscription"],
    });

    if (session.status !== "complete" || session.metadata?.app !== REELWALIA_APP) {
      return null;
    }
    // Only bridges the minutes between paying and signing in. Without a limit a
    // shared link would be a free pass for as long as the buyer stays subscribed.
    if (Date.now() / 1000 - session.created > CHECKOUT_SESSION_MAX_AGE_SECONDS) {
      return null;
    }

    const subscription =
      typeof session.subscription === "string"
        ? unwrapStripeResponse(
            await stripe.subscriptions.retrieve(session.subscription)
          )
        : session.subscription
          ? unwrapStripeResponse(session.subscription)
          : session.mode === "setup"
            ? await findCheckoutSubscription(stripe, session)
            : null;

    const active =
      subscription != null &&
      (subscription.status === "active" || subscription.status === "trialing");

    const customerId =
      typeof session.customer === "string"
        ? session.customer
        : session.customer?.id ?? null;

    return {
      active,
      email: session.customer_details?.email ?? null,
      episodeId: session.metadata?.episode_id ?? null,
      customerId,
    };
  } catch (err) {
    console.error("verifyCheckoutSession failed:", err);
    return null;
  }
}

export async function createPortalSession(params: {
  customerId: string;
  returnUrl: string;
}): Promise<Stripe.BillingPortal.Session> {
  const stripe = getStripe();
  return stripe.billingPortal.sessions.create({
    customer: params.customerId,
    return_url: params.returnUrl,
  });
}

/** After intro checkout, schedule transition to standard price after one billing period. */
export async function scheduleIntroToStandardTransition(
  subscriptionId: string,
  plan: StripePlanKey
): Promise<void> {
  const stripe = getStripe();
  const { introPriceId, standardPriceId } = getPlanPriceIds(plan);

  const subscription = unwrapStripeResponse(
    await stripe.subscriptions.retrieve(subscriptionId)
  );
  const period = getSubscriptionPeriod(subscription);

  const schedule = await stripe.subscriptionSchedules.create({
    from_subscription: subscriptionId,
  });

  await stripe.subscriptionSchedules.update(schedule.id, {
    end_behavior: "release",
    phases: [
      {
        items: [{ price: introPriceId, quantity: 1 }],
        start_date: period.current_period_start,
        end_date: period.current_period_end,
      },
      {
        items: [{ price: standardPriceId, quantity: 1 }],
      },
    ],
  });
}

export function mapStripeSubscriptionStatus(
  status: Stripe.Subscription.Status
): string {
  switch (status) {
    case "active":
      return "active";
    case "trialing":
      return "trialing";
    case "past_due":
      return "past_due";
    case "canceled":
    case "unpaid":
      return "canceled";
    default:
      return "none";
  }
}
