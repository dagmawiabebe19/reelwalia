import { AUTO_CAPTION_LANGUAGES, type AutoCaptionLanguage } from "@/lib/captions/auto/types";

export const CAPTION_LANG_STORAGE_KEY = "rw-caption-lang";

export function readForceCaptionsParam(search?: string): string | boolean | null {
  const rawSearch =
    search !== undefined
      ? search
      : typeof window !== "undefined"
        ? window.location.search
        : "";
  if (!rawSearch) return null;
  const value = new URLSearchParams(rawSearch).get("captions")?.trim().toLowerCase();
  if (!value) return null;
  if (value === "on" || value === "1" || value === "true") return true;
  if (value === "off" || value === "0" || value === "false") return false;
  return value;
}

/** A site language someone uses comes before the browser's; English is the default, so it says nothing. */
export function captionPreferences(
  siteLocale: string,
  browserLanguages: readonly string[] | undefined
): string[] {
  return [...(siteLocale === "en" ? [] : [siteLocale]), ...(browserLanguages ?? [])];
}

export function resolveCaptionChoice(params: {
  available: string[];
  saved: string | null;
  browserLanguages: string[];
  burnedIn: boolean;
  forceCaptions?: string | boolean | null;
}): string | null {
  const available = params.available.filter(Boolean);
  if (!available.length) return null;

  if (params.forceCaptions === false) return null;

  if (typeof params.forceCaptions === "string" && params.forceCaptions) {
    if (available.includes(params.forceCaptions)) return params.forceCaptions;
    const base = params.forceCaptions.split("-")[0];
    if (available.includes(base)) return base;
    // Unknown code requested via ?captions=..., still turn captions ON with best available language
  }

  const forcedOn = Boolean(params.forceCaptions);

  if (!forcedOn) {
    if (params.saved === "off") return null;
    if (params.saved && available.includes(params.saved)) return params.saved;
    if (params.burnedIn) return null;
  } else if (params.saved && params.saved !== "off" && available.includes(params.saved)) {
    return params.saved;
  }

  for (const raw of params.browserLanguages) {
    const code = raw.toLowerCase().split("-")[0];
    if (available.includes(code)) return code;
  }

  if (available.includes("en")) return "en";
  return available[0] ?? null;
}

export function orderedCaptionLanguages(available: string[]): AutoCaptionLanguage[] {
  return AUTO_CAPTION_LANGUAGES.filter((language) => available.includes(language));
}
