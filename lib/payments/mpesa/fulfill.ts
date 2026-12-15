import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { retrieveDlocalGoPayment } from "@/lib/payments/mpesa/client";
import { getMpesaPlanPricing, isMpesaEnabled, isMpesaPlanKey } from "@/lib/payments/mpesa/config";
import { recordMpesaRevenue } from "@/lib/analytics/mpesa-ledger";

export type MpesaFulfillStatus = "success" | "pending" | "failed" | "expired" | "not_found";

export interface MpesaFulfillResult {
  status: MpesaFulfillStatus;
  granted: boolean;
  userId: string | null;
  episodeId: string | null;
  paymentId: string | null;
}

type PaymentRow = {
  id: string;
  user_id: string;
  plan_key: string;
  amount_kes: number;
  provider_payment_id: string | null;
  status: string;
  episode_id: string | null;
  series_id: string | null;
  traffic_source: string | null;
  period_days: number;
};

const PAYMENT_COLUMNS =
  "id, user_id, plan_key, amount_kes, provider_payment_id, status, episode_id, series_id, traffic_source, period_days";

export async function loadMpesaPaymentById(id: string): Promise<PaymentRow | null> {
  if (!isMpesaEnabled()) return null;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("mpesa_payments")
    .select(PAYMENT_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[mpesa] payment lookup failed:", error.message);
    return null;
  }
  return (data as PaymentRow | null) ?? null;
}

export async function loadMpesaPaymentByProviderId(
  providerPaymentId: string
): Promise<PaymentRow | null> {
  if (!isMpesaEnabled()) return null;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("mpesa_payments")
    .select(PAYMENT_COLUMNS)
    .eq("provider_payment_id", providerPaymentId)
    .maybeSingle();
  if (error) {
    console.error("[mpesa] provider payment lookup failed:", error.message);
    return null;
  }
  return (data as PaymentRow | null) ?? null;
}

async function markTerminal(
  paymentId: string,
  status: "failed" | "expired",
  reason: string
) {
  const admin = createAdminClient();
  await admin
    .from("mpesa_payments")
    .update({ status, failure_reason: reason.slice(0, 500) })
    .eq("id", paymentId)
    .eq("status", "pending");
}

/**
 * Verify-then-grant. Shared by webhook and status polling.
 * Never trusts notification body alone — always retrieves from dLocal Go.
 */
export async function fulfillMpesaPayment(input: {
  paymentId?: string;
  providerPaymentId?: string;
}): Promise<MpesaFulfillResult> {
  if (!isMpesaEnabled()) {
    return { status: "not_found", granted: false, userId: null, episodeId: null, paymentId: null };
  }

  const payment =
    (input.paymentId ? await loadMpesaPaymentById(input.paymentId) : null) ??
    (input.providerPaymentId
      ? await loadMpesaPaymentByProviderId(input.providerPaymentId)
      : null);

  if (!payment) {
    return { status: "not_found", granted: false, userId: null, episodeId: null, paymentId: null };
  }

  const base = {
    userId: payment.user_id,
    episodeId: payment.episode_id,
    paymentId: payment.id,
  };

  if (payment.status === "paid") {
    return { status: "success", granted: false, ...base };
  }
  if (payment.status === "failed") {
    return { status: "failed", granted: false, ...base };
  }
  if (payment.status === "expired") {
    return { status: "expired", granted: false, ...base };
  }

  const providerId = payment.provider_payment_id ?? input.providerPaymentId;
  if (!providerId) {
    return { status: "pending", granted: false, ...base };
  }

  if (!isMpesaPlanKey(payment.plan_key)) {
    await markTerminal(payment.id, "failed", "unknown plan");
    return { status: "failed", granted: false, ...base };
  }

  let remote;
  try {
    remote = await retrieveDlocalGoPayment(providerId);
  } catch (err) {
    console.error("[mpesa] retrieve failed", err);
    return { status: "pending", granted: false, ...base };
  }
  if (!remote) {
    return { status: "pending", granted: false, ...base };
  }

  const status = String(remote.status ?? "").toUpperCase();
  if (status === "PENDING") {
    return { status: "pending", granted: false, ...base };
  }
  if (status === "EXPIRED") {
    await markTerminal(payment.id, "expired", `dlocal status: ${status}`);
    return { status: "expired", granted: false, ...base };
  }
  if (status === "REJECTED" || status === "CANCELLED") {
    await markTerminal(payment.id, "failed", `dlocal status: ${status}`);
    return { status: "failed", granted: false, ...base };
  }
  if (status !== "PAID") {
    return { status: "pending", granted: false, ...base };
  }

  // Confirm ID, amount, currency against our pending row (server prices).
  const expected = getMpesaPlanPricing(payment.plan_key);
  const remoteAmount = Number(remote.amount);
  const remoteCurrency = String(remote.currency ?? "").toUpperCase();
  const amountOk =
    Number.isFinite(remoteAmount) && Math.round(remoteAmount) === payment.amount_kes;
  const currencyOk = remoteCurrency === "KES";
  const idOk = remote.id === providerId;
  const orderOk = !remote.order_id || remote.order_id === payment.id;
  if (!amountOk || !currencyOk || !idOk || !orderOk) {
    console.error("[mpesa] verify mismatch — not granting", {
      paymentId: payment.id,
      expected: { amount: payment.amount_kes, currency: "KES", id: providerId },
      got: { amount: remote.amount, currency: remote.currency, id: remote.id, order_id: remote.order_id },
    });
    await markTerminal(payment.id, "failed", "verify mismatch");
    return { status: "failed", granted: false, ...base };
  }
  if (expected.amountKes !== payment.amount_kes) {
    console.warn("[mpesa] config price differs from checkout price", {
      paymentId: payment.id,
      checkout: payment.amount_kes,
      current: expected.amountKes,
    });
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("grant_mpesa_access_pass", {
    p_payment_id: payment.id,
    p_provider_payment_id: providerId,
  });
  if (error) {
    console.error("[mpesa] grant_mpesa_access_pass failed", { paymentId: payment.id, error: error.message });
    return { status: "pending", granted: false, ...base };
  }

  const row = Array.isArray(data) ? data[0] : data;
  const granted = Boolean((row as { granted?: boolean } | null)?.granted);
  if (granted) {
    console.info("[mpesa] access pass granted", {
      paymentId: payment.id,
      userId: payment.user_id,
      endsAt: (row as { ends_at?: string } | null)?.ends_at,
    });
    await recordMpesaRevenue({
      userId: payment.user_id,
      paymentId: payment.id,
      amountKes: payment.amount_kes,
      planKey: payment.plan_key,
      episodeId: payment.episode_id,
      seriesId: payment.series_id,
      trafficSource: payment.traffic_source,
    });
  }
  return { status: "success", granted, ...base };
}
