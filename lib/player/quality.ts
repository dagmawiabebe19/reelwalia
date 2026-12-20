export interface QualityLevel {
  width: number;
  height: number;
  bitrate?: number;
}

/**
 * Highest rendition worth downloading for the player's real on-screen size.
 * A small horizontal player on a phone should not pull 1080p.
 */
export function maxLevelForPlayer(params: {
  levels: QualityLevel[];
  playerWidth: number;
  playerHeight: number;
  devicePixelRatio: number;
}): number {
  const { levels } = params;
  if (!levels.length) return -1;
  const dpr = Math.min(Math.max(params.devicePixelRatio || 1, 1), 2);
  const targetShort = Math.min(params.playerWidth, params.playerHeight) * dpr;
  let best = 0;
  levels.forEach((level, index) => {
    const short = Math.min(level.width || 0, level.height || 0);
    const bestShort = Math.min(levels[best].width || 0, levels[best].height || 0);
    if (short <= targetShort * 1.15 && short >= bestShort) best = index;
  });
  return best;
}

/** Start low so the first frame arrives fast; hls.js steps up within a few segments. */
export function startLevelFor(levels: QualityLevel[]): number {
  if (!levels.length) return -1;
  let best = 0;
  levels.forEach((level, index) => {
    const short = Math.min(level.width || 0, level.height || 0);
    const bestShort = Math.min(levels[best].width || 0, levels[best].height || 0);
    if (short <= 360 && short >= bestShort) best = index;
  });
  return best;
}
