import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SeasonSummary } from "@/components/watch/SeasonLabel";
import { groupBySeason, isStandaloneFilm, seasonOf } from "@/lib/seasons";

const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe("seasons", () => {
  it("starts a new season every ten episodes", () => {
    expect([1, 10, 11, 20, 21].map((n) => seasonOf(n, "any-show"))).toEqual([1, 1, 2, 2, 3]);
  });
  it("splits a 12-episode show into a full season and one in progress", () => {
    const seasons = groupBySeason(upTo(12).reverse(), (n) => n, "any-show");
    expect(seasons.map((s) => [s.number, s.first, s.last, s.episodes.length, s.complete])).toEqual([
      [1, 1, 10, 10, true],
      [2, 11, 20, 2, false],
    ]);
    expect(seasons[1].episodes).toEqual([11, 12]);
  });
  it("does not call a season complete when an episode is missing", () => {
    expect(groupBySeason([1, 2, 3, 4, 5, 6, 7, 8, 10], (n) => n, "any-show")[0].complete).toBe(false);
  });
  it("tells viewers what is out before they subscribe", () => {
    const html = renderToStaticMarkup(<SeasonSummary seriesSlug="any-show" episodeNumbers={upTo(12)} />);
    expect(html).toContain("All 10 episodes out");
    expect(html).toContain("2 of 10 episodes out so far");
  });
  it("treats all 14 Redbird episodes as one finished season", () => {
    const [season, ...rest] = groupBySeason(upTo(14), (n) => n, "redbird");
    expect(rest).toEqual([]);
    expect(season).toMatchObject({ number: 1, first: 1, last: 14, size: 14, complete: true });
    expect([14, 15, 24, 25].map((n) => seasonOf(n, "redbird"))).toEqual([1, 2, 2, 3]);
    const next = groupBySeason(upTo(15), (n) => n, "redbird")[1];
    expect(next).toMatchObject({ number: 2, first: 15, last: 24, size: 10, complete: false });
    const html = renderToStaticMarkup(<SeasonSummary seriesSlug="redbird" episodeNumbers={upTo(14)} />);
    expect(html).toContain("All 14 episodes out");
    expect(html).not.toContain("Season 2");
  });
  it("leaves one-off films without a season", () => {
    expect(isStandaloneFilm("landscape", 1)).toBe(true);
    expect(isStandaloneFilm("vertical", 1)).toBe(false);
  });
});
