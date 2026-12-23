/** Season pass rules shared by server and browser. No secrets, no I/O. */

export const SEASON_PASS_PLAN = "season_pass";
export const SEASON_PASS_CENTS = 299;
export const SEASON_PASS_PRICE_LABEL = "$2.99";

/** Series that may be sold as a pass, and the env var holding each Stripe price. */
export const SEASON_PASS_SERIES: Record<string, { priceEnvKey: string; headline: string }> = {
  "the-age-of-princes": {
    priceEnvKey: "STRIPE_PRICE_SEASON_PASS_PRINCES",
    headline: "See how Kassa becomes emperor.",
  },
};

export type PaywallVersion = "standard" | "season_pass";

export type SeasonPassOffer = {
  headline: string;
  subhead: string;
};

/** Present only while the test runs for this series; `pass` is null in the standard half. */
export type PaywallExperiment = {
  version: PaywallVersion;
  pass: SeasonPassOffer | null;
};

export function isPaywallVersion(value: unknown): value is PaywallVersion {
  return value === "standard" || value === "season_pass";
}

/** Stable 50/50 split: the same visitor always sees the same paywall. */
export function paywallVersionForVisitor(visitorId: string): PaywallVersion {
  let hash = 2166136261;
  for (const char of `season-pass-1:${visitorId}`) {
    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  }
  hash ^= hash >>> 16;
  return (hash >>> 0) % 2 === 0 ? "season_pass" : "standard";
}

export function seasonPassSubhead(locked: { durationSeconds: number | null }[]): string {
  const count = `${locked.length} more ${locked.length === 1 ? "episode" : "episodes"}`;
  const complete = locked.every((ep) => (ep.durationSeconds ?? 0) > 0);
  if (!complete) return `${count}. Ready now.`;
  const minutes = Math.round(locked.reduce((sum, ep) => sum + ep.durationSeconds!, 0) / 60);
  return `${count}, ${minutes} minutes. Ready now.`;
}
