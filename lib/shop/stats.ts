import { orderProfit, toUsd } from "@/lib/shop/pricing";
import type { ShopOrderWithItems } from "@/lib/shop/types";

/** USD cents. Test orders and unpaid orders never count. */
export function shopTotals(orders: ShopOrderWithItems[]) {
  const t = { orders: 0, revenue: 0, production: 0, shipping: 0, other: 0, fees: 0, refunded: 0, profit: 0, tax: 0 };
  const products = new Map<string, { name: string; units: number; sales: number }>();
  for (const o of orders) {
    if (o.is_test || o.payment_status === "pending" || o.payment_status === "expired") continue;
    const p = orderProfit(o);
    t.orders += 1;
    t.revenue += p.revenue;
    t.production += o.cost_items_cents;
    t.shipping += o.cost_shipping_cents;
    t.other += o.cost_tax_cents + o.cost_other_cents;
    t.fees += p.fee;
    t.refunded += toUsd(o.refunded_cents, o.usd_rate);
    t.tax += toUsd(o.tax_cents, o.usd_rate);
    t.profit += p.profit;
    if (o.payment_status === "refunded") continue;
    for (const i of o.items) {
      const row = products.get(i.name) ?? { name: i.name, units: 0, sales: 0 };
      row.units += i.quantity;
      row.sales += toUsd(i.unit_price_cents * i.quantity, o.usd_rate);
      products.set(i.name, row);
    }
  }
  return { ...t, products: Array.from(products.values()).sort((a, b) => b.sales - a.sales) };
}
