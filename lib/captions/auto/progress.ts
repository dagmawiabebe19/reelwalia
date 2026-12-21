import { plainEnglishCaptionError } from "@/lib/captions/auto/errors";
import {
  blockingCaptionIssues,
  plainEnglishCaptionIssue,
  plainEnglishTrackFailure,
  warningCaptionIssues,
} from "@/lib/captions/auto/quality";
import { isUnverifiedNoDialogue } from "@/lib/captions/auto/transcript";
import {
  AUTO_CAPTION_LABELS,
  AUTO_CAPTION_LANGUAGES,
  type AutoCaptionLanguage,
  type CaptionJobRow,
  type CaptionStep,
  type CaptionTrackRow,
} from "@/lib/captions/auto/types";

export const LIVE_POLL_INTERVAL_MS = 3000;
export const DAILY_BUDGET_PAUSED_LABEL = "Paused: daily budget reached";

export function isDailyBudgetPauseReason(reason: string | null | undefined): boolean {
  return Boolean(reason) && /daily (?:caption AI )?budget/i.test(String(reason));
}

/** Step label for a job that is waiting instead of working. */
export function waitingStepLabel(reason: string): string {
  if (isDailyBudgetPauseReason(reason)) return DAILY_BUDGET_PAUSED_LABEL;
  if (/^Paused:/i.test(reason)) return reason;
  return `Waiting (${reason})`;
}
export const FAL_SCRIBE_USD_PER_MIN = 0.008 * 1.3; // $0.0104/min with keyterms
export const FAL_ISOLATION_USD_PER_MIN = 0.1; // $0.10/min fallback only

export type EpisodeStepDisplay =
  | "not_started"
  | CaptionStep
  | "no_dialogue"
  | "failed";

export type ChipVisualState =
  | "not_started"
  | "working"
  | "published"
  | "published_with_suggestions"
  | "failed";

export interface LanguageChipDetail {
  language: AutoCaptionLanguage;
  state: ChipVisualState;
  rawStatus: string;
  statusLabel: string;
  suggestionCount: number;
  reason: string;
  issues: string[];
}

export interface EpisodeProgressSnapshot {
  step: EpisodeStepDisplay;
  stepLabel: string;
  percent: number;
  isActive: boolean;
  elapsedSeconds: number | null;
  etaSeconds: number | null;
  allAvailableLanguagesPublished: boolean;
  hasSuggestions: boolean;
  falCostUsd: number;
  chips: Record<AutoCaptionLanguage, LanguageChipDetail>;
}

export interface StepAveragesMs {
  queued: number;
  preparing_video: number;
  cleaning_audio: number;
  transcribing: number;
  translating: number;
  checking: number;
}

export const DEFAULT_STEP_AVERAGES_MS: StepAveragesMs = {
  queued: 2_000,
  preparing_video: 5_000,
  cleaning_audio: 18_000,
  transcribing: 22_000,
  translating: 20_000,
  checking: 6_000,
};

export function computeStepAveragesMs(jobs: CaptionJobRow[]): StepAveragesMs {
  const sums: Record<keyof StepAveragesMs, number> = {
    queued: 0,
    preparing_video: 0,
    cleaning_audio: 0,
    transcribing: 0,
    translating: 0,
    checking: 0,
  };
  const counts: Record<keyof StepAveragesMs, number> = {
    queued: 0,
    preparing_video: 0,
    cleaning_audio: 0,
    transcribing: 0,
    translating: 0,
    checking: 0,
  };

  for (const job of jobs) {
    const durations = job.transcript?.step_durations_ms;
    if (!durations) continue;
    for (const key of Object.keys(sums) as Array<keyof StepAveragesMs>) {
      const val = durations[key];
      if (typeof val === "number" && Number.isFinite(val) && val >= 250 && val <= 15 * 60 * 1000) {
        sums[key] += val;
        counts[key] += 1;
      }
    }
  }

  return {
    queued: counts.queued ? Math.round(sums.queued / counts.queued) : DEFAULT_STEP_AVERAGES_MS.queued,
    preparing_video: counts.preparing_video
      ? Math.round(sums.preparing_video / counts.preparing_video)
      : DEFAULT_STEP_AVERAGES_MS.preparing_video,
    cleaning_audio: counts.cleaning_audio
      ? Math.round(sums.cleaning_audio / counts.cleaning_audio)
      : DEFAULT_STEP_AVERAGES_MS.cleaning_audio,
    transcribing: counts.transcribing
      ? Math.round(sums.transcribing / counts.transcribing)
      : DEFAULT_STEP_AVERAGES_MS.transcribing,
    translating: counts.translating
      ? Math.round(sums.translating / counts.translating)
      : DEFAULT_STEP_AVERAGES_MS.translating,
    checking: counts.checking
      ? Math.round(sums.checking / counts.checking)
      : DEFAULT_STEP_AVERAGES_MS.checking,
  };
}

