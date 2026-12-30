"use client";

import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { formatUsd, getPlanDisplay, type StripePlanKey } from "@/lib/stripe/plans";
import type { PriceRegion } from "@/lib/stripe/regions";
import { useT } from "#i18n";

const STEPS = [
  "Open the M-Pesa app and find GlobalPay, or dial *334#.",
  "Create your free GlobalPay Visa card. Already have one? Skip this.",
  "Make sure your M-Pesa balance covers the plan.",
  "Tap Continue and enter the card number, expiry date and CVV.",
] as const;

export function MpesaGlobalPayStep({
  plan,
  region = "standard",
  loading,
  error,
  onContinue,
  onBack,
}: {
  plan: StripePlanKey;
  region?: PriceRegion;
  loading: boolean;
  error: string | null;
  onContinue: () => void;
  onBack: () => void;
}) {
  const tr = useT();
  const display = getPlanDisplay(plan, region);

  return (
    <div className="mt-1" data-mpesa-globalpay-step>
      <h2
        id="paywall-title"
        className="font-display text-[1.65rem] font-black leading-[1.08] sm:text-2xl"
      >
        <span className="bg-gradient-to-b from-white via-zinc-100 to-zinc-400 bg-clip-text text-transparent">
          {tr("Pay with your M-Pesa balance")}
        </span>
      </h2>

      <p className="mt-3 text-sm font-semibold text-white">
        {tr.maybe(display.label)} · {formatUsd(display.amount)} USD
        {tr.maybe(display.priceSuffix)}
      </p>
      <p className="mt-1 text-xs text-zinc-400">{tr.maybe(display.renewalLabel)}</p>

      <ol className="mt-5 space-y-3">
        {STEPS.map((text, i) => (
          <li key={text} className="flex gap-3 text-sm leading-snug text-zinc-200">
            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-gold/20 text-xs font-bold text-brand-gold">
              {i + 1}
            </span>
            <span>{tr.maybe(text)}</span>
          </li>
        ))}
      </ol>

      <p className="mt-4 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2.5 text-[12px] leading-snug text-zinc-400">
        {tr("The CVV expires after 30 minutes, so get it right before you pay.")}
      </p>
      <p className="mt-2 text-[12px] leading-snug text-zinc-400">
        {tr("Renews automatically until you cancel. Safaricom adds a 3.5% currency markup.")}
      </p>

      {error && (
        <p className="mt-4 text-sm text-red-400" role="alert">
          {tr.maybe(error)}
        </p>
      )}

      <button
        type="button"
        disabled={loading}
        onClick={onContinue}
        className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-brand-gold via-brand-gold-light to-brand-gold py-4 text-base font-extrabold tracking-wide text-brand-ink shadow-[0_8px_32px_rgba(245,165,36,0.45)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {loading ? (
          <>
            <LoadingSpinner className="h-5 w-5" label={tr("Redirecting to checkout")} />
            {tr("Redirecting…")}
          </>
        ) : (
          tr("Continue to payment")
        )}
      </button>

      <button
        type="button"
        disabled={loading}
        onClick={onBack}
        className="mt-3 flex w-full items-center justify-center rounded-xl border border-white/15 py-3.5 text-sm font-semibold text-zinc-300 transition hover:border-white/30 hover:text-white disabled:opacity-50"
      >
        {tr("Back")}
      </button>

      <p className="mt-4 text-center text-[11px] leading-snug text-zinc-500">
        {tr("We never ask for your M-Pesa PIN or card details on ReelWalia — you enter them on Stripe's secure checkout.")}
      </p>
    </div>
  );
}
