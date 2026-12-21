import "server-only";

import {
  FAL_AUDIO_EXTRACT_MODEL,
  FAL_SCRIBE_MODEL,
  fetchFalQueueResult,
  fetchFalQueueStatus,
} from "@/lib/captions/auto/fal";
import { advanceCaptionJob, handleFalCaptionResult, startCaptionJobForEpisode } from "@/lib/captions/auto/pipeline";
import { bulkRunShouldPause, isPermanentCaptionError, plainEnglishCaptionError } from "@/lib/captions/auto/errors";
import { isMissingCaptionSchema } from "@/lib/captions/auto/schema";
import { isUnverifiedNoDialogue } from "@/lib/captions/auto/transcript";
import type { CaptionJobRow, CaptionTranscript } from "@/lib/captions/auto/types";
import { getVideoStatus } from "@/lib/bunny";
import { createAdminClient } from "@/lib/supabase/admin";
import { PLACEHOLDER_VIDEO_REASON, isPlaceholderBunnyId } from "@/lib/video/missing-video";

const STUCK_MS = 15 * 60 * 1000;
const MAX_JOB_ATTEMPTS = 3;

function backoffMs(attempts: number): number {
  return Math.min(30 * 60 * 1000, 60 * 1000 * 2 ** Math.max(0, attempts - 1));
}

export async function sweepCaptionJobs(): Promise<{
  checked: number;
  recovered: number;
  schemaReady: boolean;
}> {
  const admin = createAdminClient();
  const working = await admin
    .from("caption_jobs")
    .select("*")
    .in("status", ["queued", "transcribing", "translating"])
    .order("updated_at", { ascending: true })
    .limit(25);
  const failed = await admin
    .from("caption_jobs")
    .select("*")
    .eq("status", "failed")
    .order("updated_at", { ascending: true })
    .limit(25);
  const unverified = await admin
    .from("caption_jobs")
    .select("*")
    .eq("status", "ready")
    .eq("error", "No dialogue")
    .limit(25);

  const error = working.error || failed.error || unverified.error;
  const data = [...(working.data ?? []), ...(failed.data ?? []), ...(unverified.data ?? [])];

  if (error && isMissingCaptionSchema(error)) {
    return { checked: 0, recovered: 0, schemaReady: false };
  }
  if (error) throw new Error(error.message);

  let recovered = 0;
  for (const row of data ?? []) {
    const job = row as CaptionJobRow;
    const age = Date.now() - new Date(job.updated_at).getTime();

    if (job.status === "queued") {
      await startCaptionJobForEpisode(job.episode_id);
      recovered += 1;
      continue;
    }

    if (
      job.status === "failed" &&
      job.attempts < MAX_JOB_ATTEMPTS &&
      age >= backoffMs(job.attempts) &&
      !isPermanentCaptionError(job.error)
    ) {
      await startCaptionJobForEpisode(job.episode_id);
      recovered += 1;
      continue;
    }

    if (job.status === "transcribing") {
      const transcript = job.transcript as CaptionTranscript | null;
      if (
        transcript?.extract_request_id &&
        (!job.fal_request_id || job.fal_request_id === transcript.extract_request_id)
      ) {
        await advanceCaptionJob(job.id);
        recovered += 1;
        continue;
      }
      if (transcript?.words?.length || transcript?.text) {
        await advanceCaptionJob(job.id);
        recovered += 1;
        continue;
      }
      if (job.fal_request_id && age >= STUCK_MS) {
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
            recovered += 1;
          } else if (status === "ERROR") {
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
            }
            recovered += 1;
          } else if (job.attempts >= MAX_JOB_ATTEMPTS) {
            await admin
              .from("caption_jobs")
              .update({
                status: "failed",
                error: "Captioning stalled with no fal result",
                updated_at: new Date().toISOString(),
              })
              .eq("id", job.id);
            recovered += 1;
          }
        } catch (pollError) {
          console.error("caption sweeper fal poll:", pollError);
          if (job.attempts >= MAX_JOB_ATTEMPTS) {
            await admin
              .from("caption_jobs")
              .update({
                status: "failed",
                error: pollError instanceof Error ? pollError.message : "Caption recovery failed",
                updated_at: new Date().toISOString(),
              })
              .eq("id", job.id);
            recovered += 1;
          }
        }
      }
      continue;
    }

    if (job.status === "ready" && isUnverifiedNoDialogue(job)) {
      continue;
    }

    if (job.status === "translating") {
      await advanceCaptionJob(job.id);
      recovered += 1;
    }
  }

  await advanceBulkRun();
  return { checked: data?.length ?? 0, recovered, schemaReady: true };
}

