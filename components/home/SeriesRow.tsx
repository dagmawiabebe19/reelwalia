import { useT } from "#i18n";
import Link from "next/link";
import { PosterImage } from "@/components/ui/PosterImage";
import type { Series } from "@/lib/types/database";

type SeriesCard = Pick<
  Series,
  "id" | "title" | "slug" | "tagline" | "poster_url" | "genre"
>;

interface SeriesRowProps {
  title: string;
  series: SeriesCard[];
  /** "grid" wraps onto new rows (3 across on phones, 4 on desktop); "scroll" is one sideways row. */
  layout?: "scroll" | "grid";
}

export function SeriesRow({ title, series, layout = "scroll" }: SeriesRowProps) {
  const isGrid = layout === "grid";
  const tr = useT();
  if (series.length === 0) return null;

  return (
    <section className="space-y-4 sm:space-y-5">
      <h2 className="rw-section-title">{title}</h2>
      <div
        className={
          isGrid
            ? "grid grid-cols-3 gap-x-3 gap-y-6 sm:gap-x-5 sm:gap-y-8 lg:grid-cols-4"
            : "rw-scroll-x"
        }
      >
        {series.map((item) => (
          <Link
            key={item.id}
            href={`/series/${item.slug}`}
            className={isGrid ? "group min-w-0" : "group w-[8.75rem] shrink-0 sm:w-48 lg:w-52"}
          >
            <div className="rw-card rw-card-hover rw-card-media relative aspect-[2/3] overflow-hidden">
              {item.poster_url ? (
                <PosterImage
                  src={item.poster_url}
                  alt={item.title}
                  sizes={
                    isGrid
                      ? "(min-width: 1280px) 300px, (min-width: 1024px) 25vw, 33vw"
                      : "(min-width: 1024px) 208px, (min-width: 640px) 192px, 140px"
                  }
                  className="object-cover"
                />
              ) : (
                <div className="flex h-full flex-col justify-end bg-gradient-to-b from-zinc-900 to-black p-3">
                  <p className="font-display text-sm uppercase leading-tight tracking-wide">
                    {item.title}
                  </p>
                </div>
              )}
            </div>
            <p
              className={
                isGrid
                  ? "rw-card-title mt-2 line-clamp-2 whitespace-normal text-[13px] leading-snug sm:mt-3 sm:text-[15px]"
                  : "rw-card-title mt-3"
              }
            >
              {item.title}
            </p>
            {item.tagline && <p className="rw-card-subtitle mt-1">{tr.maybe(item.tagline)}</p>}
          </Link>
        ))}
      </div>
    </section>
  );
}
