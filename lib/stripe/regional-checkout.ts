import type Stripe from "stripe";
import { resolveSeriesIdFromEpisode } from "@/lib/analytics/log-event";
import { ensureUserFromEmail } from "@/lib/stripe/guest-auth";
import { unwrapStripeResponse } from "@/lib/stripe/helpers";
import { formatUsd, getPlanDisplay, OFFERED_PLAN_KEY } from "@/lib/stripe/plans";
import { resolveVerifiedCheckoutPrice } from "@/lib/stripe/prices";
import { priceRegionForCountry, type PriceRegion } from "@/lib/stripe/regions";
import { checkoutRetryQuery, type StripePaymentHint } from "@/lib/stripe/checkout-hints";
import { syncSubscriptionToDatabase } from "@/lib/stripe/sync";
import { REELWALIA_APP } from "@/lib/stripe/webhook-filter";

/**
 * Ethiopia/Kenya checkout.
 *
 * A normal subscription checkout has to pick the price before Stripe has seen the
 * card, so anyone could claim the lower one. Here Stripe saves the card first
 * (nothing is charged), we read the issuing country from Stripe, and only then
 * start the subscription at the price that country is entitled to. If the card is
 * from elsewhere, the viewer is shown the standard price and must accept it.
 */
export const REGIONAL_FLOW = "regional";
const MAX_AGE_SECONDS = 48 * 60 * 60;
const LIVE_STATUSES: Stripe.Subscription.Status[] = ["active", "trialing", "past_due"];

