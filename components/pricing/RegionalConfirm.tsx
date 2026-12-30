"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ReelWaliaLogo } from "@/components/brand/ReelWaliaLogo";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import type { RegionalConfirmResult } from "@/lib/stripe/regional-checkout";
import { useT } from "#i18n";

type State = RegionalConfirmResult | { status: "checking" } | { status: "error" };

/** Runs after Stripe saves the card: starts the subscription, or asks before using the standard price. */
export function RegionalConfirm({ sessionId }: { sessionId: string }) {
  const tr = useT();
  const [state, setState] = useState<State>({ status: "checking" });
  const started = useRef(false);

  const confirm = useCallback(
    async (acceptStandard: boolean) => {
      setState({ status: "checking" });
      try {
        const res = await fetch("/api/stripe/regional/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId, acceptStandard }),
        });
        const result = (await res.json()) as State;
        if (result.status === "active") window.location.replace(result.next);
        else if (result.status === "action_required") window.location.replace(result.url);
        else setState(result);
      } catch {
        setState({ status: "error" });
      }
    },
    [sessionId]
  );

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void confirm(false);
  }, [confirm]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-black px-4">
      <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-zinc-950 p-8 text-center" aria-live="polite">
        <ReelWaliaLogo variant="stacked" scale="auth" className="mx-auto" />

        {(state.status === "checking" || state.status === "active" || state.status === "action_required") && (
          <p className="mt-6 flex items-center justify-center gap-3 text-sm text-zinc-300">
            <LoadingSpinner className="h-5 w-5" label={tr("Checking your card…")} />
            {tr("Checking your card…")}
          </p>
        )}

        {state.status === "needs_acceptance" && (
          <>
            <h1 className="mt-6 text-xl font-bold">{tr("This card was not issued in Ethiopia or Kenya")}</h1>
            <p className="mt-3 text-sm leading-relaxed text-zinc-300">
              {tr("Your price is {0} USD per month. Nothing has been charged yet. Renews monthly until you cancel.", [state.amount])}
            </p>
            <button type="button" onClick={() => void confirm(true)} className="rw-btn-primary mt-6 w-full justify-center">
              {tr("Pay {0} per month", [state.amount])}
            </button>
            <Link href="/pricing" className="mt-4 inline-flex min-h-11 items-center text-sm text-zinc-300 hover:text-white">
              {tr("Use a different card")}
            </Link>
          </>
        )}

        {state.status === "declined" && (
          <>
            <h1 className="mt-6 text-xl font-bold">{tr("Payment declined")}</h1>
            <p className="mt-3 text-sm text-zinc-300">
              {tr("Your card was not charged. Check your balance and try again.")}
            </p>
            <Link href={state.next} className="rw-btn-primary mt-6 w-full justify-center">
              {tr("Try again")}
            </Link>
          </>
        )}

        {(state.status === "invalid" || state.status === "error") && (
          <>
            <h1 className="mt-6 text-xl font-bold">{tr("We could not confirm your payment")}</h1>
            <p className="mt-3 text-sm text-zinc-300">
              {tr("Check again in a moment. You will not be charged twice.")}
            </p>
            <button type="button" onClick={() => void confirm(false)} className="rw-btn-primary mt-6 w-full justify-center">
              {tr("Try again")}
            </button>
          </>
        )}
      </div>
    </main>
  );
}
