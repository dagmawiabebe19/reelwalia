/** Site languages. Shared by server, browser and middleware: no imports, no I/O. */
export const LOCALES = [
  "en", "es", "fr", "am", "sw", "ja", "ko", "zh", "pt", "de", "da", "pl", "vi", "fil",
] as const;

export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_COOKIE = "rw_lang";
/** `?lang=am` on any page opens it in that language and remembers the choice. */
export const LOCALE_PARAM = "lang";
export const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** Each language named in itself, so people can find their own. */
export const LOCALE_NAMES: Record<Locale, string> = {
  en: "English",
  es: "Español",
  fr: "Français",
  am: "አማርኛ",
  sw: "Kiswahili",
  ja: "日本語",
  ko: "한국어",
  zh: "简体中文",
  pt: "Português",
  de: "Deutsch",
  da: "Dansk",
  pl: "Polski",
  vi: "Tiếng Việt",
  fil: "Filipino",
};

/** English names, for instructions to the chat model. */
export const LOCALE_ENGLISH_NAMES: Record<Locale, string> = {
  en: "English",
  es: "Spanish",
  fr: "French",
  am: "Amharic",
  sw: "Swahili",
  ja: "Japanese",
  ko: "Korean",
  zh: "Simplified Chinese",
  pt: "Brazilian Portuguese",
  de: "German",
  da: "Danish",
  pl: "Polish",
  vi: "Vietnamese",
  fil: "Filipino",
};

/** BCP 47 tags for `<html lang>`, hreflang and date formatting. */
export const LOCALE_TAGS: Record<Locale, string> = {
  en: "en",
  es: "es",
  fr: "fr",
  am: "am",
  sw: "sw",
  ja: "ja",
  ko: "ko",
  zh: "zh-Hans",
  pt: "pt-BR",
  de: "de",
  da: "da",
  pl: "pl",
  vi: "vi",
  fil: "fil",
};

/** Accepts "am", "am-ET", "zh_CN" and the older "tl" code for Filipino. */
export function parseLocale(value: string | null | undefined): Locale | null {
  const base = value?.trim().toLowerCase().split(/[-_]/)[0];
  if (!base) return null;
  const code = base === "tl" ? "fil" : base;
  return (LOCALES as readonly string[]).includes(code) ? (code as Locale) : null;
}

/** First supported language in the browser's own order of preference. */
export function localeFromAcceptLanguage(header: string | null | undefined): Locale | null {
  const ranked = (header ?? "")
    .split(",")
    .map((part, index) => {
      const [tag, ...params] = part.trim().split(";");
      const q = params.map((p) => /^\s*q=([\d.]+)/.exec(p)?.[1]).find(Boolean);
      return { tag, index, q: q === undefined ? 1 : Number(q) };
    })
    .filter((entry) => entry.tag && entry.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index);
  for (const { tag } of ranked) {
    const locale = parseLocale(tag);
    if (locale) return locale;
  }
  return null;
}

/** Explicit choice first, then the browser's language, then English. */
export function resolveLocale(input: {
  cookie: string | null | undefined;
  acceptLanguage: string | null | undefined;
}): Locale {
  return parseLocale(input.cookie) ?? localeFromAcceptLanguage(input.acceptLanguage) ?? DEFAULT_LOCALE;
}

/** Stripe's checkout has no Amharic or Swahili; those buyers get Stripe's own detection. */
export function stripeLocale(locale: Locale) {
  return locale === "am" || locale === "sw" ? ("auto" as const) : locale === "pt" ? ("pt-BR" as const) : locale;
}
