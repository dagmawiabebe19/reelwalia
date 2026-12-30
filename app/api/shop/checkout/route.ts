import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { INTERNAL_BROWSER_COOKIE, isTestTraffic } from "@/lib/analytics/test-traffic";
import { stripeLocale } from "@/lib/i18n/config";
import { getT } from "@/lib/i18n/server";
import { SHOP_FLOW } from "@/lib/shop/orders";
import { publicQuote, readQuoteRequest } from "@/lib/shop/request";
import { getSiteUrlFromEnv, resolveBaseUrl } from "@/lib/site-url";
import { getStripe } from "@/lib/stripe/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 45;

const CLOTHING_TAX_CODE = "txcd_30011000";

export async function POST(request: Request) {
  const ready = await readQuoteRequest(request, "checkout", 6);
  if (ready instanceof NextResponse) return ready;
  const { quote, address, email, access, body } = ready;

  // The price moved since the customer saw it: show the new one instead of charging it.
  if (body.expectedTotal !== quote.total || body.expectedCurrency !== quote.country.currency) {
    return NextResponse.json({ error: "changed", quote: publicQuote(quote) }, { status: 409 });
  }

  const tr = getT();
  const db = createAdminClient();
  const token = randomBytes(24).toString("hex");
  let orderId: string | null = null;
  try {
    const { data: order, error } = await db
      .from("shop_orders")
      .insert({
        token,
        user_id: access.userId,
        // Real money, so only our own accounts, browsers and preview builds count as tests.
        is_test: isTestTraffic({
          userId: access.userId,
          userAgent: "customer",
          internalCookie: (await cookies()).get(INTERNAL_BROWSER_COOKIE)?.value,
        }),
        locale: tr.locale,
        email,
        address,
        country_code: address.country,
        currency: quote.country.currency,
        usd_rate: quote.country.usd_rate,
        subtotal_cents: quote.subtotal,
        shipping_cents: quote.shipping,
        total_cents: quote.total,
        cost_items_cents: quote.costs.items,
        cost_shipping_cents: quote.costs.shipping,
        cost_tax_cents: quote.costs.tax,
        cost_other_cents: quote.costs.other,
      })
      .select("id, number")
      .single();
    if (error || !order) throw new Error(error?.message ?? "order not saved");
    orderId = order.id as string;

    const { error: itemError } = await db.from("shop_order_items").insert(
      quote.lines.map((l) => ({
        order_id: orderId,
        product_id: l.product.id,
        printful_variant_id: l.variant.printful_variant_id,
        name: l.product.name,
        size: l.variant.size,
        image: l.product.images[0] ?? null,
        print_files: l.product.print_files,
        print_options: l.product.print_options,
        quantity: l.quantity,
        unit_price_cents: l.unitCents,
        unit_cost_cents: l.variant.cost_cents,
      }))
    );
    if (itemError) throw new Error(itemError.message);

    const stripe = getStripe();
    const base = resolveBaseUrl(request);
    const currency = quote.country.currency.toLowerCase();
    const metadata = { app: "reelwalia", flow: SHOP_FLOW, order_id: orderId };
    const shipTo: Stripe.Checkout.SessionCreateParams.PaymentIntentData.Shipping = {
      name: address.name,
      ...(address.phone ? { phone: address.phone } : {}),
      address: {
        line1: address.address1,
        ...(address.address2 ? { line2: address.address2 } : {}),
        city: address.city,
        ...(address.state ? { state: address.state } : {}),
        ...(address.zip ? { postal_code: address.zip } : {}),
        country: address.country,
      },
    };
    // Off until the owner is registered to collect sales tax and Stripe Tax is set up.
    const collectTax = process.env.SHOP_STRIPE_TAX === "1";
    const customer = collectTax
      ? (await stripe.customers.create({ email, name: address.name, address: shipTo.address, shipping: shipTo, metadata })).id
      : null;

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      locale: stripeLocale(tr.locale),
      ...(customer ? { customer, automatic_tax: { enabled: true } } : { customer_email: email }),
      line_items: quote.lines.map((l) => ({
        quantity: l.quantity,
        price_data: {
          currency,
          unit_amount: l.unitCents,
          ...(collectTax ? { tax_behavior: "exclusive" as const } : {}),
          product_data: {
            name: `${tr.maybe(l.product.name)} (${tr.maybe(l.variant.size)})`,
            ...(l.product.images[0]
              ? { images: [l.product.images[0].startsWith("/") ? `${getSiteUrlFromEnv()}${l.product.images[0]}` : l.product.images[0]] }
              : {}),
            ...(collectTax ? { tax_code: CLOTHING_TAX_CODE } : {}),
          },
        },
      })),
      shipping_options: [
        {
          shipping_rate_data: {
            type: "fixed_amount",
            display_name: tr("Shipping"),
            fixed_amount: { amount: quote.shipping, currency },
            ...(collectTax ? { tax_behavior: "exclusive" as const } : {}),
          },
        },
      ],
      payment_intent_data: {
        metadata,
        shipping: shipTo,
        receipt_email: email,
        description: `ReelWalia order RW${order.number}. Track it: ${getSiteUrlFromEnv()}/shop/orders/${token}`,
      },
      metadata,
      expires_at: Math.floor(Date.now() / 1000) + 35 * 60,
      success_url: `${base}/shop/orders/${token}?paid=1`,
      cancel_url: `${base}/shop/cart`,
    });

    const { error: linkError } = await db.from("shop_orders").update({ stripe_session_id: session.id }).eq("id", orderId);
    if (linkError || !session.url) throw new Error(linkError?.message ?? "no checkout page");
    return NextResponse.json({ url: session.url });
  } catch (err) {
    console.error("[shop] checkout:", err instanceof Error ? err.message : err);
    if (orderId) await db.from("shop_orders").update({ status: "expired", payment_status: "expired" }).eq("id", orderId);
    return NextResponse.json({ error: "busy" }, { status: 500 });
  }
}
