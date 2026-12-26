import { beforeEach, describe, expect, it, vi } from "vitest";
import { PUT } from "@/app/api/admin/series/[id]/episodes/order/route";
import { ADMIN_USER_ID } from "@/lib/admin";
import { episodeNumberFromFileName, isVideoFile, moveItem, sortEpisodeFiles, titleForNumber } from "@/lib/admin/episode-order";

interface Row {
  id: string;
  series_id: string;
  episode_number: number;
  title: string;
  is_free: boolean;
}

const { state } = vi.hoisted(() => ({
  state: { user: null as { id: string } | null, rows: [] as Row[], writes: [] as Row[][], failWrite: 0 },
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      select: () => ({
        eq: (_c: string, v: string) =>
          table === "series"
            ? { maybeSingle: async () => ({ data: { slug: "show" }, error: null }) }
            : Promise.resolve({ data: state.rows.filter((r) => r.series_id === v).map((r) => ({ ...r })), error: null }),
      }),
      // Like Postgres: all or nothing, and the number must be free at the moment each row is written.
      upsert: async (rows: Row[]) => {
        state.writes.push(rows);
        if (state.writes.length === state.failWrite) return { error: { message: "boom" } };
        const next = state.rows.map((r) => ({ ...r }));
        for (const row of rows) {
          if (next.some((r) => r.id !== row.id && r.series_id === row.series_id && r.episode_number === row.episode_number)) {
            return { error: { message: "duplicate key" } };
          }
          Object.assign(next.find((r) => r.id === row.id)!, row);
        }
        state.rows = next;
        return { error: null };
      },
    }),
  }),
}));

const put = (episodeIds: unknown) =>
  PUT(new Request("http://localhost/x", { method: "PUT", body: JSON.stringify({ episodeIds }) }), {
    params: Promise.resolve({ id: "s1" }),
  });
const order = () => [...state.rows].filter((r) => r.series_id === "s1").sort((a, b) => a.episode_number - b.episode_number);

beforeEach(() => {
  state.user = { id: ADMIN_USER_ID };
  state.writes = [];
  state.failWrite = 0;
  state.rows = [1, 2, 3, 4, 5, 6].map((n) => ({
    id: `e${n}`,
    series_id: "s1",
    episode_number: n,
    title: n === 5 ? "The Wedding" : `Episode ${n}`,
    is_free: n <= 4,
  }));
  state.rows.push({ id: "other", series_id: "s2", episode_number: 1, title: "Episode 1", is_free: true });
});

describe("saving a new episode order", () => {
  it("renumbers, updates plain titles and moves the free range", async () => {
    const res = await put(["e5", "e1", "e2", "e3", "e4", "e6"]);
    expect(res.status).toBe(200);
    expect(order().map((r) => [r.id, r.episode_number, r.title, r.is_free])).toEqual([
      ["e5", 1, "The Wedding", true],
      ["e1", 2, "Episode 2", true],
      ["e2", 3, "Episode 3", true],
      ["e3", 4, "Episode 4", true],
      ["e4", 5, "Episode 5", false],
      ["e6", 6, "Episode 6", false],
    ]);
  });

  it("never gives a paid episode a free number while saving", async () => {
    await put(["e6", "e5", "e4", "e3", "e2", "e1"]);
    expect(state.writes[0].every((r) => r.episode_number > 1000)).toBe(true);
  });

  it("puts the old order back if the save fails halfway", async () => {
    const before = order();
    state.failWrite = 2;
    expect((await put(["e2", "e1", "e3", "e4", "e5", "e6"])).status).toBe(500);
    expect(order()).toEqual(before);
  });

  it("refuses missing, repeated or foreign episodes", async () => {
    for (const ids of [["e1"], ["e1", "e1", "e3", "e4", "e5", "e6"], ["other", "e2", "e3", "e4", "e5", "e6"]]) {
      expect((await put(ids)).status).toBe(409);
    }
    expect((await put("e1")).status).toBe(400);
    expect(state.writes).toEqual([]);
  });

  it("is admin only", async () => {
    state.user = null;
    expect((await put(["e1"])).status).toBe(401);
    state.user = { id: "someone" };
    expect((await put(["e1"])).status).toBe(403);
    expect(state.writes).toEqual([]);
  });
});

describe("ordering helpers", () => {
  const sorted = (...names: string[]) => sortEpisodeFiles(names.map((name) => ({ name }))).map((f) => f.name);

  it("sorts 10 after 9", () => {
    expect(sorted("10.mp4", "2.mp4", "1.mp4")).toEqual(["1.mp4", "2.mp4", "10.mp4"]);
  });
  it("uses the episode number even when names start differently", () => {
    expect(sorted("Final ep 3.mp4", "Zed Episode 1.mov", "S01E02 cut.mp4")).toEqual([
      "Zed Episode 1.mov",
      "S01E02 cut.mp4",
      "Final ep 3.mp4",
    ]);
  });
  it("does not mistake other words or sizes for an episode number", () => {
    expect(episodeNumberFromFileName("Room Nine 1080p.mp4")).toBeNull();
    expect(episodeNumberFromFileName("room-nine-ep07-1080p.mp4")).toBe(7);
  });
  it("moves items, renames only plain titles and accepts untyped video files", () => {
    expect(moveItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveItem(["a", "b"], 0, -1)).toEqual(["a", "b"]);
    expect(titleForNumber("Episode 3", 7)).toBe("Episode 7");
    expect(titleForNumber("Episode 3: The Key", 7)).toBe("Episode 3: The Key");
    expect(isVideoFile({ name: "a.mkv", type: "" })).toBe(true);
    expect(isVideoFile({ name: "a.jpg", type: "image/jpeg" })).toBe(false);
  });
});
