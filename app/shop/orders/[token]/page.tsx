import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AfterPayment } from "@/components/shop/ClearCart";
import { ShopFrame } from "@/components/shop/ShopFrame";
import { ShopImage } from "@/components/shop/ShopImage";
import { LOCALE_TAGS } from "@/lib/i18n/config";
import { getT } from "@/lib/i18n/server";
import { SHOP_CONTACT } from "@/lib/shop/contact";
import { getOrder, reconcilePending } from "@/lib/shop/orders";
import { formatMoney } from "@/lib/shop/pricing";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export function generateMetadata(): Metadata {
  return { title: `${getT()("Your order")} | ReelWalia`, robots: { index: false, follow: false }, referrer: "no-referrer" };
}

export default async function ShopOrderPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ paid?: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f]{48}$/.test(token)) notFound();
  const tr = getT();
  const justPaid = (await searchParams).paid === "1";
  let order = await getOrder({ token }).catch(() => null);
  if (!order) notFound();
  if (justPaid && order.payment_status === "pending") {
    await reconcilePending(order).catch((err) => console.error("[shop] reconcile:", err instanceof Error ? err.message : err));
    order = (await getOrder({ token })) ?? order;
  }

  const money = (c: number) => formatMoney(c, order.currency, LOCALE_TAGS[tr.locale]);
  const unpaid = order.payment_status === "pending" || order.payment_status === "expired";
  const stopped = order.payment_status === "refunded" || order.status === "canceled";
  const step = order.status === "shipped" || order.status === "partially_shipped" ? 2 : ["in_production", "on_hold"].includes(order.status) ? 1 : 0;
  const steps = [tr("Order received"), tr("Being made"), order.status === "partially_shipped" ? tr("Partly shipped") : tr("Shipped")];

  const [title, intro] =
    order.payment_status === "refunded"
      ? [tr("Refunded"), tr("Your money is on its way back. Banks usually take 5 to 10 days.")]
      : order.status === "canceled"
        ? [tr("Order canceled"), tr("This order was canceled. Email us if you have a question.")]
        : order.payment_status === "expired"
          ? [tr("This order was not paid"), tr("Nothing was charged. Your cart is still saved.")]
          : unpaid
            ? [tr("Confirming your payment"), tr("This takes a few seconds. The page updates by itself.")]
            : step === 2
              ? [tr("Your order is on its way"), tr("Tracking can take a day or two to start updating.")]
              : [tr("Thank you for your order"), tr("Save this page. It shows your tracking as soon as your order ships.")];

  return (
    <ShopFrame>
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-16">
        {justPaid && order.payment_status !== "expired" && <AfterPayment paid={!unpaid} />}
        <p className="text-base text-zinc-300">{tr("Order {0}", [`RW${order.number}`])}</p>
        <h1 className="mt-2 text-balance text-4xl font-bold leading-tight sm:text-5xl">{title}</h1>
        <p className="mt-4 text-lg text-zinc-300">{intro}</p>

        {!unpaid && !stopped && (
          <ol className="mt-10 grid grid-cols-3 gap-2">
            {steps.map((label, i) => (
              <li key={label} aria-current={i === step ? "step" : undefined} className={`border-t-4 pt-3 text-base font-semibold ${i <= step ? "border-white text-white" : "border-white/20 text-zinc-400"}`}>
                {label}
              </li>
            ))}
          </ol>
        )}

        {order.shipments.some((s) => s.tracking_url || s.tracking_number) && (
          <section className="mt-10">
            <h2 className="text-xl font-bold">{tr("Tracking")}</h2>
            <ul className="mt-3 space-y-2">
              {order.shipments.map((s) => (
                <li key={s.id} className="text-base">
                  {s.tracking_url ? (
                    <a href={s.tracking_url} rel="noreferrer" target="_blank" className="break-all underline underline-offset-4">{`${s.carrier} ${s.tracking_number}`}</a>
                  ) : (
                    `${s.carrier} ${s.tracking_number}`
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        <ul className="mt-10 divide-y divide-white/10 border-y border-white/10">
          {order.items.map((i) => (
            <li key={i.id} className="flex items-center gap-4 py-4">
              <span className="relative h-20 w-16 shrink-0 overflow-hidden rounded-md bg-zinc-900">
                {i.image && <ShopImage src={i.image} alt="" sizes="160px" className="object-cover" />}
              </span>
              <span className="flex-1 text-base">
                <span className="block font-semibold">{tr.maybe(i.name)}</span>
                <span className="text-zinc-300">{`${tr.maybe(i.size)} × ${i.quantity}`}</span>
              </span>
              <span className="text-base font-semibold tabular-nums">{money(i.unit_price_cents * i.quantity)}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-5 space-y-2 text-base tabular-nums">
          <div className="flex justify-between"><dt>{tr("Shipping")}</dt><dd>{money(order.shipping_cents)}</dd></div>
          {order.tax_cents > 0 && <div className="flex justify-between"><dt>{tr("Tax")}</dt><dd>{money(order.tax_cents)}</dd></div>}
          <div className="flex justify-between text-lg font-bold"><dt>{tr("Total")}</dt><dd>{money(order.total_cents)}</dd></div>
        </dl>

        <p className="mt-10 text-base text-zinc-300">
          {tr("Something wrong? Email {0} with your order number.", [SHOP_CONTACT])}
        </p>
        {order.payment_status === "expired" && (
          <Link href="/shop/cart" className="mt-6 inline-flex min-h-12 items-center rounded-lg bg-white px-7 text-base font-bold text-black transition hover:bg-zinc-200">{tr("Go to cart")}</Link>
        )}
      </div>
    </ShopFrame>
  );
}
