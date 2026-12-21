import { plainEnglishCaptionError } from "@/lib/captions/auto/errors";
import {
  buildEpisodeProgress,
  summarizeOverallProgress,
  type BulkRunSummary,
  type EpisodeProgressSnapshot,
  type StepAveragesMs,
} from "@/lib/captions/auto/progress";
import {
  AUTO_CAPTION_LANGUAGES,
  type AutoCaptionLanguage,
  type CaptionJobRow,
  type CaptionStep,
  type CaptionTrackRow,
  type CaptionTrackStatus,
} from "@/lib/captions/auto/types";

export type FixtureScenario = "live" | "finished";

const AVERAGES: StepAveragesMs = {
  queued: 2_000,
  preparing_video: 6_000,
  cleaning_audio: 14_000,
  transcribing: 10_000,
  translating: 18_000,
  checking: 6_000,
};

const iso = (ms: number) => new Date(ms).toISOString();

function track(
  episodeId: string,
  language: AutoCaptionLanguage,
  status: CaptionTrackStatus,
  atMs: number,
  issues: string[] = []
): CaptionTrackRow {
  return {
    id: `${episodeId}-${language}`,
    episode_id: episodeId,
    video_version: `vid-${episodeId}`,
    language,
    status,
    cues: [],
    is_source: language === "en",
    manually_edited: false,
    issues,
    attempts: status === "pending" ? 0 : 1,
    created_at: iso(atMs),
    updated_at: iso(atMs),
  };
}

function job(
  episodeId: string,
  status: CaptionJobRow["status"],
  fields: {
    step: CaptionStep;
    startMs: number;
    stepStartMs: number;
    nowMs: number;
    error?: string | null;
    falCostUsd?: number;
    extra?: Partial<NonNullable<CaptionJobRow["transcript"]>>;
    falRequestId?: string | null;
  }
): CaptionJobRow {
  return {
    id: `job-${episodeId}`,
    episode_id: episodeId,
    video_version: `vid-${episodeId}`,
    status,
    source_language: "eng",
    fal_request_id: fields.falRequestId ?? null,
    transcript: {
      text: "",
      language_code: "eng",
      language_probability: 0.99,
      words: [],
      step: fields.step,
      job_started_at: iso(fields.startMs),
      step_started_at: iso(fields.stepStartMs),
      fal_cost_usd: fields.falCostUsd ?? 0,
      ...fields.extra,
    },
    attempts: 1,
    error: fields.error ?? null,
    created_at: iso(fields.startMs),
    updated_at: iso(Math.max(fields.stepStartMs, fields.startMs)),
  };
}

/** Simulates one episode moving through every step; `s` is seconds since it started. */
function liveEpisode(
  episodeId: string,
  startMs: number,
  nowMs: number,
  audioCleaning: boolean
): { job: CaptionJobRow; tracks: CaptionTrackRow[] } {
  const s = (nowMs - startMs) / 1000;
  const firstLen = audioCleaning ? 14 : 6;
  const tTranscribe = firstLen;
  const tTranslate = tTranscribe + 10;
  const tCheck = tTranslate + 18;
  const tDone = tCheck + 6;
  const at = (sec: number) => startMs + sec * 1000;
  const fal = audioCleaning ? 0.21 : 0.02;

  if (s < 0) {
    return {
      job: job(episodeId, "queued", { step: "queued", startMs: nowMs, stepStartMs: nowMs, nowMs }),
      tracks: [],
    };
  }
  if (s < tTranscribe) {
    return audioCleaning
      ? {
          job: job(episodeId, "transcribing", {
            step: "cleaning_audio",
            startMs,
            stepStartMs: startMs,
            nowMs,
            falRequestId: "iso-req",
            extra: { extract_request_id: "iso-req", isolation_attempted: true, used_audio_extract: true },
          }),
          tracks: [],
        }
      : {
          job: job(episodeId, "queued", { step: "preparing_video", startMs, stepStartMs: startMs, nowMs }),
          tracks: [],
        };
  }
  if (s < tTranslate) {
    return {
      job: job(episodeId, "transcribing", {
        step: "transcribing",
        startMs,
        stepStartMs: at(tTranscribe),
        nowMs,
        falRequestId: "scribe-req",
        falCostUsd: fal,
        extra: audioCleaning ? { extract_request_id: "iso-req", isolation_attempted: true, used_audio_extract: true } : {},
      }),
      tracks: [],
    };
  }

  const inTranslate = s - tTranslate;
  const translateTracks = [
    track(episodeId, "en", "published", at(tTranslate)),
    track(episodeId, "es", inTranslate >= 6 ? "published" : "processing", at(tTranslate)),
    track(episodeId, "am", inTranslate >= 12 ? "published" : "processing", at(tTranslate)),
    track(
      episodeId,
      "sw",
      inTranslate >= 18 ? "published" : inTranslate >= 6 ? "processing" : "pending",
      at(tTranslate)
    ),
  ];
  const scribed = { scribe_completed: true, words: [{ text: "Hi", start: 0, end: 1, type: "word" }] };

  if (s < tCheck) {
    return {
      job: job(episodeId, "translating", {
        step: "translating",
        startMs,
        stepStartMs: at(tTranslate),
        nowMs,
        falRequestId: "scribe-req",
        falCostUsd: fal,
        extra: scribed,
      }),
      tracks: translateTracks,
    };
  }
  if (s < tDone) {
    return {
      job: job(episodeId, "translating", {
        step: "checking",
        startMs,
        stepStartMs: at(tCheck),
        nowMs,
        falRequestId: "scribe-req",
        falCostUsd: fal,
        extra: scribed,
      }),
      tracks: translateTracks,
    };
  }
  return {
    job: job(episodeId, "ready", {
      step: "published",
      startMs,
      stepStartMs: at(tDone),
      nowMs,
      falRequestId: "scribe-req",
      falCostUsd: fal,
      extra: { ...scribed, completed_at: iso(at(tDone)) },
    }),
    tracks: translateTracks.map((t) => ({ ...t, status: "published" as const })),
  };
}

