/**
 * At most three players are mounted: previous, current and next. Each episode
 * index always maps to the same slot (index mod 3), so stepping by one only
 * re-targets the slot that falls out of the window; the other two keep their
 * element and loaded media.
 */

export const WINDOW_SIZE = 3;

export type SlotRole = "prev" | "current" | "next";

export interface SlotAssignment {
  slot: number;
  episodeIndex: number;
  role: SlotRole;
}

export function slotForIndex(index: number): number {
  return ((index % WINDOW_SIZE) + WINDOW_SIZE) % WINDOW_SIZE;
}

export function windowFor(activeIndex: number, count: number): SlotAssignment[] {
  if (count <= 0 || activeIndex < 0 || activeIndex >= count) return [];
  const assignments: SlotAssignment[] = [];
  for (const [offset, role] of [
    [-1, "prev"],
    [0, "current"],
    [1, "next"],
  ] as const) {
    const episodeIndex = activeIndex + offset;
    if (episodeIndex < 0 || episodeIndex >= count) continue;
    assignments.push({ slot: slotForIndex(episodeIndex), episodeIndex, role });
  }
  return assignments;
}

/** Slot → episode index (or null when the slot is empty and must hold no media). */
export function slotTable(activeIndex: number, count: number): Array<number | null> {
  const table: Array<number | null> = Array.from({ length: WINDOW_SIZE }, () => null);
  windowFor(activeIndex, count).forEach((assignment) => {
    table[assignment.slot] = assignment.episodeIndex;
  });
  return table;
}

/** Which slots must reload their media when moving from one window to another. */
export function slotsToReload(fromIndex: number, toIndex: number, count: number): number[] {
  const before = slotTable(fromIndex, count);
  const after = slotTable(toIndex, count);
  return after.flatMap((episodeIndex, slot) => (episodeIndex !== before[slot] ? [slot] : []));
}
