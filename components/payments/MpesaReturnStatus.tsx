"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useT } from "#i18n";

const POLL_INTERVAL_MS = 2500;
const MAX_ATTEMPTS = 48;

type ViewState =
  | "confirming"
  | "failed"
  | "expired"
  | "cancelled"
  | "auth_required"
  | "not_found"
  | "timeout"
  | "success";

export function MpesaReturnStatus({
  paymentId,
  cancelled = false,
}: {
  paymentId: string;
  cancelled?: boolean;
}) {
  const tr = useT();
  const router = useRouter();
  const [state, setState] = useState<ViewState>(
    !paymentId ? "not_found" : cancelled ? "cancelled" : "confirming"
  );
  const attempts = useRef(0);

  useEffect(() => {
    if (!paymentId || cancelled) return;
    let cancelledPoll = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const tick = async () => {
      attempts.current += 1;
      try {
        const res = await fetch(
          `/api/mpesa/status?payment_id=${encodeURIComponent(paymentId)}`,
          { cache: "no-store" }
        );
        const data = (await res.json().catch(() => ({}))) as {
          status?: string;
          redirectTo?: string;
          code?: string;
        };
        if (cancelledPoll) return;

        if (res.status === 401 || data.code === "auth_required") {
          setState("auth_required");
          return;
        }
        if (res.status === 404) {
          setState("not_found");
          return;
        }

        if (data.status === "success") {
          setState("success");
          router.replace(data.redirectTo || "/account?subscribed=true");
          return;
        }
        if (data.status === "failed") {
          setState("failed");
          return;
        }
        if (data.status === "expired") {
          setState("expired");
          return;
        }
      } catch {
        // keep polling
      }

      if (attempts.current >= MAX_ATTEMPTS) {
        setState("timeout");
        return;
      }
      timer = setTimeout(tick, POLL_INTERVAL_MS);
    };

    void tick();
    return () => {
      cancelledPoll = true;
      if (timer) clearTimeout(timer);
    };
  }, [paymentId, cancelled, router]);

  return (
    <div className="w-full max-w-sm text-center" aria-live="polite">
      {(state === "confirming" || state === "success") && (
        <>
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-brand-gold" />
          <h1 className="mt-6 font-display text-2xl uppercase">
            {state === "success" ? tr("Payment confirmed") : tr("Confirming payment")}
          </h1>
          <p className="mt-2 text-sm text-gray-400">
            {state === "success"
              ? tr("Taking you back to your show.")
              : tr("This usually takes a few seconds. Please keep this page open.")}
          </p>
          <p className="mt-3 text-xs text-gray-500">
            {tr("One-time payment. Does not auto-renew.")}
          </p>
        </>
      )}

      {(state === "failed" || state === "expired" || state === "cancelled") && (
        <>
          <h1 className="font-display text-2xl uppercase">
            {state === "cancelled"
              ? tr("Payment cancelled")
              : state === "expired"
                ? tr("Payment expired")
                : tr("Payment not completed")}
          </h1>
          <p className="mt-2 text-sm text-gray-400">
            {tr("Access wasn't unlocked. You can try M-Pesa again any time.")}
          </p>
          <p className="mt-2 text-xs text-gray-500">{tr("One-time payment. Does not auto-renew.")}</p>
          <Link
            href="/"
            className="mt-6 inline-flex min-h-[48px] items-center justify-center rounded-full bg-brand-gold text-brand-ink px-6 text-sm font-semibold"
          >
            {tr("Try again")}
          </Link>
        </>
      )}

      {state === "timeout" && (
        <>
          <h1 className="font-display text-2xl uppercase">{tr("Still confirming")}</h1>
          <p className="mt-2 text-sm text-gray-400">
            {tr("We haven't received confirmation yet. If you completed payment, access will unlock automatically within a few minutes — refresh this page or reopen the episode.")}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-6 inline-flex min-h-[48px] items-center justify-center rounded-full bg-brand-gold text-brand-ink px-6 text-sm font-semibold"
          >
            {tr("Check again")}
          </button>
        </>
      )}

      {state === "auth_required" && (
        <>
          <h1 className="font-display text-2xl uppercase">{tr("Sign in to confirm")}</h1>
          <p className="mt-2 text-sm text-gray-400">
            {tr("Sign in with the same account you used to start checkout.")}
          </p>
          <Link
            href={`/auth/sign-in?redirect=${encodeURIComponent(
              `/payments/mpesa/return?payment_id=${paymentId}`
            )}`}
            className="mt-6 inline-flex min-h-[48px] items-center justify-center rounded-full bg-brand-gold text-brand-ink px-6 text-sm font-semibold"
          >
            {tr("Sign in")}
          </Link>
        </>
      )}

      {state === "not_found" && (
        <>
          <h1 className="font-display text-2xl uppercase">{tr("Payment not found")}</h1>
          <p className="mt-2 text-sm text-gray-400">{tr("This checkout link is invalid or expired.")}</p>
          <Link
            href="/"
            className="mt-6 inline-flex min-h-[48px] items-center justify-center rounded-full bg-brand-gold text-brand-ink px-6 text-sm font-semibold"
          >
            {tr("Back to ReelWalia")}
          </Link>
        </>
      )}
    </div>
  );
}
