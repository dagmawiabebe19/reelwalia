import "server-only";

import {
  dailyBudgetPauseMessage,
  getCaptionSpendSummary,
  isCaptionsAiEnabled,
  pauseActiveBulkRuns,
} from "@/lib/captions/auto/ai-budget";
import { scheduleCaptionWork } from "@/lib/captions/auto/background";
import { hasDialogue } from "@/lib/captions/auto/cues";
import {
  bulkRunShouldPause,
  isAnthropicBillingError,
  isPermanentCaptionError,
  plainEnglishCaptionError,
} from "@/lib/captions/auto/errors";
import {
  FAL_AUDIO_EXTRACT_MODEL,
  FAL_SCRIBE_MODEL,
  fetchFalQueueResult,
  fetchFalQueueStatus,
} from "@/lib/captions/auto/fal";
import {
  MAX_TRACK_ATTEMPTS,
  advanceCaptionJob,
  handleFalCaptionResult,
  isWaitingForEncoding,
  resumeCaptionJobAfterEncoding,
  startCaptionJobForEpisode,
} from "@/lib/captions/auto/pipeline";
import {
  FAL_ISOLATION_USD_PER_MIN,
  FAL_SCRIBE_USD_PER_MIN,
  buildEpisodeProgress,
  type BulkRunSummary,
} from "@/lib/captions/auto/progress";
import { plainEnglishCaptionIssue, plainEnglishTrackFailure } from "@/lib/captions/auto/quality";
import { isMissingCaptionSchema } from "@/lib/captions/auto/schema";
import { hasCompletedScribeTranscript, isUnverifiedNoDialogue } from "@/lib/captions/auto/transcript";
import {
  AUTO_CAPTION_LANGUAGES,
  type CaptionJobRow,
  type CaptionTrackRow,
  type CaptionTranscript,
} from "@/lib/captions/auto/types";
import { sendCaptionBulkSummaryEmail } from "@/lib/email/caption-bulk-summary";
import { createAdminClient } from "@/lib/supabase/admin";
import { PLACEHOLDER_VIDEO_REASON, isPlaceholderBunnyId } from "@/lib/video/missing-video";

export const STUCK_MS = 10 * 60 * 1000; // 10 minutes
/** Stop picking up new jobs after this long; functions running a sweep get 300 seconds. */
export const SWEEP_START_LIMIT_MS = 150_000;
export const BULK_CONCURRENCY = Math.max(
  1,
  Math.min(16, Number(process.env.CAPTION_CONCURRENCY) || 8)
);
const MAX_JOB_ATTEMPTS = 2;
const FALLBACK_EPISODE_SECONDS = 113;

const MIN_ADMIN_SWEEP_INTERVAL_MS = 60_000;
let lastAdminSweepAt = 0;

/** Admin page loads and polls share one sweep at most every 60s per server instance. */
export function scheduleSweepThrottled(nowMs = Date.now()): boolean {
  if (nowMs - lastAdminSweepAt < MIN_ADMIN_SWEEP_INTERVAL_MS) return false;
  lastAdminSweepAt = nowMs;
  scheduleCaptionWork(sweepCaptionJobs());
  return true;
}

function backoffMs(attempts: number): number {
  return Math.min(30 * 60 * 1000, 60 * 1000 * 2 ** Math.max(0, attempts - 1));
}

function hasReusableTranscript(job: CaptionJobRow | undefined): boolean {
  if (!job?.transcript) return false;
  if (!hasCompletedScribeTranscript(job.transcript)) return false;
  if (isUnverifiedNoDialogue(job)) return false;
  return hasDialogue(job.transcript.words, job.transcript.text);
}