export interface SkippedCaptionEpisode {
  episodeId: string;
  seriesTitle: string;
  episodeNumber: number;
  reason: string;
}

export async function estimateBulkCaptionCost(): Promise<{
  episodeCount: number;
  totalMinutes: number;
  estimatedUsd: number;
  schemaReady: boolean;
  skipped: SkippedCaptionEpisode[];
}> {
  const admin = createAdminClient();
  const ready = await admin.from("caption_jobs").select("id").limit(1);
  if (ready.error && isMissingCaptionSchema(ready.error)) {
    return { episodeCount: 0, totalMinutes: 0, estimatedUsd: 0, schemaReady: false, skipped: [] };
  }

  const { data: episodes } = await admin
    .from("episodes")
    .select("id, episode_number, duration_seconds, bunny_video_id, series:series_id(title)");

  const pending = [];
  const skipped: SkippedCaptionEpisode[] = [];
  for (const episode of episodes ?? []) {
    if (!episode.bunny_video_id || isPlaceholderBunnyId(episode.bunny_video_id)) {
      const series = (Array.isArray(episode.series) ? episode.series[0] : episode.series) as { title?: string } | null;
      skipped.push({
        episodeId: episode.id,
        seriesTitle: series?.title ?? "Unknown series",
        episodeNumber: episode.episode_number,
        reason: PLACEHOLDER_VIDEO_REASON,
      });
      continue;
    }
    const { data: job } = await admin
      .from("caption_jobs")
      .select("status, video_version, error, transcript, updated_at")
      .eq("episode_id", episode.id)
      .eq("video_version", episode.bunny_video_id)
      .maybeSingle();
    if (job && (job.status === "translating" || job.status === "transcribing")) {
      const stuck = Date.now() - new Date(job.updated_at).getTime() >= STUCK_MS;
      if (!stuck) continue;
    }
    if (job && job.status === "ready" && !isUnverifiedNoDialogue(job) && job.error !== "No dialogue") continue;
    if (job && job.status === "ready" && job.error === "No dialogue" && !isUnverifiedNoDialogue(job)) continue;
    pending.push(episode);
  }

  let totalSeconds = 0;
  for (const episode of pending) {
    if (episode.duration_seconds && episode.duration_seconds > 0) {
      totalSeconds += episode.duration_seconds;
      continue;
    }
    try {
      const status = await getVideoStatus(episode.bunny_video_id);
      totalSeconds += status.length > 0 ? Math.round(status.length) : 0;
    } catch {
      totalSeconds += 0;
    }
  }
  const totalMinutes = Math.round((totalSeconds / 60) * 10) / 10;
  // Direct MP4 is attempted first. Scribe currently rejects MP4, so isolation runs once
  // at about $0.10/min, then scribe v2 at $0.008/min plus 30% for keyterms.
  // Translation is billed separately.
  const estimatedUsd = Math.round(totalMinutes * (0.1 + 0.008 * 1.3) * 100) / 100;
  skipped.sort((a, b) => a.seriesTitle.localeCompare(b.seriesTitle) || a.episodeNumber - b.episodeNumber);
  return {
    episodeCount: pending.length,
    totalMinutes,
    estimatedUsd,
    schemaReady: true,
    skipped,
  };
}

