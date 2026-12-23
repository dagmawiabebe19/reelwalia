import { NextResponse } from "next/server";
import { resolveEpisodePlaybackAccess } from "@/lib/video/episode-access";
import { signStreamUrl } from "@/lib/video/stream-urls";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };

/**
 * Fresh, short-lived signed playback URL for one episode.
 * Free episodes (1–4) for everyone; Episode 5+ only with active access
 * (or a just-completed Stripe guest checkout via ?session_id=).
 */
export async function GET(request: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  if (!UUID_RE.test(params.id)) {
    return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
  }

  const access = await resolveEpisodePlaybackAccess(request, params.id);
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status, headers: NO_STORE });
  }

  const signed = signStreamUrl(access.episode.video_url!, {
    durationSeconds: access.episode.duration_seconds,
  });
  return NextResponse.json(
    { url: signed.url, expiresAt: signed.expiresAt },
    { headers: NO_STORE }
  );
}
