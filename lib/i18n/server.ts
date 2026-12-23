import "server-only";

import type { Metadata } from "next";
import { cookies, headers, type UnsafeUnwrappedCookies, type UnsafeUnwrappedHeaders } from "next/headers";
import {
  DEFAULT_LOCALE,
  LOCALES,
  LOCALE_COOKIE,
  LOCALE_PARAM,
  LOCALE_TAGS,
  resolveLocale,
  type Locale,
} from "@/lib/i18n/config";
import { MESSAGES } from "@/lib/i18n/messages";
import { createTranslator, type Messages, type Translator } from "@/lib/i18n/translate";

export function getLocale(): Locale {
  return resolveLocale({
    cookie: (cookies() as unknown as UnsafeUnwrappedCookies).get(LOCALE_COOKIE)?.value,
    acceptLanguage: (headers() as unknown as UnsafeUnwrappedHeaders).get("accept-language"),
  });
}

export function getMessages(locale: Locale): Messages {
  return MESSAGES[locale] ?? {};
}

export function getT(): Translator {
  const locale = getLocale();
  return createTranslator(locale, getMessages(locale));
}

/** Same name as the browser hook, so shared components can import "#i18n" in either place. */
export const useT = getT;

/** Tells search engines which languages a page comes in. */
export function languageAlternates(path: string): Metadata["alternates"] {
  const locale = getLocale();
  return {
    canonical: locale === DEFAULT_LOCALE ? path : `${path}?${LOCALE_PARAM}=${locale}`,
    languages: {
      ...Object.fromEntries(
        LOCALES.map((l) => [LOCALE_TAGS[l], l === DEFAULT_LOCALE ? path : `${path}?${LOCALE_PARAM}=${l}`])
      ),
      "x-default": path,
    },
  };
}
