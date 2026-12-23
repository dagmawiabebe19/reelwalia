/** Every ReelWalia season is ten episodes: 1–10, 11–20, and so on. */
export const EPISODES_PER_SEASON = 10;

export interface Season<T = number> {
  number: number;
  /** First and last episode numbers of the full season, released or not. */
  first: number;
  last: number;
  /** Released episodes, in order. */
  episodes: T[];
  complete: boolean;
}

export function seasonOf(episodeNumber: number): number {
  return Math.max(1, Math.ceil(episodeNumber / EPISODES_PER_SEASON));
}

export function groupBySeason<T>(episodes: readonly T[], numberOf: (episode: T) => number): Season<T>[] {
  const seasons = new Map<number, T[]>();
  for (const episode of [...episodes].sort((a, b) => numberOf(a) - numberOf(b))) {
    const season = seasonOf(numberOf(episode));
    seasons.set(season, [...(seasons.get(season) ?? []), episode]);
  }
  return Array.from(seasons, ([number, list]) => ({
    number,
    first: (number - 1) * EPISODES_PER_SEASON + 1,
    last: number * EPISODES_PER_SEASON,
    episodes: list,
    complete: list.length >= EPISODES_PER_SEASON,
  }));
}

/** A one-off landscape film is not a season. */
export function isStandaloneFilm(orientation: string, episodeCount: number): boolean {
  return orientation === "landscape" && episodeCount === 1;
}
