import "server-only";

import { getCaptionSpendSummary } from "@/lib/captions/auto/ai-budget";
import { plainEnglishCaptionError } from "@/lib/captions/auto/errors";
import {
  buildEpisodeProgress,
  computeStepAveragesMs,
  summarizeOverallProgress,
  type EpisodeProgressSnapshot,
  type OverallCaptionProgress,
} from "@/lib/captions/auto/progress";
import { blockingCaptionIssues, plainEnglishCaptionIssue } from "@/lib/captions/auto/quality";
import { isMissingCaptionSchema } from "@/lib/captions/auto/schema";
import { BULK_CONCURRENCY, estimateBulkCaptionCost, getBulkCaptionRun } from "@/lib/captions/auto/sweeper";
import {
  AUTO_CAPTION_LANGUAGES,
  type AutoCaptionLanguage,
  type CaptionJobRow,
  type CaptionTrackRow,
} from "@/lib/captions/auto/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPlaceholderBunnyId } from "@/lib/video/missing-video";

export interface EpisodeCaptionStatus {
  episodeId: string;
  videoVersion: string | null;
  hasRealVideo: boolean;
  jobStatus: string | null;
  jobError: string | null;
  startedAt: string | null;
  languages: Record<AutoCaptionLanguage, string>;
  languageIssues: Record<AutoCaptionLanguage, string[]>;
  languageReasons: Record<AutoCaptionLanguage, string | null>;
  progress: EpisodeProgressSnapshot;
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
  const emptyProgress = buildEpisodeProgress({ job: null, tracks: [] });
  for (const id of episodeIds) {
    result[id] = {
      episodeId: id,
      videoVersion: null,
      hasRealVideo: false,
      jobStatus: null,
      jobError: null,
      startedAt: null,
      languages: emptyLanguages(),
      languageIssues: emptyLanguageIssues(),
      languageReasons: emptyLanguageReasons(),
      progress: emptyProgress,
    };
  }
  if (!episodeIds.length) return result;

  const admin = createAdminClient();
  const [{ data: episodes }, { data: allJobs, error: jobError }, { data: tracks }] =
    await Promise.all([
      admin
        .from("episodes")
        .select("id, bunny_video_id, duration_seconds")
        .in("id", episodeIds),
      admin.from("caption_jobs").select("*"),
      admin.from("caption_tracks").select("*").in("episode_id", episodeIds),
    ]);

  if (jobError && isMissingCaptionSchema(jobError)) return result;

  const jobsList = (allJobs ?? []) as CaptionJobRow[];
  const averages = computeStepAveragesMs(jobsList);
  const episodeMap = new Map(
    (episodes ?? []).map((episode) => [
      episode.id as string,
      {
        bunnyVideoId: (episode.bunny_video_id as string | null) ?? null,
        durationSeconds: (episode.duration_seconds as number | null) ?? null,
      },
    ])
  );

  for (const id of episodeIds) {
    const epMeta = episodeMap.get(id);
    const version = epMeta?.bunnyVideoId ?? null;
    const hasRealVideo = Boolean(version && !isPlaceholderBunnyId(version));
    const job = jobsList.find(
      (row) => row.episode_id === id && row.video_version === version
    );
    const episodeTracks = ((tracks ?? []) as CaptionTrackRow[]).filter(
      (row) => row.episode_id === id && row.video_version === version
    );

    const languages = emptyLanguages();
    const languageIssues = emptyLanguageIssues();
    const languageReasons = emptyLanguageReasons();

    const progress = buildEpisodeProgress({
      job,
      tracks: episodeTracks,
      durationSeconds: epMeta?.durationSeconds ?? null,
      averages,
    });

    for (const language of AUTO_CAPTION_LANGUAGES) {
      const track = episodeTracks.find((row) => row.language === language);
      languages[language] = track?.status ?? (job?.error === "No dialogue" ? "none" : "missing");
      const issues = Array.isArray(track?.issues) ? track.issues.map(String) : [];
      languageIssues[language] = issues;
      const rawIssue = blockingCaptionIssues(issues)[0] ?? issues[0];
      languageReasons[language] = rawIssue
        ? plainEnglishCaptionIssue(rawIssue)
        : progress.chips[language].reason;
    }

    result[id] = {
      episodeId: id,
      videoVersion: version,
      hasRealVideo,
      jobStatus: job?.status ?? null,
      jobError: plainEnglishCaptionError(job?.error) ?? job?.error ?? null,
      startedAt:
        job?.transcript?.job_started_at ??
        (job?.status === "queued" || job?.status === "transcribing" || job?.status === "translating"
          ? job.updated_at ?? job.created_at ?? null
          : job?.created_at ?? job?.updated_at ?? null),
      languages,
      languageIssues,
      languageReasons,
      progress,
    };
  }
  return result;
}

