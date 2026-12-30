import { useT } from "#i18n";
import Image from "next/image";
import { GAMES } from "@/lib/games";

/** Every game as a poster: 3 across on phones, all on one line on desktop. */
export function GamesRow() {
  const tr = useT();
  return (
    <section aria-labelledby="home-games" className="space-y-4 sm:space-y-5">
      <div>
        <h2 id="home-games" className="rw-section-title">{tr("Games")}</h2>
        <p className="mt-1 text-sm text-zinc-400">{tr("Free to play. Games are in English.")}</p>
      </div>
      <div className="grid grid-cols-3 gap-x-3 gap-y-6 sm:gap-x-5 sm:gap-y-8 lg:grid-cols-5">
        {GAMES.map((game) => (
          // A plain link: games are static pages outside the Next router.
          <a key={game.slug} href={`/games/${game.slug}`} className="group min-w-0">
            <div className="rw-card rw-card-hover rw-card-media relative aspect-[2/3] overflow-hidden">
              <Image
                src={`/games/art/${game.art}.webp`}
                alt=""
                fill
                sizes="(min-width: 1024px) 240px, 33vw"
                className="object-cover object-top"
              />
            </div>
            <p className="rw-card-title mt-2 line-clamp-2 whitespace-normal text-[13px] leading-snug sm:mt-3 sm:text-[15px]">
              {game.name}
            </p>
            <p className="rw-card-subtitle mt-1">{game.show}</p>
          </a>
        ))}
      </div>
    </section>
  );
}
