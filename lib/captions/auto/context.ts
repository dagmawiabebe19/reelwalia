import "server-only";

import { isMissingCaptionSchema } from "@/lib/captions/auto/schema";
import type { CaptionCharacter, CaptionGlossary } from "@/lib/captions/auto/types";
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
  characters: CaptionCharacter[];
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
      ...(await loadCharacters(seriesId)),
      burnedIn: false,
      orientation: fallback.data?.orientation ?? null,
    };
  }

  return {
    synopsis: series?.description ?? "",
    glossary: parseGlossary(series?.caption_glossary),
    ...(await loadCharacters(seriesId)),
    burnedIn: Boolean(series?.has_burned_in_captions),
    orientation: series?.orientation ?? null,
  };
}

function knownGender(value: unknown): CaptionCharacter["gender"] {
  const text = String(value ?? "")
    .trim()
    .toLowerCase();
  if (text === "male" || text === "female") return text;
  return "unknown";
}

async function loadCharacters(seriesId: string): Promise<{
  characterNames: string[];
  characters: CaptionCharacter[];
}> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("characters")
    .select("id, name")
    .eq("series_id", seriesId)
    .eq("is_active", true);
  if (error || !data) return { characterNames: [], characters: [] };

  const ids = data.map((row) => String(row.id));
  const { data: bios } = ids.length
    ? await admin.from("character_bible").select("character_id, biography").in("character_id", ids)
    : { data: [] };
  const genderById = new Map<string, CaptionCharacter["gender"]>();
  for (const row of bios ?? []) {
    const biography = row.biography && typeof row.biography === "object" ? (row.biography as Record<string, unknown>) : {};
    genderById.set(String(row.character_id), knownGender(biography.gender));
  }

  const characters = data
    .map((row) => ({
      name: String(row.name ?? "").trim(),
      gender: genderById.get(String(row.id)) ?? "unknown",
    }))
    .filter((row) => row.name);
  return {
    characterNames: characters.map((row) => row.name),
    characters,
  };
}

export function glossaryKeyterms(glossary: CaptionGlossary, characterNames: string[]): string[] {
  const terms = [
    ...characterNames,
    ...glossary.terms.flatMap((term) => [term.term, ...Object.values(term.spellings ?? {})]),
  ];
  return terms.filter(Boolean);
}
