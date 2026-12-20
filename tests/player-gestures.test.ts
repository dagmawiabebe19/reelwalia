import { describe, expect, it, vi } from "vitest";
import { GestureRecognizer, tapZone } from "@/lib/player/gestures";
import { decideSnap, dragOffset, rubberBand, settleDurationMs } from "@/lib/player/swipe-physics";
import { keyToAction, isTypingTarget } from "@/lib/player/keyboard";

function harness(dragEnabled = true) {
  const timers: Array<{ fn: () => void; at: number; id: number }> = [];
  let now = 0;
  let nextId = 1;
  const events: string[] = [];
  const recognizer = new GestureRecognizer(
    {
      onTap: () => events.push("tap"),
      onDoubleTap: () => events.push("double"),
      onLongPressStart: () => events.push("long-start"),
      onLongPressEnd: () => events.push("long-end"),
      onDragStart: () => events.push("drag-start"),
      onDragEnd: (dy, v) => events.push(`drag-end:${Math.round(dy)}:${v.toFixed(2)}`),
    },
    {
      dragEnabled: () => dragEnabled,
      setTimer: (fn, ms) => {
        const id = nextId++;
        timers.push({ fn, at: now + ms, id });
        return id;
      },
      clearTimer: (id) => {
        const index = timers.findIndex((t) => t.id === id);
        if (index >= 0) timers.splice(index, 1);
      },
    }
  );
  const advance = (ms: number) => {
    now += ms;
    timers
      .filter((t) => t.at <= now)
      .forEach((t) => {
        timers.splice(timers.indexOf(t), 1);
        t.fn();
      });
  };
  return { recognizer, events, advance, time: () => now };
}

describe("gestures", () => {
  it("single tap fires after the double-tap window", () => {
    const { recognizer, events, advance, time } = harness();
    recognizer.down(100, 100, time());
    advance(80);
    recognizer.up(100, 100, time());
    expect(events).toEqual([]);
    advance(300);
    expect(events).toEqual(["tap"]);
  });

  it("double tap fires once and suppresses the single tap", () => {
    const { recognizer, events, advance, time } = harness();
    recognizer.down(100, 100, time());
    advance(60);
    recognizer.up(100, 100, time());
    advance(120);
    recognizer.down(104, 102, time());
    advance(60);
    recognizer.up(104, 102, time());
    advance(500);
    expect(events).toEqual(["double"]);
  });

  it("long press starts and ends without a tap", () => {
    const { recognizer, events, advance, time } = harness();
    recognizer.down(100, 100, time());
    advance(500);
    recognizer.up(100, 100, time());
    advance(500);
    expect(events).toEqual(["long-start", "long-end"]);
  });

  it("vertical drag reports distance and velocity, not a tap", () => {
    const { recognizer, events, advance, time } = harness();
    recognizer.down(200, 600, time());
    for (let i = 1; i <= 6; i++) {
      advance(16);
      expect(recognizer.move(200, 600 - i * 40, time())).toBe(true);
    }
    recognizer.up(200, 360, time());
    advance(500);
    expect(events[0]).toBe("drag-start");
    expect(events[1]).toMatch(/^drag-end:-240:-2\.\d\d$/);
    expect(events).toHaveLength(2);
  });

  it("does not drag when swiping is off (landscape)", () => {
    const { recognizer, events, advance, time } = harness(false);
    recognizer.down(200, 300, time());
    advance(16);
    expect(recognizer.move(200, 200, time())).toBe(false);
    recognizer.up(200, 200, time());
    advance(500);
    expect(events).toEqual([]);
  });

  it("splits a horizontal picture into thirds for double-tap skipping", () => {
    expect(tapZone(10, 0, 844)).toBe("left");
    expect(tapZone(422, 0, 844)).toBe("middle");
    expect(tapZone(800, 0, 844)).toBe("right");
  });
});

describe("swipe physics", () => {
  it("snaps on distance or a quick flick, and stays put otherwise", () => {
    const base = { height: 800, canPrev: true, canNext: true };
    expect(decideSnap({ ...base, dy: -300, velocity: -0.1 })).toBe(1);
    expect(decideSnap({ ...base, dy: 300, velocity: 0.1 })).toBe(-1);
    expect(decideSnap({ ...base, dy: -60, velocity: -0.9 })).toBe(1);
    expect(decideSnap({ ...base, dy: -60, velocity: -0.1 })).toBe(0);
  });

  it("rubber-bands and never moves past the first or last episode", () => {
    expect(decideSnap({ height: 800, canPrev: false, canNext: true, dy: 400, velocity: 1 })).toBe(0);
    expect(decideSnap({ height: 800, canPrev: true, canNext: false, dy: -400, velocity: -1 })).toBe(0);
    const pulled = dragOffset({ dy: 400, height: 800, canPrev: false, canNext: true });
    expect(pulled).toBeGreaterThan(0);
    expect(pulled).toBeLessThan(200);
    expect(rubberBand(-400, 800)).toBeLessThan(0);
  });

  it("settles quickly and instantly with reduced motion", () => {
    expect(settleDurationMs({ remaining: 600, velocity: 2 })).toBeLessThanOrEqual(380);
    expect(settleDurationMs({ remaining: 600, velocity: 0, reducedMotion: true })).toBe(0);
  });
});

describe("keyboard shortcuts", () => {
  it("maps the documented keys", () => {
    expect(keyToAction({ key: " " })).toBe("toggle-play");
    expect(keyToAction({ key: "k" })).toBe("toggle-play");
    expect(keyToAction({ key: "j" })).toBe("back-10");
    expect(keyToAction({ key: "L" })).toBe("forward-10");
    expect(keyToAction({ key: "f" })).toBe("fullscreen");
    expect(keyToAction({ key: "m" })).toBe("mute");
    expect(keyToAction({ key: "c" })).toBe("captions");
    expect(keyToAction({ key: "ArrowUp" })).toBe("prev-episode");
    expect(keyToAction({ key: "ArrowDown" })).toBe("next-episode");
    expect(keyToAction({ key: "?" })).toBe("shortcuts");
    expect(keyToAction({ key: "k", metaKey: true })).toBeNull();
  });

  it("ignores typing in inputs", () => {
    expect(isTypingTarget({ tagName: "INPUT" } as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget({ tagName: "DIV", isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget({ tagName: "DIV" } as unknown as EventTarget)).toBe(false);
  });
});

vi.useRealTimers();
