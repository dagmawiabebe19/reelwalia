import { type NextRequest } from "next/server";
import { applyPaywallAbCookie } from "@/lib/paywall-ab-middleware";
import { applyCountryGeoCookie } from "@/lib/country-geo-middleware";
import { applyTrafficSourceCookie } from "@/lib/traffic-source-middleware";
import { applyLocaleCookie, readLocaleParam } from "@/lib/i18n/middleware";
import { updateSession } from "@/lib/supabase/middleware";
import { applyPlayerPreviewCookie } from "@/lib/player/preview-middleware";

export async function middleware(request: NextRequest) {
  const locale = readLocaleParam(request);
  const { response, userId } = await updateSession(request);
  const withCountry = applyCountryGeoCookie(request, response, userId);
  const withTraffic = applyTrafficSourceCookie(request, withCountry, userId);
  const withAb = applyPaywallAbCookie(request, withTraffic, userId);
  return applyLocaleCookie(applyPlayerPreviewCookie(request, withAb, userId), locale);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|games/.*\\.(?:js|css|woff2)$|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
