import { describe, expect, it, vi } from "vitest";

const bunny = vi.hoisted(() => ({
  calls: [] as string[],
  impl: async (_id: string): Promise<{ status: number }> => ({ status: 4 }),
}));
vi.mock("@/lib/bunny", () => ({
  getVideoStatus: (id: string) => {
    bunny.calls.push(id);
    return bunny.impl(id);
  },
  bunnyVideoPlaybackIssue: () => null,
}));

import { getEpisodeBunnyHealthFlags, isMissingVideoFlag } from "@/lib/admin/bunny-episode-health";
import { BUNNY_NOT_FOUND_REASON, PLACEHOLDER_VIDEO_REASON, isPlaceholderBunnyId } from "@/lib/video/missing-video";

describe("isPlaceholderBunnyId", () => {
  it("treats empty and demo- ids as never uploaded", () => {
    expect(isPlaceholderBunnyId(null)).toBe(true);
    expect(isPlaceholderBunnyId("")).toBe(true);
    expect(isPlaceholderBunnyId("demo-midnight-contract-ep-1")).toBe(true);
    expect(isPlaceholderBunnyId("0b5c3f2e-1111-4222-8333-944455556666")).toBe(false);
  });
});

describe("getEpisodeBunnyHealthFlags", () => {
  it("flags placeholders without calling Bunny, and Bunny 404s as missing", async () => {
    bunny.calls = [];
    bunny.impl = async (id) => {
      if (id === "gone") throw new Error("Bunny getVideoStatus failed: 404 ");
      return { status: 4 };
    };
    const flags = await getEpisodeBunnyHealthFlags([
      { id: "a", bunny_video_id: "demo-x-ep-1" },
      { id: "b", bunny_video_id: "gone" },
      { id: "c", bunny_video_id: "real" },
    ]);
    expect(flags.a).toBe(PLACEHOLDER_VIDEO_REASON);
    expect(flags.b).toBe(BUNNY_NOT_FOUND_REASON);
    expect(flags.c).toBeUndefined();
    expect(bunny.calls).toEqual(["gone", "real"]);
    expect(isMissingVideoFlag(flags.a)).toBe(true);
    expect(isMissingVideoFlag(flags.b)).toBe(true);
    expect(isMissingVideoFlag("Still encoding")).toBe(false);
  });

  it("does not call a transient Bunny error a missing video", async () => {
    bunny.impl = async () => {
      throw new Error("Bunny getVideoStatus failed: 500 oops");
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const flags = await getEpisodeBunnyHealthFlags([{ id: "a", bunny_video_id: "real" }]);
    warn.mockRestore();
    expect(flags.a).toBeTruthy();
    expect(isMissingVideoFlag(flags.a)).toBe(false);
  });
});
