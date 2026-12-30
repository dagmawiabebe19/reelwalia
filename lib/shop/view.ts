import "server-only";

import { LOCALE_TAGS } from "@/lib/i18n/config";
import type { Translator } from "@/lib/i18n/translate";
import { currentCountryCode } from "@/lib/payments/availability";
import { displayCountry, loadCountries, openCountries } from "@/lib/shop/catalog";
import { formatMoney, unitPriceCents } from "@/lib/shop/pricing";
import type { ShopProduct } from "@/lib/shop/types";

/** Prices and shipping list for the visitor's country, ready to print. */
export async function storeView(tr: Translator) {
  const countries = await loadCountries();
  const country = displayCountry(countries, currentCountryCode());
  return {
    options: (p: ShopProduct) =>
      p.variants.map((v) => ({
        id: v.id,
        size: v.size,
        price: formatMoney(unitPriceCents(p, v, country), country.currency, LOCALE_TAGS[tr.locale]),
      })),
    shipsTo: openCountries(countries).map((c) => tr.maybe(c.name)),
    open: openCountries(countries),
    country,
  };
}