async function recoverCaptionJob(
  admin: ReturnType<typeof createAdminClient>,
  job: CaptionJobRow
): Promise<number> {
  const age = Date.now() - new Date(job.updated_at).getTime();

  if (isWaitingForEncoding(job)) {
    return (await resumeCaptionJobAfterEncoding(job.episode_id)) ? 0 : 1;
  }

  if (job.status === "queued") {
    if (age >= STUCK_MS) {
      await startCaptionJobForEpisode(job.episode_id, { retryFailed: true });
      return 1;
    }
    return 0;
  }

  if (
    job.status === "failed" &&
    job.attempts < MAX_JOB_ATTEMPTS &&
    age >= backoffMs(job.attempts) &&
    !isPermanentCaptionError(job.error)
  ) {
    await startCaptionJobForEpisode(job.episode_id);
    return 1;
  }

  if (job.status === "transcribing" && age >= STUCK_MS) {
    const transcript = job.transcript as CaptionTranscript | null;
    if (hasCompletedScribeTranscript(transcript) && (transcript?.words?.length || transcript?.text)) {
      await advanceCaptionJob(job.id);
      return 1;
    }

    if (job.fal_request_id) {
      try {
        const model =
          transcript?.extract_request_id && job.fal_request_id === transcript.extract_request_id
            ? FAL_AUDIO_EXTRACT_MODEL
            : FAL_SCRIBE_MODEL;
        const status = await fetchFalQueueStatus(model, job.fal_request_id);
        if (status === "COMPLETED") {
          const payload = await fetchFalQueueResult<CaptionTranscript>(model, job.fal_request_id);
          await handleFalCaptionResult({
            requestId: job.fal_request_id,
            status: "OK",
            payload,
          });
          await advanceCaptionJob(job.id);
          return 1;
        }
        if (status === "ERROR") {
          let message = "fal transcription failed";
          try {
            await fetchFalQueueResult(model, job.fal_request_id);
          } catch (pollError) {
            message = pollError instanceof Error ? pollError.message : message;
          }
          if (job.attempts >= MAX_JOB_ATTEMPTS) {
            await admin
              .from("caption_jobs")
              .update({
                status: "failed",
                error: message,
                updated_at: new Date().toISOString(),
              })
              .eq("id", job.id);
          } else {
            await handleFalCaptionResult({
              requestId: job.fal_request_id,
              status: "ERROR",
              payload: null,
              error: message,
            });
            await advanceCaptionJob(job.id);
          }
          return 1;
        }
      } catch (pollError) {
        console.error("caption sweeper fal poll:", pollError);
      }
    }

    if (job.attempts < MAX_JOB_ATTEMPTS) {
      await startCaptionJobForEpisode(job.episode_id, { retryFailed: true });
    } else {
      await admin
        .from("caption_jobs")
        .update({
          status: "failed",
          error: "Captioning stalled for 10 minutes with no response",
          updated_at: new Date().toISOString(),
        })
        .eq("id", job.id);
    }
    return 1;
  }

  if (job.status === "translating" && age >= STUCK_MS) {
    // Claim it: overlapping runs skip it, and if this run is cut off the job goes to the back of the line.
    const { data: claimed } = await admin
      .from("caption_jobs")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", job.id)
      .eq("updated_at", job.updated_at)
      .select("id")
      .maybeSingle();
    if (!claimed) return 0;

    // Recover stalled processing tracks without resetting attempts to 0 (prevents infinite retry loops).
    const { data: stuckTracks } = await admin
      .from("caption_tracks")
      .select("id, status, attempts")
      .eq("episode_id", job.episode_id)
      .eq("video_version", job.video_version);
    for (const tr of (stuckTracks ?? []) as Array<{ id: string; status: string; attempts: number }>) {
      if (tr.status === "processing") {
        await admin
          .from("caption_tracks")
          .update({
            status: tr.attempts >= MAX_TRACK_ATTEMPTS ? "needs_review" : "failed",
            updated_at: new Date().toISOString(),
          })
          .eq("id", tr.id);
      }
    }
    await advanceCaptionJob(job.id);
    return 1;
  }
  return 0;
}

/**
 * Webhook-driven architecture:
 * Active jobs (< 10 minutes since last progress) are owned by webhooks and background tasks.
 * The sweeper ONLY recovers jobs with no progress for >= 10 minutes, retries transient failures
 * after backoff, and advances any running bulk queue.
 */
