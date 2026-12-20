/**
 * Touch/pointer gesture recognizer for the player surface: tap, double-tap,
 * long-press and vertical drag with release velocity. Timers are injected so
 * the logic is testable without a DOM.
 */

export interface GestureHandlers {
  onTap?(x: number, y: number): void;
  onDoubleTap?(x: number, y: number): void;
  onLongPressStart?(): void;
  onLongPressEnd?(): void;
  onDragStart?(): void;
  onDrag?(dy: number): void;
  /** velocity in px/ms, positive = moving down */
  onDragEnd?(dy: number, velocity: number): void;
}

export interface GestureOptions {
  slop?: number;
  doubleTapMs?: number;
  longPressMs?: number;
  dragEnabled?: () => boolean;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

type Sample = { y: number; t: number };

export class GestureRecognizer {
  private handlers: GestureHandlers;
  private slop: number;
  private doubleTapMs: number;
  private longPressMs: number;
  private dragEnabled: () => boolean;
  private setTimer: (fn: () => void, ms: number) => unknown;
  private clearTimer: (id: unknown) => void;

  private start: { x: number; y: number; t: number } | null = null;
  private samples: Sample[] = [];
  private dragging = false;
  private moved = false;
  private longPressTimer: unknown = null;
  private longPressing = false;
  private tapTimer: unknown = null;
  private lastTap: { x: number; y: number; t: number } | null = null;

  constructor(handlers: GestureHandlers, options: GestureOptions = {}) {
    this.handlers = handlers;
    this.slop = options.slop ?? 10;
    this.doubleTapMs = options.doubleTapMs ?? 280;
    this.longPressMs = options.longPressMs ?? 450;
    this.dragEnabled = options.dragEnabled ?? (() => true);
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  }

  setHandlers(handlers: GestureHandlers) {
    this.handlers = handlers;
  }

  isDragging() {
    return this.dragging;
  }

  down(x: number, y: number, t: number) {
    this.start = { x, y, t };
    this.samples = [{ y, t }];
    this.dragging = false;
    this.moved = false;
    this.longPressing = false;
    this.clearLongPress();
    this.longPressTimer = this.setTimer(() => {
      this.longPressTimer = null;
      if (!this.start || this.moved) return;
      this.longPressing = true;
      if (this.tapTimer) {
        this.clearTimer(this.tapTimer);
        this.tapTimer = null;
      }
      this.handlers.onLongPressStart?.();
    }, this.longPressMs);
  }

  /** Returns true when the move belongs to a vertical drag (caller should preventDefault). */
  move(x: number, y: number, t: number): boolean {
    if (!this.start) return false;
    const dx = x - this.start.x;
    const dy = y - this.start.y;
    this.samples.push({ y, t });
    if (this.samples.length > 6) this.samples.shift();
    if (!this.moved && Math.hypot(dx, dy) > this.slop) {
      this.moved = true;
      this.clearLongPress();
      if (this.longPressing) return false;
      if (Math.abs(dy) > Math.abs(dx) && this.dragEnabled()) {
        this.dragging = true;
        this.handlers.onDragStart?.();
      }
    }
    if (this.dragging) {
      this.handlers.onDrag?.(dy);
      return true;
    }
    return false;
  }

  up(x: number, y: number, t: number) {
    const start = this.start;
    this.start = null;
    this.clearLongPress();
    if (!start) return;

    if (this.longPressing) {
      this.longPressing = false;
      this.handlers.onLongPressEnd?.();
      return;
    }

    if (this.dragging) {
      this.dragging = false;
      this.samples.push({ y, t });
      this.handlers.onDragEnd?.(y - start.y, this.velocity());
      return;
    }

    if (this.moved) return;

    const last = this.lastTap;
    if (last && t - last.t <= this.doubleTapMs && Math.hypot(x - last.x, y - last.y) < 60) {
      if (this.tapTimer) {
        this.clearTimer(this.tapTimer);
        this.tapTimer = null;
      }
      this.lastTap = null;
      this.handlers.onDoubleTap?.(x, y);
      return;
    }

    this.lastTap = { x, y, t };
    this.tapTimer = this.setTimer(() => {
      this.tapTimer = null;
      this.lastTap = null;
      this.handlers.onTap?.(x, y);
    }, this.doubleTapMs);
  }

  cancel() {
    if (this.longPressing) this.handlers.onLongPressEnd?.();
    if (this.dragging) this.handlers.onDragEnd?.(0, 0);
    this.start = null;
    this.dragging = false;
    this.longPressing = false;
    this.clearLongPress();
  }

  dispose() {
    this.clearLongPress();
    if (this.tapTimer) this.clearTimer(this.tapTimer);
    this.tapTimer = null;
  }

  private clearLongPress() {
    if (this.longPressTimer) {
      this.clearTimer(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  private velocity(): number {
    const samples = this.samples;
    if (samples.length < 2) return 0;
    const last = samples[samples.length - 1];
    let first = samples[0];
    for (let i = samples.length - 2; i >= 0; i--) {
      first = samples[i];
      if (last.t - samples[i].t >= 60) break;
    }
    const dt = last.t - first.t;
    return dt > 0 ? (last.y - first.y) / dt : 0;
  }
}

/** Which third of the picture a double-tap landed in. */
export function tapZone(x: number, left: number, width: number): "left" | "middle" | "right" {
  if (width <= 0) return "middle";
  const rel = (x - left) / width;
  if (rel < 1 / 3) return "left";
  if (rel > 2 / 3) return "right";
  return "middle";
}
