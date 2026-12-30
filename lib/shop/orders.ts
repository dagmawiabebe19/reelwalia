import "server-only";

import type Stripe from "stripe";
import { sendOrderConfirmation, sendShippedEmail } from "@/lib/shop/email";
import { toUsd } from "@/lib/shop/pricing";
import {
  cancelOrder as cancelAtPrintful,
  confirmOrder,
  createDraftOrder,
  findOrder,
  PrintfulError,
  type PrintfulOrder,
} from "@/lib/shop/printful";
import type { OrderStatus, ShopOrder, ShopOrderWithItems } from "@/lib/shop/types";
import { getStripe } from "@/lib/stripe/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const SHOP_FLOW = "shop";
/** Hourly retries: about a day of trying before a person has to look. */
export const MAX_ATTEMPTS = 24;
const CLAIM_MS = 2 * 60_000;

/** The order page works through an order while rendering, where React answers repeated reads from memory. A signal turns that off. */
const freshFetch: typeof fetch = (input, init) => fetch(input, { ...init, cache: "no-store", signal: init?.signal ?? new AbortController().signal });
const db = () => createAdminClient(freshFetch);

export async function logEvent(orderId: string, message: string): Promise<void> {
  const { error } = await db().from("shop_order_events").insert({ order_id: orderId, message: message.slice(0, 500) });
  if (error) console.error("[shop] event log:", error.message);
}

export async function getOrder(by: { id: string } | { token: string }): Promise<ShopOrderWithItems | null> {
  const [column, value] = "id" in by ? ["id", by.id] : ["token", by.token];
  const { data, error } = await db().from("shop_orders").select("*, items:shop_order_items(*)").eq(column, value).maybeSingle();
  if (error) throw new Error(`shop order: ${error.message}`);
  return data as ShopOrderWithItems | null;
}

async function update(id: string, patch: Partial<ShopOrder>): Promise<void> {
  const { error } = await db()
    .from("shop_orders")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(`shop order update: ${error.message}`);
}

const idOf = (v: string | { id: string } | null | undefined) => (typeof v === "string" ? v : v?.id ?? null);

