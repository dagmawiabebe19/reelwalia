import "server-only";

import {
  MPESA_PLAN_DAYS,
  type MpesaPlanKey,
  type MpesaPlanDisplay,
  mpesaPlanLabel,
} from "@/lib/payments/mpesa/plans";

/**
 * M-Pesa via dLocal Go — feature flag and credentials.
 * Docs: https://docs.dlocalgo.com/integration-api/get-started/environments-and-api-keys
 */

export function isMpesaEnabled(): boolean {
  const raw = process.env.MPESA_ENABLED?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

export function isMpesaConfigured(): boolean {
  if (!isMpesaEnabled()) return false;
  return Boolean(
    process.env.DLOCALGO_API_KEY?.trim() &&
      process.env.DLOCALGO_SECRET_KEY?.trim() &&
      process.env.MPESA_PRICE_7D_KES?.trim() &&
      process.env.MPESA_PRICE_30D_KES?.trim()
  );
}

/** Sandbox vs live base URL from docs.dlocalgo.com Environments and API keys. */
export function dlocalGoBaseUrl(): string {
  const env = process.env.DLOCALGO_ENV?.trim().toLowerCase();
  if (env === "live" || env === "production") return "https://api.dlocalgo.com";
  const override = process.env.DLOCALGO_BASE_URL?.trim();
  if (override) return override.replace(/\/$/, "");
  return "https://api-sbx.dlocalgo.com";
}

export function dlocalGoCredentials(): { apiKey: string; secretKey: string } | null {
  const apiKey = process.env.DLOCALGO_API_KEY?.trim();
  const secretKey = process.env.DLOCALGO_SECRET_KEY?.trim();
  if (!apiKey || !secretKey) return null;
  return { apiKey, secretKey };
}

export interface MpesaPlanPricing {
  planKey: MpesaPlanKey;
  amountKes: number;
  periodDays: number;
  currency: "KES";
  country: "KE";
}

/** Server-authoritative KES price — never trust the client. */
export function getMpesaPlanPricing(planKey: MpesaPlanKey): MpesaPlanPricing {
  const envKey = planKey === "7d" ? "MPESA_PRICE_7D_KES" : "MPESA_PRICE_30D_KES";
  const raw = process.env[envKey]?.trim() ?? "";
  const amountKes = Number.parseInt(raw, 10);
  if (!Number.isFinite(amountKes) || amountKes <= 0 || String(amountKes) !== raw) {
    throw new Error(`[mpesa] ${envKey} must be a positive whole number of KES`);
  }
  return {
    planKey,
    amountKes,
    periodDays: MPESA_PLAN_DAYS[planKey],
    currency: "KES",
    country: "KE",
  };
}

/** Safe catalog for UI when M-Pesa is configured; empty when disabled. */
export function listMpesaPlanDisplays(): MpesaPlanDisplay[] {
  if (!isMpesaConfigured()) return [];
  try {
    return (["7d", "30d"] as const).map((planKey) => {
      const pricing = getMpesaPlanPricing(planKey);
      return {
        planKey,
        amountKes: pricing.amountKes,
        periodDays: pricing.periodDays,
        label: mpesaPlanLabel(planKey),
      };
    });
  } catch {
    return [];
  }
}

export {
  type MpesaPlanKey,
  type MpesaPlanDisplay,
  isMpesaPlanKey,
  mpesaPlanLabel,
  formatKes,
  MPESA_PLAN_KEYS,
} from "@/lib/payments/mpesa/plans";
