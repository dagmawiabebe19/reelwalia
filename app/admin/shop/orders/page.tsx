import Link from "next/link";
import { AdminPageHeader } from "@/components/admin/admin-ui";
import { Notice, NotReady, type NoticeParams } from "@/components/admin/shop/Notice";
import { OrderPill } from "@/components/admin/shop/OrderPill";
import { requireAdmin } from "@/lib/admin";
import { formatMoney, orderProfit } from "@/lib/shop/pricing";
import { shopTotals } from "@/lib/shop/stats";
import type { ShopOrderWithItems } from "@/lib/shop/types";
import { createAdminClient } from "@/lib/supabase/admin";

const PAGE = 1000;
const usd = (c: number) => formatMoney(c, "USD");

async function allOrders(): Promise<ShopOrderWithItems[] | null> {
  const out: ShopOrderWithItems[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await createAdminClient()
      .from("shop_orders")
      .select("*, items:shop_order_items(*)")
      .neq("payment_status", "expired")
      .order("number", { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) return null;
    out.push(...((data ?? []) as ShopOrderWithItems[]));
    if ((data?.length ?? 0) < PAGE) return out;
  }
}

export default async function AdminShopOrdersPage({ searchParams }: { searchParams: NoticeParams }) {
  await requireAdmin();
  const orders = await allOrders();
  if (!orders) return <NotReady />;
  const t = shopTotals(orders);
  const rows = orders.filter((o) => o.payment_status !== "pending").slice(0, 200);
  const waiting = rows.filter((o) => o.attention);

  return (
    <div>
      <AdminPageHeader title="Orders and profit" subtitle="Your own test orders are listed but never counted in the totals." />
      <Notice params={searchParams} />
      {waiting.length > 0 && (
        <div className="mb-6 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-base text-amber-100">
          <p className="font-semibold">{waiting.length === 1 ? "1 order needs you" : `${waiting.length} orders need you`}</p>
          <ul className="mt-1">
            {waiting.map((o) => (
              <li key={o.id}>
                <Link href={`/admin/shop/orders/${o.id}`} className="underline underline-offset-4">RW{o.number}</Link>: {o.attention}
              </li>
            ))}
          </ul>
        </div>
      )}

      <dl className="rw-admin-panel grid gap-x-10 gap-y-3 text-base tabular-nums sm:grid-cols-2">
        <div className="flex justify-between text-lg font-bold"><dt>Revenue, after refunds</dt><dd>{usd(t.revenue)}</dd></div>
        <div className="flex justify-between text-lg font-bold"><dt>Profit</dt><dd className={t.profit < 0 ? "text-red-300" : ""}>{usd(t.profit)}</dd></div>
        <div className="flex justify-between"><dt>Production</dt><dd>{usd(t.production)}</dd></div>
        <div className="flex justify-between"><dt>Shipping</dt><dd>{usd(t.shipping)}</dd></div>
        <div className="flex justify-between"><dt>Printful tax and other fees</dt><dd>{usd(t.other)}</dd></div>
        <div className="flex justify-between"><dt>Card fees</dt><dd>{usd(t.fees)}</dd></div>
        <div className="flex justify-between"><dt>Refunded</dt><dd>{usd(t.refunded)}</dd></div>
        <div className="flex justify-between"><dt>Sales tax collected (not yours)</dt><dd>{usd(t.tax)}</dd></div>
      </dl>

      {t.products.length > 0 && (
        <div className="rw-admin-table-wrap mt-6">
          <table className="rw-admin-table">
            <thead><tr><th>Product</th><th>Units sold</th><th>Sales</th></tr></thead>
            <tbody>
              {t.products.map((p) => (
                <tr key={p.name}><td>{p.name}</td><td>{p.units}</td><td>{usd(p.sales)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2 className="mb-3 mt-10 text-xl font-bold">Orders</h2>
      {rows.length === 0 ? (
        <p className="rw-admin-panel text-base text-zinc-300">No paid orders yet.</p>
      ) : (
        <div className="rw-admin-table-wrap">
          <table className="rw-admin-table">
            <thead><tr><th>Order</th><th>Date</th><th>Items</th><th>Country</th><th>Status</th><th>Paid</th><th>Profit</th></tr></thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.id}>
                  <td>
                    <Link href={`/admin/shop/orders/${o.id}`} className="font-semibold text-white underline underline-offset-4">RW{o.number}</Link>
                    {o.is_test && <span className="ml-2 text-zinc-400">test</span>}
                  </td>
                  <td className="whitespace-nowrap">{new Date(o.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</td>
                  <td>{o.items.map((i) => `${i.quantity} × ${i.name} (${i.size})`).join(", ")}</td>
                  <td>{o.country_code}</td>
                  <td><OrderPill order={o} /></td>
                  <td>{formatMoney(o.total_cents, o.currency)}</td>
                  <td>{usd(orderProfit(o).profit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-4 text-sm text-zinc-400">Profit uses Printful’s and Stripe’s real amounts once an order is accepted, and estimates before that.</p>
    </div>
  );
}
