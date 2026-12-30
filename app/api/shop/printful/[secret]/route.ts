import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { syncOrder } from "@/lib/shop/orders";
import { orderIdFromExternal } from "@/lib/shop/printful";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function allowed(given: string): boolean {
  const secret = process.env.PRINTFUL_WEBHOOK_SECRET?.trim();
  if (!secret || secret.length < 24) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Printful does not sign these messages, so nothing in them is believed. The message only
 * says which order changed; the order itself is read back from Printful's API.
 */
export async function POST(request: Request, { params }: { params: Promise<{ secret: string }> }) {
  if (!allowed((await params).secret)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = (await request.json().catch(() => null)) as { data?: { order?: { external_id?: string } } } | null;
  const orderId = orderIdFromExternal(body?.data?.order?.external_id);
  if (!orderId) return NextResponse.json({ ignored: true });
  try {
    await syncOrder(orderId);
    return NextResponse.json({ received: true });
  } catch (err) {
    console.error("[shop] printful webhook:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Try again" }, { status: 500 });
  }
}
