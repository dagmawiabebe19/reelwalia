import type { Translator } from "@/lib/i18n/translate";
import type { PlayerEpisode, PlayerSeries } from "@/lib/player/types";
import { isStandaloneFilm, seasonOf } from "@/lib/seasons";

/** Released episode numbers, or undefined for a one-off film. */
export function seasonEpisodeNumbers(orientation: string, episodes: readonly PlayerEpisode[]): number[] | undefined {
  return isStandaloneFilm(orientation, episodes.length) ? undefined : episodes.map((ep) => ep.number);
}

/** "Season 2 · Episode 11" */
export function episodeLabel(
  tr: Translator,
  series: Pick<PlayerSeries, "slug" | "orientation">,
  episodes: readonly PlayerEpisode[],
  number: number
): string {
  return isStandaloneFilm(series.orientation, episodes.length)
    ? tr("Episode {0}", [number])
    : tr("Season {0} · Episode {1}", [seasonOf(number, series.slug), number]);
}

/** Last released episode of the season this episode belongs to. */
export function lastInSeason(seriesSlug: string, episodes: readonly PlayerEpisode[], number: number): number {
  const season = seasonOf(number, seriesSlug);
  return Math.max(number, ...episodes.filter((ep) => seasonOf(ep.number, seriesSlug) === season).map((ep) => ep.number));
}
