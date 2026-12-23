import Link from "next/link";
import { useT } from "#i18n";

/** Shown instead of a player when an episode has no video to stream. */
export function EpisodeUnavailable({
  seriesTitle,
  episodeNumber,
  posterUrl,
  nextHref,
  className = "",
}: {
  seriesTitle: string;
  episodeNumber: number;
  posterUrl?: string | null;
  nextHref?: string | null;
  className?: string;
}) {
  const tr = useT();
  return (
    <div
      className={`relative flex w-full flex-col items-center justify-center overflow-hidden bg-black px-6 text-center ${className}`}
      data-episode-unavailable
    >
      {posterUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={posterUrl} alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover opacity-30 blur-xl" />
      )}
      <div className="relative">
        <p className="text-xs uppercase tracking-widest text-gray-400">{seriesTitle}</p>
        <p className="mt-1 font-display text-lg uppercase text-white">{tr("Episode {0}", [episodeNumber])}</p>
        <p className="mt-3 text-base font-semibold text-white">{tr("Unavailable")}</p>
        <p className="mt-1 max-w-xs text-sm text-gray-300">{tr("This episode isn't available to watch right now.")}</p>
        {nextHref && (
          <Link
            href={nextHref}
            className="mt-4 inline-flex rounded-full bg-white/15 px-4 py-2 text-sm font-semibold text-white hover:bg-white/25"
          >
            {tr("Next episode")}
          </Link>
        )}
      </div>
    </div>
  );
}
