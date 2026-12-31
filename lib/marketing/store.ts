import "server-only";

import { ADMIN_USER_ID } from "@/lib/admin-id";
import { TEAM_USER_IDS } from "@/lib/analytics/internal-users";
import { createAdminClient } from "@/lib/supabase/admin";
import { isMarket, MIN_EPISODES_TO_PROMOTE, maxEpisodeFor, type MarketCode } from "@/lib/marketing/config";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type MarketingSettings = {
  ai_enabled: boolean;
  automations_enabled: boolean;
  daily_ai_usd: number;
  monthly_ad_limit_usd: number;
  max_episode: number;
  countries: MarketCode[];
  series_ids: string[];
};

export class NotAppliedError extends Error {
  constructor() {
    super("The marketing database has not been switched on yet (migration 045).");
  }
}

export function db() {
  return createAdminClient();
}

export function check<T>(result: { data: T; error: { message: string; code?: string } | null }): NonNullable<T> {
  if (result.error) {
    if (["42P01", "PGRST205", "PGRST202"].includes(result.error.code ?? "")) throw new NotAppliedError();
    throw new Error(result.error.message);
  }
  return result.data as NonNullable<T>;
}

export async function loadSettings(): Promise<MarketingSettings> {
  const row = check(await db().from("marketing_settings").select("*").eq("id", 1).single()) as any;
  return {
    ...row,
    daily_ai_usd: Number(row.daily_ai_usd),
    monthly_ad_limit_usd: Number(row.monthly_ad_limit_usd),
    countries: (row.countries as string[]).filter(isMarket),
  };
}

export async function log(actor: string, action: string, entity: string, id?: string | null, detail: object = {}) {
  await db().from("marketing_log").insert({ actor, action, entity, entity_id: id ?? null, detail });
}

export type ShowSummary = {
  id: string;
  slug: string;
  title: string;
  description: string;
  genre: string[];
  landscape: boolean;
  burnedIn: boolean;
  episodes: number;
  /** Highest episode ads may use. */
  maxEpisode: number;
  viewers30d: number;
  finished30d: number;
  paywall30d: number;
};

const EXCLUDE = [ADMIN_USER_ID, ...TEAM_USER_IDS];

export async function loadShows(settings: MarketingSettings): Promise<ShowSummary[]> {
  const from = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [series, episodes, stats] = await Promise.all([
    db().from("series").select("id,slug,title,description,genre,orientation,has_burned_in_captions").eq("status", "published"),
    db().from("episodes").select("series_id").not("bunny_video_id", "is", null).limit(1000),
    db().rpc("marketing_series_stats", { p_from: from, p_exclude: EXCLUDE }),
  ]);
  const counts = new Map<string, number>();
  for (const e of check(episodes) as any[]) counts.set(e.series_id, (counts.get(e.series_id) ?? 0) + 1);
  const byId = new Map((check(stats) as any[]).map((s) => [s.series_id, s]));
  return (check(series) as any[])
    .filter((s) => (counts.get(s.id) ?? 0) >= MIN_EPISODES_TO_PROMOTE)
    .filter((s) => !settings.series_ids.length || settings.series_ids.includes(s.id))
    .map((s) => ({
      id: s.id,
      slug: s.slug,
      title: s.title,
      description: s.description ?? "",
      genre: s.genre ?? [],
      landscape: s.orientation === "landscape",
      burnedIn: Boolean(s.has_burned_in_captions),
      episodes: counts.get(s.id) ?? 0,
      maxEpisode: maxEpisodeFor(s.slug, settings.max_episode),
      viewers30d: Number(byId.get(s.id)?.viewers ?? 0),
      finished30d: Number(byId.get(s.id)?.finished ?? 0),
      paywall30d: Number(byId.get(s.id)?.paywall ?? 0),
    }))
    .sort((a, b) => b.viewers30d - a.viewers30d);
}

export type Cue = { id: string; start: number; end: number; text: string; speaker?: string };
export type EpisodeScript = {
  episodeId: string;
  number: number;
  videoId: string;
  duration: number;
  cues: Cue[];
  tracks: Record<string, Cue[]>;
};

/** Published captions only, for the episodes ads are allowed to use. */
export async function loadScripts(show: Pick<ShowSummary, "id" | "maxEpisode">): Promise<EpisodeScript[]> {
  const rows = check(
    await db()
      .from("episodes")
      .select("id,episode_number,bunny_video_id,duration_seconds,caption_tracks(language,is_source,status,cues,video_version)")
      .eq("series_id", show.id)
      .lte("episode_number", show.maxEpisode)
      .not("bunny_video_id", "is", null)
      .order("episode_number")
  ) as any[];
  return rows
    .map((r) => {
      const tracks = (r.caption_tracks as any[]).filter((t) => t.status === "published" && t.video_version === r.bunny_video_id && Array.isArray(t.cues));
      const source = tracks.find((t) => t.is_source);
      const cues: Cue[] = source?.cues ?? [];
      return {
        episodeId: r.id,
        number: r.episode_number,
        videoId: r.bunny_video_id,
        // The stored length is rounded down and can fall before the last word.
        duration: Math.max(Number(r.duration_seconds) || 0, cues[cues.length - 1]?.end ?? 0),
        cues,
        tracks: Object.fromEntries(tracks.map((t) => [t.language, t.cues])),
      };
    })
    .filter((e) => e.cues.length > 0);
}

export type ResultRow = { code: string; visitors: number; viewers: number; paywall: number; signups: number; payers: number; revenue_cents: number };

export async function loadResults(): Promise<ResultRow[]> {
  return (check(await db().rpc("marketing_results", { p_exclude: EXCLUDE })) as any[]).map((r) => ({
    code: r.code,
    visitors: Number(r.visitors),
    viewers: Number(r.viewers),
    paywall: Number(r.paywall),
    signups: Number(r.signups),
    payers: Number(r.payers),
    revenue_cents: Number(r.revenue_cents),
  }));
}
