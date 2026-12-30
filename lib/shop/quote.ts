import "server-only";

import { loadCountries, loadProducts, openCountries } from "@/lib/shop/catalog";
import { fromUsd, MAX_PER_LINE, unitPriceCents } from "@/lib/shop/pricing";
import { estimateCosts, PrintfulError, shippingRates, type PrintfulCosts, type PrintfulItem } from "@/lib/shop/printful";
import type { ShopAddress, ShopCountry, ShopProduct, ShopVariant } from "@/lib/shop/types";

export type QuoteErrorCode = "empty" | "unavailable" | "country" | "address" | "busy";

export class QuoteError extends Error {
  constructor(readonly code: QuoteErrorCode) {
    super(code);
  }
}

export type CartLine = { variantId: string; quantity: number };

export type QuoteLine = { product: ShopProduct; variant: ShopVariant; quantity: number; unitCents: number };

export type Quote = {
  country: ShopCountry;
  lines: QuoteLine[];
  subtotal: number;
  shipping: number;
  total: number;
  delivery: { min: number; max: number } | null;
  /** Never sent to the browser. */
  costs: PrintfulCosts;
};

export function parseCart(raw: unknown): CartLine[] {
  if (!Array.isArray(raw)) return [];
  const merged = new Map<string, number>();
  for (const line of raw.slice(0, 20)) {
    const id = typeof line?.variantId === "string" ? line.variantId : "";
    const qty = Math.floor(Number(line?.quantity));
    if (!/^[0-9a-f-]{36}$/.test(id) || !(qty >= 1)) continue;
    merged.set(id, Math.min(MAX_PER_LINE, (merged.get(id) ?? 0) + qty));
  }
  return Array.from(merged, ([variantId, quantity]) => ({ variantId, quantity }));
}

export function toPrintfulItems(lines: Pick<QuoteLine, "product" | "variant" | "quantity">[]): PrintfulItem[] {
  return lines.map(({ product, variant, quantity }) => ({
    variantId: variant.printful_variant_id,
    quantity,
    name: product.name,
    files: product.print_files,
    options: product.print_options,
  }));
}

/** Prices come from our database and costs from the provider. Nothing the browser says about money is used. */
export async function buildQuote(cart: CartLine[], address: ShopAddress): Promise<Quote> {
  if (!cart.length) throw new QuoteError("empty");
  const [products, countries] = await Promise.all([loadProducts(), loadCountries()]);
  const country = openCountries(countries).find((c) => c.code === address.country);
  if (!country) throw new QuoteError("country");

  const lines = cart.map(({ variantId, quantity }): QuoteLine => {
    for (const product of products ?? []) {
      const variant = product.variants.find((v) => v.id === variantId);
      if (variant) return { product, variant, quantity, unitCents: unitPriceCents(product, variant, country) };
    }
    throw new QuoteError("unavailable");
  });

  const items = toPrintfulItems(lines);
  let costs: PrintfulCosts;
  let delivery: Quote["delivery"] = null;
  try {
    const [estimate, rates] = await Promise.all([estimateCosts(address, items), shippingRates(address, items)]);
    if (!rates.length) throw new QuoteError("country");
    costs = estimate;
    const standard = rates.find((r) => r.id === "STANDARD") ?? rates[0];
    if (standard.minDays && standard.maxDays) delivery = { min: standard.minDays, max: standard.maxDays };
  } catch (err) {
    if (err instanceof QuoteError) throw err;
    // 401/403 is our own setup, not something the customer typed.
    const badInput = err instanceof PrintfulError && !err.temporary && ![401, 403].includes(err.status);
    console.error("[shop] quote failed:", err instanceof PrintfulError ? `${err.status} ${err.message}` : err);
    throw new QuoteError(badInput ? "address" : "busy");
  }

  const subtotal = lines.reduce((sum, l) => sum + l.unitCents * l.quantity, 0);
  const shipping = fromUsd(costs.shipping, country);
  return { country, lines, subtotal, shipping, total: subtotal + shipping, delivery, costs };
}
