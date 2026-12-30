import type Stripe from "stripe";

/**
 * Newer Stripe API versions put the billing period on subscription items; the version
 * the client is pinned to (lib/stripe/server.ts) puts it on the subscription. Webhooks
 * arrive in the newer shape, API responses in the older one, so read both.
 */
export function getSubscriptionPeriod(subscription: Stripe.Subscription): {
  current_period_start: number;
  current_period_end: number;
} {
  const item = subscription.items.data[0];
  if (!item) {
    throw new Error("Subscription has no items");
  }
  const legacy = subscription as unknown as {
    current_period_start?: number;
    current_period_end?: number;
  };
  const start = item.current_period_start ?? legacy.current_period_start;
  const end = item.current_period_end ?? legacy.current_period_end;
  if (start == null || end == null) {
    throw new Error("Subscription has no billing period");
  }
  return { current_period_start: start, current_period_end: end };
}

/** Invoice's subscription id, in either API version's shape. */
export function getInvoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const legacy = (invoice as unknown as { subscription?: string | { id: string } | null }).subscription;
  const ref = legacy ?? invoice.parent?.subscription_details?.subscription;
  return typeof ref === "string" ? ref : ref?.id ?? null;
}

export function unwrapStripeResponse<T>(value: T | Stripe.Response<T>): T {
  return value as T;
}
