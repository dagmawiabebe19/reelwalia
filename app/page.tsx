import type { Metadata } from "next";
import { Footer } from "@/components/layout/Footer";
import { HomePriceStrip } from "@/components/pricing/HomePriceStrip";
import { TopNav } from "@/components/layout/TopNav";
import { ComingSoon } from "@/components/home/ComingSoon";
import { ComingSoonRow } from "@/components/home/ComingSoonRow";
import { CharacterChatPromo } from "@/components/home/CharacterChatPromo";
import { GamesRow } from "@/components/home/GamesRow";
import { HeroCarousel } from "@/components/home/HeroCarousel";
import { splitCatalogByLength } from "@/lib/catalog-order";
import { SeriesRow } from "@/components/home/SeriesRow";
import { SubtitlesPromoStrip } from "@/components/home/SubtitlesPromoStrip";
import { filterPublishedCatalogRows } from "@/lib/coming-soon";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { isEpisodeFree, resolveViewerFreeEpisodeCount } from "@/lib/access";
import { loadSignedStreamUrls } from "@/lib/video/stream-urls";
import { getT, languageAlternates } from "@/lib/i18n/server";

/** Prefer EP1-safe voice lines; skip later-episode name-drops. */
function pickPromoTeaser(
  speechExamples: unknown,
  catchphrases: unknown
): string | null {
  const spoilerHint =
    /\b(rhys|morwenna|throne|seraphine|episode\s*[2-9]|ep\s*[2-9])\b/i;

  type SpeechExample = { register?: string; line?: string };
  const examples = Array.isArray(speechExamples)
    ? (speechExamples as SpeechExample[])
        .map((e) => ({
          register: typeof e?.register === "string" ? e.register : "",
          line: typeof e?.line === "string" ? e.line.trim() : "",
        }))
        .filter((e) => e.line && !spoilerHint.test(e.line))
    : [];

  const byRegister = (...patterns: RegExp[]) =>
    examples.find((e) => patterns.some((p) => p.test(e.register)));

  // Prefer intrigue over polite court register for the homepage tease
  const preferred =
    byRegister(/private|confiding/i) ??
    byRegister(/blade/i) ??
    byRegister(/court|perfect bride/i) ??
    examples[0];

  let line: string | null = preferred?.line ?? null;
  if (!line && Array.isArray(catchphrases)) {
    const phrase = catchphrases.find(
      (p): p is string => typeof p === "string" && !!p.trim() && !spoilerHint.test(p)
    );
    line = phrase ? phrase.trim() : null;
  }
  if (!line) return null;

  // First sentence only — punchy promo length
  const firstSentence = line.split(/(?<=[.!?])\s+/)[0]?.trim() ?? line;
  // Soften long knife metaphor to the hook the visitor will feel
  const knifeHook = firstSentence.match(/^(Every smile in this room is a knife)\b/i);
  if (knifeHook) return knifeHook[1];

  return firstSentence.length > 110
    ? `${firstSentence.slice(0, 107).trimEnd()}…`
    : firstSentence.replace(/\.$/, "");
}

async function getChatPromoCharacters(): Promise<{
  characters: {
    id: string;
    name: string;
    avatar_url: string | null;
    seriesSlug: string;
    seriesTitle: string;
    teaser: string | null;
  }[];
  totalActive: number;
}> {
  try {
    // Service role: homepage must tease characters for signed-out visitors
    // (characters table is authenticated-only via RLS).
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("characters")
      .select(
        "id, name, avatar_url, is_active, series:series_id!inner(title, slug, status), bible:character_bible(speech_examples, catchphrases)"
      )
      .eq("is_active", true)
      .eq("series.status", "published")
      .order("name", { ascending: true });

    if (error || !data?.length) return { characters: [], totalActive: 0 };

    type SeriesJoin = { title: string; slug: string; status: string };
    type BibleJoin = {
      speech_examples: unknown;
      catchphrases: unknown;
    };
    const mapped = data
      .map((row) => {
        const series = row.series as unknown as SeriesJoin | SeriesJoin[] | null;
        const s = Array.isArray(series) ? series[0] : series;
        if (!s || s.status !== "published") return null;
        const bibleRaw = row.bible as unknown as BibleJoin | BibleJoin[] | null;
        const bible = Array.isArray(bibleRaw) ? bibleRaw[0] : bibleRaw;
        return {
          id: row.id as string,
          name: row.name as string,
          avatar_url: (row.avatar_url as string | null) ?? null,
          seriesSlug: s.slug,
          seriesTitle: s.title,
          teaser: pickPromoTeaser(
            bible?.speech_examples,
            bible?.catchphrases
          ),
        };
      })
      .filter((row): row is NonNullable<typeof row> => row != null);

    // Prefer characters with real avatars first, cap promo strip at 3
    const characters = mapped
      .sort((a, b) => {
        const aHas = a.avatar_url && !a.avatar_url.includes("<PLACEHOLDER") ? 0 : 1;
        const bHas = b.avatar_url && !b.avatar_url.includes("<PLACEHOLDER") ? 0 : 1;
        return aHas - bHas;
      })
      .slice(0, 3);

    return { characters, totalActive: mapped.length };
  } catch (err) {
    console.error("getChatPromoCharacters:", err);
    return { characters: [], totalActive: 0 };
  }
}