export function computeEpisodeFalCostUsd(
  job: CaptionJobRow | null | undefined,
  durationSeconds: number | null | undefined
): number {
  if (!job) return 0;
  if (typeof job.transcript?.fal_cost_usd === "number" && job.transcript.fal_cost_usd >= 0) {
    return Math.round(job.transcript.fal_cost_usd * 10000) / 10000;
  }
  const hasSubmittedFal =
    Boolean(job.fal_request_id) ||
    Boolean(job.transcript?.scribe_completed) ||
    Boolean(job.transcript?.used_audio_extract);
  if (!hasSubmittedFal) return 0;
  const minutes = Math.max(0.25, (durationSeconds && durationSeconds > 0 ? durationSeconds : 110) / 60);
  const scribeCost =
    job.fal_request_id || job.transcript?.scribe_completed ? minutes * FAL_SCRIBE_USD_PER_MIN : 0;
  const extractCost = job.transcript?.used_audio_extract ? minutes * FAL_ISOLATION_USD_PER_MIN : 0;
  return Math.round((scribeCost + extractCost) * 10000) / 10000;
}

function shortSubStatus(track: CaptionTrackRow | undefined): string {
  if (!track) return "queued";
  if (track.status === "published") return "done";
  if (track.status === "processing") return "working";
  if (track.status === "pending") return "queued";
  if (track.status === "failed" || track.status === "needs_review") return "failed";
  return track.status;
}

function translatingStepLabel(tracksByLang: Map<AutoCaptionLanguage, CaptionTrackRow>): string {
  const parts = (["es", "am", "sw"] as const).map((lang) => {
    const track = tracksByLang.get(lang);
    if (track?.is_source) return null;
    return `${lang.toUpperCase()}: ${shortSubStatus(track)}`;
  }).filter(Boolean);
  return parts.length ? `Translating (${parts.join(" · ")})` : "Translating";
}

