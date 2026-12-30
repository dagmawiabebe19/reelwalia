import { formatMoney, toUsd, unitPriceCents, unitProfit } from "@/lib/shop/pricing";
import type { ShopCountry, ShopProduct } from "@/lib/shop/types";

const usd = (c: number) => formatMoney(c, "USD");

/** Estimated profit on one item, from Printful's last live answer for each country. */
export function ProfitTable({ product, countries }: { product: ShopProduct; countries: ShopCountry[] }) {
  const variant = product.variants.find((v) => v.active) ?? product.variants[0];
  if (!variant) return null;
  return (
    <div className="rw-admin-table-wrap">
      <table className="rw-admin-table tabular-nums">
        <thead><tr><th>{variant.size === "One size" ? "One, sent to" : `One ${variant.size}, sent to`}</th><th>Your price</th><th>Making it</th><th>Shipping</th><th>Customer pays</th><th>Card fee</th><th>Profit</th></tr></thead>
        <tbody>
          {countries.map((c) => {
            const price = unitPriceCents(product, variant, c);
            const live = c.shipping_check?.products?.[product.id];
            if (!live) {
              return <tr key={c.code}><td>{c.name}</td><td>{formatMoney(price, c.currency)}</td><td>{usd(variant.cost_cents)}</td><td colSpan={4} className="text-zinc-400">Check shipping to see this</td></tr>;
            }
            const r = unitProfit({ priceUsd: toUsd(price, c.usd_rate), itemCost: live.items, shipping: live.shipping, providerTax: live.tax, other: live.other, countryCode: c.code, currency: c.currency });
            return (
              <tr key={c.code}>
                <td>{c.name}</td>
                <td>{formatMoney(price, c.currency)}</td>
                <td>{usd(live.items + live.tax + live.other)}</td>
                <td>{usd(live.shipping)}</td>
                <td>{usd(r.customerPays)}</td>
                <td>{usd(r.fee)}</td>
                <td className={`font-semibold ${r.profit < 0 ? "text-red-300" : "text-emerald-300"}`}>{`${usd(r.profit)} (${Math.round(r.margin * 100)}%)`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
