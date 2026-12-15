"use client";

import type { MpesaPlanKey } from "@/lib/payments/mpesa/plans";

export type StartMpesaResult =
  | { ok: true; url: string; paymentId: string }
  | {
      ok: false;
      message: string;
      authRequired?: boolean;
      providerUnavailable?: boolean;
      stripeActive?: boolean;
    };

export async function startMpesaCheckout(
  plan: MpesaPlanKey,
  episodeId: string | null,
  seriesId?: string | null
): Promise<StartMpesaResult> {
  try {
    const res = await fetch("/api/mpesa/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plan, episodeId, seriesId: seriesId ?? null }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      url?: string;
      paymentId?: string;
      error?: string;
      code?: string;
    };
    if (data.code === "provider_unavailable") {
      return { ok: false, message: data.error ?? "Unavailable", providerUnavailable: true };
    }
    if (data.code === "auth_required" || res.status === 401) {
      return { ok: false, message: data.error ?? "Sign in required", authRequired: true };
    }
    if (data.code === "stripe_active") {
      return { ok: false, message: data.error ?? "Stripe active", stripeActive: true };
    }
    if (!res.ok || !data.url || !data.paymentId) {
      return { ok: false, message: data.error ?? "Checkout failed" };
    }
    return { ok: true, url: data.url, paymentId: data.paymentId };
  } catch {
    return { ok: false, message: "Checkout failed" };
  }
}
