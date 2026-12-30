"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatUsd, getPlanDisplay } from "@/lib/stripe/plans";
import { priceRegionForCountry, type PriceRegion } from "@/lib/stripe/regions";
import {
  PAYWALL_INCLUDED,
  PAYWALL_SOCIAL_PROOF,
  PAYWALL_CATALOG_HEADING,
  PAYWALL_PROVIDER_HEADING,
  paywallCopyForVariant,
  publishedPaywallTestimonials,
  type PaywallCopyVariant,
} from "@/lib/paywall-copy";
import {
  trackMpesaGlobalPayContinueTapped,
  trackMpesaGlobalPayOptionTapped,
  trackMpesaGlobalPayOptionViewed,
  trackPaywallViewed,
  trackTelebirrMastercardContinueTapped,
  trackTelebirrMastercardOptionTapped,
  trackTelebirrMastercardOptionViewed,
  trackSubscriptionCheckoutStarted,
  type PaywallTrigger,
} from "@/lib/analytics/funnel";
import { reportAnalyticsEvent } from "@/lib/analytics/client-event";
import { ReelWaliaLogo } from "@/components/brand/ReelWaliaLogo";
import { usePaywallOpen } from "@/components/watch/PaywallOpenContext";
import type { PaywallCatalogPoster } from "@/lib/paywall-catalog";
import {
  getChapaPlan,
  type PaymentAvailability,
  type PaymentProvider,
  type PlanKey,
} from "@/lib/payments/pricing";
import { startChapaCheckout } from "@/lib/payments/chapa/start-checkout";
import {
  MPESA_GLOBALPAY_HINT,
  TELEBIRR_MASTERCARD_HINT,
  type CheckoutRetryGuide,
  type StripePaymentHint,
} from "@/lib/stripe/checkout-hints";
import {
  checkoutProviderFor,
  paywallProviderState,
  resolveInitialProvider,
  type PaywallOption,
} from "@/lib/paywall/provider-state";
import { resolvePaywallPromo } from "@/lib/paywall/promo";
import { PaywallCheckoutCta } from "@/components/paywall/PaywallCheckoutCta";
import { DEFAULT_PAYWALL_PLAN, PaywallPlanList } from "@/components/paywall/PaywallPlanList";
import { MpesaGlobalPayStep } from "@/components/paywall/MpesaGlobalPayStep";
import {
  TelebirrMastercardStep,
  type TelebirrStepLanguage,
} from "@/components/paywall/TelebirrMastercardStep";
import { PosterImage } from "@/components/ui/PosterImage";
import { PaywallPromoBanner } from "@/components/paywall/PaywallPromoBanner";
import { PaywallProviderPicker } from "@/components/paywall/PaywallProviderPicker";
import { SeasonSummary } from "@/components/watch/SeasonLabel";
import { useT } from "#i18n";

interface PaywallModalProps {
  open: boolean;
  onClose: () => void;
  episodeId?: string;
  seriesSlug?: string;
  trigger?: PaywallTrigger;
  copyVariant?: PaywallCopyVariant;
  moreEpisodesComingSoon?: boolean;
  isAuthenticated?: boolean;
  /** Released episodes of this series, to show what each season has today. */
  episodeNumbers?: number[];
  /** Reopen this wallet guide after a cancelled Stripe checkout. */
  retryGuide?: CheckoutRetryGuide | null;
}

const MPESA_RETRY_MESSAGE =
  "Payment not completed. Check your M-Pesa balance and get a new CVV, then try again.";

function BenefitIcon({ id }: { id: string }) {
  const className = "h-5 w-5 shrink-0 text-obsidian-red";
  if (id === "unlimited") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
        <path d="M4 6a2 2 0 012-2h12a2 2 0 012 2v9a2 2 0 01-2 2h-5l-3 3v-3H6a2 2 0 01-2-2V6zm3 3v2h10V9H7z" />
      </svg>
    );
  }
  if (id === "devices") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
        <path d="M4 5a2 2 0 012-2h8a2 2 0 012 2v10H4V5zm14 2h2a2 2 0 012 2v8a2 2 0 01-2 2h-6v-2h6V9h-2V7z" />
      </svg>
    );
  }
  if (id === "hd") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
        <path d="M3 6a2 2 0 012-2h14a2 2 0 012 2v10a2 2 0 01-2 2h-5v2h2v2H8v-2h2v-2H5a2 2 0 01-2-2V6zm4 3v4h2V9H7zm4 0v4h1.5a1.5 1.5 0 000-3H13V9h-2zm2 2.5h.5a.5.5 0 000-1H13v1z" />
      </svg>
    );
  }
  if (id === "no-ads") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
        <path d="M3.28 2.22L2.22 3.28l4.4 4.4L3 12v2h3.5L12 20v-5.59l6.72 6.72 1.06-1.06L3.28 2.22zM14 8.83V4l-3.17 3.17L14 8.83zM16.5 12.67L19 10h2v4h-2l-.5-.4-2-1.6z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M12 3l2.1 6.4H21l-5.4 3.9 2.1 6.4L12 16.8 6.3 19.7l2.1-6.4L3 9.4h6.9L12 3z" />
    </svg>
  );
}