export async function sweepCaptionJobs(): Promise<{
  checked: number;
  recovered: number;
  schemaReady: boolean;
}> {
  if (!isCaptionsAiEnabled()) {
    return { checked: 0, recovered: 0, schemaReady: true };
  }
  const spend = await getCaptionSpendSummary();
  if (spend.budgetReached) {
    await pauseActiveBulkRuns(dailyBudgetPauseMessage(spend));
    return { checked: 0, recovered: 0, schemaReady: true };
  }

  const admin = createAdminClient();
  const working = await admin
    .from("caption_jobs")
    .select("*")
    .in("status", ["queued", "transcribing", "translating"])
    .order("updated_at", { ascending: true })
    .limit(30);
  const failed = await admin
    .from("caption_jobs")
    .select("*")
    .eq("status", "failed")
    .order("updated_at", { ascending: true })
    .limit(30);

  const error = working.error || failed.error;
  const data = [...(working.data ?? []), ...(failed.data ?? [])];

  if (error && isMissingCaptionSchema(error)) {
    return { checked: 0, recovered: 0, schemaReady: false };
  }
  if (error) throw new Error(error.message);

  let recovered = 0;
  const startedAt = Date.now();
  for (const row of data) {
    // Leave the rest for the next run instead of being cut off halfway through a job.
    if (Date.now() - startedAt >= SWEEP_START_LIMIT_MS) break;
    try {
      recovered += await recoverCaptionJob(admin, row as CaptionJobRow);
    } catch (jobError) {
      // One bad episode must not keep the others waiting.
      console.error("caption sweeper job:", (row as CaptionJobRow).id, jobError);
    }
  }

  await advanceBulkRunIfActive();
  return { checked: data.length, recovered, schemaReady: true };
}

export interface SkippedCaptionEpisode {
  episodeId: string;
  seriesTitle: string;
  episodeNumber: number;
  reason: string;
}

interface CandidateScan {
  schemaReady: boolean;
  eligibleIds: string[];
  failedIds: string[];
  totalMinutesNeedingFal: number;
  reusedTranscriptCount: number;
  skipped: SkippedCaptionEpisode[];
}

async function scanBulkCandidates(): Promise<CandidateScan> {
  const admin = createAdminClient();
  const ready = await admin.from("caption_jobs").select("id").limit(1);
  if (ready.error && isMissingCaptionSchema(ready.error)) {
    return {
      schemaReady: false,
      eligibleIds: [],
      failedIds: [],
      totalMinutesNeedingFal: 0,
      reusedTranscriptCount: 0,
      skipped: [],
    };
  }

  const [{ data: episodes }, { data: jobsRaw }, { data: tracksRaw }] = await Promise.all([
    admin
      .from("episodes")
      .select("id, episode_number, duration_seconds, bunny_video_id, series:series_id(title)")
      .order("episode_number", { ascending: true }),
    admin.from("caption_jobs").select("*"),
    admin.from("caption_tracks").select("episode_id, video_version, language, status"),
  ]);

  const jobsByKey = new Map<string, CaptionJobRow>();
  for (const row of (jobsRaw ?? []) as CaptionJobRow[]) {
    jobsByKey.set(`${row.episode_id}:${row.video_version}`, row);
  }

  const tracksByKey = new Map<string, Array<{ language: string; status: string }>>();
  for (const row of (tracksRaw ?? []) as Array<{
    episode_id: string;
    video_version: string;
    language: string;
    status: string;
  }>) {
    const key = `${row.episode_id}:${row.video_version}`;
    const list = tracksByKey.get(key) ?? [];
    list.push({ language: row.language, status: row.status });
    tracksByKey.set(key, list);
  }

  const eligibleIds: string[] = [];
  const failedIds: string[] = [];
  const skipped: SkippedCaptionEpisode[] = [];
  let secondsNeedingFal = 0;
  let reusedTranscriptCount = 0;

  for (const episode of episodes ?? []) {
    if (!episode.bunny_video_id || isPlaceholderBunnyId(episode.bunny_video_id)) {
      const series = (Array.isArray(episode.series) ? episode.series[0] : episode.series) as {
        title?: string;
      } | null;
      skipped.push({
        episodeId: episode.id,
        seriesTitle: series?.title ?? "Unknown series",
        episodeNumber: episode.episode_number,
        reason: PLACEHOLDER_VIDEO_REASON,
      });
      continue;
    }

    const key = `${episode.id}:${episode.bunny_video_id}`;
    const job = jobsByKey.get(key);
    const tracks = tracksByKey.get(key) ?? [];

    const verifiedSilent =
      Boolean(job) &&
      job?.status === "ready" &&
      job?.error === "No dialogue" &&
      !isUnverifiedNoDialogue(job);
    if (verifiedSilent) continue;

    const allPublished =
      tracks.length >= AUTO_CAPTION_LANGUAGES.length &&
      AUTO_CAPTION_LANGUAGES.every((lang) =>
        tracks.some((t) => t.language === lang && t.status === "published")
      );
    if (allPublished && job?.status === "ready") continue;

    const isActivelyRunning =
      Boolean(job) &&
      (job?.status === "queued" || job?.status === "transcribing" || job?.status === "translating") &&
      Date.now() - new Date(job.updated_at).getTime() < STUCK_MS;

    const isStuck =
      Boolean(job) &&
      (job?.status === "queued" || job?.status === "transcribing" || job?.status === "translating") &&
      Date.now() - new Date(job.updated_at).getTime() >= STUCK_MS;

    const hasTrackFailure = tracks.some(
      (t) => t.status === "failed" || t.status === "needs_review"
    );
    const isFailedOrReview =
      job?.status === "failed" || job?.status === "needs_review" || hasTrackFailure;

    if (isFailedOrReview) {
      failedIds.push(episode.id);
    }

    // Start is never blocked by a stuck or finished job; only skip actively-progressing <10m jobs unless stuck.
    if (isActivelyRunning && !hasTrackFailure) {
      // Check if it's the source-pending edge case (job translating, 0 processing tracks, source pending)
      const anyProcessing = tracks.some((t) => t.status === "processing");
      const anyTargetPending = tracks.some((t) => t.language !== "en" && t.status === "pending");
      if (anyProcessing || anyTargetPending || job?.status !== "translating") {
        continue;
      }
    }

    const shouldInclude =
      !job ||
      isFailedOrReview ||
      isStuck ||
      isUnverifiedNoDialogue(job) ||
      !allPublished;

    if (!shouldInclude) continue;

    eligibleIds.push(episode.id);
    if (hasReusableTranscript(job)) {
      reusedTranscriptCount += 1;
    } else {
      const secs =
        episode.duration_seconds && episode.duration_seconds > 0
          ? episode.duration_seconds
          : FALLBACK_EPISODE_SECONDS;
      secondsNeedingFal += secs;
    }
  }

  skipped.sort(
    (a, b) => a.seriesTitle.localeCompare(b.seriesTitle) || a.episodeNumber - b.episodeNumber
  );

  return {
    schemaReady: true,
    eligibleIds,
    failedIds,
    totalMinutesNeedingFal: Math.round((secondsNeedingFal / 60) * 10) / 10,
    reusedTranscriptCount,
    skipped,
  };
}