export function buildEpisodeProgress(params: {
  job: CaptionJobRow | null | undefined;
  tracks: CaptionTrackRow[];
  durationSeconds?: number | null;
  averages?: StepAveragesMs;
  nowMs?: number;
}): EpisodeProgressSnapshot {
  const nowMs = params.nowMs ?? Date.now();
  const averages = params.averages ?? DEFAULT_STEP_AVERAGES_MS;
  const job = params.job ?? null;
  const tracksByLang = new Map<AutoCaptionLanguage, CaptionTrackRow>();
  for (const track of params.tracks) {
    tracksByLang.set(track.language, track);
  }

  const verifiedNoDialogue =
    Boolean(job) &&
    job?.status === "ready" &&
    job?.error === "No dialogue" &&
    !isUnverifiedNoDialogue(job);

  const jobIsWorking =
    job?.status === "queued" || job?.status === "transcribing" || job?.status === "translating";
  const jobPlainError = plainEnglishCaptionError(job?.error) ?? job?.error ?? null;

  const chips = {} as Record<AutoCaptionLanguage, LanguageChipDetail>;
  for (const lang of AUTO_CAPTION_LANGUAGES) {
    const track = tracksByLang.get(lang);
    const labelName = AUTO_CAPTION_LABELS[lang];
    const issues = Array.isArray(track?.issues) ? track.issues.map(String) : [];
    const blocking = blockingCaptionIssues(issues);
    const warnings = warningCaptionIssues(issues);

    if (verifiedNoDialogue) {
      chips[lang] = {
        language: lang,
        state: "not_started",
        rawStatus: "none",
        statusLabel: "No dialogue",
        suggestionCount: 0,
        reason: `${labelName}: Verified no spoken dialogue in this episode.`,
        issues: [],
      };
      continue;
    }

    if (track?.status === "published") {
      if (warnings.length > 0) {
        const prioritized = [...warnings].sort((a, b) => {
          const score = (item: string) =>
            /royal title|ጌታዬ|እመቤቴ|your grace|glossary title/i.test(item)
              ? 0
              : /formal|informal|formality|gender/i.test(item)
                ? 1
                : /confidence/i.test(item)
                  ? 3
                  : 2;
          return score(a) - score(b);
        });
        const firstWarning = plainEnglishCaptionIssue(prioritized[0]);
        chips[lang] = {
          language: lang,
          state: "published_with_suggestions",
          rawStatus: "published",
          statusLabel: `Published with ${warnings.length} suggestion${warnings.length === 1 ? "" : "s"}`,
          suggestionCount: warnings.length,
          reason: `${labelName} — Published with ${warnings.length} suggestion${warnings.length === 1 ? "" : "s"}: ${firstWarning}`,
          issues,
        };
      } else {
        chips[lang] = {
          language: lang,
          state: "published",
          rawStatus: "published",
          statusLabel: "Published",
          suggestionCount: 0,
          reason: `${labelName} — Published cleanly.`,
          issues,
        };
      }
      continue;
    }

    if (track?.status === "failed" || track?.status === "needs_review") {
      const explained =
        plainEnglishTrackFailure(blocking) ??
        (issues[0]
          ? `Only suggestions remain (${plainEnglishCaptionIssue(issues[0])}) — Retry this language to publish.`
          : jobPlainError || "Caption check failed.");
      chips[lang] = {
        language: lang,
        state: "failed",
        rawStatus: track.status,
        statusLabel: "Failed",
        suggestionCount: warnings.length,
        reason: `${labelName} — Failed: ${explained}`,
        issues,
      };
      continue;
    }

    if (track?.status === "processing" || track?.status === "pending") {
      const actionText = track.is_source
        ? "Publishing source captions"
        : track.status === "processing"
          ? `Translating & checking ${labelName}`
          : `Queued for ${labelName} translation`;
      chips[lang] = {
        language: lang,
        state: "working",
        rawStatus: track.status,
        statusLabel: "Working",
        suggestionCount: 0,
        reason: `${labelName} — Working: ${actionText}.`,
        issues,
      };
      continue;
    }

    // Track does not exist yet
    if (job?.status === "failed") {
      const failReason = jobPlainError || "Captioning failed before language tracks were created.";
      chips[lang] = {
        language: lang,
        state: "failed",
        rawStatus: "failed",
        statusLabel: "Failed",
        suggestionCount: 0,
        reason: `${labelName} — Failed: ${failReason}`,
        issues: [],
      };
      continue;
    }

    if (jobIsWorking) {
      chips[lang] = {
        language: lang,
        state: "working",
        rawStatus: "pending",
        statusLabel: "Working",
        suggestionCount: 0,
        reason: `${labelName} — Working: Waiting for transcription to finish.`,
        issues: [],
      };
      continue;
    }

    chips[lang] = {
      language: lang,
      state: "not_started",
      rawStatus: "missing",
      statusLabel: "Not started",
      suggestionCount: 0,
      reason: `${labelName} — Not started yet.`,
      issues: [],
    };
  }

  const allAvailableLanguagesPublished =
    !verifiedNoDialogue &&
    !jobIsWorking &&
    job?.status !== "failed" &&
    AUTO_CAPTION_LANGUAGES.every((lang) => {
      const state = chips[lang].state;
      return state === "published" || state === "published_with_suggestions";
    });

  const hasSuggestions = AUTO_CAPTION_LANGUAGES.some(
    (lang) => chips[lang].state === "published_with_suggestions"
  );

  // Determine step, label, percent
  let step: EpisodeStepDisplay = "not_started";
  let stepLabel = "Not started";
  let percent = 0;

  if (verifiedNoDialogue) {
    step = "no_dialogue";
    stepLabel = "Published (No dialogue)";
    percent = 100;
  } else if (allAvailableLanguagesPublished) {
    step = "published";
    stepLabel = "Published";
    percent = 100;
  } else if (!job || (job.status === "ready" && isUnverifiedNoDialogue(job))) {
    step = "not_started";
    stepLabel = job && isUnverifiedNoDialogue(job) ? "Not started (unverified no dialogue)" : "Not started";
    percent = 0;
  } else if (job.status === "queued") {
    const savedStep = job.transcript?.step;
    if (job.transcript?.waiting_reason) {
      step = "queued";
      stepLabel = waitingStepLabel(job.transcript.waiting_reason);
      percent = 10;
    } else if (savedStep === "preparing_video") {
      step = "preparing_video";
      stepLabel = "Preparing video";
      percent = 20;
    } else {
      step = "queued";
      stepLabel = "Queued";
      percent = 8;
    }
  } else if (job.status === "transcribing") {
    const savedStep = job.transcript?.step;
    const waitingOnExtract =
      savedStep === "cleaning_audio" ||
      (Boolean(job.transcript?.extract_request_id) &&
        (!job.fal_request_id || job.fal_request_id === job.transcript?.extract_request_id));
    if (savedStep === "preparing_video") {
      step = "preparing_video";
      stepLabel = "Preparing video";
      percent = 20;
    } else if (waitingOnExtract) {
      step = "cleaning_audio";
      stepLabel = "Cleaning audio";
      percent = 35;
    } else {
      step = "transcribing";
      stepLabel = "Transcribing";
      percent = 52;
    }
  } else if (job.status === "translating") {
    const anyProcessing = params.tracks.some((t) => t.status === "processing");
    const anyRetryableTargetPending = params.tracks.some(
      (t) => !t.is_source && t.status === "pending" && t.attempts < 2
    );
    const hasFailedOrReviewTrack = params.tracks.some(
      (t) => t.status === "failed" || t.status === "needs_review"
    );
    const stalledWithoutActiveTarget =
      params.tracks.length > 0 &&
      !anyProcessing &&
      !anyRetryableTargetPending &&
      (hasFailedOrReviewTrack || params.tracks.some((t) => t.is_source && t.status !== "published"));

    if (job.transcript?.waiting_reason && !anyProcessing) {
      step = "queued";
      stepLabel = waitingStepLabel(job.transcript.waiting_reason);
      percent = 58;
    } else if (stalledWithoutActiveTarget) {
      step = "failed";
      const publishedCount = AUTO_CAPTION_LANGUAGES.filter(
        (lang) => tracksByLang.get(lang)?.status === "published"
      ).length;
      stepLabel = publishedCount > 0 ? `Failed (${publishedCount}/4 published)` : "Failed";
      percent = publishedCount > 0 ? 55 + publishedCount * 10 : 55;
    } else {
      const savedStep = job.transcript?.step;
      const publishedTargets = (["es", "am", "sw"] as const).filter(
        (lang) => tracksByLang.get(lang)?.status === "published"
      ).length;
      if (savedStep === "checking") {
        step = "checking";
        stepLabel = "Checking";
        percent = 90;
      } else {
        step = "translating";
        stepLabel = translatingStepLabel(tracksByLang);
        percent = Math.min(86, 60 + publishedTargets * 9);
      }
    }
  } else if (job.status === "failed" || job.status === "needs_review") {
    step = "failed";
    const publishedCount = AUTO_CAPTION_LANGUAGES.filter(
      (lang) => tracksByLang.get(lang)?.status === "published"
    ).length;
    stepLabel = publishedCount > 0 ? `Failed (${publishedCount}/4 published)` : "Failed";
    percent = publishedCount > 0 ? 55 + publishedCount * 10 : job.transcript?.scribe_completed ? 55 : 15;
  }

  const isWaitingPaused = Boolean(job?.transcript?.waiting_reason);
  const isActive =
    !isWaitingPaused &&
    (step === "queued" ||
      step === "preparing_video" ||
      step === "cleaning_audio" ||
      step === "transcribing" ||
      step === "translating" ||
      step === "checking");

  let elapsedSeconds: number | null = null;
  let etaSeconds: number | null = null;

  if (job) {
    const startIso =
      job.transcript?.job_started_at ||
      (isActive ? job.updated_at || job.created_at : job.created_at || job.updated_at);
    const endIso = isActive ? null : job.transcript?.completed_at || job.updated_at;
    const startMs = startIso ? Date.parse(startIso) : NaN;
    const endMs = endIso ? Date.parse(endIso) : nowMs;
    if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
      elapsedSeconds = Math.max(0, Math.round((endMs - startMs) / 1000));
    }
  }

  if (isActive && job) {
    const stepStartIso = job.transcript?.step_started_at || job.updated_at;
    const stepStartMs = stepStartIso ? Date.parse(stepStartIso) : nowMs;
    const inStepMs = Number.isFinite(stepStartMs) ? Math.max(0, nowMs - stepStartMs) : 0;

    const currentRemaining = (avg: number) => Math.max(2_000, avg - inStepMs);
    let remainingMs = 0;
    if (step === "queued") {
      remainingMs =
        currentRemaining(averages.queued) +
        averages.preparing_video +
        averages.transcribing +
        averages.translating +
        averages.checking;
    } else if (step === "preparing_video") {
      remainingMs =
        currentRemaining(averages.preparing_video) +
        averages.transcribing +
        averages.translating +
        averages.checking;
    } else if (step === "cleaning_audio") {
      remainingMs =
        currentRemaining(averages.cleaning_audio) +
        averages.transcribing +
        averages.translating +
        averages.checking;
    } else if (step === "transcribing") {
      remainingMs =
        currentRemaining(averages.transcribing) + averages.translating + averages.checking;
    } else if (step === "translating") {
      remainingMs = currentRemaining(averages.translating) + averages.checking;
    } else if (step === "checking") {
      remainingMs = currentRemaining(averages.checking);
    }
    etaSeconds = Math.max(2, Math.round(remainingMs / 1000));
  }

  return {
    step,
    stepLabel,
    percent,
    isActive,
    elapsedSeconds,
    etaSeconds,
    allAvailableLanguagesPublished,
    hasSuggestions,
    falCostUsd: computeEpisodeFalCostUsd(job, params.durationSeconds),
    chips,
  };
}

