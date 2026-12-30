"use client";

import { useEffect, useState } from "react";
import { PaywallModal } from "@/components/PaywallModal";
import { OFFERED_PLAN_KEY, formatUsd, getPlanDisplay } from "@/lib/stripe/plans";
import { priceRegionForCountry } from "@/lib/stripe/regions";
import { usePaywallOpen, useSyncPaywallOpen } from "@/components/watch/PaywallOpenContext";
import { readCheckoutRetryGuide, type CheckoutRetryGuide } from "@/lib/stripe/checkout-hints";
import { useT } from "#i18n";

interface SubscribeBannerProps {
  episodeId: string;
  seriesSlug: string;
  isAuthenticated: boolean;
  placement?: "viewport" | "below-player";
  episodeNumbers?: number[];
}

export function SubscribeBanner({
  episodeId,
  seriesSlug,
  isAuthenticated,
  placement = "viewport",
  episodeNumbers,
}: SubscribeBannerProps) {
  const tr = useT();
  const [modalOpen, setModalOpen] = useState(false);
  const [retryGuide, setRetryGuide] = useState<CheckoutRetryGuide | null>(null);
  const { isPaywallOpen, viewerCountry } = usePaywallOpen();
  const plan = getPlanDisplay(OFFERED_PLAN_KEY, priceRegionForCountry(viewerCountry));
  const priceLabel = `${formatUsd(plan.amount)} USD${tr(plan.priceSuffix)}`;
  useSyncPaywallOpen(modalOpen);

  useEffect(() => {
    const guide = readCheckoutRetryGuide(new URLSearchParams(window.location.search));
    if (guide) {
      setRetryGuide(guide);
      setModalOpen(true);
    }
  }, []);

  const openPaywall = () => setModalOpen(true);
  const isBelowPlayer = placement === "below-player";
  const mobileBarClass = isBelowPlayer
    ? ""
    : "fixed inset-x-0 bottom-0 z-40 border-t border-white/15 bg-black/90 backdrop-blur-md px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 animate-subscribe-slide-up lg:hidden";
  const desktopPillClass = isBelowPlayer
    ? ""
    : "fixed bottom-4 right-4 z-40 hidden w-full max-w-[320px] animate-subscribe-fade-in rounded-2xl border border-white/15 bg-black/90 p-4 backdrop-blur-md lg:block";

  return (
    <>
      {!isPaywallOpen && (
        <>
          {isBelowPlayer ? (
            <div
              className="mt-4 w-full animate-subscribe-slide-up rounded-2xl border border-white/15 bg-black/90 p-4 backdrop-blur-md"
              data-subscribe-banner="below-player"
              role="region"
              aria-label={tr("Subscribe to unlock all episodes")}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-xs uppercase tracking-wide text-white/70">
                    {tr("UNLOCK ALL EPISODES")}
                  </p>
                  <p className="text-sm font-semibold text-white">{priceLabel}</p>
                </div>
                <button
                  type="button"
                  onClick={openPaywall}
                  aria-label={tr("Get full access to all episodes")}
                  className="min-h-11 shrink-0 rounded-full bg-obsidian-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-obsidian-red-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-obsidian-red focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:ml-auto"
                >
                  {tr("Get Full Access")}
                </button>
              </div>
            </div>
          ) : (
            <>
          {/* Mobile: sticky bottom bar */}
          <div
            className={mobileBarClass}
            data-subscribe-banner="viewport"
            role="region"
            aria-label={tr("Subscribe to unlock all episodes")}
          >
            <div className="mx-auto flex max-w-lg items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs uppercase tracking-wide text-white/70">
                  {tr("UNLOCK ALL EPISODES")}
                </p>
                <p className="text-sm font-semibold text-white">{priceLabel}</p>
              </div>
              <button
                type="button"
                onClick={openPaywall}
                aria-label={tr("Get full access to all episodes")}
                className="min-h-11 shrink-0 rounded-full bg-obsidian-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-obsidian-red-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-obsidian-red focus-visible:ring-offset-2 focus-visible:ring-offset-black"
              >
                {tr("Get Full Access")}
              </button>
            </div>
          </div>

          {/* Desktop: floating bottom-right pill */}
          <div
            className={desktopPillClass}
            data-subscribe-banner="viewport"
            role="region"
            aria-label={tr("Subscribe to unlock all episodes")}
          >
            <p className="text-xs uppercase tracking-wide text-white/70">
              {tr("UNLOCK ALL EPISODES")}
            </p>
            <p className="mt-1 text-sm font-semibold text-white">{priceLabel}</p>
            <button
              type="button"
              onClick={openPaywall}
              aria-label={tr("Get full access to all episodes")}
              className="mt-3 min-h-11 w-full rounded-full bg-obsidian-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-obsidian-red-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-obsidian-red focus-visible:ring-offset-2 focus-visible:ring-offset-black"
            >
              {tr("Get Full Access")}
            </button>
          </div>
            </>
          )}
        </>
      )}

      <PaywallModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        episodeId={episodeId}
        seriesSlug={seriesSlug}
        trigger="persistent_cta"
        episodeNumbers={episodeNumbers}
        isAuthenticated={isAuthenticated}
        retryGuide={retryGuide}
      />
    </>
  );
}
