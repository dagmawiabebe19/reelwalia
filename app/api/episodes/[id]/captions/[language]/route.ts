import { NextResponse } from "next/server";
import { cuesToVtt } from "@/lib/captions/auto/vtt";
import { isAutoCaptionLanguage, type CaptionCue } from "@/lib/captions/auto/types";
import { isMissingCaptionSchema } from "@/lib/captions/auto/schema";
import { resolveEpisodePlaybackAccess } from "@/lib/video/episode-access";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const PRIVATE_CACHE = {
  "Cache-Control": "private, max-age=60",
  "Content-Type": "text/vtt; charset=utf-8",
};

export async function GET(
  request: Request,
  props: { params: Promise<{ id: string; language: string }> }
) {
  const params = await props.params;
  const language = params.language.replace(/\.vtt$/i, "");
  if (!isAutoCaptionLanguage(language)) {
    return NextResponse.json({ error: "Not found" }, { status: 404, headers: PRIVATE_CACHE });
  }

  const access = await resolveEpisodePlaybackAccess(request, params.id);
  if (!access.ok) {
    return NextResponse.json(
      { error: access.error },
      { status: access.status, headers: { "Cache-Control": "private, no-store, max-age=0" } }
    );
  }

  const version = access.episode.bunny_video_id;
  if (!version) {
    return NextResponse.json({ error: "Not found" }, { status: 404, headers: PRIVATE_CACHE });
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("caption_tracks")
    .select("cues, status, video_version")
    .eq("episode_id", params.id)
    .eq("video_version", version)
    .eq("language", language)
    .eq("status", "published")
    .maybeSingle();

  if (error && isMissingCaptionSchema(error)) {
    return NextResponse.json({ error: "Not found" }, { status: 404, headers: PRIVATE_CACHE });
  }
  if (!data || data.video_version !== version) {
    return NextResponse.json({ error: "Not found" }, { status: 404, headers: PRIVATE_CACHE });
  }

  const cues = (Array.isArray(data.cues) ? data.cues : []) as CaptionCue[];
  return new NextResponse(cuesToVtt(cues), { status: 200, headers: PRIVATE_CACHE });
}