export function formatDurationCompact(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${hrs}h ${remMins}m`;
  }
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

export function formatEtaPhrase(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null;
  if (seconds < 45) return "under a minute left";
  const minutes = Math.max(1, Math.round(seconds / 60));
  return `about ${minutes} minute${minutes === 1 ? "" : "s"} left`;
}

export interface OverallCaptionProgress {
  totalEpisodes: number;
  published: number;
  publishedWithSuggestions: number;
  working: number;
  needsReview: number;
  failed: number;
  notStarted: number;
  noDialogue: number;
  perLanguagePublished: Record<AutoCaptionLanguage, number>;
  percent: number;
  etaSeconds: number | null;
  etaLabel: string | null;
  falCostSoFarUsd: number;
  headline: string;
}

export function summarizeOverallProgress(params: {
  episodes: Array<{
    hasRealVideo: boolean;
    progress: EpisodeProgressSnapshot;
  }>;
  queuedInBulkRun?: number;
  concurrency?: number;
  averages?: StepAveragesMs;
}): OverallCaptionProgress {
  const concurrency = Math.max(1, params.concurrency ?? 8);
  const averages = params.averages ?? DEFAULT_STEP_AVERAGES_MS;
  const perLanguagePublished: Record<AutoCaptionLanguage, number> = {
    en: 0,
    es: 0,
    am: 0,
    sw: 0,
  };

  let totalEpisodes = 0;
  let published = 0;
  let publishedWithSuggestions = 0;
  let working = 0;
  const needsReview = 0;
  let failed = 0;
  let notStarted = 0;
  let noDialogue = 0;
  let falCostSoFarUsd = 0;
  let activeEtaSumSec = 0;

  for (const item of params.episodes) {
    if (!item.hasRealVideo) continue;
    const p = item.progress;
    falCostSoFarUsd += p.falCostUsd;

    if (p.step === "no_dialogue") {
      noDialogue += 1;
      continue;
    }

    totalEpisodes += 1;
    for (const lang of AUTO_CAPTION_LANGUAGES) {
      const chipState = p.chips[lang].state;
      if (chipState === "published" || chipState === "published_with_suggestions") {
        perLanguagePublished[lang] += 1;
      }
    }

    if (p.allAvailableLanguagesPublished) {
      published += 1;
      if (p.hasSuggestions) publishedWithSuggestions += 1;
    } else if (p.isActive) {
      working += 1;
      activeEtaSumSec += p.etaSeconds ?? 30;
    } else if (p.step === "failed") {
      failed += 1;
    } else {
      notStarted += 1;
    }
  }

  const queuedRemaining = Math.max(0, params.queuedInBulkRun ?? 0);
  const fullEpisodeSec =
    (averages.preparing_video + averages.transcribing + averages.translating + averages.checking) / 1000;

  let etaSeconds: number | null = null;
  if (working > 0 || queuedRemaining > 0) {
    const totalWorkSec = activeEtaSumSec + queuedRemaining * fullEpisodeSec;
    const slots = Math.min(concurrency, Math.max(1, working + queuedRemaining));
    etaSeconds = Math.max(5, Math.round(totalWorkSec / slots));
  }

  const etaLabel = formatEtaPhrase(etaSeconds);
  const percent = totalEpisodes > 0 ? Math.min(100, Math.round((published / totalEpisodes) * 100)) : 0;
  falCostSoFarUsd = Math.round(falCostSoFarUsd * 100) / 100;

  const headlineParts = [`${published} of ${totalEpisodes} episodes published`];
  if (working > 0) headlineParts.push(`${working} working`);
  if (failed > 0) headlineParts.push(`${failed} failed`);
  if (etaLabel) headlineParts.push(etaLabel);

  return {
    totalEpisodes,
    published,
    publishedWithSuggestions,
    working,
    needsReview,
    failed,
    notStarted,
    noDialogue,
    perLanguagePublished,
    percent,
    etaSeconds,
    etaLabel,
    falCostSoFarUsd,
    headline: headlineParts.join(", "),
  };
}

export interface BulkRunSummary {
  runId: string;
  status: string;
  published: number;
  publishedWithSuggestions: number;
  failed: number;
  failedReasons: Array<{ reason: string; count: number }>;
  totalDurationSeconds: number;
  totalFalCostUsd: number;
  totalAiCostUsd?: number;
  completedAt: string | null;
}

/** A "running" bulk run with no update for this long is treated as stuck and never blocks Start. */
export const BULK_RUN_STALE_MS = 10 * 60 * 1000;
/** Realtime counts as connected only while events keep arriving; otherwise polling resumes. */
export const REALTIME_FRESH_MS = 15_000;

export function isBulkRunStale(
  bulk: { status?: string | null; updatedAt?: string | null } | null | undefined,
  nowMs = Date.now()
): boolean {
  if (bulk?.status !== "running") return false;
  const updated = bulk.updatedAt ? Date.parse(bulk.updatedAt) : NaN;
  return !Number.isFinite(updated) || nowMs - updated >= BULK_RUN_STALE_MS;
}

export function captionStartDisabledReason(params: {
  loading: boolean;
  schemaUnavailable: boolean;
  spendBlockedReason: string | null;
  busyAction: string | null;
  bulk: { status?: string | null; updatedAt?: string | null; remaining?: number } | null | undefined;
  eligibleCount: number;
  nowMs?: number;
}): string | null {
  if (params.loading) return "Loading current episode status…";
  if (params.schemaUnavailable) return "Automatic captions require migration 038.";
  if (params.spendBlockedReason) return params.spendBlockedReason;
  if (params.busyAction) return `Waiting for "${params.busyAction}" to start…`;
  if (params.bulk?.status === "running" && !isBulkRunStale(params.bulk, params.nowMs)) {
    const queued = params.bulk.remaining ?? 0;
    return queued > 0
      ? `A bulk run is in progress (${queued} episode${queued === 1 ? "" : "s"} still queued). Cancel it to start over.`
      : "A bulk run is finishing its last episodes. Cancel it to start over, or wait a moment.";
  }
  if (params.eligibleCount === 0) {
    return "Nothing to do: every episode with video and dialogue already has all 4 languages published.";
  }
  return null;
}

export function realtimeIsFresh(lastEventAtMs: number | null | undefined, nowMs = Date.now()): boolean {
  return typeof lastEventAtMs === "number" && nowMs - lastEventAtMs < REALTIME_FRESH_MS;
}

/** Advance server-computed elapsed/ETA by the time since the snapshot was fetched. */
export function liveElapsedAndEta(
  progress: Pick<EpisodeProgressSnapshot, "isActive" | "elapsedSeconds" | "etaSeconds">,
  fetchedAtMs: number | null | undefined,
  nowMs = Date.now()
): { elapsedSeconds: number | null; etaSeconds: number | null } {
  if (!progress.isActive || !fetchedAtMs) {
    return { elapsedSeconds: progress.elapsedSeconds, etaSeconds: progress.etaSeconds };
  }
  const drift = Math.max(0, Math.round((nowMs - fetchedAtMs) / 1000));
  return {
    elapsedSeconds: progress.elapsedSeconds == null ? null : progress.elapsedSeconds + drift,
    etaSeconds: progress.etaSeconds == null ? null : Math.max(0, progress.etaSeconds - drift),
  };
}

export function formatEtaShort(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds)) return null;
  if (seconds <= 0) return "finishing up";
  return `~${formatDurationCompact(seconds)} left`;
}

export function shouldPollLiveUpdates(params: {
  workingCount: number;
  bulkStatus: string | null | undefined;
  realtimeConnected?: boolean;
}): boolean {
  const active = params.workingCount > 0 || params.bulkStatus === "running";
  if (!active) return false;
  if (params.realtimeConnected) return false;
  return true;
}
