import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { formatEtb, getChapaPlan, type PlanKey } from "@/lib/payments/pricing";
import type { PaywallProviderState } from "@/lib/paywall/provider-state";
import { formatUsd, getPlanDisplay } from "@/lib/stripe/plans";
import type { PriceRegion } from "@/lib/stripe/regions";
import { useT } from "#i18n";

/** Primary CTA + terms line. Always reflects a usable provider, or is disabled with the reason. */
export function PaywallCheckoutCta({
  state,
  plan,
  region = "standard",
  loading,
  error,
  isAuthenticated,
  onCheckout,
}: {
  state: PaywallProviderState;
  plan: PlanKey;
  region?: PriceRegion;
  loading: boolean;
  error: string | null;
  isAuthenticated: boolean;
  onCheckout: () => void;
}) {
  const tr = useT();
  const provider = state.selected;
  const stripePlan = getPlanDisplay(plan, region);
  const chapaPlan = getChapaPlan(plan);
  // M-Pesa GlobalPay and telebirr Mastercard use the same Stripe USD plan; Chapa keeps ETB.
  const price =
    provider === "chapa"
      ? formatEtb(chapaPlan.etbAmount)
      : provider === "stripe" || provider === "mpesa" || provider === "telebirr"
        ? formatUsd(stripePlan.amount)
        : null;

  const ctaLabel =
    provider === "mpesa" || provider === "telebirr"
      ? `${tr("Continue")} · ${price}`
      : price
        ? `${tr("Get Full Access")} · ${price}`
        : tr("Get Full Access");

  return (
    <>
      {error && <p className="mt-4 text-sm text-red-400">{tr.maybe(error)}</p>}

      <button
        type="button"
        disabled={loading || !state.cta.enabled}
        aria-disabled={loading || !state.cta.enabled}
        data-provider={provider ?? "none"}
        onClick={state.cta.enabled ? onCheckout : undefined}
        className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-brand-gold via-brand-gold-light to-brand-gold py-4 text-base font-extrabold tracking-wide text-brand-ink shadow-[0_8px_32px_rgba(245,165,36,0.45),inset_0_1px_0_rgba(255,255,255,0.2)] transition duration-200 hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
      >
        {loading ? (
          <>
            <LoadingSpinner className="h-5 w-5" label={tr("Redirecting to checkout")} />
            {tr("Redirecting…")}
          </>
        ) : (
          ctaLabel
        )}
      </button>

      {!state.cta.enabled && state.cta.disabledReason && (
        <p className="mt-3 text-center text-sm text-zinc-400" role="status">
          {tr.maybe(state.cta.disabledReason)}
        </p>
      )}

      {provider === "mpesa" && (
        <p className="mt-3 text-center text-sm leading-relaxed text-zinc-300">
          {tr("Next: create or open your GlobalPay card in M-Pesa, then pay on Stripe. Same plan and price as card — renews until you cancel.")}
        </p>
      )}

      {provider === "telebirr" && (
        <p className="mt-3 text-center text-sm leading-relaxed text-zinc-300">
          {tr("Next: get the virtual Mastercard in the telebirr SuperApp, then pay on Stripe. Same plan and price as card — renews until you cancel.")}
        </p>
      )}

      {provider === "chapa" && (
        <>
          <p className="mt-3 text-center text-sm leading-relaxed text-zinc-300">{tr("One-time payment of {0} for {1} days. No auto-renewal — top up anytime from your account.", [formatEtb(chapaPlan.etbAmount), chapaPlan.periodDays])}</p>
          <p className="mt-2 text-center text-xs text-zinc-500">
            {tr("Pay with Telebirr, CBE Birr, M-Pesa or Ethiopian bank cards via Chapa.")}
          </p>
          {!isAuthenticated && (
            <p className="mt-2 text-center text-sm text-zinc-400">
              {tr("You'll sign in first so your pass is saved to your account.")}
            </p>
          )}
        </>
      )}

      {provider === "stripe" && (
        <>
          <p className="mt-3 text-center text-sm leading-relaxed text-zinc-300">{tr("Auto-renews at {0}{1} ({2}). Cancel anytime in your account.", [`${formatUsd(stripePlan.amount)} USD`, tr(stripePlan.priceSuffix), tr(stripePlan.renewalLabel).toLowerCase()])}</p>
          {!isAuthenticated && (
            <p className="mt-2 text-center text-sm text-zinc-400">
              {tr("Enter your email in Stripe Checkout — we'll create your account automatically.")}
            </p>
          )}
        </>
      )}
    </>
  );
}
