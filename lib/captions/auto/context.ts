import "server-only";

import { isMissingCaptionSchema } from "@/lib/captions/auto/schema";
import type { CaptionGlossary } from "@/lib/captions/auto/types";
import { createAdminClient } from "@/lib/supabase/admin";

export function parseGlossary(value: unknown): CaptionGlossary {
  if (!value || typeof value !== "object") return { terms: [] };
  const terms = (value as { terms?: unknown }).terms;
  if (!Array.isArray(terms)) return { terms: [] };
  return {
    terms: terms
      .map((item) => {
        if (!item || typeof item !== "object") return null;
        const term = String((item as { term?: unknown }).term ?? "").trim();
        if (!term) return null;
        const spellings = (item as { spellings?: Record<string, string> }).spellings;
        return { term, spellings };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item)),
  };
}

export async function loadSeriesCaptionContext(seriesId: string): Promise<{
  synopsis: string;
  glossary: CaptionGlossary;
  characterNames: string[];
  burnedIn: boolean;
  orientation: string | null;
}> {
  const admin = createAdminClient();
  const { data: series, error } = await admin
    .from("series")
    .select("description, caption_glossary, has_burned_in_captions, orientation")
    .eq("id", seriesId)
    .maybeSingle();

  if (error && isMissingCaptionSchema(error)) {
    const fallback = await admin
      .from("series")
      .select("description, orientation")
      .eq("id", seriesId)
      .maybeSingle();
    return {
      synopsis: fallback.data?.description ?? "",
      glossary: { terms: [] },
      characterNames: await loadCharacterNames(seriesId),
      burnedIn: false,
      orientation: fallback.data?.orientation ?? null,
    };
  }

  return {
    synopsis: series?.description ?? "",
    glossary: parseGlossary(series?.caption_glossary),
    characterNames: await loadCharacterNames(seriesId),
    burnedIn: Boolean(series?.has_burned_in_captions),
    orientation: series?.orientation ?? null,
  };
}

async function loadCharacterNames(seriesId: string): Promise<string[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("characters")
    .select("name")
    .eq("series_id", seriesId)
    .eq("is_active", true);
  if (error || !data) return [];
  return data.map((row) => String(row.name ?? "").trim()).filter(Boolean);
}

export function glossaryKeyterms(glossary: CaptionGlossary, characterNames: string[]): string[] {
  const terms = [
    ...characterNames,
    ...glossary.terms.flatMap((term) => [term.term, ...Object.values(term.spellings ?? {})]),
  ];
  return terms.filter(Boolean);
}