async function startStripeCheckout(input: {
  plan: PlanKey;
  episodeId?: string;
  paymentHint?: string | null;
  priceRegion: PriceRegion;
}): Promise<{ ok: true; url: string } | { ok: false; message: string; providerUnavailable?: boolean }> {
  const res = await fetch("/api/stripe/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      plan: input.plan,
      episodeId: input.episodeId,
      priceRegion: input.priceRegion,
      ...(input.paymentHint ? { paymentHint: input.paymentHint } : {}),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    url?: string;
    error?: string;
    code?: string;
  };
  if (data.code === "provider_unavailable") {
    return { ok: false, message: data.error ?? "Unavailable", providerUnavailable: true };
  }
  if (!res.ok || !data.url) {
    return { ok: false, message: data.error ?? "Checkout failed" };
  }
  return { ok: true, url: data.url };
}

export function PaywallModal({
  open,
  onClose,
  episodeId,
  seriesSlug,
  trigger,
  copyVariant = "default",
  moreEpisodesComingSoon = false,
  isAuthenticated = false,
  episodeNumbers,
  retryGuide = null,
}: PaywallModalProps) {
  const tr = useT();
  const selected: PlanKey = DEFAULT_PAYWALL_PLAN;
  /** Viewer elsewhere says their card is Ethiopian or Kenyan. Stripe checks it before charging. */
  const [regionalCard, setRegionalCard] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guideError, setGuideError] = useState<string | null>(null);
  const [step, setStep] = useState<"main" | "mpesa_guide" | "telebirr_guide">("main");
  const [telebirrRetry, setTelebirrRetry] = useState(false);
  const [catalogPosters, setCatalogPosters] = useState<PaywallCatalogPoster[]>([]);
  const paywallViewedRef = useRef(false);
  const mpesaOptionViewedRef = useRef(false);
  const telebirrOptionViewedRef = useRef(false);
  const checkoutStartedRef = useRef(false);
  const catalogFetchedRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const {
    catalogPosters: contextPosters,
    defaultPaymentProvider,
    paymentAvailability,
    viewerCountry,
  } = usePaywallOpen();

  const [rejected, setRejected] = useState<Partial<Record<PaymentProvider, true>>>({});
  // dLocal availability stays in paymentAvailability.mpesa but GlobalPay does not use it.
  const availability: PaymentAvailability = {
    stripe: paymentAvailability.stripe && !rejected.stripe,
    chapa: paymentAvailability.chapa && !rejected.chapa,
    mpesa: paymentAvailability.mpesa && !rejected.mpesa,
  };
  const [provider, setProvider] = useState<PaywallOption | null>(() =>
    resolveInitialProvider(defaultPaymentProvider, paymentAvailability, viewerCountry)
  );
  const providerState = paywallProviderState({
    availability,
    selected: provider,
    country: viewerCountry,
  });

  // Both wallets issue Ethiopian or Kenyan cards, so they use the regional price from anywhere.
  const region: PriceRegion =
    regionalCard || providerState.selected === "mpesa" || providerState.selected === "telebirr"
      ? "regional"
      : priceRegionForCountry(viewerCountry);

  useEffect(() => {
    if (!open) return;
    const sync = () => {
      const fsEl = document.fullscreenElement;
      setPortalTarget(fsEl instanceof HTMLElement ? fsEl : document.body);
    };
    sync();
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, [open]);

  useEffect(() => {
    if (!open) {
      paywallViewedRef.current = false;
      mpesaOptionViewedRef.current = false;
      telebirrOptionViewedRef.current = false;
      checkoutStartedRef.current = false;
      setStep("main");
      setGuideError(null);
      setTelebirrRetry(false);
      setError(null);
      return;
    }

    if (retryGuide === "mpesa") {
      setProvider("mpesa");
      setStep("mpesa_guide");
      setGuideError(MPESA_RETRY_MESSAGE);
    } else if (retryGuide === "telebirr") {
      setProvider("telebirr");
      setStep("telebirr_guide");
      setGuideError(null);
      setTelebirrRetry(true);
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose, retryGuide]);

  useEffect(() => {
    if (!open || paywallViewedRef.current || !trigger || !episodeId || !seriesSlug) {
      return;
    }
    paywallViewedRef.current = true;
    trackPaywallViewed({
      episode_id: episodeId,
      series_slug: seriesSlug,
      trigger,
    });
    reportAnalyticsEvent({ eventType: "paywall_hit", episodeId });
  }, [open, trigger, episodeId, seriesSlug]);

  useEffect(() => {
    if (!open || mpesaOptionViewedRef.current) return;
    const offered = providerState.tabs.some((t) => t.id === "mpesa" && !t.disabled);
    if (!offered) return;
    mpesaOptionViewedRef.current = true;
    trackMpesaGlobalPayOptionViewed({
      episode_id: episodeId,
      series_slug: seriesSlug,
    });
  }, [open, providerState.tabs, episodeId, seriesSlug]);

  useEffect(() => {
    if (!open || telebirrOptionViewedRef.current) return;
    const offered = providerState.tabs.some((t) => t.id === "telebirr" && !t.disabled);
    if (!offered) return;
    telebirrOptionViewedRef.current = true;
    trackTelebirrMastercardOptionViewed({
      episode_id: episodeId,
      series_slug: seriesSlug,
      payment_hint: TELEBIRR_MASTERCARD_HINT,
    });
  }, [open, providerState.tabs, episodeId, seriesSlug]);

  useEffect(() => {
    if (!open) return;
    if (contextPosters.length > 0) {
      setCatalogPosters(contextPosters);
      return;
    }
    if (catalogFetchedRef.current) return;
    catalogFetchedRef.current = true;
    void fetch("/api/paywall/catalog")
      .then((res) => (res.ok ? res.json() : { posters: [] }))
      .then((data: { posters?: PaywallCatalogPoster[] }) => {
        setCatalogPosters(Array.isArray(data.posters) ? data.posters : []);
      })
      .catch(() => {
        catalogFetchedRef.current = false;
      });
  }, [open, contextPosters]);

  useLayoutEffect(() => {
    if (!open) return;
    const panel = scrollRef.current;
    if (!panel) return;
    panel.scrollTop = 0;
    panel.focus({ preventScroll: true });
  }, [open, step]);

  if (!open || !portalTarget) return null;

  const promo = resolvePaywallPromo({
    provider: checkoutProviderFor(providerState.selected),
    plan: selected,
    region,
  });
  const testimonials = publishedPaywallTestimonials();
  const { headline, subhead, note } = paywallCopyForVariant(copyVariant, {
    moreEpisodesComingSoon,
  });
  const showSocial =
    PAYWALL_SOCIAL_PROOF.enabled &&
    (PAYWALL_SOCIAL_PROOF.rating != null || testimonials.length > 0);

  const markProviderUnavailable = (unavailable: PaymentProvider) => {
    checkoutStartedRef.current = false;
    setLoading(false);
    setError(null);
    setRejected((prev) => ({ ...prev, [unavailable]: true }));
  };

  const trackTelebirrTapped = () =>
    trackTelebirrMastercardOptionTapped({
      episode_id: episodeId,
      series_slug: seriesSlug,
      payment_hint: TELEBIRR_MASTERCARD_HINT,
    });

  const selectProvider = (next: PaywallOption) => {
    setProvider(next);
    setError(null);
    if (next === "mpesa") {
      trackMpesaGlobalPayOptionTapped({
        episode_id: episodeId,
        series_slug: seriesSlug,
      });
    }
    if (next === "telebirr") trackTelebirrTapped();
  };

  const inGuide = step === "mpesa_guide" || step === "telebirr_guide";

  const runStripe = async (paymentHint: StripePaymentHint | null) => {
    const plan = getPlanDisplay(selected, region);
    trackSubscriptionCheckoutStarted({
      plan: selected,
      price_amount: plan.amount,
      currency: "usd",
      episode_id: episodeId,
      ...(paymentHint ? { payment_hint: paymentHint } : {}),
    });
    const result = await startStripeCheckout({
      plan: selected,
      episodeId,
      paymentHint,
      priceRegion: region,
    });
    if (result.ok) {
      window.location.href = result.url;
      return;
    }
    checkoutStartedRef.current = false;
    if (result.providerUnavailable) {
      markProviderUnavailable("stripe");
      if (inGuide) setStep("main");
      return;
    }
    if (inGuide) setGuideError(result.message);
    else setError(result.message);
    setLoading(false);
  };

  const handleCheckout = async () => {
    const checkoutProvider = providerState.selected;
    if (!checkoutProvider || checkoutStartedRef.current) return;

    if (checkoutProvider === "mpesa") {
      trackMpesaGlobalPayOptionTapped({
        episode_id: episodeId,
        series_slug: seriesSlug,
      });
      setStep("mpesa_guide");
      setGuideError(null);
      return;
    }

    if (checkoutProvider === "telebirr") {
      trackTelebirrTapped();
      setStep("telebirr_guide");
      setGuideError(null);
      setTelebirrRetry(false);
      return;
    }

    checkoutStartedRef.current = true;
    setLoading(true);
    setError(null);

    if (checkoutProvider === "chapa") {
      if (!isAuthenticated) {
        const here = `${window.location.pathname}${window.location.search}`;
        window.location.href = `/auth/sign-in?redirect=${encodeURIComponent(here)}`;
        return;
      }
      trackSubscriptionCheckoutStarted({
        plan: selected,
        price_amount: getChapaPlan(selected).etbAmount,
        currency: "etb",
        episode_id: episodeId,
      });
      const result = await startChapaCheckout(selected, episodeId);
      if (result.ok) {
        window.location.href = result.url;
        return;
      }
      if (result.providerUnavailable) {
        markProviderUnavailable("chapa");
        return;
      }
      checkoutStartedRef.current = false;
      if (result.authRequired) {
        const here = `${window.location.pathname}${window.location.search}`;
        window.location.href = `/auth/sign-in?redirect=${encodeURIComponent(here)}`;
        return;
      }
      setError(result.message);
      setLoading(false);
      return;
    }

    await runStripe(null);
  };

  const handleMpesaContinue = async () => {
    if (checkoutStartedRef.current) return;
    checkoutStartedRef.current = true;
    setLoading(true);
    setGuideError(null);
    trackMpesaGlobalPayContinueTapped({ plan: selected, episode_id: episodeId });
    await runStripe(MPESA_GLOBALPAY_HINT);
  };

  const handleTelebirrContinue = async (language: TelebirrStepLanguage) => {
    if (checkoutStartedRef.current) return;
    checkoutStartedRef.current = true;
    setLoading(true);
    setGuideError(null);
    setTelebirrRetry(false);
    trackTelebirrMastercardContinueTapped({
      plan: selected,
      episode_id: episodeId,
      payment_hint: TELEBIRR_MASTERCARD_HINT,
      language,
    });
    await runStripe(TELEBIRR_MASTERCARD_HINT);
  };

  const leaveGuide = () => {
    checkoutStartedRef.current = false;
    setLoading(false);
    setGuideError(null);
    setTelebirrRetry(false);
    setStep("main");
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[2147483647] flex items-start justify-center overflow-hidden px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-[max(0.5rem,env(safe-area-inset-top))] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="paywall-title"
    >
      <button
        type="button"
        className="absolute inset-0 bg-black/80 backdrop-blur-sm"
        aria-label={tr("Close paywall backdrop")}
        onClick={onClose}
      />

      <div
        ref={scrollRef}
        tabIndex={-1}
        className="relative max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-1rem)] min-h-0 w-full max-w-[480px] overflow-y-auto overscroll-contain rounded-2xl border border-white/[0.08] bg-black px-5 pb-8 pt-0 shadow-2xl outline-none sm:max-h-[92vh] sm:px-6 sm:pb-8 sm:pt-6"
      >
        <div className="sticky top-0 z-10 -mx-5 mb-5 flex items-start justify-between bg-black px-5 pb-2 pt-5 sm:static sm:mx-0 sm:mb-5 sm:bg-transparent sm:p-0">
          <ReelWaliaLogo variant="lockup" scale="nav" />
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-white/20 p-1.5 text-white hover:bg-white/10"
            aria-label={tr("Close paywall")}
          >
            ✕
          </button>
        </div>

        {step === "mpesa_guide" ? (
          <MpesaGlobalPayStep
            plan={selected}
            region={region}
            loading={loading}
            error={guideError}
            onContinue={() => void handleMpesaContinue()}
            onBack={leaveGuide}
          />
        ) : step === "telebirr_guide" ? (
          <TelebirrMastercardStep
            plan={selected}
            region={region}
            loading={loading}
            error={guideError}
            showRetry={telebirrRetry}
            onContinue={(language) => void handleTelebirrContinue(language)}
            onBack={leaveGuide}
          />
        ) : (
          <>
            <h2
              id="paywall-title"
              className="font-display text-[1.65rem] font-black leading-[1.08] sm:text-2xl"
            >
              <span className="bg-gradient-to-b from-white via-zinc-100 to-zinc-400 bg-clip-text text-transparent [text-shadow:0_2px_24px_rgba(255,255,255,0.12)]">
                {tr.maybe(headline)}
              </span>
            </h2>
            <p className="mt-2.5 text-sm font-medium text-zinc-300">{[subhead, note].filter(Boolean).map((line) => tr.maybe(line)).join(" ")}</p>
            {episodeNumbers && (
              <SeasonSummary seriesSlug={seriesSlug ?? ""} episodeNumbers={episodeNumbers} className="mt-4 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3" />
            )}
            <PaywallPromoBanner promo={promo} />

            <PaywallProviderPicker
              heading={PAYWALL_PROVIDER_HEADING}
              tabs={providerState.tabs}
              selected={providerState.selected}
              onSelect={selectProvider}
              country={viewerCountry}
            />

            <PaywallPlanList
              provider={checkoutProviderFor(providerState.selected) ?? "stripe"}
              region={region}
            />
            {providerState.selected === "stripe" && region === "standard" && (
              <button
                type="button"
                onClick={() => setRegionalCard(true)}
                className="mt-2 flex min-h-11 w-full items-center justify-center text-sm text-zinc-300 underline underline-offset-4 hover:text-white"
              >
                {tr("Card issued in Ethiopia or Kenya? Pay {0}", [
                  formatUsd(getPlanDisplay(selected, "regional").amount),
                ])}
              </button>
            )}
            {region === "regional" && providerState.selected !== "chapa" && (
              <p className="mt-3 text-center text-sm text-zinc-300">
                {tr("This price needs a card issued in Ethiopia or Kenya. We check it before charging.")}
              </p>
            )}

            <div className="mt-6 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-widest text-zinc-500">
                {tr("What's included")}
              </p>
              <ul className="space-y-2.5">
                {PAYWALL_INCLUDED.map((row) => (
                  <li key={row.id} className="flex items-center gap-3 text-sm text-zinc-200">
                    <BenefitIcon id={row.id} />
                    <span>{tr.maybe(row.label)}</span>
                  </li>
                ))}
              </ul>
            </div>

            {catalogPosters.length >= 2 && (
              <div className="mt-6 space-y-3">
                <p className="text-xs font-semibold uppercase tracking-widest text-zinc-500">
                  {tr.maybe(PAYWALL_CATALOG_HEADING)}
                </p>
                <div className="grid grid-cols-3 gap-2 pb-1">
                  {catalogPosters.map((item) => (
                    <div
                      key={item.id}
                      className="relative aspect-[2/3] overflow-hidden rounded-md border border-white/[0.08] bg-zinc-950"
                    >
                      <PosterImage src={item.posterUrl} alt={item.title} sizes="140px" className="object-cover" />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {showSocial && (
              <div className="mt-6 rounded-xl border border-white/[0.08] bg-white/[0.03] p-4">
                {PAYWALL_SOCIAL_PROOF.rating != null && (
                  <p className="text-sm font-medium text-white">
                    <span className="text-obsidian-red" aria-hidden>
                      ★★★★★
                    </span>{" "}
                    {PAYWALL_SOCIAL_PROOF.rating.toFixed(1)}
                    {PAYWALL_SOCIAL_PROOF.ratingCaption
                      ? ` · ${PAYWALL_SOCIAL_PROOF.ratingCaption}`
                      : ""}
                  </p>
                )}
                {testimonials.length > 0 && (
                  <ul
                    className={`space-y-3 ${PAYWALL_SOCIAL_PROOF.rating != null ? "mt-3" : ""}`}
                  >
                    {testimonials.map((t) => (
                      <li key={t.quote} className="text-sm text-zinc-300">
                        <p>“{t.quote}”</p>
                        {t.attribution.trim() && (
                          <p className="mt-1 text-xs text-zinc-500">{t.attribution}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <PaywallCheckoutCta
              state={providerState}
              plan={selected}
              region={region}
              loading={loading}
              error={error}
              isAuthenticated={isAuthenticated}
              onCheckout={() => void handleCheckout()}
            />
          </>
        )}
      </div>
    </div>,
    portalTarget
  );
}
