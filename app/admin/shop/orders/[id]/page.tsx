import Link from "next/link";
import { notFound } from "next/navigation";
import { orderAction } from "@/app/admin/shop/actions";
import { AdminPageHeader } from "@/components/admin/admin-ui";
import { ActionButton } from "@/components/admin/shop/ActionButton";
import { Notice, type NoticeParams } from "@/components/admin/shop/Notice";
import { OrderPill } from "@/components/admin/shop/OrderPill";
import { requireAdmin } from "@/lib/admin";
import { getOrder } from "@/lib/shop/orders";
import { formatMoney, orderProfit } from "@/lib/shop/pricing";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

const usd = (c: number) => formatMoney(c, "USD");

export default async function AdminShopOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: NoticeParams }) {
  await requireAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const o = await getOrder({ id }).catch(() => null);
  if (!o) notFound();
  const { data: events } = await createAdminClient().from("shop_order_events").select("id, message, created_at").eq("order_id", id).order("id", { ascending: false }).limit(60);
  const p = orderProfit(o);
  const paid = o.payment_status === "paid" || o.payment_status === "partially_refunded";
  const cancelable = paid && ["paid", "in_production", "on_hold", "failed"].includes(o.status);
  const money = (c: number) => formatMoney(c, o.currency);

  const lines: [string, string][] = [
    ["Customer paid", money(o.total_cents)],
    ...(o.tax_cents ? ([["Sales tax in that (not yours)", money(o.tax_cents)]] as [string, string][]) : []),
    ...(o.refunded_cents ? ([["Refunded", money(o.refunded_cents)]] as [string, string][]) : []),
    ["Production", usd(o.cost_items_cents)],
    ["Shipping", usd(o.cost_shipping_cents)],
    ["Printful tax and other fees", usd(o.cost_tax_cents + o.cost_other_cents)],
    [o.stripe_fee_cents === null ? "Card fee (estimate)" : "Card fee", usd(p.fee)],
  ];

  return (
    <div>
      <AdminPageHeader title={`Order RW${o.number}`} backHref="/admin/shop/orders" backLabel="Orders" subtitle={o.is_test ? "Test order. Not counted in the totals." : undefined} />
      <Notice params={searchParams} />
      {o.attention && <p className="mb-6 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-base text-amber-100">{o.attention}</p>}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rw-admin-panel text-base">
          <OrderPill order={o} />
          <ul className="mt-4 space-y-1">
            {o.items.map((i) => <li key={i.id}>{`${i.quantity} × ${i.name} (${i.size})`}</li>)}
          </ul>
          <address className="mt-5 not-italic leading-relaxed text-zinc-300">
            {[o.address.name, o.address.address1, o.address.address2, [o.address.city, o.address.state, o.address.zip].filter(Boolean).join(", "), o.address.country, o.address.phone, o.email]
              .filter(Boolean)
              .map((l, i) => <span key={i} className="block break-words">{l}</span>)}
          </address>
          {o.shipments.length > 0 && (
            <ul className="mt-5 space-y-1">
              {o.shipments.map((s) => (
                <li key={s.id}>{s.tracking_url ? <a href={s.tracking_url} target="_blank" rel="noreferrer" className="break-all underline">{`${s.carrier} ${s.tracking_number}`}</a> : `${s.carrier} ${s.tracking_number}`}</li>
              ))}
            </ul>
          )}
          <Link href={`/shop/orders/${o.token}`} className="mt-5 inline-block underline underline-offset-4">What the customer sees</Link>
        </section>
        <section className="rw-admin-panel text-base tabular-nums">
          <dl className="space-y-2">
            {lines.map(([l, v]) => <div key={l} className="flex justify-between gap-6"><dt>{l}</dt><dd>{v}</dd></div>)}
            <div className="flex justify-between border-t border-white/10 pt-2 text-lg font-bold"><dt>{o.costs_final ? "Profit" : "Profit (estimate)"}</dt><dd>{usd(p.profit)}</dd></div>
          </dl>
          {o.payment_status !== "pending" && o.payment_status !== "expired" && (
            <form action={orderAction} className="mt-6 flex flex-wrap gap-2">
              {/* Not "id": that hides form.id, and React then drops which button was pressed. */}
              <input type="hidden" name="order_id" value={o.id} />
              {o.printful_order_id && <ActionButton name="do" value="sync">Update from Printful</ActionButton>}
              {paid && o.status === "paid" && <ActionButton name="do" value="retry" confirm="Send this order to print now, even if it was stopped? Printful will charge you.">Send to print now</ActionButton>}
              {cancelable && <ActionButton name="do" value="cancel_refund" danger confirm="Cancel this order and refund the customer in full?">Cancel and refund</ActionButton>}
              {paid && <ActionButton name="do" value="refund" danger confirm="Refund the customer in full? If it is already being printed, you still pay for it.">Refund only</ActionButton>}
            </form>
          )}
        </section>
      </div>
      <h2 className="mb-3 mt-10 text-xl font-bold">History</h2>
      <ol className="rw-admin-panel space-y-2 text-base">
        {(events ?? []).map((e) => (
          <li key={e.id} className="flex flex-col gap-x-6 sm:flex-row">
            <time dateTime={e.created_at} className="shrink-0 text-zinc-400 sm:w-52">{new Date(e.created_at).toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" })}</time>
            {e.message}
          </li>
        ))}
        {!events?.length && <li className="text-zinc-300">Nothing yet.</li>}
      </ol>
    </div>
  );
}
