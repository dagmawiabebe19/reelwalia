import "server-only";

import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { parseAddress } from "@/lib/shop/address";
import { canSell, getShopAccess, type ShopAccess } from "@/lib/shop/config";
import { buildQuote, parseCart, QuoteError, type Quote } from "@/lib/shop/quote";

type Ready = { access: ShopAccess; quote: Quote; address: ReturnType<typeof parseAddress>["address"]; email: string; body: Record<string, unknown> };

/** Shared by "get a price" and "pay": both must see exactly the same checks. */
export async function readQuoteRequest(request: Request, bucket: string, limit: number): Promise<Ready | NextResponse> {
  const fail = (error: string, status: number, extra: object = {}) => NextResponse.json({ error, ...extra }, { status });
  const access = await getShopAccess();
  if (access.mode === "closed" || !canSell()) return fail("closed", 404);
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`shop:${bucket}:${ip}`, limit, 60_000).ok) return fail("busy", 429);

  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const { address, email, invalid } = parseAddress(body.address);
  if (invalid.length) return fail("fields", 400, { fields: invalid });
  try {
    return { access, quote: await buildQuote(parseCart(body.cart), address), address, email, body };
  } catch (err) {
    if (err instanceof QuoteError) return fail(err.code, err.code === "busy" ? 503 : 400);
    console.error("[shop] quote:", err instanceof Error ? err.message : err);
    return fail("busy", 500);
  }
}

/** The part of a quote the customer may see. */
export function publicQuote(q: Quote) {
  return {
    currency: q.country.currency,
    subtotal: q.subtotal,
    shipping: q.shipping,
    total: q.total,
    delivery: q.delivery,
    lines: q.lines.map((l) => ({ variantId: l.variant.id, unit: l.unitCents, quantity: l.quantity })),
  };
}
