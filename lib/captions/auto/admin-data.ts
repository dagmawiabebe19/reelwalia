import "server-only";

import { plainEnglishCaptionError } from "@/lib/captions/auto/errors";
import { blockingCaptionIssues, plainEnglishCaptionIssue } from "@/lib/captions/auto/quality";
import { isMissingCaptionSchema } from "@/lib/captions/auto/schema";
import {
  AUTO_CAPTION_LANGUAGES,
  type AutoCaptionLanguage,
  type CaptionJobRow,
  type CaptionTrackRow,
} from "@/lib/captions/auto/types";
import { createAdminClient } from "@/lib/supabase/admin";

export interface EpisodeCaptionStatus {
  episodeId: string;
  videoVersion: string | null;
  jobStatus: string | null;
  jobError: string | null;
  startedAt: string | null;
  languages: Record<AutoCaptionLanguage, string>;
  languageIssues: Record<AutoCaptionLanguage, string[]>;
  languageReasons: Record<AutoCaptionLanguage, string | null>;
}

function emptyLanguageIssues(): Record<AutoCaptionLanguage, string[]> {
  return { en: [], es: [], am: [], sw: [] };
}

function emptyLanguageReasons(): Record<AutoCaptionLanguage, string | null> {
  return { en: null, es: null, am: null, sw: null };
}

function emptyLanguages(): Record<AutoCaptionLanguage, string> {
  return { en: "missing", es: "missing", am: "missing", sw: "missing" };
}

export async function getCaptionStatusForEpisodes(
  episodeIds: string[]
): Promise<Record<string, EpisodeCaptionStatus>> {
  const result: Record<string, EpisodeCaptionStatus> = {};
  for (const id of episodeIds) {
    result[id] = {
      episodeId: id,
      videoVersion: null,
      jobStatus: null,
      jobError: null,
      startedAt: null,
      languages: emptyLanguages(),
      languageIssues: emptyLanguageIssues(),
      languageReasons: emptyLanguageReasons(),
    };
  }
  if (!episodeIds.length) return result;

  const admin = createAdminClient();
  const { data: episodes } = await admin
    .from("episodes")
    .select("id, bunny_video_id")
    .in("id", episodeIds);

  const versions = new Map((episodes ?? []).map((episode) => [episode.id, episode.bunny_video_id]));
  const { data: jobs, error: jobError } = await admin
    .from("caption_jobs")
    .select("*")
    .in("episode_id", episodeIds);
  if (jobError && isMissingCaptionSchema(jobError)) return result;

  const { data: tracks } = await admin
    .from("caption_tracks")
    .select("*")
    .in("episode_id", episodeIds);

  for (const id of episodeIds) {
    const version = versions.get(id) ?? null;
    const job = ((jobs ?? []) as CaptionJobRow[]).find(
      (row) => row.episode_id === id && row.video_version === version
    );
    const episodeTracks = ((tracks ?? []) as CaptionTrackRow[]).filter(
      (row) => row.episode_id === id && row.video_version === version
    );
    const languages = emptyLanguages();
    const languageIssues = emptyLanguageIssues();
    const languageReasons = emptyLanguageReasons();
    for (const language of AUTO_CAPTION_LANGUAGES) {
      const track = episodeTracks.find((row) => row.language === language);
      languages[language] = track?.status ?? (job?.error === "No dialogue" ? "none" : "missing");
      const issues = Array.isArray(track?.issues) ? track.issues.map(String) : [];
      languageIssues[language] = issues;
      const reason = blockingCaptionIssues(issues)[0] ?? issues[0];
      languageReasons[language] = reason ? plainEnglishCaptionIssue(reason) : null;
    }
    result[id] = {
      episodeId: id,
      videoVersion: version,
      jobStatus: job?.status ?? null,
      jobError: plainEnglishCaptionError(job?.error) ?? job?.error ?? null,
      startedAt:
        job?.status === "queued" || job?.status === "transcribing" || job?.status === "translating"
          ? job.updated_at ?? job.created_at ?? null
          : job?.created_at ?? job?.updated_at ?? null,
      languages,
      languageIssues,
      languageReasons,
    };
  }
  return result;
}

export async function countCaptionProgress(): Promise<{
  published: number;
  working: number;
  needsReview: number;
  failed: number;
}> {
  const counts = { published: 0, working: 0, needsReview: 0, failed: 0 };
  const admin = createAdminClient();
  const { data: episodes, error } = await admin
    .from("episodes")
    .select("id, bunny_video_id")
    .not("bunny_video_id", "is", null);
  if (error) return counts;
  const statuses = await getCaptionStatusForEpisodes((episodes ?? []).map((episode) => episode.id));
  for (const episode of episodes ?? []) {
    if (!episode.bunny_video_id || String(episode.bunny_video_id).startsWith("demo-")) continue;
    const status = statuses[episode.id];
    if (!status) continue;
    const values = Object.values(status.languages);
    if (status.jobStatus === "failed" || values.includes("failed")) {
      counts.failed += 1;
      continue;
    }
    if (
      status.jobStatus === "queued" ||
      status.jobStatus === "transcribing" ||
      status.jobStatus === "translating" ||
      values.includes("pending") ||
      values.includes("processing")
    ) {
      counts.working += 1;
      continue;
    }
    if (status.jobStatus === "needs_review" || values.includes("needs_review")) {
      counts.needsReview += 1;
      continue;
    }
    if (status.jobError === "No dialogue") continue;
    if (values.length && values.every((value) => value === "published")) {
      counts.published += 1;
    }
  }
  return counts;
}

export async function countCaptionAttention(): Promise<number> {
  const admin = createAdminClient();
  const schema = await admin.from("caption_jobs").select("id").limit(1);
  if (schema.error) return 0;
  const { data: episodes, error } = await admin
    .from("episodes")
    .select("id, bunny_video_id")
    .not("bunny_video_id", "is", null);
  if (error) return 0;
  const statuses = await getCaptionStatusForEpisodes((episodes ?? []).map((episode) => episode.id));
  let count = 0;
  for (const status of Object.values(statuses)) {
    if (!status.videoVersion || status.videoVersion.startsWith("demo-")) continue;
    if (status.jobError === "No dialogue") continue;
    const values = Object.values(status.languages);
    if (
      status.jobStatus === "needs_review" ||
      status.jobStatus === "failed" ||
      values.includes("needs_review") ||
      values.includes("failed") ||
      values.includes("missing")
    ) {
      count += 1;
    }
  }
  return count;
}
