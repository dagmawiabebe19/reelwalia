import { NextResponse } from "next/server";
import JSZip from "jszip";
import { requireAdminApi } from "@/lib/admin";
import { getCaptionStatusForEpisodes } from "@/lib/captions/auto/admin-data";
import { scheduleCaptionWork } from "@/lib/captions/auto/background";
import {
  rebuildCaptionsFromSavedTranscript,
  regenerateCaptions,
  retryCaptionLanguage,
  saveManualCues,
  unpublishCaptionTrack,
  updateTranslationsFromSource,
} from "@/lib/captions/auto/pipeline";
import { cuesToSrt, cuesToVtt } from "@/lib/captions/auto/vtt";
import {
  AUTO_CAPTION_LANGUAGES,
  isAutoCaptionLanguage,
  type CaptionCue,
  type CaptionTrackRow,
} from "@/lib/captions/auto/types";
import { isMissingCaptionSchema } from "@/lib/captions/auto/schema";
import { createAdminClient } from "@/lib/supabase/admin";
import { signStreamUrl } from "@/lib/video/stream-urls";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function loadEpisodeTracks(episodeId: string) {
  const admin = createAdminClient();
  const { data: episode } = await admin
    .from("episodes")
    .select("id, title, episode_number, bunny_video_id, video_url, duration_seconds, series_id")
    .eq("id", episodeId)
    .maybeSingle();
  if (!episode) return null;

  const { data: tracks, error } = await admin
    .from("caption_tracks")
    .select("*")
    .eq("episode_id", episodeId)
    .eq("video_version", episode.bunny_video_id ?? "");
  if (error && isMissingCaptionSchema(error)) {
    return { episode, tracks: [] as CaptionTrackRow[], schemaReady: false };
  }
  return { episode, tracks: (tracks ?? []) as CaptionTrackRow[], schemaReady: true };
}

export async function GET(request: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await requireAdminApi();
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const loaded = await loadEpisodeTracks(params.id);
  if (!loaded) return NextResponse.json({ error: "Episode not found" }, { status: 404 });

  const url = new URL(request.url);
  const download = url.searchParams.get("download");
  const language = url.searchParams.get("language");
  const format = url.searchParams.get("format") === "srt" ? "srt" : "vtt";

  if (download === "all") {
    const zip = new JSZip();
    for (const track of loaded.tracks) {
      const cues = (track.cues ?? []) as CaptionCue[];
      zip.file(`${track.language}.vtt`, cuesToVtt(cues));
      zip.file(`${track.language}.srt`, cuesToSrt(cues));
    }
    const buffer = await zip.generateAsync({ type: "arraybuffer" });
    return new NextResponse(buffer, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="episode-${loaded.episode.episode_number}-captions.zip"`,
        "Cache-Control": "private, no-store",
      },
    });
  }

  if (download && language && isAutoCaptionLanguage(language)) {
    const track = loaded.tracks.find((row) => row.language === language);
    const cues = (track?.cues ?? []) as CaptionCue[];
    const body = format === "srt" ? cuesToSrt(cues) : cuesToVtt(cues);
    return new NextResponse(body, {
      headers: {
        "Content-Type": format === "srt" ? "application/x-subrip; charset=utf-8" : "text/vtt; charset=utf-8",
        "Content-Disposition": `attachment; filename="${language}.${format}"`,
        "Cache-Control": "private, no-store",
      },
    });
  }

  const signed = loaded.episode.video_url
    ? signStreamUrl(loaded.episode.video_url, { durationSeconds: loaded.episode.duration_seconds })
    : null;

  return NextResponse.json({
    episode: {
      id: loaded.episode.id,
      title: loaded.episode.title,
      episodeNumber: loaded.episode.episode_number,
      previewUrl: signed?.url ?? null,
    },
    schemaReady: loaded.schemaReady,
    status: (await getCaptionStatusForEpisodes([params.id]))[params.id],
    tracks: loaded.tracks,
    languages: AUTO_CAPTION_LANGUAGES,
  });
}

export async function POST(request: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await requireAdminApi();
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = (await request.json()) as {
    action?: string;
    language?: string;
    cues?: CaptionCue[];
    overwriteManual?: boolean;
  };

  try {
    if (body.action === "retry") {
      scheduleCaptionWork(
        retryCaptionLanguage({
          episodeId: params.id,
          language: body.language && isAutoCaptionLanguage(body.language) ? body.language : undefined,
        })
      );
    } else if (body.action === "regenerate") {
      scheduleCaptionWork(regenerateCaptions(params.id));
    } else if (body.action === "rebuild") {
      const loaded = await loadEpisodeTracks(params.id);
      const manual = loaded?.tracks.some((track) => track.manually_edited);
      if (manual && !body.overwriteManual) {
        return NextResponse.json(
          { error: "Manual captions exist", needsConfirmation: true },
          { status: 409 }
        );
      }
      await rebuildCaptionsFromSavedTranscript(params.id, Boolean(body.overwriteManual));
    } else if (body.action === "unpublish" && body.language && isAutoCaptionLanguage(body.language)) {
      await unpublishCaptionTrack(params.id, body.language);
    } else if (body.action === "save" && body.language && isAutoCaptionLanguage(body.language)) {
      await saveManualCues({
        episodeId: params.id,
        language: body.language,
        cues: body.cues ?? [],
      });
    } else if (body.action === "update-translations") {
      const loaded = await loadEpisodeTracks(params.id);
      const manual = loaded?.tracks.some((track) => track.manually_edited && !track.is_source);
      if (manual && !body.overwriteManual) {
        return NextResponse.json(
          { error: "Manual translations exist", needsConfirmation: true },
          { status: 409 }
        );
      }
      await updateTranslationsFromSource({
        episodeId: params.id,
        overwriteManual: Boolean(body.overwriteManual),
      });
    } else {
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    }
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Caption action failed" },
      { status: 400 }
    );
  }

  return NextResponse.json({ ok: true });
}