export async function estimateBulkCaptionCost(): Promise<{
  episodeCount: number;
  failedCount: number;
  reusedTranscriptCount: number;
  totalMinutes: number;
  estimatedUsd: number;
  estimatedWithAudioCleanUsd: number;
  concurrency: number;
  schemaReady: boolean;
  skipped: SkippedCaptionEpisode[];
}> {
  const scan = await scanBulkCandidates();
  if (!scan.schemaReady) {
    return {
      episodeCount: 0,
      failedCount: 0,
      reusedTranscriptCount: 0,
      totalMinutes: 0,
      estimatedUsd: 0,
      estimatedWithAudioCleanUsd: 0,
      concurrency: BULK_CONCURRENCY,
      schemaReady: false,
      skipped: [],
    };
  }

  // Direct MP4 is accepted first ($0.0104/min with keyterms). Audio cleaning ($0.10/min) is fallback-only.
  const estimatedUsd =
    Math.round(scan.totalMinutesNeedingFal * FAL_SCRIBE_USD_PER_MIN * 100) / 100;
  const estimatedWithAudioCleanUsd =
    Math.round(
      scan.totalMinutesNeedingFal * (FAL_SCRIBE_USD_PER_MIN + FAL_ISOLATION_USD_PER_MIN) * 100
    ) / 100;

  return {
    episodeCount: scan.eligibleIds.length,
    failedCount: scan.failedIds.length,
    reusedTranscriptCount: scan.reusedTranscriptCount,
    totalMinutes: scan.totalMinutesNeedingFal,
    estimatedUsd,
    estimatedWithAudioCleanUsd,
    concurrency: BULK_CONCURRENCY,
    schemaReady: true,
    skipped: scan.skipped,
  };
}

