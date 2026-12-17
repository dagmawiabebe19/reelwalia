import { AUTO_CAPTION_LANGUAGES, type AutoCaptionLanguage } from "@/lib/captions/auto/types";

export const CAPTION_LANG_STORAGE_KEY = "rw-caption-lang";

export function resolveCaptionChoice(params: {
  available: string[];
  saved: string | null;
  browserLanguages: string[];
  burnedIn: boolean;
}): string | null {
  const available = params.available.filter(Boolean);
  if (!available.length) return null;

  if (params.saved === "off") return null;
  if (params.saved && available.includes(params.saved)) return params.saved;

  if (params.burnedIn) return null;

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
