import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { hasActiveStripeSubscription } from "@/lib/payments/access";
import {
  createDlocalGoPayment,
} from "@/lib/payments/mpesa/client";
import {
  getMpesaPlanPricing,
  isMpesaConfigured,
  isMpesaPlanKey,
  mpesaPlanLabel,
} from "@/lib/payments/mpesa/config";
import { checkRateLimit } from "@/lib/rate-limit";
import { resolveBaseUrl } from "@/lib/site-url";
import { cookies, headers, type UnsafeUnwrappedCookies, type UnsafeUnwrappedHeaders } from "next/headers";
import {
  COUNTRY_GEO_COOKIE,
  countryFromRequestHeaders,
  parseCountryGeoCookie,
} from "@/lib/country-geo";
import { resolveTrafficSource } from "@/lib/traffic-source-server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function viewerCountry(): string | null {
  try {
    return (parseCountryGeoCookie((cookies() as unknown as UnsafeUnwrappedCookies).get(COUNTRY_GEO_COOKIE)?.value)?.country ?? countryFromRequestHeaders((headers() as unknown as UnsafeUnwrappedHeaders)));
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  if (!isMpesaConfigured()) {
    return NextResponse.json(
      { error: "M-Pesa payments are not available right now.", code: "provider_unavailable" },
      { status: 503 }
    );
  }

  let body: { plan?: unknown; episodeId?: unknown; seriesId?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  if (!isMpesaPlanKey(body.plan)) {
    return NextResponse.json({ error: "Invalid plan" }, { status: 400 });
  }
  const planKey = body.plan;
  const episodeId =
    typeof body.episodeId === "string" && UUID_RE.test(body.episodeId) ? body.episodeId : null;
  const seriesId =
    typeof body.seriesId === "string" && UUID_RE.test(body.seriesId) ? body.seriesId : null;

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { error: "Sign in to pay with M-Pesa.", code: "auth_required" },
      { status: 401 }
    );
  }

  const rate = checkRateLimit(`mpesa-checkout:${user.id}`, 8, 60 * 60 * 1000);
  if (!rate.ok) {
    return NextResponse.json(
      { error: "Too many checkout attempts. Try again later.", code: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  if (await hasActiveStripeSubscription(user.id)) {
    return NextResponse.json(
      {
        error: "You already have an active card subscription. Manage it from your account.",
        code: "stripe_active",
      },
      { status: 409 }
    );
  }

  let pricing;
  try {
    pricing = getMpesaPlanPricing(planKey);
  } catch (err) {
    console.error("[mpesa] pricing misconfigured", err);
    return NextResponse.json(
      { error: "M-Pesa payments are not available right now.", code: "provider_unavailable" },
      { status: 503 }
    );
  }

  const admin = createAdminClient();
  const traffic = await resolveTrafficSource({ userId: user.id }).catch(() => null);
  const country = viewerCountry() ?? "KE";

  const { data: pending, error: insertError } = await admin
    .from("mpesa_payments")
    .insert({
      user_id: user.id,
      plan_key: planKey,
      amount_kes: pricing.amountKes,
      status: "pending",
      episode_id: episodeId,
      series_id: seriesId,
      traffic_source: traffic?.source ?? null,
      country,
      period_days: pricing.periodDays,
    })
    .select("id")
    .maybeSingle();

  if (insertError || !pending?.id) {
    console.error("[mpesa] pending payment insert failed:", insertError?.message);
    return NextResponse.json({ error: "Could not start payment. Please try again." }, { status: 500 });
  }

  const paymentId = pending.id as string;
  const baseUrl = resolveBaseUrl(request);
  const successUrl = `${baseUrl}/payments/mpesa/return?payment_id=${encodeURIComponent(paymentId)}`;
  const backUrl = `${baseUrl}/payments/mpesa/return?payment_id=${encodeURIComponent(paymentId)}&cancelled=1`;
  const notificationUrl = `${baseUrl}/api/mpesa/webhook`;

  const { data: profile } = await admin
    .from("profiles")
    .select("display_name")
    .eq("id", user.id)
    .maybeSingle();

  try {
    const remote = await createDlocalGoPayment({
      amount: pricing.amountKes,
      currency: "KES",
      country: "KE",
      order_id: paymentId,
      description: `ReelWalia ${mpesaPlanLabel(planKey)}`.slice(0, 100),
      success_url: successUrl,
      back_url: backUrl,
      notification_url: notificationUrl,
      payer: {
        email: user.email ?? null,
        name: (profile?.display_name as string | undefined) ?? null,
        user_reference: user.id,
      },
    });

    const { error: updateError } = await admin
      .from("mpesa_payments")
      .update({ provider_payment_id: remote.id })
      .eq("id", paymentId)
      .eq("status", "pending");
    if (updateError) {
      console.error("[mpesa] failed to store provider_payment_id:", updateError.message);
    }

    return NextResponse.json({
      url: remote.redirect_url,
      paymentId,
      providerPaymentId: remote.id,
    });
  } catch (err) {
    console.error("[mpesa] create payment failed:", err);
    await admin
      .from("mpesa_payments")
      .update({ status: "failed", failure_reason: "initialize failed" })
      .eq("id", paymentId)
      .eq("status", "pending");
    return NextResponse.json({ error: "Could not start payment. Please try again." }, { status: 502 });
  }
}