export async function startBulkCaptionRun(options?: { onlyFailed?: boolean }): Promise<{
  id: string;
  episodeCount: number;
  skipped: SkippedCaptionEpisode[];
}> {
  if (!isCaptionsAiEnabled()) {
    throw new Error(
      "Caption AI is disabled (CAPTIONS_AI_ENABLED=false). Enable it before starting a bulk run."
    );
  }
  const spend = await getCaptionSpendSummary();
  if (spend.budgetReached) {
    throw new Error(
      `Daily caption AI budget ($${spend.dailyBudgetUsd.toFixed(2)}) reached ($${spend.todayUsd.toFixed(2)} spent today). Raise CAPTIONS_DAILY_BUDGET_USD or wait until tomorrow UTC.`
    );
  }

  const admin = createAdminClient();
  const scan = await scanBulkCandidates();
  const episodeIds = options?.onlyFailed ? scan.failedIds : scan.eligibleIds;

  await admin
    .from("caption_bulk_runs")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .in("status", ["running", "paused"]);

  const { data: runRow, error } = await admin
    .from("caption_bulk_runs")
    .insert({ status: episodeIds.length ? "running" : "completed", episode_ids: episodeIds })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  const runId = runRow.id as string;
  const now = new Date().toISOString();

  if (episodeIds.length) {
    const { data: existingJobs } = await admin
      .from("caption_jobs")
      .select("*")
      .in("episode_id", episodeIds);

    for (const row of (existingJobs ?? []) as CaptionJobRow[]) {
      if (hasReusableTranscript(row)) {
        // Preserve saved Scribe transcript, cache, and spend ledger so fal/Anthropic are never paid twice!
        await admin
          .from("caption_jobs")
          .update({
            attempts: 0,
            error: null,
            transcript: {
              ...row.transcript!,
              bulk_run_id: runId,
              step: "queued",
              step_started_at: now,
              waiting_reason: null,
            },
            updated_at: now,
          })
          .eq("id", row.id);
      } else {
        await admin
          .from("caption_jobs")
          .update({
            status: "queued",
            attempts: 0,
            error: null,
            fal_request_id: null,
            transcript: {
              text: "",
              language_code: "",
              language_probability: 0,
              words: [],
              step: "queued",
              job_started_at: now,
              step_started_at: now,
              bulk_run_id: runId,
              fal_cost_usd: row.transcript?.fal_cost_usd ?? 0,
              ai_cost_usd: row.transcript?.ai_cost_usd ?? 0,
              ai_usage_events: row.transcript?.ai_usage_events ?? [],
              ai_cache: row.transcript?.ai_cache,
              waiting_reason: null,
            },
            updated_at: now,
          })
          .eq("id", row.id);
      }
    }

    scheduleCaptionWork(advanceBulkRunIfActive());
  }

  return { id: runId, episodeCount: episodeIds.length, skipped: scan.skipped };
}

export async function cancelBulkCaptionRun(): Promise<void> {
  const admin = createAdminClient();
  await admin
    .from("caption_bulk_runs")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .in("status", ["running", "paused"]);
}

export async function getBulkCaptionRun(): Promise<{
  id: string;
  status: string | null;
  remaining: number;
  pauseReason?: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  summary: BulkRunSummary | null;
} | null> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("caption_bulk_runs")
    .select("id, status, episode_ids, pause_reason, created_at, updated_at")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error && isMissingCaptionSchema(error)) return null;
  if (error || !data) return null;

  const status = data.status as string | null;
  const remaining = ((data.episode_ids ?? []) as string[]).length;
  const summary =
    status === "completed" || status === "paused" || status === "cancelled"
      ? await buildBulkRunSummary({
          runId: data.id as string,
          status,
          createdAt: data.created_at as string,
          updatedAt: data.updated_at as string,
        })
      : null;

  return {
    id: data.id as string,
    status,
    remaining,
    pauseReason: (data as { pause_reason?: string | null }).pause_reason ?? null,
    createdAt: (data.created_at as string) ?? null,
    updatedAt: (data.updated_at as string) ?? null,
    summary,
  };
}

/** Groups failure reasons across episodes by dropping the per-episode cue IDs. */
export function withoutCueIds(reason: string): string {
  return reason
    .replace(/\s*\((?:c\d+(?:\.\d+)*(?:,\s*)?)+(?:\s*\(\+\d+ more\))?\)/gi, "")
    .replace(/:\s*(?:missing|empty)?\s*(?:c\d+(?:\.\d+)*(?:,\s*)?)+(?:\s*\(\+\d+ more\))?(?=[.;]|$)/gi, "")
    .replace(/;\s*(?=\.)/g, "")
    .trim();
}

