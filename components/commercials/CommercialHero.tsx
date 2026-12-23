"use client";

import { useCallback, useState } from "react";
import { ReelWaliaLogo } from "@/components/brand/ReelWaliaLogo";
import { ArrowRightIcon } from "@/components/commercials/CommercialIcons";
import { CommercialHeroStage } from "@/components/commercials/CommercialHeroStage";
import {
  COMMERCIAL_FORM_ANCHOR,
  COMMERCIAL_GALLERY_ANCHOR,
  type Commercial,
} from "@/lib/commercials/constants";
import { useT } from "#i18n";

function HeroCopy() {
  const tr = useT();
  // [brackets] mark the red words, wherever they fall in each language.
  const [before, highlight, after] = tr("We make advertisements that [stop the scroll]").split(/[[\]]/);
  return (
    <>
      <p className="text-[11px] font-semibold uppercase tracking-[0.25em] text-commercial-red lg:hidden">
        {tr("Advertisements")}
      </p>
      <div className="hidden items-center gap-3 lg:flex">
        <ReelWaliaLogo variant="mark" markClassName="h-10 w-10 sm:h-12 sm:w-12" />
        <p className="text-xs font-semibold uppercase tracking-[0.28em] text-commercial-red">
          {tr("ReelWalia Studio · Advertisements")}
        </p>
      </div>
      <h1 className="commercial-headline mt-2.5 font-display text-[2.25rem] uppercase leading-[0.95] tracking-[0.01em] text-white [text-wrap:balance] sm:mt-4 sm:text-5xl lg:text-[3.5rem] xl:text-6xl">
        {before}
        <span className="text-commercial-red">{highlight}</span>
        {after}
      </h1>
      <p className="mt-3 max-w-[22rem] text-base leading-snug text-white/70 sm:mt-4 sm:max-w-xl sm:leading-relaxed sm:text-lg sm:text-zinc-300">
        {tr("Story-driven advertisements from the team behind ReelWalia's dramas.")}
        <span className="hidden sm:inline">{" "}
          {tr("We hook viewers in the first second and keep them watching to the end.")}
        </span>
      </p>
      <div id="hero-ctas" className="mt-4 flex flex-row gap-3 sm:mt-7">
        <a
          href={`#${COMMERCIAL_GALLERY_ANCHOR}`}
          className="commercial-btn-primary inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-gradient-to-r from-commercial-red to-commercial-deep px-4 text-xs font-bold uppercase tracking-[0.08em] text-white shadow-none transition hover:from-commercial-deep hover:to-commercial-deep sm:h-auto sm:flex-none sm:px-7 sm:py-3.5 sm:text-sm sm:tracking-[0.14em] sm:shadow-[0_10px_40px_rgba(229,57,53,0.35)]"
        >
          {tr("See our work")}
        </a>
        <a
          href={`#${COMMERCIAL_FORM_ANCHOR}`}
          className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full border border-white/25 bg-white/[0.04] px-4 text-xs font-bold uppercase tracking-[0.08em] text-white backdrop-blur transition hover:border-white/50 hover:bg-white/[0.08] sm:h-auto sm:flex-none sm:px-7 sm:py-3.5 sm:text-sm sm:tracking-[0.14em]"
        >
          {tr("Get a quote")}
          <ArrowRightIcon className="hidden h-4 w-4 sm:inline" />
        </a>
      </div>
    </>
  );
}

export function CommercialHero({
  heroes,
  /** @deprecated Prefer `heroes`. Kept so older call sites keep working. */
  hero,
}: {
  heroes?: Commercial[];
  hero?: Commercial | null;
}) {
  const slides = heroes ?? (hero ? [hero] : []);
  const [activeIndex, setActiveIndex] = useState(0);
  const count = slides.length;
  const safeIndex = count === 0 ? 0 : ((activeIndex % count) + count) % count;

  const goTo = useCallback(
    (index: number) => {
      if (count === 0) return;
      setActiveIndex(((index % count) + count) % count);
    },
    [count]
  );

  if (count === 0) {
    return (
      <section className="commercial-hero relative isolate">
        <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,rgba(229,57,53,0.22),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(183,28,28,0.18),transparent_50%)]" />
        <div className="mx-auto max-w-7xl px-5 pb-10 pt-6 sm:px-8 sm:pb-14 sm:pt-10 lg:py-16">
          <div className="max-w-4xl">
            <HeroCopy />
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="commercial-hero relative isolate">
      <div className="mx-auto flex max-w-7xl flex-col lg:grid lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:gap-12 lg:px-8 lg:py-12 xl:gap-16">
        {/* Stage: full-bleed on phones, guttered on tablet, framed on desktop */}
        <div className="relative order-1 w-full lg:order-2 lg:justify-self-end">
          <CommercialHeroStage
            slides={slides}
            index={safeIndex}
            onIndexChange={goTo}
            className="relative left-1/2 h-[min(72svh,620px)] w-screen max-w-none -translate-x-1/2 rounded-none border-0 md:left-auto md:mt-4 md:h-[min(68svh,580px)] md:w-[calc(100%-3rem)] md:translate-x-0 md:rounded-2xl md:border md:border-white/[0.08] lg:mt-0 lg:aspect-[4/5] lg:h-auto lg:w-[min(100%,480px)] lg:rounded-[20px]"
          />
        </div>

        {/* Copy overlaps the stage melt on mobile; sits left on desktop */}
        <div className="relative z-10 order-2 -mt-[72px] px-5 pb-8 sm:px-8 md:px-6 lg:order-1 lg:mt-0 lg:px-0 lg:pb-0">
          <HeroCopy />
        </div>
      </div>
    </section>
  );
}
