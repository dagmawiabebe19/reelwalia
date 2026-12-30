"use client";

import { useState } from "react";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { formatUsd, getPlanDisplay, type StripePlanKey } from "@/lib/stripe/plans";
import { LOCALE_NAMES, LOCALE_TAGS } from "@/lib/i18n/config";
import type { Translator } from "@/lib/i18n/translate";
import type { PriceRegion } from "@/lib/stripe/regions";
import { useT } from "#i18n";

export type TelebirrStepLanguage = "am" | "en";

interface StepCopy {
  title: string;
  steps: readonly [string, string, string, string];
  note: string;
  continueLabel: string;
  redirecting: string;
  back: string;
  privacy: string;
  retry: string;
  switchTo: string;
  plans: Record<StripePlanKey, { label: string; suffix: string; renewal: string }>;
}

export const TELEBIRR_STEP_COPY: Record<TelebirrStepLanguage, StepCopy> = {
  am: {
    title: "በቴሌብር ሂሳብዎ ይክፈሉ",
    steps: [
      "የቴሌብር ሱፐር አፕን ከፍተው ቨርቹዋል ማስተርካርድን ይፈልጉ።",
      "ካርድዎን ያውጡ። ካርድ ካለዎት ይህን ይዝለሉ።",
      "ሂሳብዎ የፕላኑን ዋጋ እንደሚሸፍን ያረጋግጡ። ክፍያው በራሱ ስለሚታደስ ሂሳብዎ በቂ መሆኑን ያረጋግጡ።",
      "«ወደ ክፍያ ቀጥል»ን ተጭነው የካርድ ቁጥሩን፣ የሚያበቃበትን ቀን እና CVV ያስገቡ። ከተጠየቁ ክፍያውን ያጽድቁ።",
    ],
    note: "ክፍያው ከቴሌብር ካርድዎ በአሜሪካ ዶላር ይቆረጣል። እስኪሰርዙት ድረስ በራሱ ይታደሳል።",
    continueLabel: "ወደ ክፍያ ቀጥል",
    redirecting: "በማዛወር ላይ…",
    back: "ተመለስ",
    privacy:
      "ReelWalia የቴሌብር ፒንዎን ወይም የካርድ መረጃዎን አይጠይቅም። መረጃውን የሚያስገቡት በStripe ደህንነቱ በተጠበቀ የክፍያ ገጽ ላይ ብቻ ነው።",
    retry: "ክፍያው አልተጠናቀቀም። የቴሌብር ሂሳብዎን አረጋግጠው እንደገና ይሞክሩ።",
    switchTo: "English",
    plans: {
      "1week": { label: "የ1 ሳምንት ፕላን", suffix: "/በሳምንት", renewal: "በየሳምንቱ ይታደሳል" },
      "2week": { label: "የ2 ሳምንት ፕላን", suffix: "/በ2 ሳምንት", renewal: "በየ2 ሳምንቱ ይታደሳል" },
      "1month": { label: "የ1 ወር ፕላን", suffix: "/በወር", renewal: "በየወሩ ይታደሳል" },
    },
  },
  en: {
    title: "Pay with your telebirr balance",
    steps: [
      "Open the telebirr SuperApp and find the virtual Mastercard.",
      "Get your card. Already have one? Skip this.",
      "Make sure your balance covers the plan. It renews automatically, so keep it topped up.",
      "Tap Continue and enter the card number, expiry date and CVV. Approve the payment if asked.",
    ],
    note: "Charged in US dollars to your telebirr card. Renews automatically until you cancel.",
    continueLabel: "Continue to payment",
    redirecting: "Redirecting…",
    back: "Back",
    privacy:
      "We never ask for your telebirr PIN or card details on ReelWalia — you enter them on Stripe's secure checkout.",
    retry: "Payment not completed. Check your telebirr balance and try again.",
    switchTo: "አማርኛ",
    plans: {
      "1week": { label: "1-WEEK", suffix: "/week", renewal: "Renews weekly" },
      "2week": { label: "2-WEEK", suffix: "/2 weeks", renewal: "Renews every 2 weeks" },
      "1month": { label: "1-MONTH", suffix: "/month", renewal: "Renews monthly" },
    },
  },
};

/**
 * Amharic plus the site's own language. On the Amharic and English sites the second one is
 * English, as before; elsewhere the English copy is run through the site's translations.
 */
