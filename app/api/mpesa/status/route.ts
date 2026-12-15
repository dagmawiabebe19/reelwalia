import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isMpesaEnabled } from "@/lib/payments/mpesa/config";
import { fulfillMpesaPayment, loadMpesaPaymentById } from "@/lib/payments/mpesa/fulfill";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Owner-only payment status. If still pending, re-checks dLocal Go so a missed
 * webhook does not lose the sale. Never grants from the redirect alone.
 */
export async function GET(request: Request) {
  if (!isMpesaEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const url = new URL(request.url);
  const paymentId = url.searchParams.get("payment_id")?.trim() ?? "";
  if (!UUID_RE.test(paymentId)) {
    return NextResponse.json({ error: "Invalid payment_id" }, { status: 400 });
  }

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required", code: "auth_required" }, { status: 401 });
  }

  const payment = await loadMpesaPaymentById(paymentId);
  if (!payment || payment.user_id !== user.id) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const result = await fulfillMpesaPayment({ paymentId });
  const latest = (await loadMpesaPaymentById(paymentId)) ?? payment;

  const redirectTo = latest.episode_id
    ? `/watch/${latest.episode_id}?subscribed=true`
    : "/account?subscribed=true";

  return NextResponse.json({
    status: result.status,
    granted: result.granted,
    paymentId: latest.id,
    redirectTo,
  });
}
