import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isEpisodeFree, resolveViewerFreeEpisodeCount } from "@/lib/access";
import { hasActiveAccess } from "@/lib/payments/access";
import { hasSeriesPass } from "@/lib/payments/season-pass";
import { sessionUnlocksSeries, verifyCheckoutSession } from "@/lib/stripe/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PlayableEpisodeAccess {
  id: string;
  episode_number: number;
  video_url: string | null;
  duration_seconds: number | null;
  bunny_video_id: string | null;
  series_id: string;
}

export async function resolveEpisodePlaybackAccess(
  request: Request,
  episodeId: string
): Promise<
  | { ok: true; episode: PlayableEpisodeAccess }
  | { ok: false; status: 403 | 404; error: string }
> {
  if (!UUID_RE.test(episodeId)) {
    return { ok: false, status: 404, error: "Not found" };
  }

  const admin = createAdminClient();
  const { data: episode } = await admin
    .from("episodes")
    .select("id, episode_number, video_url, duration_seconds, bunny_video_id, series_id, series:series_id(status)")
    .eq("id", episodeId)
    .maybeSingle();

  const series = (episode?.series ?? null) as { status?: string } | { status?: string }[] | null;
  const seriesStatus = Array.isArray(series) ? series[0]?.status : series?.status;
  if (!episode || seriesStatus !== "published" || !episode.video_url) {
    return { ok: false, status: 404, error: "Not found" };
  }

  let allowed = isEpisodeFree(episode.episode_number, resolveViewerFreeEpisodeCount());

  if (!allowed) {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    allowed =
      (await hasActiveAccess(user?.id ?? null)) ||
      (await hasSeriesPass(user?.id, episode.series_id));
  }

  if (!allowed) {
    const sessionId = new URL(request.url).searchParams.get("session_id");
    if (sessionId) {
      const verified = await verifyCheckoutSession(sessionId);
      allowed = sessionUnlocksSeries(verified, episode.series_id);
    }
  }

  if (!allowed) {
    return { ok: false, status: 403, error: "Subscription required" };
  }

  return {
    ok: true,
    episode: {
      id: episode.id,
      episode_number: episode.episode_number,
      video_url: episode.video_url,
      duration_seconds: episode.duration_seconds,
      bunny_video_id: episode.bunny_video_id,
      series_id: episode.series_id,
    },
  };
}