export async function startBulkCaptionRun(): Promise<{
  id: string;
  episodeCount: number;
  skipped: SkippedCaptionEpisode[];
}> {
  const admin = createAdminClient();
  const estimate = await estimateBulkCaptionCost();
  const { data: episodes } = await admin
    .from("episodes")
    .select("id, bunny_video_id")
    .not("bunny_video_id", "is", null);

  const episodeIds: string[] = [];
  for (const episode of episodes ?? []) {
    if (!episode.bunny_video_id || String(episode.bunny_video_id).startsWith("demo-")) continue;
    const { data: job } = await admin
      .from("caption_jobs")
      .select("status, error, transcript, updated_at")
      .eq("episode_id", episode.id)
      .eq("video_version", episode.bunny_video_id)
      .maybeSingle();
    const stuck =
      job &&
      (job.status === "transcribing" || job.status === "translating" || job.status === "queued") &&
      Date.now() - new Date(job.updated_at).getTime() >= STUCK_MS;
    const include =
      !job ||
      job.status === "failed" ||
      stuck ||
      isUnverifiedNoDialogue(job);
    if (!include) continue;
    episodeIds.push(episode.id);
  }

  if (episodeIds.length) {
    await admin
      .from("caption_jobs")
      .update({
        status: "queued",
        attempts: 0,
        error: null,
        fal_request_id: null,
        transcript: null,
        updated_at: new Date().toISOString(),
      })
      .in("episode_id", episodeIds);
  }

  await admin
    .from("caption_bulk_runs")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .in("status", ["running", "paused"]);

  const { data, error } = await admin
    .from("caption_bulk_runs")
    .insert({ status: "running", episode_ids: episodeIds })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  await advanceBulkRun();
  return { id: data.id, episodeCount: estimate.episodeCount, skipped: estimate.skipped };
}

export async function cancelBulkCaptionRun(): Promise<void> {
  const admin = createAdminClient();
  await admin
    .from("caption_bulk_runs")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .in("status", ["running", "paused"]);
}

export async function getBulkCaptionRun(): Promise<{
  status: string | null;
  remaining: number;
  pauseReason?: string | null;
} | null> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("caption_bulk_runs")
    .select("status, episode_ids, pause_reason")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error && isMissingCaptionSchema(error)) return null;
  if (error) {
    const fallback = await admin
      .from("caption_bulk_runs")
      .select("status, episode_ids")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!fallback.data) return null;
    return { status: fallback.data.status, remaining: (fallback.data.episode_ids ?? []).length };
  }
  if (!data) return null;
  return {
    status: data.status,
    remaining: (data.episode_ids ?? []).length,
    pauseReason: (data as { pause_reason?: string | null }).pause_reason ?? null,
  };
}

async function advanceBulkRun(): Promise<void> {
  const admin = createAdminClient();
  const { data: run, error } = await admin
    .from("caption_bulk_runs")
    .select("*")
    .eq("status", "running")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !run) return;

  const pause = await maybePauseBulkRun(run.id, run.created_at as string);
  if (pause) return;

  const { count } = await admin
    .from("caption_jobs")
    .select("id", { count: "exact", head: true })
    .in("status", ["queued", "transcribing", "translating"]);

  const inFlight = count ?? 0;
  const slots = Math.max(0, 3 - inFlight);
  const remaining = Array.from((run.episode_ids ?? []) as string[]);
  const starting = remaining.splice(0, slots);

  for (const episodeId of starting) {
    await startCaptionJobForEpisode(episodeId, { retryFailed: true });
  }

  await admin
    .from("caption_bulk_runs")
    .update({
      episode_ids: remaining,
      status: remaining.length ? "running" : "completed",
      updated_at: new Date().toISOString(),
    })
    .eq("id", run.id);
}

async function maybePauseBulkRun(runId: string, createdAt: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("caption_jobs")
    .select("error, status, updated_at")
    .eq("status", "failed")
    .gte("updated_at", createdAt)
    .order("updated_at", { ascending: true })
    .limit(3);
  const errors = (data ?? []).map((row) => row.error as string | null);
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

export async function startOneCaptionTest(episodeId?: string | null): Promise<{ episodeId: string | null }> {
  if (!episodeId) return { episodeId: null };
  await startCaptionJobForEpisode(episodeId, { retryFailed: true });
  return { episodeId };
}

export { FAL_AUDIO_EXTRACT_MODEL };