export async function createRegionalSetupSession(params: {
  stripe: Stripe;
  baseUrl: string;
  user?: { id: string; customerId: string } | null;
  episodeId?: string;
  paymentHint?: StripePaymentHint | null;
  trackingMeta?: Record<string, string>;
  trafficSource?: string | null;
  submitMessage: string;
  locale?: Stripe.Checkout.SessionCreateParams.Locale;
}): Promise<Stripe.Checkout.Session> {
  const { stripe } = params;
  const series = await resolveSeriesIdFromEpisode(params.episodeId);
  // Fail before the viewer types a card if either price is missing or wrong.
  await resolveVerifiedCheckoutPrice({ stripe, plan: OFFERED_PLAN_KEY, region: "regional" });
  await resolveVerifiedCheckoutPrice({ stripe, plan: OFFERED_PLAN_KEY, region: "standard" });

  const metadata: Record<string, string> = {
    ...params.trackingMeta,
    app: REELWALIA_APP,
    flow: REGIONAL_FLOW,
    plan: OFFERED_PLAN_KEY,
    ...(params.user ? { user_id: params.user.id } : {}),
    ...(params.episodeId ? { episode_id: params.episodeId } : {}),
    ...(series?.seriesId ? { series_id: series.seriesId } : {}),
    ...(params.trafficSource && params.trafficSource !== "unknown"
      ? { traffic_source: params.trafficSource }
      : {}),
    ...(params.paymentHint ? { payment_hint: params.paymentHint } : {}),
  };

  return stripe.checkout.sessions.create({
    mode: "setup",
    // Cards only: they are the method that carries a verified issuing country.
    payment_method_types: ["card"],
    ...(params.user ? { customer: params.user.customerId } : { customer_creation: "always" as const }),
    ...(params.locale ? { locale: params.locale } : {}),
    custom_text: { submit: { message: params.submitMessage } },
    setup_intent_data: { metadata: { app: REELWALIA_APP, flow: REGIONAL_FLOW } },
    success_url: `${params.baseUrl}/subscribe/confirm?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: params.episodeId
      ? `${params.baseUrl}/watch/${params.episodeId}${checkoutRetryQuery(params.paymentHint)}`
      : `${params.baseUrl}/pricing`,
    metadata,
  });
}

function idOf(ref: string | { id: string } | null | undefined): string | null {
  return typeof ref === "string" ? ref : ref?.id ?? null;
}

/** The subscription started from this setup session, if any. */
export async function findCheckoutSubscription(
  stripe: Stripe,
  session: Stripe.Checkout.Session
): Promise<Stripe.Subscription | null> {
  const customer = idOf(session.customer);
  if (!customer) return null;
  const list = await stripe.subscriptions.list({ customer, status: "all", limit: 100 });
  return list.data.find((s) => s.metadata.checkout_session_id === session.id) ?? null;
}

export type RegionalConfirmResult =
  /** Card is not from Ethiopia or Kenya: the standard price needs a clear yes. */
  | { status: "needs_acceptance"; amount: string }
  | { status: "active"; next: string; amount: string }
  /** The bank wants the viewer to approve the payment. */
  | { status: "action_required"; url: string }
  | { status: "declined"; next: string }
  | { status: "invalid" };

export async function confirmRegionalCheckout(params: {
  stripe: Stripe;
  sessionId: string;
  /** Viewer agreed to pay the standard price. */
  acceptStandard?: boolean;
  signedInUserId?: string | null;
}): Promise<RegionalConfirmResult> {
  const { stripe } = params;
  if (!/^cs_[A-Za-z0-9_]+$/.test(params.sessionId)) return { status: "invalid" };

  const session = await stripe.checkout.sessions.retrieve(params.sessionId, {
    expand: ["setup_intent.payment_method"],
  });
  const meta = session.metadata ?? {};
  const customerId = idOf(session.customer);
  if (
    session.mode !== "setup" ||
    session.status !== "complete" ||
    meta.app !== REELWALIA_APP ||
    meta.flow !== REGIONAL_FLOW ||
    !customerId ||
    Date.now() / 1000 - session.created > MAX_AGE_SECONDS ||
    // Signed-in checkouts can only be finished by the account that started them.
    (meta.user_id && meta.user_id !== params.signedInUserId)
  ) {
    return { status: "invalid" };
  }

  const setupIntent = session.setup_intent as Stripe.SetupIntent | null;
  const card = setupIntent?.payment_method as Stripe.PaymentMethod | null | undefined;
  if (setupIntent?.status !== "succeeded" || !card?.card) return { status: "invalid" };

  const retry = meta.episode_id ? `/watch/${meta.episode_id}` : "/pricing";
  // Unknown issuer country counts as standard: the lower price needs proof.
  const region: PriceRegion = priceRegionForCountry(card.card.country);
  const amount = formatUsd(getPlanDisplay(OFFERED_PLAN_KEY, region).amount);

  // Refreshes, retries and double taps reuse what was already started.
  const existing = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100 });
  let subscription =
    existing.data.find((s) => s.metadata.checkout_session_id === session.id) ??
    // An app subscriber who comes through again is never billed twice.
    existing.data.find((s) => s.metadata.app === REELWALIA_APP && LIVE_STATUSES.includes(s.status)) ??
    null;

  if (!subscription && region === "standard" && !params.acceptStandard) {
    return { status: "needs_acceptance", amount };
  }

  let userId: string | null = meta.user_id ?? null;
  if (!subscription) {
    const email = session.customer_details?.email;
    if (!userId) {
      if (!email) return { status: "invalid" };
      userId = await ensureUserFromEmail(email);
    }
    const { priceId } = await resolveVerifiedCheckoutPrice({ stripe, plan: OFFERED_PLAN_KEY, region });
    subscription = unwrapStripeResponse(
      await stripe.subscriptions.create(
        {
          customer: customerId,
          items: [{ price: priceId }],
          default_payment_method: card.id,
          payment_behavior: "allow_incomplete",
          expand: ["latest_invoice"],
          metadata: {
            ...meta,
            user_id: userId,
            checkout_session_id: session.id,
            price_region: region,
            card_country: card.card.country ?? "unknown",
          },
        },
        { idempotencyKey: `rw-regional-${session.id}` }
      )
    );
  }
  userId = subscription.metadata.user_id || userId;

  if (subscription.status === "incomplete") {
    const invoiceId = idOf(subscription.latest_invoice);
    const invoice = invoiceId
      ? await stripe.invoices.retrieve(invoiceId, { expand: ["payment_intent"] })
      : null;
    // The client is pinned to API 2024-12-18 (lib/stripe/server.ts), where the invoice
    // still carries its payment_intent. The SDK types describe a newer version.
    const intent = (invoice as unknown as { payment_intent?: Stripe.PaymentIntent } | null)?.payment_intent;
    const needsApproval = intent?.status === "requires_action";
    if (needsApproval && invoice?.hosted_invoice_url) {
      return { status: "action_required", url: invoice.hosted_invoice_url };
    }
    // Declined: close it so nothing is charged later, and let them try again.
    await stripe.subscriptions.cancel(subscription.id);
    return { status: "declined", next: retry };
  }
  if (!LIVE_STATUSES.includes(subscription.status)) return { status: "declined", next: retry };

  if (userId) {
    await syncSubscriptionToDatabase({ userId, customerId, subscription, plan: subscription.metadata.plan });
  }

  const next = meta.user_id
    ? `${meta.episode_id ? `/watch/${meta.episode_id}` : "/account"}?subscribed=true`
    : `/auth/checkout-success?session_id=${session.id}${meta.episode_id ? `&episodeId=${encodeURIComponent(meta.episode_id)}` : ""}`;
  const charged = subscription.items.data[0]?.price.unit_amount;
  return { status: "active", next, amount: charged == null ? amount : formatUsd(charged / 100) };
}
