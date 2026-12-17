import { AUTO_CAPTION_LANGUAGES, type AutoCaptionLanguage } from "@/lib/captions/auto/types";

const FAL_TO_APP: Record<string, AutoCaptionLanguage> = {
  en: "en",
  eng: "en",
  english: "en",
  es: "es",
  spa: "es",
  spanish: "es",
  am: "am",
  amh: "am",
  amharic: "am",
  sw: "sw",
  swa: "sw",
  swahili: "sw",
  kiswahili: "sw",
};

export function mapFalLanguage(code: string | null | undefined): AutoCaptionLanguage | null {
  if (!code) return null;
  return FAL_TO_APP[code.trim().toLowerCase()] ?? null;
}

export function isLowConfidenceLanguage(probability: number | null | undefined): boolean {
  if (probability == null || !Number.isFinite(probability)) return true;
  return probability < 0.55;
}

export function translationTargets(source: AutoCaptionLanguage | null): AutoCaptionLanguage[] {
  if (!source) return Array.from(AUTO_CAPTION_LANGUAGES);
  return AUTO_CAPTION_LANGUAGES.filter((language) => language !== source);
}
