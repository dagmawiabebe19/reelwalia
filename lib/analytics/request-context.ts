import "server-only";

import { cookies, headers } from "next/headers";
import { INTERNAL_BROWSER_COOKIE, isTestTraffic } from "@/lib/analytics/test-traffic";
import { PAYWALL_AB_COOKIE, parsePaywallAbCookie } from "@/lib/paywall-ab";

/** The sticky anonymous visitor ID, for signed-in viewers too. */
export function visitorIdFromCookies(): string | null {
  try {
    return parsePaywallAbCookie(cookies().get(PAYWALL_AB_COOKIE)?.value)?.visitorId ?? null;
  } catch {
    return null;
  }
}

export function isTestRequest(userId: string | null | undefined): boolean {
  try {
    return isTestTraffic({
      userId,
      userAgent: headers().get("user-agent"),
      internalCookie: cookies().get(INTERNAL_BROWSER_COOKIE)?.value,
    });
  } catch {
    return true;
  }
}
