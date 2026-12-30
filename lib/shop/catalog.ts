import "server-only";

import { USD_RATE } from "@/lib/shop/pricing";
import type { ShopCountry, ShopProduct } from "@/lib/shop/types";
import { createAdminClient } from "@/lib/supabase/admin";

const PRODUCT_COLUMNS = "*, variants:shop_variants(*), prices:shop_prices(country_code, price_cents)";

function shape(rows: unknown[] | null): ShopProduct[] {
  return ((rows ?? []) as ShopProduct[]).map((p) => ({ ...p, variants: [...p.variants].sort((a, b) => a.sort - b.sort) }));
}

/** null = the tables are not there yet (migration 043 not applied). */
export async function loadProducts(opts: { includeHidden?: boolean } = {}): Promise<ShopProduct[] | null> {
  let query = createAdminClient().from("shop_products").select(PRODUCT_COLUMNS).order("sort").order("created_at");
  if (!opts.includeHidden) query = query.eq("active", true);
  const { data, error } = await query;
  if (error) {
    console.error("[shop] products:", error.message);
    return null;
  }
  const products = shape(data);
  if (opts.includeHidden) return products;
  return products
    .map((p) => ({ ...p, variants: p.variants.filter((v) => v.active) }))
    .filter((p) => p.variants.length > 0);
}

export async function loadCountries(): Promise<ShopCountry[]> {
  const { data, error } = await createAdminClient().from("shop_countries").select("*").order("sort").order("name");
  if (error) {
    console.error("[shop] countries:", error.message);
    return [];
  }
  return (data ?? []) as ShopCountry[];
}

/** Only places where the owner sells and the provider has quoted a live shipping price. */
export function openCountries(countries: ShopCountry[]): ShopCountry[] {
  return countries.filter((c) => c.enabled && c.confirmed_at);
}

/** Which price to show before the customer has typed an address. */
export function displayCountry(countries: ShopCountry[], visitorCountry: string | null) {
  return openCountries(countries).find((c) => c.code === visitorCountry) ?? USD_RATE;
}
