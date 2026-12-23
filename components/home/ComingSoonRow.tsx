import Link from "next/link";
import { PosterImage } from "@/components/ui/PosterImage";
import type { Series } from "@/lib/types/database";
import { ComingSoonBadge } from "@/components/series/ComingSoonBadge";
import { ComingSoonPosterArt } from "@/components/series/ComingSoonPosterArt";
import { formatGenreLabel } from "@/lib/coming-soon-poster";
import { useT } from "#i18n";

export type ComingSoonSeriesCard = Pick<
  Series,
  "id" | "title" | "slug" | "description" | "poster_url" | "genre"
>;

interface ComingSoonRowProps {
  series: ComingSoonSeriesCard[];
}

export function ComingSoonRow({ series }: ComingSoonRowProps) {
  const tr = useT();
  if (series.length === 0) return null;

  return (
    <section className="space-y-4 sm:space-y-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="rw-section-title">{tr("Coming Soon")}</h2>
        <p className="text-xs uppercase tracking-wide text-gray-500">
          {tr("In development")}
        </p>
      </div>
      <div className="rw-scroll-x">
        {series.map((item) => (
          <Link
            key={item.id}
            href={`/series/${item.slug}`}
            className="group w-[7.5rem] shrink-0 sm:w-36 lg:w-40"
            aria-label={tr("{0} — coming soon", [item.title])}
          >
            <div className="rw-card relative aspect-[9/16] overflow-hidden rounded-lg border border-white/10">
              {item.poster_url ? (
                <>
                  <PosterImage
                    src={item.poster_url}
                    alt=""
                    sizes="(min-width: 1024px) 160px, (min-width: 640px) 144px, 120px"
                    className="object-cover opacity-90"
                  />
                  <ComingSoonBadge className="absolute bottom-2 left-2 z-10" />
                </>
              ) : (
                <ComingSoonPosterArt
                  title={item.title}
                  genres={item.genre}
                  badgeClassName="absolute bottom-2 left-2 z-10"
                />
              )}
            </div>
            <p className="mt-2.5 font-display text-sm uppercase leading-tight tracking-wide text-white group-hover:text-obsidian-red">
              {item.title}
            </p>
            <p className="mt-1 text-xs uppercase tracking-wide text-obsidian-red/90">
              {formatGenreLabel(item.genre.map((g) => tr.maybe(g)))}
            </p>
          </Link>
        ))}
      </div>
    </section>
  );
}