function publishedEpisode(episodeId: string, startMs: number, amIssues: string[] = []) {
  const endMs = startMs + 52_000;
  return {
    job: job(episodeId, "ready", {
      step: "published",
      startMs,
      stepStartMs: endMs,
      nowMs: endMs,
      falRequestId: "done",
      falCostUsd: 0.02,
      extra: { scribe_completed: true, completed_at: iso(endMs) },
    }),
    tracks: AUTO_CAPTION_LANGUAGES.map((lang) =>
      track(episodeId, lang, "published", endMs, lang === "am" ? amIssues : [])
    ),
  };
}

interface FixtureEpisode {
  id: string;
  title: string;
  episodeNumber: number;
  seriesId: string;
  seriesTitle: string;
  hasRealVideo: boolean;
  build: (startMs: number, nowMs: number) => { job: CaptionJobRow | null; tracks: CaptionTrackRow[] };
}

const FAL_422 = JSON.stringify({
  summary: "Unexpected status code: 422",
  detail: [{ loc: ["body", "audio_url"], msg: "Failed to download the file.", type: "file_download_error" }],
});

const EPISODES: FixtureEpisode[] = [
  {
    id: "wedded-1",
    title: "The Bargain",
    episodeNumber: 1,
    seriesId: "s-wedded",
    seriesTitle: "Wedded To The Enemy",
    hasRealVideo: true,
    build: (start) =>
      publishedEpisode("wedded-1", start - 600_000, [
        'Cue c11 uses royal title "Your Grace" for King (translated as "ጌታዬ") — review royal title choice.',
      ]),
  },
  {
    id: "wedded-2",
    title: "The Vow",
    episodeNumber: 2,
    seriesId: "s-wedded",
    seriesTitle: "Wedded To The Enemy",
    hasRealVideo: true,
    build: (start) => publishedEpisode("wedded-2", start - 540_000),
  },
  {
    id: "wedded-3",
    title: "The Crown",
    episodeNumber: 3,
    seriesId: "s-wedded",
    seriesTitle: "Wedded To The Enemy",
    hasRealVideo: true,
    build: (start, now) => liveEpisode("wedded-3", start - 22_000, now, false),
  },
  {
    id: "love-1",
    title: "Match Point",
    episodeNumber: 1,
    seriesId: "s-love",
    seriesTitle: "Love At Match Point",
    hasRealVideo: true,
    build: (start, now) => liveEpisode("love-1", start, now, false),
  },
  {
    id: "flying-2",
    title: "Turbulence",
    episodeNumber: 2,
    seriesId: "s-flying",
    seriesTitle: "Flying With My Boss",
    hasRealVideo: true,
    build: (start, now) => liveEpisode("flying-2", start + 4_000, now, true),
  },
  {
    id: "algo-9",
    title: "Second Swipe",
    episodeNumber: 9,
    seriesId: "s-algo",
    seriesTitle: "The Algorithm Matched Me With My Ex!",
    hasRealVideo: true,
    build: (start) => {
      const endMs = start - 300_000;
      return {
        job: job("algo-9", "needs_review", {
          step: "checking",
          startMs: endMs - 61_000,
          stepStartMs: endMs,
          nowMs: endMs,
          falRequestId: "done",
          falCostUsd: 0.02,
          extra: { scribe_completed: true, completed_at: iso(endMs) },
        }),
        tracks: [
          track("algo-9", "en", "published", endMs),
          track("algo-9", "es", "published", endMs),
          track("algo-9", "am", "failed", endMs, ["Translation is missing cues: c4, c5"]),
          track("algo-9", "sw", "published", endMs),
        ],
      };
    },
  },
  {
    id: "princes-7",
    title: "The Heir",
    episodeNumber: 7,
    seriesId: "s-princes",
    seriesTitle: "The Age of Princes",
    hasRealVideo: true,
    build: (start) => ({
      job: {
        ...job("princes-7", "failed", {
          step: "transcribing",
          startMs: start - 900_000,
          stepStartMs: start - 880_000,
          nowMs: start,
          falRequestId: "old",
        }),
        error: FAL_422,
        attempts: 2,
      },
      tracks: [],
    }),
  },
  {
    id: "algo-8",
    title: "Silent Date",
    episodeNumber: 8,
    seriesId: "s-algo",
    seriesTitle: "The Algorithm Matched Me With My Ex!",
    hasRealVideo: true,
    build: (start) => ({
      job: job("algo-8", "ready", {
        step: "published",
        startMs: start - 700_000,
        stepStartMs: start - 680_000,
        nowMs: start,
        falRequestId: "done",
        error: "No dialogue",
        extra: { scribe_completed: true, isolation_attempted: true, words: [], completed_at: iso(start - 680_000) },
      }),
      tracks: [],
    }),
  },
  {
    id: "love-2",
    title: "Deuce",
    episodeNumber: 2,
    seriesId: "s-love",
    seriesTitle: "Love At Match Point",
    hasRealVideo: true,
    build: () => ({ job: null, tracks: [] }),
  },
  {
    id: "midnight-1",
    title: "Signed At Midnight",
    episodeNumber: 1,
    seriesId: "s-midnight",
    seriesTitle: "MIDNIGHT CONTRACT",
    hasRealVideo: false,
    build: () => ({ job: null, tracks: [] }),
  },
];

