import Link from "next/link";
import type { Metadata } from "next";
import { Footer } from "@/components/layout/Footer";
import { TopNav } from "@/components/layout/TopNav";
import { PricingSubscribeButton } from "@/components/pricing/PricingSubscribeButton";
import { PaywallOpenProvider } from "@/components/watch/PaywallOpenContext";
import { getT } from "@/lib/i18n/server";
import { PAYWALL_INCLUDED } from "@/lib/paywall-copy";
import { getViewerAccess } from "@/lib/payments/access";
import { resolvePaywallPayments } from "@/lib/payments/availability";
import { OFFERED_PLAN_KEY, formatUsd, getPlanDisplay } from "@/lib/stripe/plans";
import { priceRegionForCountry, type PriceRegion } from "@/lib/stripe/regions";
import { createClient } from "@/lib/supabase/server";

export function generateMetadata(): Metadata {
  const tr = getT();
  return {
    title: `${tr("Pricing")} — ReelWalia`,
    description: tr("One plan. Every series, every episode."),
  };
}

export default async function PricingPage() {
  const tr = getT();
  const payments = resolvePaywallPayments();
  const region = priceRegionForCountry(payments.viewerCountry);
  const plan = getPlanDisplay(OFFERED_PLAN_KEY, region);
  const {
    data: { user },
  } = await createClient().auth.getUser();
  const access = user ? await getViewerAccess(user.id) : null;
  const subscribed = Boolean(access?.stripe.active || access?.chapa.active || access?.mpesa.active);

  const rows: { region: PriceRegion; label: string }[] = [
    { region: "standard", label: tr("United States and international") },
    { region: "regional", label: tr("Ethiopia and Kenya") },
  ];

  return (
    <div className="flex min-h-screen flex-col">
      <TopNav />
      <main className="mx-auto w-full max-w-lg flex-1 px-4 py-10 sm:px-6 sm:py-14">
        <h1 className="font-display text-3xl uppercase">{tr("Pricing")}</h1>
        <p className="mt-2 text-zinc-300">{tr("One plan. Every series, every episode.")}</p>

        <section className="mt-8 rounded-2xl border border-obsidian-red/60 bg-zinc-950 p-6">
          <h2 className="font-display text-xl">ReelWalia Premium</h2>
          <p className="mt-3 flex flex-wrap items-baseline gap-x-2" data-pricing-amount>
            <span className="font-display text-5xl font-extrabold">{formatUsd(plan.amount)}</span>
            <span className="text-zinc-300">USD{tr(plan.priceSuffix)}</span>
          </p>
          <ul className="mt-6 space-y-2.5 text-sm text-zinc-200">
            {PAYWALL_INCLUDED.map((row) => (
              <li key={row.id} className="flex gap-3">
                <span className="text-obsidian-red" aria-hidden>
                  ✓
                </span>
                {tr.maybe(row.label)}
              </li>
            ))}
          </ul>
          {subscribed ? (
            <Link href="/account" className="rw-btn-primary mt-6 w-full justify-center">
              {tr("Account")}
            </Link>
          ) : (
            <PaywallOpenProvider
              defaultPaymentProvider={payments.defaultPaymentProvider}
              paymentAvailability={payments.paymentAvailability}
              viewerCountry={payments.viewerCountry}
              mpesaPlans={payments.mpesaPlans}
            >
              <PricingSubscribeButton isAuthenticated={Boolean(user)} />
            </PaywallOpenProvider>
          )}
        </section>

        <dl className="mt-8 divide-y divide-white/10 border-y border-white/10 text-sm">
          {rows.map((row) => (
            <div key={row.region} className="flex items-center justify-between gap-4 py-3">
              <dt className="text-zinc-300">{row.label}</dt>
              <dd className="shrink-0 font-semibold">
                {formatUsd(getPlanDisplay(OFFERED_PLAN_KEY, row.region).amount)} USD{tr(plan.priceSuffix)}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm leading-relaxed text-zinc-400">
          {tr("The lower price needs a card issued in Ethiopia or Kenya. We check the card before charging anything. Everyone gets the same shows and features.")}
        </p>
      </main>
      <Footer />
    </div>
  );
}
