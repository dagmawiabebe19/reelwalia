import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EndOfSeriesOverlay } from "@/components/watch/EndOfSeriesOverlay";
import { splitCatalogByLength } from "@/lib/catalog-order";
import { isOptimizable } from "@/components/ui/PosterImage";
import { VIEWS_PROOF_LABEL } from "@/lib/social-proof";
import { readFileSync } from "node:fs";

const other = (slug: string, title: string) => ({
  id: slug, slug, title, tagline: null, poster_url: null, genre: [],
});

describe("end of series", () => {
  it("sends viewers to a longer series and shows no paywall", () => {
    const html = renderToStaticMarkup(
      <EndOfSeriesOverlay
        seriesTitle="Pilot"
        seriesSlug="pilot"
        otherSeries={[other("x", "X"), other("the-age-of-princes", "The Age of Princes")]}
      />
    );
    expect(html).toContain("/series/the-age-of-princes");
    expect(html).not.toMatch(/subscribe|\$/i);
  });

  it("does not recommend the series just finished", () => {
    const html = renderToStaticMarkup(
      <EndOfSeriesOverlay
        seriesTitle="The Age of Princes"
        seriesSlug="the-age-of-princes"
        otherSeries={[other("wedded-to-the-enemy", "Wedded To The Enemy")]}
      />
    );
    expect(html).toContain("Watch Wedded To The Enemy");
  });

  it("neither player opens a paywall after the last episode", () => {
    for (const file of ["components/VideoPlayer.tsx", "components/player/NewWatchExperience.tsx"]) {
      expect(readFileSync(file, "utf8")).not.toMatch(/trigger[:=]\s*"end_of_final_episode"/);
    }
  });
});

describe("catalog order", () => {
  it("leads with Princes then Wedded, separates short series, drops empty ones", () => {
    const rows = ["pilot", "wedded-to-the-enemy", "empty", "the-age-of-princes"].map((slug) => ({ id: slug, slug }));
    const { full, early } = splitCatalogByLength(
      rows,
      new Map([["pilot", 1], ["wedded-to-the-enemy", 10], ["the-age-of-princes", 10]])
    );
    expect(full.map((s) => s.slug)).toEqual(["the-age-of-princes", "wedded-to-the-enemy"]);
    expect(early.map((s) => s.slug)).toEqual(["pilot"]);
  });
});

describe("claims and chat honesty", () => {
  it("shows no views claim unless configured", () => {
    if (!process.env.NEXT_PUBLIC_VIEWS_LABEL) expect(VIEWS_PROOF_LABEL).toBe("");
  });

  it("chat rules require admitting to being AI", () => {
    const source = readFileSync("lib/chat/prompt.ts", "utf8");
    expect(source).toContain("say clearly that you are an AI version of the character");
    expect(source).not.toMatch(/deflect naturally/);
  });

  it("only optimizes our own public storage images", () => {
    expect(isOptimizable("https://joqibhmmegycfadipnki.supabase.co/storage/v1/object/public/a/b.png")).toBe(true);
    expect(isOptimizable("https://example.com/a.png")).toBe(false);
  });
});