/** What Stripe really kept, in USD cents. null if it is not ready yet. */
async function readStripeFee(paymentIntentId: string): Promise<number | null> {
  try {
    const intent = await getStripe().paymentIntents.retrieve(paymentIntentId, {
      expand: ["latest_charge.balance_transaction"],
    });
    const charge = intent.latest_charge;
    const txn = charge && typeof charge !== "string" ? charge.balance_transaction : null;
    return txn && typeof txn !== "string" && txn.currency === "usd" ? txn.fee : null;
  } catch (err) {
    console.error("[shop] fee lookup:", err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * Turns a paid Stripe session into an order to print. Safe to call many times: only the
 * first call moves the order out of "pending".
 */
export async function markPaid(session: Stripe.Checkout.Session): Promise<void> {
  const orderId = session.metadata?.order_id;
  if (!orderId || session.payment_status !== "paid") return;
  const order = await getOrder({ id: orderId });
  if (!order) throw new Error("shop order missing for a paid session");
  if (order.stripe_session_id && order.stripe_session_id !== session.id) {
    throw new Error("shop order belongs to another session");
  }

  const tax = session.total_details?.amount_tax ?? 0;
  const intent = idOf(session.payment_intent);
  const matches =
    session.currency?.toUpperCase() === order.currency &&
    session.amount_total === order.subtotal_cents + order.shipping_cents + tax;
  const now = new Date().toISOString();
  const { data, error } = await db()
    .from("shop_orders")
    .update({
      status: "paid",
      payment_status: "paid",
      stripe_session_id: session.id,
      stripe_payment_intent_id: intent,
      tax_cents: tax,
      total_cents: session.amount_total ?? order.total_cents,
      attention: matches ? null : "The amount paid does not match the order. Not sent to print.",
      paid_at: now,
      updated_at: now,
    })
    .eq("id", orderId)
    .in("payment_status", ["pending", "expired"])
    .select("id");
  if (error) throw new Error(`shop mark paid: ${error.message}`);
  if (data?.length) await logEvent(orderId, matches ? "Payment received" : "Payment received, amount mismatch");
  await processOrder(orderId);
}

/** Everything a paid order still needs. Never throws: whatever fails is retried by the hourly job. */
export async function processOrder(orderId: string): Promise<void> {
  try {
    const order = await getOrder({ id: orderId });
    if (!order) return;
    if (order.stripe_payment_intent_id && order.stripe_fee_cents === null) {
      const fee = await readStripeFee(order.stripe_payment_intent_id);
      if (fee !== null) await update(orderId, { stripe_fee_cents: fee });
    }
    await submitOrder(orderId);
    await sendPendingEmails(orderId);
  } catch (err) {
    console.error("[shop] process order:", err instanceof Error ? err.message : err);
  }
}

/** Not being worked on. A date rather than null, because PostgREST rejects an "or" filter on an update. */
const UNCLAIMED = "1970-01-01T00:00:00Z";

/** Sends a paid order to the printer exactly once, even if two servers try at the same time. */
export async function submitOrder(orderId: string, opts: { force?: boolean } = {}): Promise<void> {
  const now = new Date();
  let claim = db()
    .from("shop_orders")
    .update({ claimed_until: new Date(now.getTime() + CLAIM_MS).toISOString() })
    .eq("id", orderId)
    .eq("status", "paid")
    .in("payment_status", ["paid", "partially_refunded"])
    .lt("claimed_until", now.toISOString());
  if (!opts.force) claim = claim.lt("attempts", MAX_ATTEMPTS).is("attention", null);
  const { data: claimed, error } = await claim.select("id");
  if (error) throw new Error(`shop claim: ${error.message}`);
  if (!claimed?.length) return;

  const order = await getOrder({ id: orderId });
  if (!order) return;
  try {
    // Ask first: an earlier try may have created it before the connection dropped.
    let remote = await findOrder(orderId);
    if (!remote) {
      remote = await createDraftOrder({
        orderId,
        address: order.address,
        email: order.email,
        items: order.items.map((i) => ({
          variantId: i.printful_variant_id,
          quantity: i.quantity,
          name: i.name,
          retailPrice: (toUsd(i.unit_price_cents, order.usd_rate) / 100).toFixed(2),
          files: i.print_files,
          options: i.print_options,
        })),
      });
      await logEvent(orderId, "Draft created at Printful");
    }
    await update(orderId, { printful_order_id: remote.id });

    if (remote.status === "draft" || remote.status === "failed") {
      const income = toUsd(order.total_cents - order.tax_cents - order.refunded_cents, order.usd_rate);
      if (!opts.force && remote.costs && remote.costs.total > income) {
        await update(orderId, {
          claimed_until: UNCLAIMED,
          attention: "Printing and shipping cost more than the customer paid. Not sent to print.",
        });
        await logEvent(orderId, "Stopped: would lose money");
        return;
      }
      remote = await confirmOrder(remote.id);
      await logEvent(orderId, "Sent to print");
    }
    await update(orderId, { claimed_until: UNCLAIMED, attention: null });
    await applyRemote(orderId, remote);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    const attempts = order.attempts + 1;
    const giveUp = attempts >= MAX_ATTEMPTS || (err instanceof PrintfulError && !err.temporary && ![401, 403].includes(err.status));
    await update(orderId, {
      claimed_until: UNCLAIMED,
      attempts,
      attention: giveUp ? `Printful did not accept this order: ${message}` : null,
    });
    await logEvent(orderId, `Sending to print failed (try ${attempts}): ${message}`);
  }
}

const STATUS_FROM_PRINTFUL: Record<string, OrderStatus> = {
  pending: "in_production",
  inprocess: "in_production",
  onhold: "on_hold",
  inreview: "in_production",
  partial: "partially_shipped",
  fulfilled: "shipped",
  canceled: "canceled",
  failed: "failed",
};

export function localStatus(printfulStatus: string): OrderStatus | null {
  return STATUS_FROM_PRINTFUL[printfulStatus] ?? null;
}

/** Copies the printer's view of an order into ours. */
export async function applyRemote(orderId: string, remote: PrintfulOrder): Promise<void> {
  const order = await getOrder({ id: orderId });
  if (!order || order.payment_status === "pending" || order.payment_status === "expired") return;
  const status = localStatus(remote.status);
  const patch: Partial<ShopOrder> = {
    printful_order_id: remote.id,
    printful_status: remote.status,
    shipments: remote.shipments,
  };
  if (remote.costs) {
    Object.assign(patch, {
      cost_items_cents: remote.costs.items,
      cost_shipping_cents: remote.costs.shipping,
      cost_tax_cents: remote.costs.tax,
      cost_other_cents: remote.costs.other,
      costs_final: remote.status !== "draft",
    });
  }
  // A canceled order stays canceled here even while Printful is catching up.
  if (status && order.status !== "canceled") {
    patch.status = status;
    if (status !== order.status) {
      if (status === "failed") patch.attention = "Printful could not make this order. Fix it there and press Update from Printful, or refund the customer.";
      else if (status === "on_hold") patch.attention = "On hold at Printful. Open the order there to see what it needs.";
      else if (status === "canceled" && order.payment_status === "paid") patch.attention = "Canceled at Printful. The customer has not been refunded.";
      else patch.attention = null;
      await logEvent(orderId, `Printful status: ${remote.status}`);
    }
  }
  if (order.status === "canceled" || patch.status === "canceled") {
    Object.assign(patch, { cost_items_cents: 0, cost_shipping_cents: 0, cost_tax_cents: 0, cost_other_cents: 0 });
  }
  await update(orderId, patch);
}

/** Re-reads one order from Printful. */
export async function syncOrder(orderId: string): Promise<void> {
  const remote = await findOrder(orderId);
  if (!remote) return;
  const order = await getOrder({ id: orderId });
  // Released from hold (for example after a design check): it goes back to draft and needs a new yes.
  if (order && remote.status === "draft" && order.status === "on_hold") {
    await applyRemote(orderId, await confirmOrder(remote.id));
  } else {
    await applyRemote(orderId, remote);
  }
  await sendPendingEmails(orderId);
}

async function sendPendingEmails(orderId: string): Promise<void> {
  const order = await getOrder({ id: orderId });
  if (!order || !["paid", "partially_refunded"].includes(order.payment_status)) return;
  if (!order.confirmation_sent_at && (await sendOrderConfirmation(order))) {
    await update(orderId, { confirmation_sent_at: new Date().toISOString() });
    await logEvent(orderId, "Confirmation email sent");
  }
  const tracked = order.shipments.filter((s) => s.tracking_url || s.tracking_number);
  if (tracked.length > order.shipped_sent_count && (await sendShippedEmail(order))) {
    await update(orderId, { shipped_sent_count: tracked.length });
    await logEvent(orderId, "Tracking email sent");
  }
}

export async function markExpired(session: Stripe.Checkout.Session): Promise<void> {
  const orderId = session.metadata?.order_id;
  if (!orderId) return;
  const { error } = await db()
    .from("shop_orders")
    .update({ status: "expired", payment_status: "expired", updated_at: new Date().toISOString() })
    .eq("id", orderId)
    .eq("payment_status", "pending");
  if (error) throw new Error(`shop expire: ${error.message}`);
}

/** Works for refunds made here or straight in Stripe. */
export async function applyRefund(charge: Stripe.Charge): Promise<void> {
  const orderId = charge.metadata?.order_id;
  if (!orderId) return;
  const order = await getOrder({ id: orderId });
  if (!order) return;
  const full = charge.amount_refunded >= charge.amount;
  const patch: Partial<ShopOrder> = {
    refunded_cents: charge.amount_refunded,
    payment_status: full ? "refunded" : "partially_refunded",
  };
  if (full && order.status === "paid") Object.assign(patch, { status: "canceled", attention: null });
  if (full && order.status === "canceled") patch.attention = null;
  await update(orderId, patch);
  if (order.refunded_cents !== charge.amount_refunded) await logEvent(orderId, full ? "Refunded in full" : "Partly refunded");
}

/** Stops printing if it has not started. Returns a plain reason when it is too late. */
export async function cancelOrder(orderId: string): Promise<string | null> {
  const { data, error } = await db()
    .from("shop_orders")
    .update({ claimed_until: new Date(Date.now() + CLAIM_MS).toISOString() })
    .eq("id", orderId)
    .lt("claimed_until", new Date().toISOString())
    .select("id");
  if (error) return error.message;
  if (!data?.length) return "This order is being sent to print right now. Try again in two minutes.";
  try {
    const remote = await findOrder(orderId);
    if (remote && remote.status !== "canceled") {
      if (!["draft", "pending", "failed", "onhold"].includes(remote.status)) {
        await update(orderId, { claimed_until: UNCLAIMED });
        await applyRemote(orderId, remote);
        return "Printing has started, so it can no longer be canceled. You can still refund the customer.";
      }
      await cancelAtPrintful(remote.id);
    }
    await update(orderId, {
      status: "canceled",
      claimed_until: UNCLAIMED,
      attention: null,
      cost_items_cents: 0,
      cost_shipping_cents: 0,
      cost_tax_cents: 0,
      cost_other_cents: 0,
    });
    await logEvent(orderId, "Canceled before printing");
    return null;
  } catch (err) {
    await update(orderId, { claimed_until: UNCLAIMED });
    return err instanceof Error ? err.message : "Could not cancel";
  }
}

/** Full refund of whatever is left. Stripe tells us back through the webhook too. */
export async function refundOrder(orderId: string): Promise<string | null> {
  const order = await getOrder({ id: orderId });
  if (!order?.stripe_payment_intent_id) return "This order has no payment to refund.";
  if (order.payment_status === "refunded") return "Already refunded.";
  try {
    const stripe = getStripe();
    await stripe.refunds.create(
      { payment_intent: order.stripe_payment_intent_id, metadata: { app: "reelwalia", flow: SHOP_FLOW, order_id: orderId } },
      { idempotencyKey: `shop-refund-${orderId}-${order.refunded_cents}` }
    );
    const intent = await stripe.paymentIntents.retrieve(order.stripe_payment_intent_id, { expand: ["latest_charge"] });
    if (intent.latest_charge && typeof intent.latest_charge !== "string") await applyRefund(intent.latest_charge);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : "Refund failed";
  }
}

/** If Stripe's message is late or lost, ask Stripe directly. */
export async function reconcilePending(order: ShopOrder): Promise<void> {
  if (order.payment_status !== "pending" || !order.stripe_session_id) return;
  const session = await getStripe().checkout.sessions.retrieve(order.stripe_session_id);
  if (session.payment_status === "paid") await markPaid(session);
  else if (session.status === "expired") await markExpired(session);
}

/** Hourly safety net: lost payment messages, failed sends, missed shipping updates, unsent emails. */
export async function sweepShop() {
  const counts = { reconciled: 0, submitted: 0, synced: 0, errors: 0 };
  const each = async (key: "reconciled" | "submitted" | "synced", rows: { id: string }[] | null, run: (id: string) => Promise<void>) => {
    for (const { id } of rows ?? []) {
      try {
        await run(id);
        counts[key] += 1;
      } catch (err) {
        counts.errors += 1;
        console.error(`[shop] sweep ${key}:`, err instanceof Error ? err.message : err);
      }
    }
  };
  const old = new Date(Date.now() - 10 * 60_000).toISOString();
  const select = () => db().from("shop_orders").select("id").order("updated_at").limit(40);

  const pending = await select().eq("payment_status", "pending").not("stripe_session_id", "is", null).lt("created_at", old);
  if (pending.error) throw new Error(pending.error.message);
  await each("reconciled", pending.data, async (id) => {
    const order = await getOrder({ id });
    if (order) await reconcilePending(order);
  });
  const paid = await select().eq("status", "paid").in("payment_status", ["paid", "partially_refunded"]).is("attention", null);
  await each("submitted", paid.data, processOrder);
  const open = await select().in("status", ["in_production", "on_hold", "partially_shipped", "failed"]);
  await each("synced", open.data, syncOrder);
  return counts;
}
