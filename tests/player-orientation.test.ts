import { describe, expect, it } from "vitest";
import {
  coverCropFraction,
  decideDesktopStage,
  decideFit,
  decidePhoneLayout,
  pictureRect,
  resolveEpisodeAspect,
  shapeOf,
  shouldEnterLandscape,
} from "@/lib/player/orientation";
import { maxLevelForPlayer, startLevelFor } from "@/lib/player/quality";

const levels = [
  { width: 426, height: 240 },
  { width: 640, height: 360 },
  { width: 854, height: 480 },
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
];

describe("orientation", () => {
  it("classifies every shape in the library", () => {
    expect(shapeOf(720 / 1280)).toBe("vertical");
    expect(shapeOf(1778 / 3164)).toBe("vertical");
    expect(shapeOf(1920 / 1080)).toBe("horizontal");
    expect(shapeOf(960 / 720)).toBe("horizontal");
    expect(shapeOf(1366 / 572)).toBe("horizontal");
    expect(shapeOf(1)).toBe("square");
  });

  it("prefers stored dimensions, then the loaded video, then the series", () => {
    expect(resolveEpisodeAspect({ stored: { width: 1920, height: 1080 }, seriesOrientation: "vertical" })).toBeCloseTo(16 / 9);
    expect(resolveEpisodeAspect({ measured: { width: 720, height: 1280 }, seriesOrientation: "landscape" })).toBeCloseTo(9 / 16);
    expect(resolveEpisodeAspect({ seriesOrientation: "landscape" })).toBeCloseTo(16 / 9);
    expect(resolveEpisodeAspect({})).toBeCloseTo(9 / 16);
  });

  it("decides per episode, so a mixed series gets two layouts", () => {
    const vertical = decidePhoneLayout({ videoAspect: 9 / 16, viewportWidth: 390, viewportHeight: 700 });
    const horizontal = decidePhoneLayout({ videoAspect: 16 / 9, viewportWidth: 390, viewportHeight: 844 });
    expect(vertical.mode).toBe("portrait-fill");
    expect(horizontal.mode).toBe("portrait-letterbox");
    expect(horizontal.showFullscreenButton).toBe(true);
  });

  it("fills a vertical picture only within about 10% of the screen's aspect", () => {
    // iPhone SE: 9:16 into 375x667 is a near-exact fit
    expect(decideFit({ videoAspect: 9 / 16, boxWidth: 375, boxHeight: 667 })).toBe("cover");
    // 9:16 on a 390x730 visible area trims ~4%
    expect(decideFit({ videoAspect: 9 / 16, boxWidth: 390, boxHeight: 730 })).toBe("cover");
    // 9:16 on a tall 390x844 phone would trim ~18%: fit with the blurred backdrop
    expect(coverCropFraction(9 / 16, 390 / 844)).toBeGreaterThan(0.1);
    expect(decideFit({ videoAspect: 9 / 16, boxWidth: 390, boxHeight: 844 })).toBe("contain");
    // 2:3 vertical on a 9:19.5 phone is far off: fit
    expect(decideFit({ videoAspect: 2 / 3, boxWidth: 390, boxHeight: 844 })).toBe("contain");
    // tablet portrait (834x1194) with 9:16 trims ~19%: fit
    expect(decideFit({ videoAspect: 9 / 16, boxWidth: 834, boxHeight: 1194 })).toBe("contain");
    expect(decidePhoneLayout({ videoAspect: 9 / 16, viewportWidth: 390, viewportHeight: 844 }).mode).toBe("portrait-letterbox");
  });

  it("never crops a horizontal picture or burned-in text", () => {
    expect(decideFit({ videoAspect: 16 / 9, boxWidth: 390, boxHeight: 844 })).toBe("contain");
    expect(decideFit({ videoAspect: 9 / 16, boxWidth: 390, boxHeight: 730, burnedInCaptions: true })).toBe("contain");
    expect(decideFit({ videoAspect: 9 / 16, boxWidth: 375, boxHeight: 667, burnedInCaptions: true })).toBe("cover");
    // vertical video in a landscape box is always letterboxed
    expect(decideFit({ videoAspect: 9 / 16, boxWidth: 844, boxHeight: 390 })).toBe("contain");
    // horizontal pictures always fit, even on an exactly matching screen
    expect(decideFit({ videoAspect: 16 / 9, boxWidth: 1600, boxHeight: 900 })).toBe("contain");
    expect(decideFit({ videoAspect: 1366 / 572, boxWidth: 844, boxHeight: 390 })).toBe("contain");
    expect(decideFit({ videoAspect: 1366 / 572, boxWidth: 1366, boxHeight: 572 })).toBe("contain");
    expect(decideFit({ videoAspect: 4 / 3, boxWidth: 1600, boxHeight: 900 })).toBe("contain");
    expect(decideFit({ videoAspect: 4 / 3, boxWidth: 800, boxHeight: 600 })).toBe("contain");
    // 4:3 on a phone turned sideways is pillarboxed, 2.39:1 letterboxed
    expect(decidePhoneLayout({ videoAspect: 4 / 3, viewportWidth: 844, viewportHeight: 390 }).picture.width).toBeCloseTo(520);
    expect(decidePhoneLayout({ videoAspect: 1366 / 572, viewportWidth: 844, viewportHeight: 390 }).picture.height).toBeCloseTo(844 / (1366 / 572));
  });

  it("puts a horizontal picture at full width with room for info below", () => {
    const layout = decidePhoneLayout({ videoAspect: 16 / 9, viewportWidth: 390, viewportHeight: 844, safeTop: 47 });
    expect(layout.picture.width).toBe(390);
    expect(Math.round(layout.picture.height)).toBe(219);
    expect(layout.infoBelowPicture).toBe(true);
    expect(layout.picture.y + layout.picture.height).toBeLessThanOrEqual(844 - 132);
  });

  it("enters landscape viewing only for horizontal episodes on phones", () => {
    expect(shouldEnterLandscape({ videoAspect: 16 / 9, isPhone: true, viewportWidth: 844, viewportHeight: 390 })).toBe(true);
    expect(shouldEnterLandscape({ videoAspect: 9 / 16, isPhone: true, viewportWidth: 844, viewportHeight: 390 })).toBe(false);
    expect(shouldEnterLandscape({ videoAspect: 16 / 9, isPhone: false, viewportWidth: 1440, viewportHeight: 900 })).toBe(false);
    const landscape = decidePhoneLayout({ videoAspect: 16 / 9, viewportWidth: 844, viewportHeight: 390 });
    expect(landscape.mode).toBe("landscape-video");
    expect(landscape.swipeEnabled).toBe(false);
    expect(landscape.doubleTapSkips).toBe(true);
    const verticalTurned = decidePhoneLayout({ videoAspect: 9 / 16, viewportWidth: 844, viewportHeight: 390 });
    expect(verticalTurned.mode).toBe("landscape-vertical");
    expect(verticalTurned.swipeEnabled).toBe(true);
  });

  it("letterboxes into the visible picture rect", () => {
    expect(pictureRect({ boxWidth: 844, boxHeight: 390, videoAspect: 9 / 16, fit: "contain" })).toEqual({
      x: (844 - 390 * (9 / 16)) / 2,
      y: 0,
      width: 390 * (9 / 16),
      height: 390,
    });
  });

  it("sizes desktop stages: tall for vertical, wide (and wider in theater) for horizontal", () => {
    const vertical = decideDesktopStage({ videoAspect: 9 / 16, availableWidth: 900, availableHeight: 780 });
    expect(vertical.height).toBe(780);
    expect(vertical.width).toBe(439);
    const horizontal = decideDesktopStage({ videoAspect: 16 / 9, availableWidth: 960, availableHeight: 780 });
    expect(horizontal.width).toBe(960);
    const theater = decideDesktopStage({ videoAspect: 16 / 9, availableWidth: 1400, availableHeight: 780, theater: true });
    expect(theater.width).toBeGreaterThan(horizontal.width);
  });
});

describe("quality for player size", () => {
  it("starts low and caps to the player's real size", () => {
    expect(startLevelFor(levels)).toBe(1);
    // small horizontal player on a phone (390x219 @3x) → 720p at most, never 1080p
    expect(maxLevelForPlayer({ levels, playerWidth: 390, playerHeight: 219, devicePixelRatio: 3 })).toBe(2);
    // full-screen vertical phone (390x844 @3x, dpr capped at 2) → 720p-wide
    const vertical = levels.map((l) => ({ width: l.height, height: l.width }));
    expect(maxLevelForPlayer({ levels: vertical, playerWidth: 390, playerHeight: 844, devicePixelRatio: 3 })).toBe(3);
    // large desktop stage → 1080p
    expect(maxLevelForPlayer({ levels, playerWidth: 1280, playerHeight: 720, devicePixelRatio: 2 })).toBe(4);
  });
});
