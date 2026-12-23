/** ReelWalia seasons are ten episodes: 1–10, 11–20, and so on. */
export const EPISODES_PER_SEASON = 10;

/** Shows whose first season is not ten episodes. Later seasons are ten each. */
const FIRST_SEASON_LENGTH: Readonly<Record<string, number>> = {
  redbird: 14,
};

function firstSeasonLength(seriesSlug: string): number {
  return FIRST_SEASON_LENGTH[seriesSlug] ?? EPISODES_PER_SEASON;
}

export interface Season<T = number> {
  number: number;
  /** First and last episode numbers of the full season, released or not. */
  first: number;
  last: number;
  /** Episodes in the full season, released or not. */
  size: number;
  /** Released episodes, in order. */
  episodes: T[];
  complete: boolean;
}

export function seasonOf(episodeNumber: number, seriesSlug: string): number {
  return Math.max(1, 1 + Math.ceil((episodeNumber - firstSeasonLength(seriesSlug)) / EPISODES_PER_SEASON));
}

export function groupBySeason<T>(
  episodes: readonly T[],
  numberOf: (episode: T) => number,
  seriesSlug: string
): Season<T>[] {
  const firstLength = firstSeasonLength(seriesSlug);
  const seasons = new Map<number, T[]>();
  for (const episode of [...episodes].sort((a, b) => numberOf(a) - numberOf(b))) {
    const season = seasonOf(numberOf(episode), seriesSlug);
    seasons.set(season, [...(seasons.get(season) ?? []), episode]);
  }
  return Array.from(seasons, ([number, list]) => {
    const size = number === 1 ? firstLength : EPISODES_PER_SEASON;
    const last = firstLength + (number - 1) * EPISODES_PER_SEASON;
    return { number, first: last - size + 1, last, size, episodes: list, complete: list.length >= size };
  });
}

/** A one-off landscape film is not a season. */
export function isStandaloneFilm(orientation: string, episodeCount: number): boolean {
  return orientation === "landscape" && episodeCount === 1;
}
