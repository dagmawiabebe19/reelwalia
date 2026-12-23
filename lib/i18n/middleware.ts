import type { NextRequest, NextResponse } from "next/server";
import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE, LOCALE_PARAM, parseLocale, type Locale } from "@/lib/i18n/config";

/**
 * `?lang=am` links: put the choice on the request first, so this very page renders in it.
 * Call before updateSession, which forwards the request's cookies to the page.
 */
export function readLocaleParam(request: NextRequest): Locale | null {
  const locale = parseLocale(request.nextUrl.searchParams.get(LOCALE_PARAM));
  if (locale) request.cookies.set(LOCALE_COOKIE, locale);
  return locale;
}

export function applyLocaleCookie(response: NextResponse, locale: Locale | null): NextResponse {
  if (locale) {
    response.cookies.set(LOCALE_COOKIE, locale, {
      path: "/",
      maxAge: LOCALE_COOKIE_MAX_AGE,
      sameSite: "lax",
    });
  }
  return response;
}
