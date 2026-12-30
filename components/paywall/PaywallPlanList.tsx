import { formatEtb, getChapaPlan, type PaymentProvider, type PlanKey } from "@/lib/payments/pricing";
import { OFFERED_PLAN_KEY, formatUsd, getPlanDisplay, splitUsdParts } from "@/lib/stripe/plans";
import type { PriceRegion } from "@/lib/stripe/regions";
import { useT } from "#i18n";

export const DEFAULT_PAYWALL_PLAN: PlanKey = OFFERED_PLAN_KEY;

/** The one plan on sale, at the price for this region. Prices come from pricing config. */
export function PaywallPlanList({
  provider,
  region = "standard",
}: {
  provider: PaymentProvider;
  region?: PriceRegion;
}) {
  const tr = useT();
  const plan = getPlanDisplay(OFFERED_PLAN_KEY, region);
  const chapa = provider === "chapa" ? getChapaPlan(plan.key) : null;
  const { dollars, cents } = splitUsdParts(plan.amount);

  return (
    <div
      data-plan={plan.key}
      data-region={region}
      className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-obsidian-red/70 px-4 py-4 shadow-lg shadow-obsidian-red/20"
    >
      <p className="font-display text-lg font-extrabold uppercase leading-tight tracking-[0.08em] text-white">
        ReelWalia Premium
      </p>
      <div className="shrink-0 text-right">
        {chapa ? (
          <>
            <p
              className="flex items-baseline justify-end gap-1 text-white"
              aria-label={tr("{0} for {1} days", [formatEtb(chapa.etbAmount), chapa.periodDays])}
            >
              <span className="font-display text-[2rem] font-extrabold leading-none tracking-wide">
                {chapa.etbAmount.toLocaleString("en-US")}
              </span>
              <span className="font-display text-xs font-bold leading-none text-white/75">ETB</span>
            </p>
            <p className="mt-1 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
              {tr("{0} days access", [chapa.periodDays])}
            </p>
          </>
        ) : (
          <>
            <p
              className="flex items-start justify-end text-white"
              aria-label={`${formatUsd(plan.amount)} USD${tr(plan.priceSuffix)}`}
            >
              <span className="mt-[0.35rem] font-display text-lg font-extrabold leading-none">$</span>
              <span className="font-display text-[2rem] font-extrabold leading-none tracking-wide">{dollars}</span>
              <span className="font-display text-sm font-bold leading-none text-white/75">.{cents}</span>
            </p>
            <p className="mt-1 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
              USD{tr(plan.priceSuffix)}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
