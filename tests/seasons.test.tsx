import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SeasonSummary } from "@/components/watch/SeasonLabel";
import { groupBySeason, isStandaloneFilm, seasonOf } from "@/lib/seasons";

const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe("seasons", () => {
  it("starts a new season every ten episodes", () => {
    expect([1, 10, 11, 20, 21].map(seasonOf)).toEqual([1, 1, 2, 2, 3]);
  });
  it("splits a 12-episode show into a full season and one in progress", () => {
    const seasons = groupBySeason(upTo(12).reverse(), (n) => n);
    expect(seasons.map((s) => [s.number, s.first, s.last, s.episodes.length, s.complete])).toEqual([
      [1, 1, 10, 10, true],
      [2, 11, 20, 2, false],
    ]);
    expect(seasons[1].episodes).toEqual([11, 12]);
  });
  it("does not call a season complete when an episode is missing", () => {
    expect(groupBySeason([1, 2, 3, 4, 5, 6, 7, 8, 10], (n) => n)[0].complete).toBe(false);
  });
  it("tells viewers what is out before they subscribe", () => {
    const html = renderToStaticMarkup(<SeasonSummary episodeNumbers={upTo(12)} />);
    expect(html).toContain("All 10 episodes out");
    expect(html).toContain("2 of 10 episodes out so far");
  });
  it("leaves one-off films without a season", () => {
    expect(isStandaloneFilm("landscape", 1)).toBe(true);
    expect(isStandaloneFilm("vertical", 1)).toBe(false);
  });
});
