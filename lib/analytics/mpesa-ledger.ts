import "server-only";

import { logBillingEvent, logEpisodeEvent } from "@/lib/analytics/log-event";
import { trackSubscriptionCompleted } from "@/lib/analytics/funnel-server";
import type { TrafficSource } from "@/lib/traffic-source";

/**
 * Record M-Pesa revenue with provider=mpesa attribution.
 * KES is stored on billing_events.currency = 'kes' (amount in whole shillings × 100
 * as minor units) and is never mixed into Stripe USD licensor math.
 */
export async function recordMpesaRevenue(input: {
  userId: string;
  paymentId: string;
  amountKes: number;
  planKey: string;
  episodeId: string | null;
  seriesId: string | null;
  trafficSource: string | null;
}): Promise<void> {
  const traffic =
    input.trafficSource === "ad" ||
    input.trafficSource === "organic" ||
    input.trafficSource === "unknown"
      ? (input.trafficSource as TrafficSource)
      : null;

  await logBillingEvent({
    userId: input.userId,
    seriesId: input.seriesId,
    episodeId: input.episodeId,
    stripeInvoiceId: `mpesa:${input.paymentId}`,
    eventType: "payment",
    amountGrossCents: Math.round(input.amountKes * 100),
    currency: "kes",
    trafficSource: traffic,
    country: "KE",
  });

  if (input.seriesId) {
    await logEpisodeEvent({
      userId: input.userId,
      seriesId: input.seriesId,
      episodeId: input.episodeId,
      eventType: "purchase",
      trafficSource: traffic,
      country: "KE",
    });
  }

  await trackSubscriptionCompleted({
    plan: input.planKey,
    price_amount: input.amountKes,
    currency: "kes",
    stripe_customer_id: `mpesa:${input.userId}`,
    stripe_subscription_id: `mpesa:${input.paymentId}`,
  });
}
