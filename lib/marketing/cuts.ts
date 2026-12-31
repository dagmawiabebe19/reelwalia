import { AD_KINDS, type AdKind } from "@/lib/marketing/config";
import type { AdSegment } from "@/lib/marketing/render-plan";

type Cue = { id: string; start: number; end: number };
type Episode = { episodeId: string; number: number; duration: number; cues: Cue[] };
export type CutRequest = { episode: number; from_line: string; to_line: string };

const LEAD = 0.2;
const TAIL = 0.45;

/**
 * Turns "episode 1, lines c3 to c5" into exact times. The AI only ever names lines, so a cut
 * can't start mid-word or point at footage that is not allowed. Throws when it can't be used.
 */
export function resolveCuts(cuts: CutRequest[], episodes: Episode[], kind: AdKind): AdSegment[] {
  const { min, max } = AD_KINDS[kind];
  const segments: (AdSegment & { limit: number })[] = [];
  let total = 0;
  for (const cut of cuts) {
    const ep = episodes.find((e) => e.number === Number(cut.episode));
    if (!ep) throw new Error(`Episode ${cut.episode} is not available for ads`);
    const from = ep.cues.findIndex((c) => c.id === cut.from_line);
    const to = ep.cues.findIndex((c) => c.id === cut.to_line);
    if (from < 0 || to < from) throw new Error(`Lines ${cut.from_line} to ${cut.to_line} do not exist in episode ${cut.episode}`);
    const before = ep.cues[from - 1]?.end ?? 0;
    const start = Math.max(0, before, ep.cues[from].start - LEAD);
    // Drop closing lines that would not fit rather than cutting one in half.
    let last = to;
    const endOf = (i: number) => Math.min(ep.duration, ep.cues[i].end + TAIL, Math.max(ep.cues[i].end, ep.cues[i + 1]?.start ?? Infinity));
    while (last >= from && total + endOf(last) - start > max) last--;
    if (last < from) continue;
    const end = endOf(last);
    if (end - start < 0.8) continue;
    const limit = Math.min(ep.duration, Math.max(end, (ep.cues[last + 1]?.start ?? ep.duration) - 0.1));
    segments.push({ episodeId: ep.episodeId, start, end, limit });
    total += end - start;
  }
  if (!segments.length) throw new Error("No scene fits the length");
  // A little short: let the last shot run on until the next line.
  const tail = segments[segments.length - 1];
  if (total < min) {
    const extra = Math.min(min - total, tail.limit - tail.end);
    tail.end += extra;
    total += extra;
  }
  if (total < min * 0.75) throw new Error(`The scenes only add up to ${total.toFixed(1)} seconds`);
  return segments.map(({ episodeId, start, end }) => ({
    episodeId,
    start: Math.round(start * 100) / 100,
    end: Math.round(end * 100) / 100,
  }));
}
