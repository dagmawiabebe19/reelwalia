"use client";

import { useState } from "react";
import { formatKes, type MpesaPlanDisplay, type MpesaPlanKey } from "@/lib/payments/mpesa/plans";
import { startMpesaCheckout } from "@/lib/payments/mpesa/start-checkout";
import { useT } from "#i18n";

export function MpesaRenewButtons({
  label,
  plans,
}: {
  label: string;
  plans: MpesaPlanDisplay[];
}) {
  const tr = useT();
  const [loading, setLoading] = useState<MpesaPlanKey | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handle(plan: MpesaPlanKey) {
    setLoading(plan);
    setError(null);
    const result = await startMpesaCheckout(plan, null);
    if (result.ok) {
      window.location.href = result.url;
      return;
    }
    if (result.authRequired) {
      window.location.href = `/auth/sign-in?redirect=${encodeURIComponent("/account")}`;
      return;
    }
    setError(result.message);
    setLoading(null);
  }

  if (plans.length === 0) {
    return <p className="mt-4 text-xs text-gray-500">{tr("M-Pesa unavailable right now.")}</p>;
  }

  return (
    <div className="mt-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">{tr.maybe(label)}</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {plans.map((plan) => (
          <button
            key={plan.planKey}
            type="button"
            disabled={loading !== null}
            onClick={() => handle(plan.planKey)}
            className="min-h-[48px] rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-sm font-semibold text-white transition hover:border-obsidian-red/60 disabled:opacity-60"
          >
            {loading === plan.planKey
              ? tr("Redirecting…")
              : `${plan.label} · ${formatKes(plan.amountKes)}`}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-gray-500">{tr("One-time payment. Does not auto-renew.")}</p>
      {error && <p className="mt-2 text-xs text-obsidian-red">{tr.maybe(error)}</p>}
    </div>
  );
}