async function getCatalog() {
  const supabase = createClient();

  const [
    { data: featured },
    { data: recent },
    { data: episodeRows },
    { data: comingSoon },
    {
      data: { user },
    },
    promoResult,
  ] = await Promise.all([
    supabase
      .from("series")
      .select(
        "id, title, slug, tagline, description, banner_url, poster_url, genre"
      )
      // Admin-controlled order: /admin/featured writes featured_order (ASC, nulls last).
      .eq("status", "published")
      .eq("is_featured", true)
      .order("featured_order", { ascending: true, nullsFirst: false }),
    supabase
      .from("series")
      .select("id, title, slug, tagline, poster_url, genre, status")
      .eq("status", "published")
      .order("created_at", { ascending: false })
      .limit(24),
    supabase.from("episodes").select("series_id"),
    supabase
      .from("series")
      .select("id, title, slug, description, poster_url, genre, status, created_at")
      .eq("status", "coming_soon")
      .order("created_at", { ascending: false }),
    supabase.auth.getUser(),
    getChatPromoCharacters(),
  ]);

  // Featured query is already constrained to published + is_featured.
  // Avoid applying the coming-soon slug fallback filter here, which can
  // incorrectly hide valid published featured series (e.g. crown-of-ashes).
  const featuredItems = featured ?? [];
  const episodeCounts = new Map<string, number>();
  for (const row of episodeRows ?? []) {
    episodeCounts.set(row.series_id, (episodeCounts.get(row.series_id) ?? 0) + 1);
  }
  const { full: fullSeries, early: earlySeries } = splitCatalogByLength(
    filterPublishedCatalogRows(recent ?? []),
    episodeCounts
  );
  const isEmpty =
    featuredItems.length === 0 &&
    fullSeries.length === 0 &&
    earlySeries.length === 0;

  let featuredWithEpisodes = featuredItems.map((item) => ({
    ...item,
    firstEpisodeId: null as string | null,
    previewVideoUrl: null as string | null,
  }));

  if (featuredItems.length > 0) {
    const { data: episodes } = await supabase
      .from("episodes")
      .select("id, series_id, episode_number")
      .in(
        "series_id",
        featuredItems.map((s) => s.id)
      )
      .order("episode_number", { ascending: true });

    const firstEpisodes = new Map<string, { id: string; episodeNumber: number }>();
    for (const ep of episodes ?? []) {
      if (!firstEpisodes.has(ep.series_id)) {
        firstEpisodes.set(ep.series_id, { id: ep.id, episodeNumber: ep.episode_number });
      }
    }
    // Preview only free episodes, as short-lived signed URLs.
    const freeCount = resolveViewerFreeEpisodeCount();
    const signedPreviews = await loadSignedStreamUrls(
      Array.from(firstEpisodes.values())
        .filter((ep) => isEpisodeFree(ep.episodeNumber, freeCount))
        .map((ep) => ep.id)
    );
    const firstBySeries = new Map<string, { id: string; videoUrl: string | null }>();
    for (const [seriesId, ep] of Array.from(firstEpisodes.entries())) {
      firstBySeries.set(seriesId, { id: ep.id, videoUrl: signedPreviews.get(ep.id) ?? null });
    }

    featuredWithEpisodes = featuredItems.map((item) => {
      const first = firstBySeries.get(item.id);
      return {
        ...item,
        firstEpisodeId: first?.id ?? null,
        previewVideoUrl: first?.videoUrl ?? null,
      };
    });
  }

  const comingSoonList = comingSoon ?? [];

  return {
    featuredWithEpisodes,
    fullSeries,
    earlySeries,
    comingSoon: comingSoonList,
    isEmpty,
    promoCharacters: promoResult.characters,
    activeCharacterCount: promoResult.totalActive,
    isAuthenticated: !!user,
  };
}

export function generateMetadata(): Metadata {
  return { alternates: languageAlternates("/") };
}

export default async function HomePage() {
  const tr = getT();
  const {
    featuredWithEpisodes,
    fullSeries,
    earlySeries,
    comingSoon,
    isEmpty,
    promoCharacters,
    activeCharacterCount,
    isAuthenticated,
  } = await getCatalog();

  return (
    <div className="flex min-h-screen flex-col">
      <TopNav />
      <main className="mx-auto w-full max-w-7xl flex-1 space-y-7 px-4 py-5 sm:space-y-10 sm:px-6 sm:py-8">
        {isEmpty ? (
          <>
            <ComingSoon />
            {comingSoon.length > 0 && <ComingSoonRow series={comingSoon} />}
            {promoCharacters.length > 0 && (
              <CharacterChatPromo
                characters={promoCharacters}
                isAuthenticated={isAuthenticated}
                activeCharacterCount={activeCharacterCount}
              />
            )}
          </>
        ) : (
          <>
            {/* Catalog order: Hero → full series → games → first episodes → Chat promo → Coming Soon */}
            <div className="space-y-3 sm:space-y-4">
              {featuredWithEpisodes.length > 0 && (
                <HeroCarousel items={featuredWithEpisodes} />
              )}
              <SubtitlesPromoStrip />
              <HomePriceStrip />
            </div>
            {fullSeries.length > 0 && <SeriesRow title={tr("Full Series")} series={fullSeries} layout="grid" />}
            <GamesRow />
            {earlySeries.length > 0 && <SeriesRow title={tr("First Episodes")} series={earlySeries} />}
            {promoCharacters.length > 0 && (
              <CharacterChatPromo
                characters={promoCharacters}
                isAuthenticated={isAuthenticated}
                activeCharacterCount={activeCharacterCount}
              />
            )}
            {comingSoon.length > 0 && <ComingSoonRow series={comingSoon} />}
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}
