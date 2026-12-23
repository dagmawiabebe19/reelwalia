import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { isLiveSite } from "@/lib/analytics/test-traffic";
import { isInternalUserId } from "@/lib/analytics/internal-users";
import { normalizeCountryCode } from "@/lib/country-geo";
import { isTrafficSource } from "@/lib/traffic-source";

export type FunnelEventType =
  | "paywall_viewed"
  | "view_10s"
  | "checkout_started"
  | "checkout_failed"
  | "checkout_completed"
  | "checkout_expired"
  | "payment_failed";

export type FunnelEvent = {
  eventType: FunnelEventType;
  /** Makes webhook retries harmless: one row per key. */
  dedupeKey?: string | null;
  userId?: string | null;
  visitorId?: string | null;
  seriesId?: string | null;
  episodeId?: string | null;
  plan?: string | null;
  paymentHint?: string | null;
  country?: string | null;
  trafficSource?: string | null;
  paywallVersion?: string | null;
  playerVersion?: "old" | "new" | null;
};

/**
 * Writes to funnel_events (migration 041). Never throws and never blocks a sale.
 * Until 041 is applied the insert fails quietly. No email or card data.
 */
export async function logFunnelEvent(event: FunnelEvent): Promise<void> {
  if (!isLiveSite() || isInternalUserId(event.userId)) return;
  try {
    const admin = createAdminClient();
    const row = {
      event_type: event.eventType,
      dedupe_key: event.dedupeKey ?? null,
      user_id: event.userId ?? null,
      visitor_id: event.visitorId ?? null,
      series_id: event.seriesId || null,
      episode_id: event.episodeId || null,
      plan: event.plan ?? null,
      payment_hint: event.paymentHint ?? null,
      country: normalizeCountryCode(event.country),
      traffic_source: isTrafficSource(event.trafficSource) ? event.trafficSource : null,
      paywall_version: event.paywallVersion ?? null,
      player_version: event.playerVersion ?? null,
    };
    let { error } = await admin.from("funnel_events").insert(row);
    // 23503: the account or title is gone. Keep the count, drop the links.
    if (error?.code === "23503") {
      ({ error } = await admin
        .from("funnel_events")
        .insert({ ...row, user_id: null, series_id: null, episode_id: null }));
    }
    // 23505 = duplicate key: a repeated webhook, already recorded.
    if (error && error.code !== "23505" && !/does not exist|schema cache/i.test(error.message)) {
      console.error("[funnel] insert failed:", error.message);
    }
  } catch (err) {
    console.error("[funnel] insert threw:", err instanceof Error ? err.message : "unknown");
  }
}

type MetadataObject = { id?: string; metadata?: Record<string, string> | null };

/** Rebuilds attribution from the metadata we attached when checkout was created. */
export async function logCheckoutWebhookEvent(
  eventType: Extract<FunnelEventType, "checkout_completed" | "checkout_expired" | "payment_failed">,
  object: MetadataObject,
  userId?: string | null
): Promise<void> {
  const m = object.metadata ?? {};
  if (m.internal === "1") return;
  await logFunnelEvent({
    eventType,
    dedupeKey: object.id ? `${object.id}:${eventType}` : null,
    userId: userId ?? m.user_id ?? null,
    visitorId: m.visitor_id ?? null,
    seriesId: m.series_id ?? null,
    episodeId: m.episode_id ?? null,
    plan: m.plan ?? null,
    paymentHint: m.payment_hint ?? null,
    country: m.country ?? null,
    trafficSource: m.traffic_source ?? null,
    paywallVersion: m.paywall_version ?? null,
  });
}