export async function buildBulkRunSummary(params: {
  runId: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}): Promise<BulkRunSummary> {
  const admin = createAdminClient();
  const [{ data: episodes }, { data: jobsRaw }, { data: tracksRaw }] = await Promise.all([
    admin.from("episodes").select("id, bunny_video_id, duration_seconds"),
    admin.from("caption_jobs").select("*"),
    admin.from("caption_tracks").select("*"),
  ]);

  const jobs = (jobsRaw ?? []) as CaptionJobRow[];
  const tracks = (tracksRaw ?? []) as CaptionTrackRow[];

  // Scope summary to jobs tagged with this bulk_run_id; if legacy run had no tags, include all current real-video episodes.
  const taggedJobs = jobs.filter((j) => j.transcript?.bulk_run_id === params.runId);
  const scopedEpisodeIds = taggedJobs.length
    ? new Set(taggedJobs.map((j) => j.episode_id))
    : new Set(
        (episodes ?? [])
          .filter((e) => e.bunny_video_id && !isPlaceholderBunnyId(e.bunny_video_id))
          .map((e) => e.id as string)
      );

  let published = 0;
  let publishedWithSuggestions = 0;
  let failed = 0;
  let totalFalCostUsd = 0;
  let totalAiCostUsd = 0;
  const reasonCounts = new Map<string, number>();
  const runStartMs = Date.parse(params.createdAt);

  for (const ep of episodes ?? []) {
    if (!scopedEpisodeIds.has(ep.id)) continue;
    if (!ep.bunny_video_id || isPlaceholderBunnyId(ep.bunny_video_id)) continue;

    const job = jobs.find(
      (j) => j.episode_id === ep.id && j.video_version === ep.bunny_video_id
    );
    const epTracks = tracks.filter(
      (t) => t.episode_id === ep.id && t.video_version === ep.bunny_video_id
    );
    const progress = buildEpisodeProgress({
      job,
      tracks: epTracks,
      durationSeconds: ep.duration_seconds,
    });
    totalFalCostUsd += progress.falCostUsd;
    for (const event of job?.transcript?.ai_usage_events ?? []) {
      if (event.provider !== "anthropic") continue;
      const at = Date.parse(event.created_at);
      if (Number.isFinite(runStartMs) && Number.isFinite(at) && at < runStartMs) continue;
      totalAiCostUsd += Number(event.cost_usd) || 0;
    }

    if (progress.allAvailableLanguagesPublished) {
      published += 1;
      if (progress.hasSuggestions) publishedWithSuggestions += 1;
    } else if (progress.step === "failed") {
      failed += 1;
      let reason = plainEnglishCaptionError(job?.error) ?? null;
      if (!reason) {
        const failedTrack = epTracks.find(
          (t) => t.status === "failed" || t.status === "needs_review"
        );
        const trackIssues = (failedTrack?.issues ?? []).map(String);
        reason = withoutCueIds(
          plainEnglishTrackFailure(trackIssues) ??
            (trackIssues[0] ? plainEnglishCaptionIssue(trackIssues[0]) : "Captioning failed")
        );
      }
      reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
    }
  }

  const startMs = Date.parse(params.createdAt);
  const endMs = Date.parse(params.updatedAt);
  const totalDurationSeconds =
    Number.isFinite(startMs) && Number.isFinite(endMs)
      ? Math.max(1, Math.round((endMs - startMs) / 1000))
      : 0;

  const failedReasons = Array.from(reasonCounts.entries())
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);

  return {
    runId: params.runId,
    status: params.status,
    published,
    publishedWithSuggestions,
    failed,
    failedReasons,
    totalDurationSeconds,
    totalFalCostUsd: Math.round(totalFalCostUsd * 100) / 100,
    totalAiCostUsd: Math.round(totalAiCostUsd * 100) / 100,
    completedAt: params.updatedAt,
  };
}

