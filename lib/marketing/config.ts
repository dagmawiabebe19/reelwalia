import { randomBytes } from "node:crypto";

/** Facts the AI may use about each market. Prices match lib/stripe regional checkout. */
export const MARKETS = {
  ET: { name: "Ethiopia", price: "$0.99", language: "am", languages: ["am", "en"], utcOffset: 3, audience: "viewers in Ethiopia" },
  KE: { name: "Kenya", price: "$0.99", language: "en", languages: ["en", "sw"], utcOffset: 3, audience: "viewers in Kenya" },
  US: { name: "United States", price: "$3.99", language: "en", languages: ["en", "am"], utcOffset: -5, audience: "the African diaspora in the United States" },
  MX: { name: "Mexico", price: "$3.99", language: "es", languages: ["es", "en"], utcOffset: -6, audience: "Spanish-speaking viewers in Mexico" },
} as const;

export type MarketCode = keyof typeof MARKETS;
export const LANGUAGE_NAMES: Record<string, string> = { am: "Amharic", en: "English", sw: "Swahili", es: "Spanish" };

export function isMarket(value: unknown): value is MarketCode {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(MARKETS, value);
}

export function resolveLanguage(country: MarketCode, language?: string | null): string {
  const allowed = MARKETS[country].languages as readonly string[];
  return language && allowed.includes(language) ? language : MARKETS[country].language;
}

/** min and max are seconds of story, before the end card. */
export const AD_KINDS = {
  ad: { label: "Short ad", min: 8, max: 14, brief: "a 10 to 15 second ad" },
  cliffhanger: { label: "Cliffhanger", min: 8, max: 18, brief: "a cliffhanger that stops right before the answer" },
  character: { label: "Character introduction", min: 8, max: 20, brief: "an introduction to one character through their own lines" },
  emotional: { label: "Emotional scene", min: 10, max: 24, brief: "one emotional scene left to breathe" },
  dialogue: { label: "Memorable line", min: 6, max: 14, brief: "one unforgettable line and its setup" },
  trailer30: { label: "30-second trailer", min: 22, max: 30, brief: "a 30 second trailer: setup, turn, question" },
  trailer60: { label: "60-second trailer", min: 45, max: 58, brief: "a 60 second trailer: world, conflict, escalation, question" },
} as const;

export type AdKind = keyof typeof AD_KINDS;
export function isAdKind(value: unknown): value is AdKind {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(AD_KINDS, value);
}

/** Only complete seasons are promoted. */
export const MIN_EPISODES_TO_PROMOTE = 10;

/** Hard caps that settings cannot raise: later episodes hold a reveal that must stay secret. */
const EPISODE_CAPS: Record<string, number> = { "wedded-to-the-enemy": 4 };
const SECRET_WORDS: Record<string, RegExp> = { "wedded-to-the-enemy": /morwenna/i };

export function maxEpisodeFor(slug: string, setting: number): number {
  return Math.min(setting, EPISODE_CAPS[slug] ?? Infinity);
}
export function revealsSecret(slug: string, ...texts: (string | null | undefined)[]): boolean {
  const secret = SECRET_WORDS[slug];
  return Boolean(secret && texts.some((t) => t && secret.test(t)));
}

export const CTA: Record<string, string> = {
  en: "Watch the first episodes free",
  es: "Mira gratis los primeros episodios",
  sw: "Tazama vipindi vya kwanza bure",
  am: "የመጀመሪያዎቹን ክፍሎች በነፃ ይመልከቱ",
};

/** One code per ad, post or partner. It is also the utm_campaign, so sales trace back to it. */
export function newCode(): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  return `rw_${Array.from(randomBytes(8), (b) => alphabet[b % 32]).join("")}`;
}
export const CODE_PATTERN = /^rw_[a-z0-9]{8}$/;

export function trackedLink(code: string, paid = false): string {
  return `https://reelwalia.com/go/${code}${paid ? "?ad=1" : ""}`;
}

/** Next free 18:00 slot in the market's own time. */
export function nextSlot(country: string, taken: string[], now = new Date()): string {
  const offset = isMarket(country) ? MARKETS[country].utcOffset : 0;
  const used = new Set(taken.map((t) => new Date(t).toISOString()));
  const slot = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 18 - offset));
  while (slot.getTime() < now.getTime() + 3_600_000 || used.has(slot.toISOString())) {
    slot.setUTCDate(slot.getUTCDate() + 1);
  }
  return slot.toISOString();
}

/** Below this, a difference between ads is noise. */
export const MIN_PAYERS_TO_JUDGE = 10;
export function judgeResults(rows: { code: string; visitors: number; payers: number }[]): { winner: string | null; message: string } {
  const eligible = rows.filter((r) => r.visitors >= 100);
  const payers = rows.reduce((n, r) => n + r.payers, 0);
  if (eligible.length < 2 || payers < MIN_PAYERS_TO_JUDGE) {
    return { winner: null, message: `Not enough data to pick a winner. It needs at least two versions with 100 visitors each and ${MIN_PAYERS_TO_JUDGE} new subscribers in total.` };
  }
  const [a, b] = [...eligible].sort((x, y) => y.payers / y.visitors - x.payers / x.visitors);
  const pool = (a.payers + b.payers) / (a.visitors + b.visitors);
  const error = Math.sqrt(pool * (1 - pool) * (1 / a.visitors + 1 / b.visitors));
  const z = error > 0 ? (a.payers / a.visitors - b.payers / b.visitors) / error : 0;
  return z >= 1.96
    ? { winner: a.code, message: "This version leads by more than chance would explain. Visitors were not split at random, so treat it as strong evidence, not proof." }
    : { winner: null, message: "The versions are too close to call. Keep them running." };
}
