/** A series counts as "full" once it has enough episodes to continue past the free ones. */
export const FULL_SERIES_MIN_EPISODES = 6;

/** Lead titles, strongest first. Everything else keeps its incoming order. */
export const LEAD_SERIES_SLUGS = ["the-age-of-princes", "wedded-to-the-enemy"] as const;

function leadRank(slug: string): number {
  const index = (LEAD_SERIES_SLUGS as readonly string[]).indexOf(slug);
  return index === -1 ? LEAD_SERIES_SLUGS.length : index;
}

/** Splits the catalog into finished-enough series and early ones; drops series with no episodes. */
export function splitCatalogByLength<T extends { id: string; slug: string }>(
  series: T[],
  episodeCounts: ReadonlyMap<string, number>
): { full: T[]; early: T[] } {
  const sorted = [...series].sort((a, b) => leadRank(a.slug) - leadRank(b.slug));
  const count = (item: T) => episodeCounts.get(item.id) ?? 0;
  return {
    full: sorted.filter((item) => count(item) >= FULL_SERIES_MIN_EPISODES),
    early: sorted.filter((item) => count(item) > 0 && count(item) < FULL_SERIES_MIN_EPISODES),
  };
}
