import "server-only";

import type Stripe from "stripe";
import { isEpisodeFree, resolveViewerFreeEpisodeCount } from "@/lib/access";
import { visitorIdFromCookies } from "@/lib/analytics/request-context";
import { logBillingEvent, logEpisodeEvent } from "@/lib/analytics/log-event";
import {
  SEASON_PASS_CENTS,
  SEASON_PASS_PLAN,
  SEASON_PASS_SERIES,
  paywallVersionForVisitor,
  seasonPassSubhead,
  type PaywallExperiment,
} from "@/lib/paywall/season-pass";
import { ensureUserFromEmail } from "@/lib/stripe/guest-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { isTrafficSource } from "@/lib/traffic-source";

/** Off unless SEASON_PASS_ENABLED=true and the series' Stripe price is set. */
export function seasonPassPriceId(slug: string | null | undefined): string | null {
  if (process.env.SEASON_PASS_ENABLED !== "true" || !slug) return null;
  const config = Object.hasOwn(SEASON_PASS_SERIES, slug) ? SEASON_PASS_SERIES[slug] : null;
  return (config && process.env[config.priceEnvKey]?.trim()) || null;
}

/** Never take money for a pass we could not save: the table must exist. */
export async function canStoreSeasonPass(): Promise<boolean> {
  const { error } = await createAdminClient().from("series_passes").select("id").limit(1);
  return !error;
}

/**
 * Owned passes keep working when the offer is switched off. Any read error means
 * no access, so a missing table behaves exactly like today.
 */
export async function hasSeriesPass(
  userId: string | null | undefined,
  seriesId: string
): Promise<boolean> {
  if (!userId) return false;
  try {
    const { data, error } = await createAdminClient()
      .from("series_passes")
      .select("id, refunded_at")
      .eq("user_id", userId)
      .eq("series_id", seriesId);
    if (error) {
      if (!/does not exist|schema cache/i.test(error.message)) {
        console.error("[season-pass] read failed:", error.message);
      }
      return false;
    }
    return ((data ?? []) as { refunded_at?: string | null }[]).some((row) => !row.refunded_at);
  } catch {
    return false;
  }
}

export async function resolvePaywallExperiment(params: {
  slug: string;
  hasAccess: boolean;
  episodes: { episode_number: number; duration_seconds?: number | null }[];
}): Promise<PaywallExperiment | null> {
  if (params.hasAccess || !seasonPassPriceId(params.slug)) return null;
  const visitorId = visitorIdFromCookies();
  if (!visitorId) return null;
  const free = resolveViewerFreeEpisodeCount();
  const locked = params.episodes.filter((ep) => !isEpisodeFree(ep.episode_number, free));
  if (locked.length === 0 || !(await canStoreSeasonPass())) return null;

  const version = paywallVersionForVisitor(visitorId);
  if (version === "standard") return { version, pass: null };
  return {
    version,
    pass: {
      headline: SEASON_PASS_SERIES[params.slug].headline,
      subhead: seasonPassSubhead(
        locked.map((ep) => ({ durationSeconds: ep.duration_seconds ?? null }))
      ),
    },
  };
}

/** Block checkout unless Stripe will charge exactly what the page shows, once. */
export async function verifySeasonPassPrice(stripe: Stripe, priceId: string): Promise<void> {
  const price = await stripe.prices.retrieve(priceId);
  if (
    !price.active ||
    price.currency !== "usd" ||
    price.unit_amount !== SEASON_PASS_CENTS ||
    price.type !== "one_time"
  ) {
    throw new Error("Season pass price does not match $2.99 one-time. Checkout blocked.");
  }
}

function idOf(value: string | { id: string } | null | undefined): string | null {
  return typeof value === "string" ? value : value?.id ?? null;
}

export function isSeasonPassSession(session: Stripe.Checkout.Session): boolean {
  return (
    session.mode === "payment" &&
    session.metadata?.app === "reelwalia" &&
    session.metadata?.plan === SEASON_PASS_PLAN &&
    Boolean(session.metadata?.series_id)
  );
}

/**
 * Grants the pass once the money has arrived. Safe to repeat. Throws when the
 * grant fails, so Stripe retries. Returns the buyer, or null when unpaid.
 */
export async function fulfillSeasonPass(
  stripe: Stripe,
  session: Stripe.Checkout.Session
): Promise<string | null> {
  if (!isSeasonPassSession(session) || session.payment_status !== "paid") return null;
  const meta = session.metadata!;
  const email = session.customer_details?.email;
  const userId = meta.user_id || (email ? await ensureUserFromEmail(email) : null);
  if (!userId) throw new Error("Season pass paid without a user or email");

  const paymentIntentId = idOf(session.payment_intent);
  const charge = paymentIntentId
    ? await stripe.paymentIntents
        .retrieve(paymentIntentId, { expand: ["latest_charge.balance_transaction"] })
        .then((pi) => (typeof pi.latest_charge === "object" ? pi.latest_charge : null))
    : null;

  const { error } = await createAdminClient().from("series_passes").insert({
    user_id: userId,
    series_id: meta.series_id,
    stripe_session_id: session.id,
    stripe_payment_intent_id: paymentIntentId,
    amount_cents: session.amount_total ?? 0,
    currency: session.currency ?? "usd",
    // A refund can arrive before this event does.
    refunded_at: charge?.refunded ? new Date().toISOString() : null,
  });
  const alreadyGranted = error?.code === "23505";
  if (error && !alreadyGranted) throw new Error(`Season pass grant failed: ${error.message}`);

  const trafficSource = isTrafficSource(meta.traffic_source) ? meta.traffic_source : null;
  if (charge && (session.amount_total ?? 0) > 0) {
    const fee = charge.balance_transaction;
    // "charge:<id>" is the key recordChargeRefund looks up for non-invoice charges.
    await logBillingEvent({
      userId,
      seriesId: meta.series_id,
      episodeId: meta.episode_id || null,
      stripeInvoiceId: `charge:${charge.id}`,
      stripeChargeId: charge.id,
      eventType: "payment",
      amountGrossCents: session.amount_total ?? 0,
      processingFeeCents: fee && typeof fee === "object" ? fee.fee : 0,
      currency: session.currency ?? "usd",
      createdAt: new Date(charge.created * 1000).toISOString(),
      trafficSource,
      country: meta.country || null,
    });
  }
  if (!alreadyGranted) {
    await logEpisodeEvent({
      userId,
      seriesId: meta.series_id,
      episodeId: meta.episode_id || null,
      eventType: "purchase",
      visitorId: meta.visitor_id || null,
      trafficSource,
      country: meta.country || null,
    });
  }
  return userId;
}

/** A full refund ends access. Partial refunds don't. Throws so Stripe retries. */
export async function revokeRefundedSeasonPass(charge: Stripe.Charge): Promise<void> {
  const paymentIntentId = idOf(charge.payment_intent);
  if (!charge.refunded || !paymentIntentId) return;
  const { error } = await createAdminClient()
    .from("series_passes")
    .update({ refunded_at: new Date().toISOString() })
    .eq("stripe_payment_intent_id", paymentIntentId);
  if (error && !/does not exist|schema cache/i.test(error.message)) {
    throw new Error(`Season pass refund failed: ${error.message}`);
  }
}
