const KEY = "rw-player-positions";
const MAX_ENTRIES = 200;

type Positions = Record<string, { t: number; d: number; at: number }>;

function read(): Positions {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}") as Positions;
  } catch {
    return {};
  }
}

export function saveEpisodePosition(episodeId: string, seconds: number, duration: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return;
  try {
    const all = read();
    all[episodeId] = { t: Math.floor(seconds), d: Math.floor(duration || 0), at: Date.now() };
    const ids = Object.keys(all);
    if (ids.length > MAX_ENTRIES) {
      ids
        .sort((a, b) => all[a].at - all[b].at)
        .slice(0, ids.length - MAX_ENTRIES)
        .forEach((id) => delete all[id]);
    }
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // private mode
  }
}

export function readEpisodePositions(): Record<string, { seconds: number; duration: number }> {
  const all = read();
  return Object.fromEntries(Object.entries(all).map(([id, v]) => [id, { seconds: v.t, duration: v.d }]));
}

/** Where to start: resume unless barely started or essentially finished. */
export function resumePosition(params: {
  saved: number | null | undefined;
  server: number | null | undefined;
  duration?: number | null;
}): number {
  const candidate = Math.max(params.saved ?? 0, params.server ?? 0);
  if (candidate < 3) return 0;
  if (params.duration && params.duration > 0 && candidate > params.duration - 5) return 0;
  return candidate;
}

export function watchedFraction(seconds: number, duration: number | null | undefined, completed?: boolean): number {
  if (completed) return 1;
  if (!duration || duration <= 0) return seconds > 0 ? 0.05 : 0;
  return Math.max(0, Math.min(1, seconds / duration));
}
