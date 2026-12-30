import "server-only";

import { loadCountries, loadProducts } from "@/lib/shop/catalog";
import { estimateCosts, shippingRates } from "@/lib/shop/printful";
import { toPrintfulItems } from "@/lib/shop/quote";
import type { ShippingCheck, ShopAddress } from "@/lib/shop/types";
import { createAdminClient } from "@/lib/supabase/admin";

/** A real public address per country, used only to ask for a price. Adding a country means adding one here. */
const SAMPLES: Record<string, [name: string, address1: string, city: string, state: string, zip: string]> = {
  US: ["United States", "500 W Temple St", "Los Angeles", "CA", "90012"],
  MX: ["Mexico", "Avenida Paseo de la Reforma 222", "Ciudad de México", "CMX", "06600"],
  ET: ["Ethiopia", "Churchill Avenue", "Addis Ababa", "", "1000"],
  KE: ["Kenya", "Kenyatta Avenue", "Nairobi", "", "00100"],
  CA: ["Canada", "100 Queen St W", "Toronto", "ON", "M5H 2N2"],
  GB: ["United Kingdom", "110 Westminster Bridge Rd", "London", "", "SE1 7RW"],
  DE: ["Germany", "Alexanderplatz 1", "Berlin", "", "10178"],
  FR: ["France", "10 Rue de Rivoli", "Paris", "", "75004"],
  ES: ["Spain", "Calle de Alcala 50", "Madrid", "", "28014"],
  IT: ["Italy", "Via del Corso 100", "Rome", "", "00186"],
  NL: ["Netherlands", "Damrak 1", "Amsterdam", "", "1012 LG"],
  SE: ["Sweden", "Drottninggatan 50", "Stockholm", "", "111 21"],
  AE: ["United Arab Emirates", "Sheikh Zayed Road 1", "Dubai", "", "00000"],
  ZA: ["South Africa", "100 Main Street", "Johannesburg", "", "2001"],
  NG: ["Nigeria", "1 Broad Street", "Lagos", "", "101221"],
  GH: ["Ghana", "Independence Avenue 1", "Accra", "", "GA-100"],
  UG: ["Uganda", "Kampala Road 10", "Kampala", "", "10101"],
  TZ: ["Tanzania", "Samora Avenue 10", "Dar es Salaam", "", "11101"],
};

export const SUPPORTED_COUNTRIES = Object.entries(SAMPLES).map(([code, [name]]) => ({ code, name }));

function sampleAddress(code: string): ShopAddress | null {
  const s = SAMPLES[code];
  return s ? { name: "Shipping Check", address1: s[1], address2: "", city: s[2], state: s[3], zip: s[4], country: code, phone: "2135550123" } : null;
}

/** Asks Printful for a live price for one of each product. The country only opens if every product can go there. */
export async function checkCountry(code: string): Promise<ShippingCheck> {
  const at = new Date().toISOString();
  const products = (await loadProducts()) ?? [];
  const address = sampleAddress(code);
  let check: ShippingCheck;
  try {
    if (!address) throw new Error("No sample address for this country");
    if (!products.length) throw new Error("Turn on at least one product first");
    const costs: NonNullable<ShippingCheck["products"]> = {};
    let minDays: number | null = null;
    let maxDays: number | null = null;
    for (const product of products) {
      const variant = product.variants[0];
      const items = toPrintfulItems([{ product, variant, quantity: 1 }]);
      const [cost, rates] = await Promise.all([estimateCosts(address, items), shippingRates(address, items)]);
      if (!rates.length) throw new Error(`Printful does not ship ${product.name} there`);
      const { items: item, shipping, tax, other } = cost;
      costs[product.id] = { items: item, shipping, tax, other };
      const standard = rates.find((r) => r.id === "STANDARD") ?? rates[0];
      if (standard.minDays) minDays = Math.max(minDays ?? 0, standard.minDays);
      if (standard.maxDays) maxDays = Math.max(maxDays ?? 0, standard.maxDays);
    }
    check = { at, ok: true, minDays, maxDays, products: costs };
  } catch (err) {
    check = { at, ok: false, error: err instanceof Error ? err.message : "Could not check" };
  }
  const { error } = await createAdminClient()
    .from("shop_countries")
    .update({ shipping_check: check, confirmed_at: check.ok ? at : null })
    .eq("code", code);
  if (error) throw new Error(error.message);
  return check;
}

export async function checkAllCountries(): Promise<ShippingCheck[]> {
  const out: ShippingCheck[] = [];
  for (const c of await loadCountries()) if (c.enabled) out.push(await checkCountry(c.code));
  return out;
}

