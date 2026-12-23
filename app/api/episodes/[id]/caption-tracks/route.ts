import { NextResponse } from "next/server";
import { getSignedCaptionTracksForEpisode } from "@/lib/captions/server";
import { resolveEpisodePlaybackAccess } from "@/lib/video/episode-access";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };

/** Caption track list for one episode, same access rules as the stream route. */
export async function GET(request: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const access = await resolveEpisodePlaybackAccess(request, params.id);
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status, headers: NO_STORE });
  }
  const tracks = await getSignedCaptionTracksForEpisode(params.id);
  return NextResponse.json({ tracks }, { headers: NO_STORE });
}
