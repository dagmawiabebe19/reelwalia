import type { PaymentAvailability, PaymentProvider } from "@/lib/payments/pricing";

export const PAYWALL_PROVIDER_ORDER: readonly PaymentProvider[] = ["mpesa", "chapa", "stripe"];

export const PROVIDER_UNAVAILABLE_NOTE: Record<PaymentProvider, string> = {
  stripe: "Card payments unavailable right now",
  chapa: "Telebirr unavailable right now",
  mpesa: "M-Pesa unavailable right now",
};

export const NO_PROVIDER_AVAILABLE_REASON =
  "Payments are unavailable right now. Please try again shortly.";

export interface ProviderTabState {
  id: PaymentProvider;
  disabled: boolean;
  /** Single inline note for a disabled tab; null when usable. */
  note: string | null;
}

export interface PaywallProviderState {
  /** Provider the CTA will use, or null when none is usable. */
  selected: PaymentProvider | null;
  tabs: ProviderTabState[];
  cta: { enabled: boolean; disabledReason: string | null };
}

function tabsFor(country: string | null | undefined): PaymentProvider[] {
  if (country === "KE") return ["mpesa", "stripe"];
  if (country === "ET") return ["chapa", "stripe"];
  // Default (tests + non-geo): card + Telebirr tabs; M-Pesa is a link for non-KE.
  return ["stripe", "chapa"];
}

function preferenceOrder(country: string | null | undefined): PaymentProvider[] {
  if (country === "KE") return ["mpesa", "stripe", "chapa"];
  if (country === "ET") return ["chapa", "stripe", "mpesa"];
  return ["stripe", "chapa", "mpesa"];
}

/** First usable provider, honouring the preference only when it is available. */
export function resolveInitialProvider(
  preferred: PaymentProvider,
  availability: PaymentAvailability,
  country?: string | null
): PaymentProvider | null {
  if (availability[preferred]) return preferred;
  return preferenceOrder(country).find((p) => availability[p]) ?? null;
}

/**
 * Never leave the viewer on a selected-but-unusable provider with a live CTA:
 * an unavailable selection falls back to a usable one, or the CTA is disabled.
 */
export function paywallProviderState(input: {
  availability: PaymentAvailability;
  selected: PaymentProvider | null;
  country?: string | null;
}): PaywallProviderState {
  const { availability, country } = input;
  const selected =
    input.selected && availability[input.selected]
      ? input.selected
      : resolveInitialProvider(input.selected ?? "stripe", availability, country);

  const visible = tabsFor(country);

  return {
    selected,
    tabs: visible.map((id) => ({
      id,
      disabled: !availability[id],
      note: availability[id] ? null : PROVIDER_UNAVAILABLE_NOTE[id],
    })),
    cta: selected
      ? { enabled: true, disabledReason: null }
      : { enabled: false, disabledReason: NO_PROVIDER_AVAILABLE_REASON },
  };
}
