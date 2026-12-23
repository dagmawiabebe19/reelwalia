"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { PaywallModal } from "@/components/PaywallModal";
import type { PaywallTrigger } from "@/lib/analytics/funnel";
import { useSyncPaywallOpen } from "@/components/watch/PaywallOpenContext";
import { readCheckoutRetryGuide } from "@/lib/stripe/checkout-hints";
import { useT } from "#i18n";

interface WatchPaywallProps {
  episodeId: string;
  seriesSlug: string;
  posterUrl: string | null;
  seriesTitle: string;
  episodeNumber: number;
  showPaywall: boolean;
  isAuthenticated: boolean;
}

function WatchPaywallInner({
  episodeId,
  seriesSlug,
  posterUrl,
  seriesTitle,
  episodeNumber,
  showPaywall,
  isAuthenticated,
}: WatchPaywallProps) {
  const tr = useT();
  const searchParams = useSearchParams();
  const subscribed = searchParams.get("subscribed") === "true";
  const retryGuide = readCheckoutRetryGuide(new URLSearchParams(searchParams.toString()));
  const [modalOpen, setModalOpen] = useState(
    (showPaywall && !subscribed) || Boolean(retryGuide)
  );
  const [paywallTrigger, setPaywallTrigger] = useState<PaywallTrigger>(
    "direct_navigation"
  );

  useEffect(() => {
    if (subscribed) setModalOpen(false);
  }, [subscribed]);

  useEffect(() => {
    if (retryGuide && !subscribed) setModalOpen(true);
  }, [retryGuide, subscribed]);

  useSyncPaywallOpen(modalOpen);

  return (
    <>
      <div className="relative mx-auto aspect-[9/16] w-full max-w-md overflow-hidden rounded-xl border border-white/[0.08]">
        {posterUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={posterUrl}
            alt=""
            className="h-full w-full scale-105 object-cover blur-xl brightness-50"
          />
        ) : (
          <div className="h-full w-full bg-zinc-950" />
        )}
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/40 p-6 text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full border border-white/20 bg-black/60">
            <svg viewBox="0 0 24 24" className="h-7 w-7 text-obsidian-red" fill="currentColor">
              <path d="M18 8h-1V6a5 5 0 00-10 0v2H6a2 2 0 00-2 2v8a2 2 0 002 2h12a2 2 0 002-2v-8a2 2 0 00-2-2zm-6 9a2 2 0 110-4 2 2 0 010 4zm3.1-9H8.9V6a3.1 3.1 0 016.2 0v2z" />
            </svg>
          </div>
          <p className="text-xs uppercase tracking-widest text-gray-400">{seriesTitle}</p>
          <p className="mt-1 font-display text-lg uppercase">{tr("Episode {0}", [episodeNumber])}</p>
          {showPaywall && !modalOpen && (
            <button
              type="button"
              onClick={() => {
                setPaywallTrigger("locked_episode_click");
                setModalOpen(true);
              }}
              className="rw-btn-primary mt-4"
            >
              {tr("Subscribe to watch")}
            </button>
          )}
        </div>
      </div>

      <PaywallModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        episodeId={episodeId}
        seriesSlug={seriesSlug}
        trigger={paywallTrigger}
        isAuthenticated={isAuthenticated}
        retryGuide={retryGuide}
      />
    </>
  );
}

export function WatchPaywall(props: WatchPaywallProps) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto aspect-[9/16] w-full max-w-md rounded-xl bg-zinc-950" />
      }
    >
      <WatchPaywallInner {...props} />
    </Suspense>
  );
}
