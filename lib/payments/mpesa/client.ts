import "server-only";

import {
  dlocalGoBaseUrl,
  dlocalGoCredentials,
} from "@/lib/payments/mpesa/config";

/**
 * dLocal Go Payments API client.
 * Auth: Bearer `<API_KEY>:<SECRET_KEY>`
 * Create: POST /v1/payments
 * Retrieve: GET /v1/payments/:payment_id
 * Docs: https://docs.dlocalgo.com/integration-api/api-reference/payments/create-a-payment
 *       https://docs.dlocalgo.com/integration-api/api-reference/payments/retrieve-a-payment
 */

export type DlocalGoPaymentStatus =
  | "PENDING"
  | "PAID"
  | "REJECTED"
  | "CANCELLED"
  | "EXPIRED";

export interface DlocalGoPayment {
  id: string;
  amount: number;
  currency: string;
  country?: string;
  status: DlocalGoPaymentStatus | string;
  status_detail?: string | null;
  order_id?: string;
  redirect_url?: string;
  success_url?: string;
  back_url?: string;
  notification_url?: string;
  description?: string;
  approved_date?: string;
  rejected_reason?: string;
  [key: string]: unknown;
}

export interface CreateDlocalGoPaymentInput {
  amount: number;
  currency: "KES";
  country: "KE";
  order_id: string;
  description: string;
  success_url: string;
  back_url: string;
  notification_url: string;
  payer?: {
    email?: string | null;
    name?: string | null;
    user_reference?: string;
  };
}

async function dlocalGoFetch(
  method: "GET" | "POST",
  path: string,
  body?: unknown
): Promise<{ ok: boolean; status: number; json: Record<string, unknown> }> {
  const creds = dlocalGoCredentials();
  if (!creds) {
    throw new Error("dLocal Go credentials are not configured");
  }
  const res = await fetch(`${dlocalGoBaseUrl()}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${creds.apiKey}:${creds.secretKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, json };
}

export async function createDlocalGoPayment(
  input: CreateDlocalGoPaymentInput
): Promise<DlocalGoPayment> {
  const payload: Record<string, unknown> = {
    amount: input.amount,
    currency: input.currency,
    country: input.country,
    order_id: input.order_id,
    description: input.description.slice(0, 100),
    success_url: input.success_url,
    back_url: input.back_url,
    notification_url: input.notification_url,
  };
  if (input.payer) {
    const payer: Record<string, string> = {};
    if (input.payer.email) payer.email = input.payer.email.slice(0, 100);
    if (input.payer.name) payer.name = input.payer.name.slice(0, 100);
    if (input.payer.user_reference) payer.user_reference = input.payer.user_reference;
    if (Object.keys(payer).length > 0) payload.payer = payer;
  }

  const { ok, status, json } = await dlocalGoFetch("POST", "/v1/payments", payload);
  if (!ok) {
    throw new Error(`dLocal Go create payment failed (${status}): ${JSON.stringify(json)}`);
  }
  if (typeof json.id !== "string" || typeof json.redirect_url !== "string") {
    throw new Error(`dLocal Go create payment missing id/redirect_url: ${JSON.stringify(json)}`);
  }
  return json as unknown as DlocalGoPayment;
}

export async function retrieveDlocalGoPayment(paymentId: string): Promise<DlocalGoPayment | null> {
  const { ok, status, json } = await dlocalGoFetch(
    "GET",
    `/v1/payments/${encodeURIComponent(paymentId)}`
  );
  if (status === 404) return null;
  if (!ok) {
    throw new Error(`dLocal Go retrieve payment failed (${status}): ${JSON.stringify(json)}`);
  }
  if (typeof json.id !== "string") {
    throw new Error(`dLocal Go retrieve payment missing id: ${JSON.stringify(json)}`);
  }
  return json as unknown as DlocalGoPayment;
}
