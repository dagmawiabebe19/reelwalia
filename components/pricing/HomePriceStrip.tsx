import Link from "next/link";
import { getT } from "@/lib/i18n/server";
import { currentCountryCode } from "@/lib/payments/availability";
import { OFFERED_PLAN_KEY, formatUsd, getPlanDisplay } from "@/lib/stripe/plans";
import { priceRegionForCountry } from "@/lib/stripe/regions";

/** Homepage price line, linking to the full pricing page. */
export function HomePriceStrip() {
  const tr = getT();
  const plan = getPlanDisplay(OFFERED_PLAN_KEY, priceRegionForCountry(currentCountryCode()));
  return (
    <Link
      href="/pricing"
      data-home-price
      className="flex min-h-11 flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-center text-sm text-zinc-300 transition hover:border-white/25"
    >
      <span className="font-semibold text-white">
        ReelWalia Premium: {formatUsd(plan.amount)} USD{tr(plan.priceSuffix)}
      </span>
      <span>{tr("Every episode. Cancel anytime.")}</span>
    </Link>
  );
}