export async function countCaptionProgress(): Promise<OverallCaptionProgress> {
  const admin = createAdminClient();
  const { data: episodes, error } = await admin
    .from("episodes")
    .select("id, bunny_video_id")
    .not("bunny_video_id", "is", null);
  if (error) {
    return summarizeOverallProgress({ episodes: [] });
  }
  const ids = (episodes ?? []).map((episode) => episode.id as string);
  const [statuses, bulk] = await Promise.all([
    getCaptionStatusForEpisodes(ids),
    getBulkCaptionRun(),
  ]);

  return summarizeOverallProgress({
    episodes: ids.map((id) => ({
      hasRealVideo: statuses[id]?.hasRealVideo ?? false,
      progress: statuses[id]?.progress ?? buildEpisodeProgress({ job: null, tracks: [] }),
    })),
    queuedInBulkRun: bulk?.status === "running" ? bulk.remaining : 0,
    concurrency: BULK_CONCURRENCY,
  });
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
  const statuses = await getCaptionStatusForEpisodes(
    (episodes ?? []).map((episode) => episode.id as string)
  );
  let count = 0;
  for (const status of Object.values(statuses)) {
    if (!status.hasRealVideo) continue;
    if (status.progress.step === "no_dialogue") continue;
    if (!status.progress.allAvailableLanguagesPublished) {
      count += 1;
    }
  }
  return count;
}

export async function getCaptionsDashboardData(filter = "all") {
  const admin = createAdminClient();
  const { data: episodes } = await admin
    .from("episodes")
    .select("id, title, episode_number, duration_seconds, bunny_video_id, series_id, series:series_id(title)")
    .order("episode_number", { ascending: true });

  const allIds = (episodes ?? []).map((ep) => ep.id as string);
  const [statuses, estimate, bulk, spend] = await Promise.all([
    getCaptionStatusForEpisodes(allIds),
    estimateBulkCaptionCost(),
    getBulkCaptionRun(),
    getCaptionSpendSummary(),
  ]);

  const allRows = (episodes ?? []).map((episode) => {
    const series = episode.series as { title?: string } | { title?: string }[] | null;
    const seriesTitle = Array.isArray(series) ? series[0]?.title : series?.title;
    const status = statuses[episode.id];
    const epSpend = spend.perEpisodeUsd[episode.id as string] ?? {
      anthropicUsd: 0,
      falUsd: 0,
      totalUsd: 0,
    };
    return {
      id: episode.id as string,
      title: episode.title as string,
      episodeNumber: episode.episode_number as number,
      seriesId: episode.series_id as string,
      seriesTitle: seriesTitle ?? "",
      durationSeconds: (episode.duration_seconds as number | null) ?? null,
      hasRealVideo: Boolean(episode.bunny_video_id && !isPlaceholderBunnyId(episode.bunny_video_id)),
      status,
      episodeSpend: epSpend,
    };
  });

  const progress = summarizeOverallProgress({
    episodes: allRows.map((row) => ({
      hasRealVideo: row.hasRealVideo,
      progress: row.status?.progress ?? buildEpisodeProgress({ job: null, tracks: [] }),
    })),
    queuedInBulkRun: bulk?.status === "running" ? bulk.remaining : 0,
    concurrency: BULK_CONCURRENCY,
  });

  let attentionCount = 0;
  for (const row of allRows) {
    if (!row.hasRealVideo) continue;
    if (row.status?.progress.step === "no_dialogue") continue;
    if (!row.status?.progress.allAvailableLanguagesPublished) attentionCount += 1;
  }

  const filteredRows = allRows.filter((row) => {
    const status = row.status;
    if (!status) return false;
    const p = status.progress;
    if (filter === "suggestions" || filter === "needs_review") {
      return (
        p.hasSuggestions ||
        status.jobStatus === "needs_review" ||
        Object.values(status.languages).includes("needs_review")
      );
    }
    if (filter === "failed") {
      return p.step === "failed";
    }
    if (filter === "working") {
      return p.isActive;
    }
    if (filter === "published") {
      return p.allAvailableLanguagesPublished;
    }
    if (filter === "missing") {
      return row.hasRealVideo && p.step === "not_started";
    }
    return true;
  });

  return {
    rows: filteredRows,
    allEpisodes: allRows.map((r) => ({
      id: r.id,
      title: r.title,
      episodeNumber: r.episodeNumber,
      seriesId: r.seriesId,
      seriesTitle: r.seriesTitle,
      hasRealVideo: r.hasRealVideo,
    })),
    attentionCount,
    progress,
    estimate,
    bulk,
    spend,
  };
}
