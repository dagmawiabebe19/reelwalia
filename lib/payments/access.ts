import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import {
  evaluateAccess,
  type AccessDecision,
  type AccessPassRow,
  type EntitlementRow,
} from "@/lib/payments/access-rules";
import { isMpesaEnabled } from "@/lib/payments/mpesa/config";

export type ViewerAccess = AccessDecision;

const NO_ACCESS: ViewerAccess = evaluateAccess({ profileStatus: null, rows: [] });

/**
 * Single decision point for paid access, regardless of provider. Reads with the
 * service-role client so it cannot be influenced by client state. Rules live in
 * lib/payments/access-rules.ts.
 *
 * Access = active Stripe subscription OR current Chapa pass OR current M-Pesa pass.
 * When MPESA_ENABLED is false, access_passes is never queried.
 */
export async function getViewerAccess(userId: string | null | undefined): Promise<ViewerAccess> {
  if (!userId) return NO_ACCESS;
  const admin = createAdminClient();
  const mpesaOn = isMpesaEnabled();

  const [{ data: profile }, { data: rows, error }, passesResult] = await Promise.all([
    admin.from("profiles").select("subscription_status").eq("id", userId).maybeSingle(),
    admin
      .from("subscriptions")
      .select("id, provider, status, plan, current_period_end")
      .eq("user_id", userId),
    mpesaOn
      ? admin
          .from("access_passes")
          .select("id, starts_at, ends_at")
          .eq("user_id", userId)
          .order("ends_at", { ascending: false })
          .limit(20)
      : Promise.resolve({ data: [] as AccessPassRow[], error: null }),
  ]);

  if (error) {
    console.error("[access] entitlement read failed:", error.message);
  }
  if (passesResult.error) {
    // Table missing before migration 037 — treat as no M-Pesa passes.
    const msg = (passesResult.error.message ?? "").toLowerCase();
    if (!msg.includes("does not exist") && !msg.includes("schema cache")) {
      console.error("[access] access_passes read failed:", passesResult.error.message);
    }
  }

  const decision = evaluateAccess({
    profileStatus: profile?.subscription_status ?? null,
    rows: (rows ?? []) as EntitlementRow[],
    accessPasses: mpesaOn ? ((passesResult.data ?? []) as AccessPassRow[]) : [],
  });

  if (decision.chapaRowsToExpire.length > 0) {
    const { error: expireError } = await admin
      .from("subscriptions")
      .update({ status: "expired" })
      .in("id", decision.chapaRowsToExpire)
      .eq("provider", "chapa")
      .eq("status", "active");
    if (expireError) {
      console.warn("[access] lazy expire failed:", expireError.message);
    }
  }

  return decision;
}

export async function hasActiveAccess(userId: string | null | undefined): Promise<boolean> {
  return (await getViewerAccess(userId)).active;
}

/** True when the viewer has an active Stripe subscription (blocks M-Pesa checkout). */
export async function hasActiveStripeSubscription(
  userId: string | null | undefined
): Promise<boolean> {
  if (!userId) return false;
  const access = await getViewerAccess(userId);
  return access.stripe.active;
}
