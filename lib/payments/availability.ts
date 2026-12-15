import "server-only";

import { cookies, headers } from "next/headers";
import {
  COUNTRY_GEO_COOKIE,
  countryFromRequestHeaders,
  parseCountryGeoCookie,
} from "@/lib/country-geo";
import { isChapaConfigured } from "@/lib/payments/chapa/client";
import { isMpesaConfigured, listMpesaPlanDisplays } from "@/lib/payments/mpesa/config";
import type { MpesaPlanDisplay } from "@/lib/payments/mpesa/plans";
import { STRIPE_PLANS } from "@/lib/stripe/plans";
import type { PaymentAvailability, PaymentProvider } from "@/lib/payments/pricing";

/** Stripe can take payments: secret key plus a checkout Price ID for every plan. */
export function isStripeConfigured(): boolean {
  if (!process.env.STRIPE_SECRET_KEY?.trim()) return false;
  return STRIPE_PLANS.every((plan) => Boolean(process.env[plan.priceEnvKey]?.trim()));
}

/**
 * Provider availability. `mpesa` here means the dormant dLocal prepaid stack
 * (MPESA_ENABLED). Kenya GlobalPay UI does not use this flag.
 */
export function getPaymentAvailability(): PaymentAvailability {
  return {
    stripe: isStripeConfigured(),
    chapa: isChapaConfigured(),
    mpesa: isMpesaConfigured(),
  };
}

export function viewerCountryCode(): string | null {
  try {
    return (
      parseCountryGeoCookie(cookies().get(COUNTRY_GEO_COOKIE)?.value)?.country ??
      countryFromRequestHeaders(headers())
    );
  } catch {
    return null;
  }
}

/**
 * Paywall defaults. Kenya → M-Pesa GlobalPay (Stripe) first when card works.
 * Ethiopia → Telebirr. Everyone else → card, with an optional Kenya M-Pesa link.
 * GlobalPay link/tabs do not depend on MPESA_ENABLED.
 */
export function resolvePaywallPayments(): {
  defaultPaymentProvider: PaymentProvider;
  paymentAvailability: PaymentAvailability;
  viewerCountry: string | null;
  /** dLocal plan catalog — empty when MPESA_ENABLED is off. */
  mpesaPlans: MpesaPlanDisplay[];
  /** Non-Kenya, non-Ethiopia: small "In Kenya? Pay with M-Pesa" link. */
  showMpesaLink: boolean;
} {
  const country = viewerCountryCode();
  const paymentAvailability = getPaymentAvailability();
  const mpesaPlans = listMpesaPlanDisplays();

  let defaultPaymentProvider: PaymentProvider = "stripe";
  if (country === "KE" && paymentAvailability.stripe) defaultPaymentProvider = "mpesa";
  else if (country === "ET" && paymentAvailability.chapa) defaultPaymentProvider = "chapa";

  return {
    defaultPaymentProvider,
    paymentAvailability,
    viewerCountry: country,
    mpesaPlans,
    showMpesaLink: country !== "KE" && country !== "ET",
  };
}
