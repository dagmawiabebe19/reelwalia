import "server-only";
import { STRIPE_PLANS } from "@/lib/stripe/plans";
import { getStripe } from "@/lib/stripe/server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * What this subscriber actually pays, read from their own Stripe subscription so
 * people on older prices see theirs. Null (nothing shown) if Stripe is unreachable.
 */
export async function getPricePaid(
  userId: string
): Promise<{ amountCents: number; suffix: string | null } | null> {
  try {
    const { data } = await createAdminClient()
      .from("subscriptions")
      .select("stripe_subscription_id")
      .eq("user_id", userId)
      .not("stripe_subscription_id", "is", null)
      .order("current_period_end", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!data?.stripe_subscription_id) return null;
    const subscription = await getStripe().subscriptions.retrieve(data.stripe_subscription_id);
    const price = subscription.items.data[0]?.price;
    if (!price || price.unit_amount == null || price.currency !== "usd") return null;
    const plan = STRIPE_PLANS.find(
      (p) =>
        p.stripeInterval === price.recurring?.interval &&
        p.stripeIntervalCount === price.recurring?.interval_count
    );
    return { amountCents: price.unit_amount, suffix: plan?.priceSuffix ?? null };
  } catch (err) {
    console.error("[stripe] could not read price paid:", err);
    return null;
  }
}
