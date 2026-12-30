import type { Metadata } from "next";
import Image from "next/image";
import { Footer } from "@/components/layout/Footer";
import { TopNav } from "@/components/layout/TopNav";
import { getT, languageAlternates } from "@/lib/i18n/server";

const ogImage = { url: "/games/art/og-ride-tatek.jpg", width: 1200, height: 630, alt: "ReelWalia Games" };

export function generateMetadata(): Metadata {
  const tr = getT();
  const title = `${tr("Games")} | ReelWalia`;
  const description = tr("Phone games from our shows");
  return {
    title,
    description,
    alternates: languageAlternates("/games"),
    openGraph: { title, description, url: "/games", siteName: "ReelWalia", type: "website", images: [ogImage] },
    twitter: { card: "summary_large_image", title, description, images: [ogImage] },
  };
}

export default function GamesPage() {
  const tr = getT();
  // Game and show names stay in English, like the games themselves.
  const games = [
    { slug: "ride-with-kassa", art: "hub_grain", show: "The Age of Princes", name: "Ride with Kassa", text: tr("You are the newest rider in his band. Your choices follow you.") },
    { slug: "hold-on", art: "hub_red", show: "Redbird", name: "Hold On", text: tr("Stay on the horse for eight seconds.") },
    { slug: "unite-the-provinces", art: "hub_prince", show: "The Age of Princes", name: "Unite the Provinces", text: tr("Five battles. One crown. Lead Kassa’s warriors.") },
    { slug: "ride-tatek", art: "hub_race", show: "The Age of Princes", name: "Ride, Tatek", text: tr("Race Kassa’s horse across five provinces.") },
    { slug: "match-point", art: "hub_tennis", show: "Love at Match Point", name: "Match Point", text: tr("Five rivals. Three flashes of light. One of them kissed him.") },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-black text-white">
      <TopNav />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-16 pt-8 sm:px-6 sm:pt-12">
        <h1 className="text-3xl font-bold sm:text-4xl">{tr("Games")}</h1>
        <p className="mt-2 text-base text-zinc-400">{tr("Free to play. Games are in English.")}</p>
        <ul className="mt-6 grid gap-4 min-[600px]:grid-cols-2 min-[1100px]:grid-cols-5">
          {games.map((game, i) => (
            <li key={game.slug} className="min-[600px]:max-[1099px]:first:col-span-2">
              {/* A plain link: games are static pages outside the Next router. */}
              <a
                href={`/games/${game.slug}`}
                className="group relative flex min-h-[440px] flex-col justify-end overflow-hidden rounded-xl bg-zinc-900 p-5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                <Image
                  src={`/games/art/${game.art}.webp`}
                  alt=""
                  fill
                  sizes="(min-width: 1100px) 250px, 100vw"
                  priority={i < 2}
                  className="object-cover object-top"
                />
                <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-black via-black/70 via-35% to-transparent to-65%" />
                <span className="relative text-sm font-medium text-zinc-300">{game.show}</span>
                <span className="relative mt-1 text-2xl font-bold">{game.name}</span>
                <span className="relative mt-2 text-base text-zinc-200">{game.text}</span>
                <span className="relative mt-4 flex min-h-12 items-center justify-center rounded-lg bg-obsidian-red text-base font-bold transition duration-200 group-hover:brightness-110">
                  {tr("Play game")}
                </span>
              </a>
            </li>
          ))}
        </ul>
      </main>
      <Footer />
    </div>
  );
}
