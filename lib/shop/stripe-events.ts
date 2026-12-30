import type Stripe from "stripe";
import { applyRefund, markExpired, markPaid, SHOP_FLOW } from "@/lib/shop/orders";
import { REELWALIA_APP } from "@/lib/stripe/webhook-filter";

/** Merch events are handled apart from subscriptions, so neither can disturb the other. */
export function isShopEvent(event: Pick<Stripe.Event, "data">): boolean {
  const metadata = (event.data.object as { metadata?: Record<string, string> | null }).metadata;
  return metadata?.app === REELWALIA_APP && metadata?.flow === SHOP_FLOW;
}

export async function handleShopStripeEvent(event: Stripe.Event): Promise<void> {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return markPaid(event.data.object as Stripe.Checkout.Session);
    case "checkout.session.expired":
      return markExpired(event.data.object as Stripe.Checkout.Session);
    case "charge.refunded":
      return applyRefund(event.data.object as Stripe.Charge);
  }
}