export async function advanceBulkRunIfActive(): Promise<void> {
  const admin = createAdminClient();
  const { data: run, error } = await admin
    .from("caption_bulk_runs")
    .select("*")
    .eq("status", "running")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !run) return;

  if (!isCaptionsAiEnabled()) {
    await pauseActiveBulkRuns(
      "Caption AI is disabled (CAPTIONS_AI_ENABLED=false) — jobs are waiting."
    );
    return;
  }
  const spend = await getCaptionSpendSummary();
  if (spend.budgetReached) {
    await pauseActiveBulkRuns(dailyBudgetPauseMessage(spend));
    return;
  }

  const paused = await maybePauseBulkRun(run.id as string, run.created_at as string);
  if (paused) return;

  const { data: activeJobs } = await admin
    .from("caption_jobs")
    .select("id, updated_at")
    .in("status", ["queued", "transcribing", "translating"]);

  // Stuck jobs (>= 10m) do not block concurrency slots!
  const now = Date.now();
  const inFlight = (activeJobs ?? []).filter(
    (j) => now - new Date(j.updated_at as string).getTime() < STUCK_MS
  ).length;

  const slots = Math.max(0, BULK_CONCURRENCY - inFlight);
  const remaining = Array.from((run.episode_ids ?? []) as string[]);
  const starting = remaining.splice(0, slots);

  if (starting.length > 0) {
    await admin
      .from("caption_bulk_runs")
      .update({
        episode_ids: remaining,
        status: "running",
        updated_at: new Date().toISOString(),
      })
      .eq("id", run.id);

    await Promise.allSettled(
      starting.map((episodeId) =>
        startCaptionJobForEpisode(episodeId, { retryFailed: true, bulkRunId: run.id as string })
      )
    );
    return;
  }

  if (remaining.length === 0 && inFlight === 0) {
    const completedAt = new Date().toISOString();
    const { data: transitioned } = await admin
      .from("caption_bulk_runs")
      .update({
        episode_ids: [],
        status: "completed",
        updated_at: completedAt,
      })
      .eq("id", run.id)
      .eq("status", "running")
      .select("id, created_at")
      .maybeSingle();

    if (transitioned) {
      try {
        const summary = await buildBulkRunSummary({
          runId: run.id as string,
          status: "completed",
          createdAt: run.created_at as string,
          updatedAt: completedAt,
        });
        await sendCaptionBulkSummaryEmail(summary);
      } catch (emailErr) {
        console.error("caption summary email:", emailErr);
      }
    }
  }
}

async function maybePauseBulkRun(runId: string, createdAt: string): Promise<boolean> {
  const admin = createAdminClient();
  const [{ data: failedJobs }, { data: recentFailedTracks }] = await Promise.all([
    admin
      .from("caption_jobs")
      .select("error, status, updated_at")
      .eq("status", "failed")
      .gte("updated_at", createdAt)
      .order("updated_at", { ascending: true })
      .limit(5),
    admin
      .from("caption_tracks")
      .select("issues, status, updated_at")
      .in("status", ["failed", "needs_review"])
      .gte("updated_at", createdAt)
      .order("updated_at", { ascending: true })
      .limit(5),
  ]);

  const trackBillingIssue = (recentFailedTracks ?? [])
    .flatMap((row) => (Array.isArray(row.issues) ? row.issues.map(String) : []))
    .find((issue) => isAnthropicBillingError(issue));

  const errors = [
    ...(trackBillingIssue ? [trackBillingIssue] : []),
    ...(failedJobs ?? []).map((row) => row.error as string | null),
  ];

  if (!bulkRunShouldPause(errors)) return false;

  const pauseReason =
    plainEnglishCaptionError(errors[0]) ?? "The first caption jobs failed with the same error";
  const paused = await admin
    .from("caption_bulk_runs")
    .update({
      status: "paused",
      pause_reason: pauseReason,
      updated_at: new Date().toISOString(),
    })
    .eq("id", runId);
  if (paused.error) {
    await admin
      .from("caption_bulk_runs")
      .update({ status: "cancelled", updated_at: new Date().toISOString() })
      .eq("id", runId);
  }
  return true;
}

export async function startOneCaptionTest(
  episodeId?: string | null
): Promise<{ episodeId: string | null }> {
  if (!episodeId) return { episodeId: null };
  scheduleCaptionWork(startCaptionJobForEpisode(episodeId, { retryFailed: true }));
  return { episodeId };
}

export { FAL_AUDIO_EXTRACT_MODEL };
