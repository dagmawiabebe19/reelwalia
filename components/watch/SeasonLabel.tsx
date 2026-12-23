"use client";

import { groupBySeason, type Season } from "@/lib/seasons";
import { useT } from "#i18n";

function SeasonStatus({ season }: { season: Pick<Season<unknown>, "episodes" | "complete" | "size"> }) {
  const tr = useT();
  return (
    <>
      {season.complete
        ? tr("All {0} episodes out", [season.size])
        : tr("{0} of {1} episodes out so far", [season.episodes.length, season.size])}
    </>
  );
}

/** "Season 2 · Episodes 11–20" with how much of it is out. */
export function SeasonHeading({ season, size = "sm" }: { season: Season<unknown>; size?: "sm" | "lg" }) {
  const tr = useT();
  const large = size === "lg";
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1" data-season={season.number}>
      <h3 className={large ? "font-display text-xl uppercase tracking-wide text-white" : "text-sm font-semibold text-white"}>
        {tr("Season {0}", [season.number])}
        <span className={`ml-2 font-sans font-normal normal-case tracking-normal text-zinc-400 ${large ? "text-sm" : "text-xs"}`}>
          {tr("Episodes {0}–{1}", [season.first, season.last])}
        </span>
      </h3>
      <p className={`${large ? "text-sm" : "text-xs"} ${season.complete ? "text-zinc-400" : "font-semibold text-amber-300"}`}>
        <SeasonStatus season={season} />
      </p>
    </div>
  );
}

/** One line per season, so nobody subscribes expecting episodes that are not out. */
export function SeasonSummary({
  seriesSlug,
  episodeNumbers,
  className = "",
}: {
  seriesSlug: string;
  episodeNumbers: readonly number[];
  className?: string;
}) {
  const tr = useT();
  if (!episodeNumbers.length) return null;
  return (
    <ul className={`space-y-1 text-sm ${className}`} data-season-summary>
      {groupBySeason(episodeNumbers, (n) => n, seriesSlug).map((season) => (
        <li key={season.number} className="flex flex-wrap justify-between gap-x-3">
          <span className="font-semibold text-white">{tr("Season {0}", [season.number])}</span>
          <span className={season.complete ? "text-zinc-300" : "text-amber-300"}>
            <SeasonStatus season={season} />
          </span>
        </li>
      ))}
    </ul>
  );
}
