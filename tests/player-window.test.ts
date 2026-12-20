import { describe, expect, it } from "vitest";
import { slotTable, slotsToReload, windowFor } from "@/lib/player/player-window";

describe("3-player window", () => {
  it("mounts previous, current and next only", () => {
    expect(windowFor(0, 10).map((s) => s.role)).toEqual(["current", "next"]);
    expect(windowFor(5, 10).map((s) => [s.role, s.episodeIndex])).toEqual([
      ["prev", 4],
      ["current", 5],
      ["next", 6],
    ]);
    expect(windowFor(9, 10).map((s) => s.role)).toEqual(["prev", "current"]);
    expect(windowFor(0, 1).length).toBe(1);
    expect(windowFor(3, 2)).toEqual([]);
  });

  it("never uses more than three slots", () => {
    for (let i = 0; i < 20; i++) {
      const slots = windowFor(i, 20).map((s) => s.slot);
      expect(new Set(slots).size).toBe(slots.length);
      expect(Math.max(...slots)).toBeLessThan(3);
    }
  });

  it("recycles exactly one slot when stepping by one episode", () => {
    expect(slotsToReload(4, 5, 10)).toEqual([slotTable(5, 10).indexOf(6)]);
    expect(slotsToReload(5, 4, 10)).toEqual([slotTable(4, 10).indexOf(3)]);
    // the current and the old neighbour keep their element
    const before = slotTable(4, 10);
    const after = slotTable(5, 10);
    expect(after[before.indexOf(5)]).toBe(5);
    expect(after[before.indexOf(4)]).toBe(4);
  });

  it("clears the slot that leaves the window at the ends", () => {
    expect(slotTable(1, 10)).toContain(0);
    expect(slotTable(0, 10).filter((v) => v === null).length).toBe(1);
  });

  it("reloads every slot on a far jump", () => {
    expect(slotsToReload(0, 7, 10).length).toBe(3);
  });
});
