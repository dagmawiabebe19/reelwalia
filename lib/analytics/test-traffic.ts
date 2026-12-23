import { isInternalUserId } from "@/lib/analytics/internal-users";

/** Set on any browser the admin or a team account signs in with, so signed-out visits from it stay excluded. */
export const INTERNAL_BROWSER_COOKIE = "rw_internal";

const BOT_UA =
  /bot\b|crawler|spider|slurp|headless|playwright|puppeteer|selenium|lighthouse|facebookexternalhit|whatsapp|telegram|preview|curl|wget|python-requests|axios|node-fetch|undici/i;

export function isBotUserAgent(userAgent: string | null | undefined): boolean {
  return !userAgent || BOT_UA.test(userAgent);
}

/**
 * Analytics may only be written by the live site. Local dev servers and preview
 * builds share the production database, and their test runs polluted it in Dec 2026.
 */
export function isLiveSite(env: Record<string, string | undefined> = process.env): boolean {
  return env.VERCEL_ENV === "production";
}

export function isTestTraffic(params: {
  userId?: string | null;
  userAgent?: string | null;
  internalCookie?: string | null;
  env?: Record<string, string | undefined>;
}): boolean {
  return (
    !isLiveSite(params.env) ||
    isInternalUserId(params.userId) ||
    params.internalCookie === "1" ||
    isBotUserAgent(params.userAgent)
  );
}