function clientStatus(
  ep: FixtureEpisode,
  built: { job: CaptionJobRow | null; tracks: CaptionTrackRow[] },
  progress: EpisodeProgressSnapshot
) {
  const languages = {} as Record<AutoCaptionLanguage, string>;
  const languageIssues = {} as Record<AutoCaptionLanguage, string[]>;
  const languageReasons = {} as Record<AutoCaptionLanguage, string | null>;
  for (const lang of AUTO_CAPTION_LANGUAGES) {
    const t = built.tracks.find((row) => row.language === lang);
    languages[lang] = t?.status ?? "missing";
    languageIssues[lang] = t?.issues ?? [];
    languageReasons[lang] = progress.chips[lang].reason;
  }
  return {
    episodeId: ep.id,
    videoVersion: ep.hasRealVideo ? `vid-${ep.id}` : null,
    hasRealVideo: ep.hasRealVideo,
    jobStatus: built.job?.status ?? null,
    jobError: plainEnglishCaptionError(built.job?.error) ?? built.job?.error ?? null,
    startedAt: built.job?.transcript?.job_started_at ?? null,
    languages,
    languageIssues,
    languageReasons,
    progress,
  };
}

/** Seconds after start when every simulated live episode has published. */
export const FIXTURE_RUN_SECONDS = 58;

