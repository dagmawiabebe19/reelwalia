import { NextResponse } from "next/server";
import {
  dlocalGoCredentials,
  isMpesaConfigured,
  isMpesaEnabled,
} from "@/lib/payments/mpesa/config";
import { fulfillMpesaPayment } from "@/lib/payments/mpesa/fulfill";
import { verifyDlocalGoNotificationSignature } from "@/lib/payments/mpesa/signature";

/**
 * dLocal Go payment notifications.
 * Body is only a signal (`{ payment_id }`); always retrieve before granting.
 * Docs: https://docs.dlocalgo.com/integration-api/get-started/notifications
 *
 * Return exactly HTTP 200 on accepted notifications (docs retry rule).
 */
export async function POST(request: Request) {
  if (!isMpesaEnabled() || !isMpesaConfigured()) {
    return new NextResponse("disabled", { status: 503 });
  }

  const creds = dlocalGoCredentials();
  if (!creds) {
    return new NextResponse("misconfigured", { status: 503 });
  }

  const rawBody = await request.text();
  const authorization = request.headers.get("authorization");
  if (
    !verifyDlocalGoNotificationSignature({
      authorizationHeader: authorization,
      rawBody,
      apiKey: creds.apiKey,
      secretKey: creds.secretKey,
    })
  ) {
    console.warn("[mpesa] webhook signature rejected");
    return new NextResponse("invalid signature", { status: 401 });
  }

  let paymentId: string | undefined;
  try {
    const parsed = JSON.parse(rawBody) as { payment_id?: unknown };
    if (typeof parsed.payment_id === "string" && parsed.payment_id.trim()) {
      paymentId = parsed.payment_id.trim();
    }
  } catch {
    return new NextResponse("bad json", { status: 400 });
  }

  if (!paymentId) {
    // Ack non-payment notifications (e.g. refunds with a different shape) so retries stop.
    return new NextResponse("ok", { status: 200 });
  }

  try {
    await fulfillMpesaPayment({ providerPaymentId: paymentId });
  } catch (err) {
    console.error("[mpesa] webhook fulfill error", err);
    // Still 200 after signature verification so dLocal does not retry for 30 days
    // on our internal errors after we already accepted the signal; status poll recovers.
  }

  return new NextResponse("ok", { status: 200 });
}
