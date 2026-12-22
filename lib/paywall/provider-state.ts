import type { PaymentAvailability, PaymentProvider } from "@/lib/payments/pricing";

/**
 * A paywall choice. "telebirr" is the telebirr virtual Mastercard paying through Stripe
 * checkout; "chapa" is the one-time ETB Chapa checkout.
 */
export type PaywallOption = PaymentProvider | "telebirr";

export const PAYWALL_PROVIDER_ORDER: readonly PaywallOption[] = ["mpesa", "telebirr", "chapa", "stripe"];

export const PROVIDER_UNAVAILABLE_NOTE: Record<PaywallOption, string> = {
  stripe: "Card payments unavailable right now",
  chapa: "Telebirr unavailable right now",
  mpesa: "M-Pesa unavailable right now",
  telebirr: "Telebirr unavailable right now",
};

export const NO_PROVIDER_AVAILABLE_REASON =
  "Payments are unavailable right now. Please try again shortly.";

export interface ProviderTabState {
  id: PaywallOption;
  disabled: boolean;
  /** Single inline note for a disabled tab; null when usable. */
  note: string | null;
}

export interface PaywallProviderState {
  /** Option the CTA will use, or null when none is usable. */
  selected: PaywallOption | null;
  tabs: ProviderTabState[];
  cta: { enabled: boolean; disabledReason: string | null };
}

/** The Stripe-backed wallet guides (GlobalPay, telebirr Mastercard) check out with Stripe. */
export function checkoutProviderFor(option: PaywallOption | null): PaymentProvider | null {
  return option === "telebirr" || option === "mpesa" ? "stripe" : option;
}

/**
 * Kenya "mpesa" is GlobalPay → Stripe (not dLocal) and "telebirr" is the telebirr virtual
 * Mastercard → Stripe; both are usable whenever Stripe is. Chapa and card use their real flags.
 */
export function isProviderUsable(id: PaywallOption, availability: PaymentAvailability): boolean {
  if (id === "mpesa" || id === "telebirr") return availability.stripe;
  return availability[id];
}

function tabsFor(country: string | null | undefined): PaywallOption[] {
  if (country === "KE") return ["mpesa", "stripe"];
  if (country === "ET") return ["telebirr", "stripe", "chapa", "mpesa"];
  return ["stripe", "chapa", "telebirr", "mpesa"];
}

function preferenceOrder(country: string | null | undefined): PaywallOption[] {
  if (country === "KE") return ["mpesa", "stripe", "chapa"];
  if (country === "ET") return ["telebirr", "stripe", "chapa", "mpesa"];
  return ["stripe", "chapa", "telebirr", "mpesa"];
}

/**
 * First usable option, honouring the preference only when it is available.
 * Ethiopia always opens on the telebirr card path when Stripe works.
 */
export function resolveInitialProvider(
  preferred: PaywallOption,
  availability: PaymentAvailability,
  country?: string | null
): PaywallOption | null {
  if (country === "ET" && isProviderUsable("telebirr", availability)) return "telebirr";
  if (isProviderUsable(preferred, availability)) return preferred;
  return preferenceOrder(country).find((p) => isProviderUsable(p, availability)) ?? null;
}

/**
 * Never leave the viewer on a selected-but-unusable provider with a live CTA:
 * an unavailable selection falls back to a usable one, or the CTA is disabled.
 * Telebirr is never shown as "unavailable": when Chapa is down its tab is hidden and the
 * telebirr virtual Mastercard path covers it; when Stripe is down too, the telebirr card tab hides.
 */
export function paywallProviderState(input: {
  availability: PaymentAvailability;
  selected: PaywallOption | null;
  country?: string | null;
}): PaywallProviderState {
  const { availability, country } = input;
  const selected =
    input.selected && isProviderUsable(input.selected, availability)
      ? input.selected
      : resolveInitialProvider(input.selected ?? "stripe", availability, country);

  const visible = tabsFor(country).filter(
    (id) => (id !== "chapa" && id !== "telebirr") || isProviderUsable(id, availability)
  );

  return {
    selected,
    tabs: visible.map((id) => {
      const usable = isProviderUsable(id, availability);
      return {
        id,
        disabled: !usable,
        note: usable ? null : PROVIDER_UNAVAILABLE_NOTE[id],
      };
    }),
    cta: selected
      ? { enabled: true, disabledReason: null }
      : { enabled: false, disabledReason: NO_PROVIDER_AVAILABLE_REASON },
  };
}