function localizeCopy(copy: StepCopy, tr: Translator): StepCopy {
  if (tr.locale === "am" || tr.locale === "en") return copy;
  const plan = (p: StepCopy["plans"][StripePlanKey]) => ({
    label: tr(p.label),
    suffix: tr(p.suffix),
    renewal: tr(p.renewal),
  });
  const [a, b, c, d] = copy.steps;
  return {
    ...copy,
    title: tr(copy.title),
    steps: [tr(a), tr(b), tr(c), tr(d)],
    note: tr(copy.note),
    continueLabel: tr(copy.continueLabel),
    redirecting: tr(copy.redirecting),
    back: tr(copy.back),
    privacy: tr(copy.privacy),
    retry: tr(copy.retry),
    plans: { "1week": plan(copy.plans["1week"]), "2week": plan(copy.plans["2week"]), "1month": plan(copy.plans["1month"]) },
  };
}

export function TelebirrMastercardStep({
  plan,
  region = "standard",
  loading,
  error,
  showRetry,
  onContinue,
  onBack,
  initialLanguage,
}: {
  plan: StripePlanKey;
  region?: PriceRegion;
  loading: boolean;
  /** Checkout error from the server, shown as-is. */
  error: string | null;
  /** Viewer came back from a cancelled checkout. */
  showRetry: boolean;
  onContinue: (language: TelebirrStepLanguage) => void;
  onBack: () => void;
  initialLanguage?: TelebirrStepLanguage;
}) {
  const tr = useT();
  const [lang, setLang] = useState<TelebirrStepLanguage>(
    initialLanguage ?? (tr.locale === "am" || tr.locale === "en" ? "am" : "en")
  );
  const siteLocale = tr.locale === "am" ? "en" : tr.locale;
  const copy = lang === "am" ? TELEBIRR_STEP_COPY.am : localizeCopy(TELEBIRR_STEP_COPY.en, tr);
  const display = getPlanDisplay(plan, region);
  const planCopy = copy.plans[plan];
  const message = error ?? (showRetry ? copy.retry : null);

  return (
    <div className="mt-1" data-telebirr-step lang={lang === "am" ? "am" : LOCALE_TAGS[siteLocale]}>
      <div className="flex items-start justify-between gap-3">
        <h2
          id="paywall-title"
          className="font-display text-[1.65rem] font-black leading-[1.15] sm:text-2xl"
        >
          <span className="bg-gradient-to-b from-white via-zinc-100 to-zinc-400 bg-clip-text text-transparent">
            {copy.title}
          </span>
        </h2>
        <button
          type="button"
          onClick={() => setLang(lang === "am" ? "en" : "am")}
          lang={lang === "am" ? LOCALE_TAGS[siteLocale] : "am"}
          data-telebirr-lang-toggle
          className="mt-1 shrink-0 rounded-full border border-white/15 px-3 py-1.5 text-xs font-semibold text-zinc-200 transition hover:border-white/30 hover:text-white"
        >
          {lang === "am" ? LOCALE_NAMES[siteLocale] : copy.switchTo}
        </button>
      </div>

      <p className="mt-3 text-sm font-semibold text-white" data-telebirr-price>
        {planCopy.label} · {formatUsd(display.amount)} USD
        {planCopy.suffix}
      </p>
      <p className="mt-1 text-xs text-zinc-400">{planCopy.renewal}</p>

      <ol className="mt-5 space-y-3">
        {copy.steps.map((text, i) => (
          <li key={text} className="flex gap-3 text-sm leading-snug text-zinc-200">
            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-gold/20 text-xs font-bold text-brand-gold">
              {i + 1}
            </span>
            <span>{text}</span>
          </li>
        ))}
      </ol>

      <p className="mt-4 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2.5 text-[12px] leading-snug text-zinc-400">
        {copy.note}
      </p>

      {message && (
        <p className="mt-4 text-sm text-red-400" role="alert">
          {tr.maybe(message)}
        </p>
      )}

      <button
        type="button"
        disabled={loading}
        onClick={() => onContinue(lang)}
        className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-brand-gold via-brand-gold-light to-brand-gold py-4 text-base font-extrabold tracking-wide text-brand-ink shadow-[0_8px_32px_rgba(245,165,36,0.45)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {loading ? (
          <>
            <LoadingSpinner className="h-5 w-5" label={tr("Redirecting to checkout")} />
            {copy.redirecting}
          </>
        ) : (
          copy.continueLabel
        )}
      </button>

      <button
        type="button"
        disabled={loading}
        onClick={onBack}
        className="mt-3 flex w-full items-center justify-center rounded-xl border border-white/15 py-3.5 text-sm font-semibold text-zinc-300 transition hover:border-white/30 hover:text-white disabled:opacity-50"
      >
        {copy.back}
      </button>

      <p className="mt-4 text-center text-[11px] leading-snug text-zinc-500">{copy.privacy}</p>
    </div>
  );
}
