import type { ShopCountry, ShopOrder, ShopProduct, ShopVariant } from "@/lib/shop/types";

/** All supported currencies use two decimals at Stripe. */
export const SHOP_CURRENCIES = ["USD", "MXN", "KES", "ETB", "EUR", "GBP", "CAD"] as const;

export const MAX_PER_LINE = 10;

type Rate = Pick<ShopCountry, "code" | "currency" | "usd_rate">;

export const USD_RATE: Rate = { code: "US", currency: "USD", usd_rate: 1 };

export function fromUsd(usdCents: number, country: Pick<Rate, "usd_rate">): number {
  return Math.round(usdCents * Number(country.usd_rate));
}

export function toUsd(cents: number, usdRate: number): number {
  return Math.round(cents / Number(usdRate));
}

/** Regional price if one is set, otherwise the US dollar price at the admin's rate. */
export function unitPriceCents(
  product: Pick<ShopProduct, "base_price_cents" | "prices">,
  variant: Pick<ShopVariant, "extra_price_cents">,
  country: Rate
): number {
  const regional = product.prices.find((p) => p.country_code === country.code)?.price_cents;
  return (regional ?? fromUsd(product.base_price_cents, country)) + fromUsd(variant.extra_price_cents, country);
}

/**
 * Stripe's published US rates: 2.9% + 30 cents, +1.5% for a card from abroad,
 * +1% when the charge is not in dollars. An estimate until Stripe reports the real fee.
 */
export function estimateStripeFeeCents(totalUsdCents: number, countryCode: string, currency: string): number {
  const rate = 0.029 + (countryCode === "US" ? 0 : 0.015) + (currency === "USD" ? 0 : 0.01);
  return Math.round(totalUsdCents * rate) + 30;
}

/** Everything in USD cents. Sales tax we collect is owed to the state, so it is not income. */
export function orderProfit(order: Pick<
  ShopOrder,
  | "total_cents" | "tax_cents" | "refunded_cents" | "usd_rate" | "country_code" | "currency"
  | "cost_items_cents" | "cost_shipping_cents" | "cost_tax_cents" | "cost_other_cents" | "stripe_fee_cents"
>) {
  const gross = toUsd(order.total_cents, order.usd_rate);
  const revenue = toUsd(order.total_cents - order.tax_cents - order.refunded_cents, order.usd_rate);
  const costs = order.cost_items_cents + order.cost_shipping_cents + order.cost_tax_cents + order.cost_other_cents;
  const fee = order.stripe_fee_cents ?? estimateStripeFeeCents(gross, order.country_code, order.currency);
  return { revenue, costs, fee, profit: revenue - costs - fee };
}

/** One unit sold on its own, shipping charged at cost. USD cents. */
export function unitProfit(input: {
  priceUsd: number;
  itemCost: number;
  shipping: number;
  providerTax: number;
  other: number;
  countryCode: string;
  currency: string;
}) {
  const customerPays = input.priceUsd + input.shipping;
  const fee = estimateStripeFeeCents(customerPays, input.countryCode, input.currency);
  const profit = customerPays - input.itemCost - input.shipping - input.providerTax - input.other - fee;
  return { customerPays, fee, profit, margin: input.priceUsd > 0 ? profit / input.priceUsd : 0 };
}

export function formatMoney(cents: number, currency: string, localeTag = "en"): string {
  return new Intl.NumberFormat(localeTag, { style: "currency", currency }).format(cents / 100);
}

/** "12.34" from the provider or an admin form, as whole cents. */
export function parseCents(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value.trim()) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}
