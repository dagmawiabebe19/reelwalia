/** Resistance past the first or last episode (iOS-style rubber band). */
export function rubberBand(offset: number, dimension: number, constant = 0.55): number {
  if (dimension <= 0) return 0;
  const sign = Math.sign(offset);
  const distance = Math.abs(offset);
  return sign * (1 - 1 / ((distance * constant) / dimension + 1)) * dimension;
}

/**
 * Drag offset to paint while the finger moves. Positive dy = finger moved down
 * (towards the previous episode).
 */
export function dragOffset(params: {
  dy: number;
  height: number;
  canPrev: boolean;
  canNext: boolean;
}): number {
  const { dy, height } = params;
  if (dy > 0 && !params.canPrev) return rubberBand(dy, height);
  if (dy < 0 && !params.canNext) return rubberBand(dy, height);
  return Math.max(-height, Math.min(height, dy));
}

/**
 * Where to settle after release: +1 next, -1 previous, 0 stay.
 * A quick flick (momentum) moves even when the distance is short.
 */
export function decideSnap(params: {
  dy: number;
  velocity: number;
  height: number;
  canPrev: boolean;
  canNext: boolean;
}): -1 | 0 | 1 {
  const { dy, velocity, height } = params;
  const distanceTrigger = Math.abs(dy) > height * 0.22;
  const flickTrigger = Math.abs(velocity) > 0.45 && Math.abs(dy) > 24;
  if (!distanceTrigger && !flickTrigger) return 0;
  const direction = flickTrigger ? Math.sign(velocity) : Math.sign(dy);
  if (direction < 0 && params.canNext) return 1;
  if (direction > 0 && params.canPrev) return -1;
  return 0;
}

/** Settle duration: faster flicks finish faster; reduced motion is instant. */
export function settleDurationMs(params: {
  remaining: number;
  velocity: number;
  reducedMotion?: boolean;
}): number {
  if (params.reducedMotion) return 0;
  const speed = Math.max(Math.abs(params.velocity), 1.2);
  return Math.round(Math.min(380, Math.max(160, Math.abs(params.remaining) / speed)));
}
