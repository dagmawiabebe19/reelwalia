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

/** Single source of truth for which providers the paywall may offer. Booleans only. */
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

/** Preferred provider: M-Pesa for Kenya, Telebirr for Ethiopia, card elsewhere. */
export function resolvePaywallPayments(): {
  defaultPaymentProvider: PaymentProvider;
  paymentAvailability: PaymentAvailability;
  viewerCountry: string | null;
  mpesaPlans: MpesaPlanDisplay[];
  /** Show a secondary M-Pesa link when card is primary (non-Kenya). */
  showMpesaLink: boolean;
} {
  const country = viewerCountryCode();
  const paymentAvailability = getPaymentAvailability();
  const mpesaPlans = listMpesaPlanDisplays();

  let defaultPaymentProvider: PaymentProvider = "stripe";
  if (country === "KE" && paymentAvailability.mpesa) defaultPaymentProvider = "mpesa";
  else if (country === "ET" && paymentAvailability.chapa) defaultPaymentProvider = "chapa";

  return {
    defaultPaymentProvider,
    paymentAvailability,
    viewerCountry: country,
    mpesaPlans,
    showMpesaLink: country !== "KE" && paymentAvailability.mpesa,
  };
}
