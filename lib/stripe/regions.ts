/**
 * Regional pricing for the one ReelWalia Premium plan. Every region gets the
 * same access; only the amount differs.
 *
 * - "standard": United States and everywhere not listed below.
 * - "regional": Ethiopia and Kenya.
 *
 * What a visitor is SHOWN may use an IP hint. What they are CHARGED at the
 * regional rate depends only on the country of the bank that issued their card,
 * read from Stripe after the card is entered (lib/stripe/regional-checkout.ts).
 */
export type PriceRegion = "standard" | "regional";

export const REGIONAL_PRICE_COUNTRIES = ["ET", "KE"] as const;

export function priceRegionForCountry(country: string | null | undefined): PriceRegion {
  const code = country?.trim().toUpperCase();
  return code && (REGIONAL_PRICE_COUNTRIES as readonly string[]).includes(code)
    ? "regional"
    : "standard";
}

export function isPriceRegion(value: unknown): value is PriceRegion {
  return value === "standard" || value === "regional";
}
