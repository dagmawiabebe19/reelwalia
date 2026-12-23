import type { Translator } from "@/lib/i18n/translate";
import type { PlayerEpisode } from "@/lib/player/types";
import { isStandaloneFilm, seasonOf } from "@/lib/seasons";

/** Released episode numbers, or undefined for a one-off film. */
export function seasonEpisodeNumbers(orientation: string, episodes: readonly PlayerEpisode[]): number[] | undefined {
  return isStandaloneFilm(orientation, episodes.length) ? undefined : episodes.map((ep) => ep.number);
}

/** "Season 2 · Episode 11" */
export function episodeLabel(tr: Translator, orientation: string, episodes: readonly PlayerEpisode[], number: number): string {
  return isStandaloneFilm(orientation, episodes.length)
    ? tr("Episode {0}", [number])
    : tr("Season {0} · Episode {1}", [seasonOf(number), number]);
}

/** Last released episode of the season this episode belongs to. */
export function lastInSeason(episodes: readonly PlayerEpisode[], number: number): number {
  return Math.max(number, ...episodes.filter((ep) => seasonOf(ep.number) === seasonOf(number)).map((ep) => ep.number));
}
