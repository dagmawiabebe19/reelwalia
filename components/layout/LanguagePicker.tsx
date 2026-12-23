"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import {
  LOCALES,
  LOCALE_COOKIE,
  LOCALE_COOKIE_MAX_AGE,
  LOCALE_NAMES,
  LOCALE_PARAM,
  LOCALE_TAGS,
} from "@/lib/i18n/config";
import { useT } from "#i18n";

/** A native select: phones show their own picker, and it works with a keyboard and screen readers. */
export function LanguagePicker({ className = "" }: { className?: string }) {
  const tr = useT();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const choose = (locale: string) => {
    document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=${LOCALE_COOKIE_MAX_AGE}; SameSite=Lax`;
    const url = new URL(window.location.href);
    if (url.searchParams.has(LOCALE_PARAM)) {
      // The link's language would win again on refresh, so drop it.
      url.searchParams.delete(LOCALE_PARAM);
      window.location.replace(url.toString());
      return;
    }
    startTransition(() => router.refresh());
  };

  return (
    <span className={`relative inline-flex min-h-11 items-center ${className}`}>
      <svg
        viewBox="0 0 24 24"
        className="pointer-events-none absolute left-3 h-4 w-4 text-zinc-400"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.7}
        aria-hidden
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9S9.4 5.6 12 3Z" />
      </svg>
      <select
        aria-label={tr("Language")}
        data-language-picker
        value={tr.locale}
        disabled={pending}
        onChange={(e) => choose(e.target.value)}
        className="h-11 w-full cursor-pointer appearance-none rounded-lg border border-white/10 bg-black py-2 pl-9 pr-8 text-base text-zinc-300 transition hover:border-white/25 hover:text-white disabled:opacity-60 sm:text-sm"
      >
        {LOCALES.map((locale) => (
          <option key={locale} value={locale} lang={LOCALE_TAGS[locale]}>
            {LOCALE_NAMES[locale]}
          </option>
        ))}
      </select>
      <svg viewBox="0 0 20 20" className="pointer-events-none absolute right-2.5 h-4 w-4 text-zinc-500" fill="none" aria-hidden>
        <path d="M5.5 7.5 10 12l4.5-4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    </span>
  );
}
