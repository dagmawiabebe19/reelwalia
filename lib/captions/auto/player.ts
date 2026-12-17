import "server-only";

import { AUTO_CAPTION_LABELS, isAutoCaptionLanguage } from "@/lib/captions/auto/types";
import { isMissingCaptionSchema } from "@/lib/captions/auto/schema";
import { createAdminClient } from "@/lib/supabase/admin";
import type { CaptionTrackForPlayer } from "@/lib/captions/server";

export async function getPublishedAutoCaptionTracks(
  episodeId: string,
  videoVersion: string | null | undefined
): Promise<CaptionTrackForPlayer[] | null> {
  if (!videoVersion) return null;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("caption_tracks")
    .select("language, status")
    .eq("episode_id", episodeId)
    .eq("video_version", videoVersion)
    .eq("status", "published")
    .order("language", { ascending: true });

  if (error) {
    if (isMissingCaptionSchema(error)) return null;
    console.error("getPublishedAutoCaptionTracks:", error.message);
    return [];
  }

  return (data ?? [])
    .filter((row) => isAutoCaptionLanguage(row.language))
    .map((row) => ({
      languageCode: row.language,
      languageLabel: AUTO_CAPTION_LABELS[row.language as keyof typeof AUTO_CAPTION_LABELS],
      src: `/api/episodes/${episodeId}/captions/${row.language}`,
    }));
}

export async function episodeHasCaptionJob(
  episodeId: string,
  videoVersion: string | null | undefined
): Promise<boolean> {
  if (!videoVersion) return false;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("caption_jobs")
    .select("id")
    .eq("episode_id", episodeId)
    .eq("video_version", videoVersion)
    .maybeSingle();
  if (error) return false;
  return Boolean(data);
}
