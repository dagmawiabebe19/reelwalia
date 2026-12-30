import "server-only";

import { cookies, headers, type UnsafeUnwrappedCookies, type UnsafeUnwrappedHeaders } from "next/headers";
import {
  COUNTRY_GEO_COOKIE,
  countryFromRequestHeaders,
  parseCountryGeoCookie,
} from "@/lib/country-geo";
import { isChapaConfigured } from "@/lib/payments/chapa/client";
import { isMpesaConfigured, listMpesaPlanDisplays } from "@/lib/payments/mpesa/config";
import type { MpesaPlanDisplay } from "@/lib/payments/mpesa/plans";
import { OFFERED_PLANS } from "@/lib/stripe/plans";
import type { PaymentAvailability, PaymentProvider } from "@/lib/payments/pricing";

/** Stripe can take payments: secret key plus a checkout Price ID for every plan. */
export function isStripeConfigured(): boolean {
  if (!process.env.STRIPE_SECRET_KEY?.trim()) return false;
  return OFFERED_PLANS.every((plan) =>
    [plan.priceEnvKey, plan.regional?.priceEnvKey].every((key) => !key || Boolean(process.env[key]?.trim()))
  );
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
    return (parseCountryGeoCookie((cookies() as unknown as UnsafeUnwrappedCookies).get(COUNTRY_GEO_COOKIE)?.value)?.country ?? countryFromRequestHeaders((headers() as unknown as UnsafeUnwrappedHeaders)));
  } catch {
    return null;
  }
}

/** Where the visitor is right now (display only): a move or trip should not leave an old price up. */
export function currentCountryCode(): string | null {
  try {
    return countryFromRequestHeaders(headers() as unknown as UnsafeUnwrappedHeaders) ?? viewerCountryCode();
  } catch {
    return viewerCountryCode();
  }
}

/**
 * Paywall defaults. Kenya → M-Pesa GlobalPay (Stripe) first when card works.
 * Ethiopia → Telebirr. Everyone else → card. M-Pesa is a visible tab for every country.
 * GlobalPay tabs do not depend on MPESA_ENABLED.
 */
export function resolvePaywallPayments(): {
  defaultPaymentProvider: PaymentProvider;
  paymentAvailability: PaymentAvailability;
  viewerCountry: string | null;
  /** dLocal plan catalog — empty when MPESA_ENABLED is off. */
  mpesaPlans: MpesaPlanDisplay[];
} {
  const country = currentCountryCode();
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
  };
}
