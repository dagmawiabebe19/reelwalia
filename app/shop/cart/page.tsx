import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { CartCheckout } from "@/components/shop/CartCheckout";
import { ShopFrame } from "@/components/shop/ShopFrame";
import { LOCALE_TAGS } from "@/lib/i18n/config";
import { getT } from "@/lib/i18n/server";
import { currentCountryCode } from "@/lib/payments/availability";
import { loadProducts } from "@/lib/shop/catalog";
import { getShopAccess } from "@/lib/shop/config";
import { unitPriceCents, USD_RATE } from "@/lib/shop/pricing";
import { storeView } from "@/lib/shop/view";

export function generateMetadata(): Metadata {
  return { title: `${getT()("Cart")} | ReelWalia`, robots: { index: false } };
}

export default async function ShopCartPage() {
  const access = await getShopAccess();
  if (access.mode === "closed") notFound();
  const tr = getT();
  const [products, view] = await Promise.all([loadProducts(), storeView(tr)]);
  if (!view.selling) redirect("/shop");
  const countries = view.open.map((c) => ({ code: c.code, name: tr.maybe(c.name), currency: c.currency }));
  const priceCountries = view.open.length ? view.open : [USD_RATE];

  return (
    <ShopFrame preview={access.mode === "preview"}>
      <CartCheckout
        localeTag={LOCALE_TAGS[tr.locale]}
        countries={countries}
        initialCountry={countries.find((c) => c.code === currentCountryCode())?.code ?? countries[0]?.code ?? ""}
        variants={(products ?? []).flatMap((p) =>
          p.variants.map((v) => ({
            id: v.id,
            name: tr.maybe(p.name),
            size: tr.maybe(v.size),
            slug: p.slug,
            image: p.images[0] ?? null,
            prices: Object.fromEntries(priceCountries.map((c) => [c.code, unitPriceCents(p, v, c)])),
          }))
        )}
      />
    </ShopFrame>
  );
}