export function buildFixtureDashboard(params: {
  startMs: number;
  nowMs: number;
  filter: string;
}) {
  const { startMs, nowMs } = params;
  const runSeconds = (nowMs - startMs) / 1000;
  const finished = runSeconds >= FIXTURE_RUN_SECONDS;

  const rows = EPISODES.map((ep) => {
    const built = ep.build(startMs, nowMs);
    const progress = buildEpisodeProgress({
      job: built.job,
      tracks: built.tracks,
      averages: AVERAGES,
      nowMs,
      durationSeconds: 110,
    });
    return {
      id: ep.id,
      title: ep.title,
      episodeNumber: ep.episodeNumber,
      seriesId: ep.seriesId,
      seriesTitle: ep.seriesTitle,
      durationSeconds: 110,
      hasRealVideo: ep.hasRealVideo,
      status: clientStatus(ep, built, progress),
      episodeSpend: {
        anthropicUsd: progress.step === "not_started" ? 0 : progress.allAvailableLanguagesPublished ? 0.039 : 0.012,
        falUsd: progress.falCostUsd,
        totalUsd:
          (progress.step === "not_started" ? 0 : progress.allAvailableLanguagesPublished ? 0.039 : 0.012) +
          progress.falCostUsd,
      },
    };
  });

  const progress = summarizeOverallProgress({
    episodes: rows.map((row) => ({ hasRealVideo: row.hasRealVideo, progress: row.status.progress })),
    queuedInBulkRun: 0,
    concurrency: 8,
    averages: AVERAGES,
  });

  const anthropicToday = 0.31 + Math.min(runSeconds, FIXTURE_RUN_SECONDS) * 0.0021;
  const falToday = 0.08 + Math.min(runSeconds, FIXTURE_RUN_SECONDS) * 0.0042;
  const perEpisodeUsd = Object.fromEntries(rows.map((row) => [row.id, row.episodeSpend]));

  const summary: BulkRunSummary | null = finished
    ? {
        runId: "fixture-run",
        status: "completed",
        published: progress.published,
        publishedWithSuggestions: progress.publishedWithSuggestions,
        failed: progress.failed,
        failedReasons: rows
          .filter((row) => row.status.progress.step === "failed")
          .map((row) => {
            const failedChip = Object.values(row.status.progress.chips).find((c) => c.state === "failed");
            const reason = failedChip?.reason.replace(/^[^—]+— Failed: /, "") ?? "Captioning failed";
            return { reason, count: 1 };
          }),
        totalDurationSeconds: FIXTURE_RUN_SECONDS,
        totalFalCostUsd: 0.25,
        totalAiCostUsd: 0.12,
        completedAt: iso(startMs + FIXTURE_RUN_SECONDS * 1000),
      }
    : null;

  const filtered = rows.filter((row) => {
    const p = row.status.progress;
    switch (params.filter) {
      case "working":
        return p.isActive;
      case "published":
        return p.allAvailableLanguagesPublished;
      case "suggestions":
        return p.hasSuggestions;
      case "failed":
        return p.step === "failed";
      case "missing":
        return row.hasRealVideo && p.step === "not_started";
      default:
        return true;
    }
  });

  return {
    rows: filtered,
    allEpisodes: rows.map((r) => ({
      id: r.id,
      title: r.title,
      episodeNumber: r.episodeNumber,
      seriesId: r.seriesId,
      seriesTitle: r.seriesTitle,
      hasRealVideo: r.hasRealVideo,
    })),
    attentionCount: progress.totalEpisodes - progress.published,
    progress,
    estimate: {
      episodeCount: progress.failed + progress.notStarted,
      failedCount: progress.failed,
      reusedTranscriptCount: 1,
      totalMinutes: 3.7,
      estimatedUsd: 0.04,
      estimatedWithAudioCleanUsd: 0.41,
      concurrency: 8,
      schemaReady: true,
      skipped: [
        {
          episodeId: "midnight-1",
          seriesTitle: "MIDNIGHT CONTRACT",
          episodeNumber: 1,
          reason: "No video has been uploaded to Bunny for this episode yet.",
        },
      ],
    },
    bulk: {
      id: "fixture-run",
      status: finished ? "completed" : "running",
      remaining: 0,
      pauseReason: null,
      createdAt: iso(startMs),
      updatedAt: iso(finished ? startMs + FIXTURE_RUN_SECONDS * 1000 : nowMs),
      summary,
    },
    spend: {
      aiEnabled: true,
      dailyBudgetUsd: 5,
      remainingDailyUsd: 5 - anthropicToday - falToday,
      budgetReached: false,
      todayUsd: anthropicToday + falToday,
      todayAnthropicUsd: anthropicToday,
      todayFalUsd: falToday,
      monthUsd: 61.4 + anthropicToday + falToday,
      monthAnthropicUsd: 58.9 + anthropicToday,
      monthFalUsd: 2.5 + falToday,
      totalUsd: 61.4 + anthropicToday + falToday,
      totalAnthropicUsd: 58.9 + anthropicToday,
      totalFalUsd: 2.5 + falToday,
      perEpisodeUsd,
      models: {
        translation: "claude-sonnet-5",
        review: "claude-haiku-4-5",
        sourceCheck: "claude-haiku-4-5",
        speaker: "claude-haiku-4-5",
        cast: "claude-haiku-4-5",
      },
    },
  };
}
