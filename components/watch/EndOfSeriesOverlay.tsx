"use client";

import Link from "next/link";
import { SeriesRow } from "@/components/home/SeriesRow";
import { SeasonSummary } from "@/components/watch/SeasonLabel";
import { LEAD_SERIES_SLUGS } from "@/lib/catalog-order";
import type { Series } from "@/lib/types/database";
import { useT } from "#i18n";

type OtherSeries = Pick<
  Series,
  "id" | "title" | "slug" | "tagline" | "poster_url" | "genre"
>;

interface EndOfSeriesOverlayProps {
  seriesTitle: string;
  seriesSlug: string;
  otherSeries: OtherSeries[];
  episodeNumbers?: number[];
}

export function EndOfSeriesOverlay({
  seriesTitle,
  seriesSlug,
  otherSeries,
  episodeNumbers,
}: EndOfSeriesOverlayProps) {
  const tr = useT();
  const next = LEAD_SERIES_SLUGS.filter((slug) => slug !== seriesSlug)
    .map((slug) => otherSeries.find((item) => item.slug === slug))
    .find(Boolean);

  return (
    <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center p-4">
      <div className="max-h-[85%] w-full max-w-md overflow-y-auto rounded-xl bg-black/80 p-4 backdrop-blur-md sm:p-5">
        <p className="font-display text-xs uppercase tracking-wide text-obsidian-red">
          {tr("You're up to date")}
        </p>
        <h2 className="mt-2 font-display text-xl uppercase text-white sm:text-2xl">
          {seriesTitle}
        </h2>

        <p className="mt-2 text-sm text-zinc-300">
          {tr("You've watched every episode released so far.")}
        </p>

        {episodeNumbers && <SeasonSummary seriesSlug={seriesSlug} episodeNumbers={episodeNumbers} className="mt-3" />}

        {next && (
          <Link
            href={`/series/${next.slug}`}
            className="rw-btn-primary mt-4 inline-flex min-h-11 w-full items-center justify-center text-sm"
          >{tr("Watch {0}", [next.title])}</Link>
        )}

        {otherSeries.length > 0 && (
          <div className="mt-5">
            <SeriesRow title={tr("More series")} series={otherSeries} />
          </div>
        )}

        <Link
          href={`/series/${seriesSlug}`}
          className="mt-4 inline-flex min-h-11 w-full items-center justify-center text-sm text-zinc-300 hover:text-white"
        >
          {tr("Back to Series")}
        </Link>
      </div>
    </div>
  );
}
