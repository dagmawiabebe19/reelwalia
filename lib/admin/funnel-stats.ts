import "server-only";

import { ADMIN_USER_ID } from "@/lib/admin-id";
import type { DateRange } from "@/lib/admin/analytics-range";
import { createAdminClient } from "@/lib/supabase/admin";
import type { TrafficSourceFilter } from "@/lib/traffic-source";

export const FUNNEL_STAGES = [
  { key: "started", label: "Pressed play" },
  { key: "view_10s", label: "Watched 10 seconds" },
  { key: "finished_ep1", label: "Finished episode 1" },
  { key: "paywall_viewed", label: "Saw the paywall" },
  { key: "checkout_started", label: "Opened checkout" },
  { key: "checkout_failed", label: "Checkout failed to open" },
  { key: "checkout_expired", label: "Left checkout unpaid" },
  { key: "checkout_completed", label: "Paid" },
  { key: "payment_failed", label: "Renewal payment failed" },
] as const;

export type FunnelRow = { country: string; stage: string; viewers: number; events: number };
export type FunnelTable = {
  countries: { country: string; counts: Record<string, { viewers: number; events: number }> }[];
};

/** "ALL" first, then biggest countries, with "unknown" always last. */
export function buildFunnelTable(rows: FunnelRow[]): FunnelTable {
  const map = new Map<string, Record<string, { viewers: number; events: number }>>();
  for (const row of rows) {
    const counts = map.get(row.country) ?? {};
    counts[row.stage] = { viewers: Number(row.viewers), events: Number(row.events) };
    map.set(row.country, counts);
  }
  const rank = (c: string) => (c === "ALL" ? 0 : c === "unknown" ? 2 : 1);
  return {
    countries: Array.from(map, ([country, counts]) => ({ country, counts })).sort(
      (a, b) =>
        rank(a.country) - rank(b.country) ||
        (b.counts.started?.viewers ?? 0) - (a.counts.started?.viewers ?? 0)
    ),
  };
}

export async function loadFunnel(
  range: DateRange,
  options: { source: TrafficSourceFilter; seriesId?: string | null }
): Promise<{ table: FunnelTable | null; error: "not_applied" | "failed" | null }> {
  const { data, error } = await createAdminClient().rpc("funnel_totals", {
    p_from: range.from.toISOString(),
    p_to: range.to.toISOString(),
    p_source: options.source === "all" ? null : options.source,
    p_series: options.seriesId || null,
    p_exclude_user: ADMIN_USER_ID,
  });
  if (error) {
    const missing = error.code === "PGRST202" || error.code === "42883" || error.code === "42P01";
    if (!missing) console.error("[funnel] totals failed:", error.message);
    return { table: null, error: missing ? "not_applied" : "failed" };
  }
  return { table: buildFunnelTable((data ?? []) as FunnelRow[]), error: null };
}
