import "server-only";

import {
  assertCaptionBudgetAvailable,
  isCaptionsAiEnabled,
  isCaptionsPausedError,
  withCaptionJobTranscriptLock,
} from "@/lib/captions/auto/ai-budget";
import { scheduleCaptionWork } from "@/lib/captions/auto/background";
import { trackCuesAreComplete } from "@/lib/captions/auto/batches";
import {
  computeCueAddressCacheKey,
  computeSourceReviewCacheKey,
  computeTranslationCacheKey,
} from "@/lib/captions/auto/cache";
import { ensureSeriesCastNotes, loadSeriesEpisodeTranscripts } from "@/lib/captions/auto/cast";
import { glossaryKeyterms, loadSeriesCaptionContext } from "@/lib/captions/auto/context";
import { buildSourceCues, hasDialogue, repairZeroLengthCues, wrapCueText } from "@/lib/captions/auto/cues";
import {
  VIDEO_ENCODING_WAIT_REASON,
  isPermanentCaptionError,
  isVideoStillEncodingError,
  sanitizeCaptionText,
  serializeFalCaptionError,
} from "@/lib/captions/auto/errors";
import {
  FAL_AUDIO_EXTRACT_MODEL,
  FAL_SCRIBE_MODEL,
  captionWebhookUrl,
  falErrorMessage,
  fetchFalQueueResult,
  fetchFalQueueStatus,
  looksLikeUnsupportedMedia,
  submitAudioExtract,
  submitScribeTranscription,
} from "@/lib/captions/auto/fal";
import { isLowConfidenceLanguage, mapFalLanguage } from "@/lib/captions/auto/language";
import { resolveCaptionMediaUrl, stageCaptionMediaForFal } from "@/lib/captions/auto/media";
import { correctCueNames, knownCaptionNames } from "@/lib/captions/auto/names";
import { FAL_ISOLATION_USD_PER_MIN, FAL_SCRIBE_USD_PER_MIN } from "@/lib/captions/auto/progress";
import {
  blockingCaptionIssues,
  formalityIssues,
  lowConfidenceAddressFlags,
  lowConfidenceIssues,
  negationIssues,
  parseTranslationPayload,
  suspectSourceCueIssues,
  validateCaptionTrack,
} from "@/lib/captions/auto/quality";
import { planTrackRetranslation } from "@/lib/captions/auto/repair";
import { isMissingCaptionSchema } from "@/lib/captions/auto/schema";
import { captionContextForEpisode } from "@/lib/captions/auto/spoiler";
import { enforceRoyalTitleRules, glossaryWithTitleSuggestions } from "@/lib/captions/auto/titles";
import {
  hasCompletedScribeTranscript,
  isIsolationPayload,
  isUnverifiedNoDialogue,
  parseScribeTranscript,
} from "@/lib/captions/auto/transcript";
import {
  applyCueAddress,
  assignCueAddress,
  formatTranslatedCues,
  isTranslationIncompleteError,
  reviewCaptionTranslation,
  reviewSourceTranscript,
  translateCaptionCues,
  type CueAddress,
} from "@/lib/captions/auto/translate";
import {
  AUTO_CAPTION_LANGUAGES,
  type AutoCaptionLanguage,
  type CaptionCharacter,
  type CaptionCue,
  type CaptionGlossary,
  type CaptionJobRow,
  type CaptionStep,
  type CaptionTrackRow,
  type CaptionTranscript,
  type CastNote,
} from "@/lib/captions/auto/types";
import { createAdminClient } from "@/lib/supabase/admin";

export const MAX_TRACK_ATTEMPTS = 2;
export const CAPTION_STUCK_MS = 10 * 60 * 1000;
const ENCODING_POLL_MS = 15_000;
/** How long one request keeps checking; admin polling and the sweeper carry on after that. */
const ENCODING_WATCH_MS = 4 * 60 * 1000;
const ENCODING_GIVE_UP_MS = 2 * 60 * 60 * 1000;

function safeNeq<T>(query: T, column: string, value: unknown): T {
  const candidate = query as unknown as { neq?: (col: string, val: unknown) => T };
  return typeof candidate.neq === "function" ? candidate.neq(column, value) : query;
}

async function claimTrackForProcessing(
  admin: ReturnType<typeof createAdminClient>,
  track: CaptionTrackRow
): Promise<boolean> {
  if (track.status === "processing" || track.status === "published") return false;
  if (track.attempts >= MAX_TRACK_ATTEMPTS) return false;
  let query: unknown = admin
    .from("caption_tracks")
    .update({
      status: "processing",
      attempts: track.attempts + 1,
      updated_at: nowIso(),
    })
    .eq("id", track.id)
    .in("status", ["pending", "failed"]);
  const withLt = query as { lt?: (col: string, val: number) => unknown };
  if (typeof withLt.lt === "function") {
    query = withLt.lt("attempts", MAX_TRACK_ATTEMPTS);
  }
  const withSelect = query as { select?: (cols: string) => Promise<{ data?: unknown }> };
  if (typeof withSelect.select === "function") {
    const res = await withSelect.select("id");
    if (Array.isArray(res?.data)) {
      return res.data.length > 0;
    }
  } else {
    await (query as Promise<unknown>);
  }
  return true;
}

async function patchJobTranscriptLocked(
  jobId: string,
  fallback: CaptionTranscript | null | undefined,
  mutator: (current: CaptionTranscript) => CaptionTranscript
): Promise<CaptionTranscript> {
  const admin = createAdminClient();
  return withCaptionJobTranscriptLock(jobId, async () => {
    const { data: row } = await admin
      .from("caption_jobs")
      .select("transcript")
      .eq("id", jobId)
      .maybeSingle();
    const base: CaptionTranscript = ((row as { transcript?: CaptionTranscript | null } | null)
      ?.transcript ??
      fallback ?? {
        text: "",
        language_code: "",
        language_probability: 0,
        words: [],
      }) as CaptionTranscript;
    const next = mutator(base);
    await admin
      .from("caption_jobs")
      .update({ transcript: next, updated_at: nowIso() })
      .eq("id", jobId);
    return next;
  });
}

function nowIso() {
  return new Date().toISOString();
}

function asJob(row: unknown): CaptionJobRow {
  return row as CaptionJobRow;
}

function asTrack(row: unknown): CaptionTrackRow {
  const track = row as CaptionTrackRow;
  return {
    ...track,
    cues: Array.isArray(track.cues) ? track.cues : [],
    issues: Array.isArray(track.issues) ? track.issues : [],
  };
}

function transitionTranscriptStep(
  prev: CaptionTranscript | null | undefined,
  nextStep: CaptionStep,
  extra?: Partial<CaptionTranscript>
): CaptionTranscript {
  const now = nowIso();
  const base: CaptionTranscript = prev ?? {
    text: "",
    language_code: "",
    language_probability: 0,
    words: [],
  };
  const durations: Partial<Record<CaptionStep, number>> = {
    ...(base.step_durations_ms ?? {}),
  };
  if (base.step && base.step !== nextStep && base.step_started_at) {
    const elapsed = Date.now() - Date.parse(base.step_started_at);
    if (Number.isFinite(elapsed) && elapsed > 0 && elapsed < 30 * 60 * 1000) {
      durations[base.step] = (durations[base.step] ?? 0) + elapsed;
    }
  }
  return {
    ...base,
    ...extra,
    step: nextStep,
    job_started_at: extra?.job_started_at ?? base.job_started_at ?? now,
    step_started_at: now,
    completed_at: nextStep === "published" ? now : extra?.completed_at ?? null,
    step_durations_ms: durations,
  };
}

function ensureSourceReviewWarningPrefix(issue: string): string {
  if (blockingCaptionIssues([issue]).length === 0) return issue;
  return `Source transcript note (published as transcribed): ${issue}`;
}

export async function captionSchemaReady(): Promise<boolean> {
  const admin = createAdminClient();
  const { error } = await admin.from("caption_jobs").select("id").limit(1);
  if (error && isMissingCaptionSchema(error)) return false;
  return !error;
}

function hasReusableSavedTranscript(job: CaptionJobRow): boolean {
  const transcript = job.transcript;
  if (!transcript) return false;
  if (!hasCompletedScribeTranscript(transcript)) return false;
  if (isUnverifiedNoDialogue(job)) return false;
  return hasDialogue(transcript.words, transcript.text);
}

export async function startCaptionJobForEpisode(
  episodeId: string,
  options?: { retryFailed?: boolean; bulkRunId?: string | null }
): Promise<void> {
  try {
    const admin = createAdminClient();
    const { data: episode, error } = await admin
      .from("episodes")
      .select("id, series_id, bunny_video_id, duration_seconds")
      .eq("id", episodeId)
      .maybeSingle();
    if (error || !episode?.bunny_video_id || episode.bunny_video_id.startsWith("demo-")) return;

    const videoVersion = episode.bunny_video_id;
    const durationSeconds = (episode as { duration_seconds?: number | null }).duration_seconds ?? null;

    const existing = await admin
      .from("caption_jobs")
      .select("*")
      .eq("episode_id", episodeId)
      .eq("video_version", videoVersion)
      .maybeSingle();
    if (existing.error && isMissingCaptionSchema(existing.error)) return;

    if (existing.data) {
      const job = asJob(existing.data);

      // Reuse saved Scribe transcript whenever it already exists for this video_version — never double-charge fal!
      if (hasReusableSavedTranscript(job)) {
        const { data: existingTracksRaw } = await admin
          .from("caption_tracks")
          .select("*")
          .eq("episode_id", episodeId)
          .eq("video_version", videoVersion);
        const existingTracks = (existingTracksRaw ?? []).map(asTrack);
        const allPublished =
          existingTracks.length >= AUTO_CAPTION_LANGUAGES.length &&
          existingTracks.every((t) => t.status === "published");
        if (allPublished && job.status === "ready") {
          return;
        }

        const stuck =
          (job.status === "transcribing" || job.status === "translating" || job.status === "queued") &&
          Date.now() - new Date(job.updated_at).getTime() >= CAPTION_STUCK_MS;
        const hasUnfinishedOrFailedTracks =
          existingTracks.length < AUTO_CAPTION_LANGUAGES.length ||
          existingTracks.some((t) => t.status !== "published");

        if (
          options?.retryFailed ||
          stuck ||
          job.status === "failed" ||
          job.status === "needs_review" ||
          hasUnfinishedOrFailedTracks
        ) {
          for (const track of existingTracks) {
            if (track.status === "published" || track.manually_edited) continue;
            if (options?.retryFailed) {
              // Issues are kept so the retry only redoes the lines they name.
              await admin
                .from("caption_tracks")
                .update({
                  status: "pending",
                  attempts: 0,
                  updated_at: nowIso(),
                })
                .eq("id", track.id);
            } else if (track.status === "processing" && stuck) {
              await admin
                .from("caption_tracks")
                .update({
                  status: track.attempts >= MAX_TRACK_ATTEMPTS ? "needs_review" : "failed",
                  updated_at: nowIso(),
                })
                .eq("id", track.id);
            }
          }

          const updatedTranscript = transitionTranscriptStep(job.transcript, "translating", {
            bulk_run_id: options?.bulkRunId ?? job.transcript?.bulk_run_id ?? null,
            job_started_at: nowIso(),
            waiting_reason: null,
          });
          await admin
            .from("caption_jobs")
            .update({
              status: "translating",
              attempts: options?.retryFailed ? 0 : job.attempts,
              error: null,
              transcript: updatedTranscript,
              updated_at: nowIso(),
            })
            .eq("id", job.id);

          const refreshedJob: CaptionJobRow = {
            ...job,
            status: "translating",
            attempts: options?.retryFailed ? 0 : job.attempts,
            error: null,
            transcript: updatedTranscript,
          };
          if (existingTracks.length < AUTO_CAPTION_LANGUAGES.length) {
            await beginTranslation(refreshedJob, episode.series_id);
          } else {
            await processPendingTracks(refreshedJob, episode.series_id);
          }
        }
        return;
      }

      if (job.status === "queued") {
        await submitJob(job, durationSeconds, options?.bulkRunId);
        return;
      }

      const stuck =
        (job.status === "transcribing" || job.status === "translating") &&
        Date.now() - new Date(job.updated_at).getTime() >= CAPTION_STUCK_MS;
      const retryable =
        job.status === "failed" ||
        isUnverifiedNoDialogue(job) ||
        (options?.retryFailed && (stuck || job.error === "No dialogue"));

      if (retryable) {
        if (job.status === "failed" && !options?.retryFailed && isPermanentCaptionError(job.error)) return;
        const queuedTranscript = transitionTranscriptStep(null, "queued", {
          job_started_at: nowIso(),
          bulk_run_id: options?.bulkRunId ?? null,
          fal_cost_usd: job.transcript?.fal_cost_usd ?? 0,
          ai_cost_usd: job.transcript?.ai_cost_usd ?? 0,
          ai_usage_events: job.transcript?.ai_usage_events ?? [],
          ai_cache: job.transcript?.ai_cache,
          waiting_reason: null,
        });
        const reset = await admin
          .from("caption_jobs")
          .update({
            status: "queued",
            attempts: 0,
            error: null,
            fal_request_id: null,
            transcript: queuedTranscript,
            updated_at: nowIso(),
          })
          .eq("id", job.id)
          .select("*")
          .maybeSingle();
        await submitJob(
          asJob(
            reset.data ?? {
              ...job,
              status: "queued",
              attempts: 0,
              error: null,
              fal_request_id: null,
              transcript: queuedTranscript,
            }
          ),
          durationSeconds,
          options?.bulkRunId
        );
      }
      return;
    }

    const inserted = await admin
      .from("caption_jobs")
      .insert({
        episode_id: episodeId,
        video_version: videoVersion,
        status: "queued",
        attempts: 0,
      })
      .select("*")
      .maybeSingle();
    if (inserted.error) {
      if (isMissingCaptionSchema(inserted.error)) return;
      if (inserted.error.code === "23505") return;
      throw new Error(inserted.error.message);
    }
    if (inserted.data) {
      await submitJob(asJob(inserted.data), durationSeconds, options?.bulkRunId);
    }
  } catch (error) {
    console.error("startCaptionJobForEpisode:", error);
  }
}

async function submitJob(
  job: CaptionJobRow,
  durationSeconds?: number | null,
  bulkRunId?: string | null
): Promise<void> {
  const admin = createAdminClient();
  const startedAt = nowIso();
  const prevCost = job.transcript?.fal_cost_usd ?? 0;

  try {
    await assertCaptionBudgetAvailable();

    const preparingTranscript = transitionTranscriptStep(job.transcript, "preparing_video", {
      job_started_at: startedAt,
      bulk_run_id: bulkRunId ?? job.transcript?.bulk_run_id ?? null,
      fal_cost_usd: prevCost,
      waiting_reason: null,
    });
    await admin
      .from("caption_jobs")
      .update({
        transcript: preparingTranscript,
        updated_at: nowIso(),
      })
      .eq("id", job.id);

    const mediaUrl = await stageCaptionMediaForFal(job.video_version);
    const { data: episode } = await admin
      .from("episodes")
      .select("series_id, duration_seconds")
      .eq("id", job.episode_id)
      .maybeSingle();
    const resolvedDuration =
      durationSeconds ?? (episode as { duration_seconds?: number | null } | null)?.duration_seconds ?? 110;
    const scribeCost =
      Math.round(Math.max(0.25, resolvedDuration / 60) * FAL_SCRIBE_USD_PER_MIN * 10000) / 10000;

    const context = await loadSeriesCaptionContext(episode?.series_id ?? "");
    const submitted = await submitScribeTranscription({
      audioUrl: mediaUrl,
      keyterms: glossaryKeyterms(context.glossary, context.characterNames),
    });

    const scribeEvent = {
      provider: "fal" as const,
      step: "scribe" as const,
      model: FAL_SCRIBE_MODEL,
      cost_usd: scribeCost,
      created_at: nowIso(),
    };
    const transcript = transitionTranscriptStep(preparingTranscript, "transcribing", {
      text: "",
      language_code: "",
      language_probability: 0,
      words: [],
      media_url: mediaUrl,
      used_audio_extract: false,
      isolation_attempted: false,
      scribe_completed: false,
      fal_cost_usd: Math.round((prevCost + scribeCost) * 10000) / 10000,
      ai_usage_events: [...(preparingTranscript.ai_usage_events ?? []), scribeEvent],
      encoding_wait_started_at: null,
      bulk_run_id: bulkRunId ?? preparingTranscript.bulk_run_id ?? null,
    });

    await admin
      .from("caption_jobs")
      .update({
        status: "transcribing",
        fal_request_id: submitted.requestId,
        transcript,
        attempts: job.attempts + 1,
        error: null,
        updated_at: nowIso(),
      })
      .eq("id", job.id);

    if (!captionWebhookUrl()) {
      scheduleCaptionWork(pollFalJobWithoutWebhook(job.id, submitted.requestId, FAL_SCRIBE_MODEL));
    }
  } catch (error) {
    if (isCaptionsPausedError(error)) {
      await patchJobTranscriptLocked(job.id, job.transcript, (cur) => ({
        ...cur,
        step: "queued",
        waiting_reason: error.message,
      }));
      return;
    }
    if (isVideoStillEncodingError(error)) {
      const waitingSince = job.transcript?.encoding_wait_started_at ?? startedAt;
      if (Date.now() - Date.parse(waitingSince) < ENCODING_GIVE_UP_MS) {
        await patchJobTranscriptLocked(job.id, job.transcript, (cur) => ({
          ...cur,
          step: "queued",
          waiting_reason: VIDEO_ENCODING_WAIT_REASON,
          encoding_wait_started_at: waitingSince,
        }));
        return;
      }
    }
    const message = isVideoStillEncodingError(error)
      ? "Bunny did not finish processing this video"
      : falErrorMessage(error);
    await admin
      .from("caption_jobs")
      .update({
        status: "failed",
        error: message,
        attempts: job.attempts + 1,
        updated_at: nowIso(),
      })
      .eq("id", job.id);
    notifyBulkRunAfterSettle();
  }
}

export function isWaitingForEncoding(
  job: Pick<CaptionJobRow, "status" | "transcript"> | null | undefined
): boolean {
  return job?.status === "queued" && job.transcript?.waiting_reason === VIDEO_ENCODING_WAIT_REASON;
}

/**
 * Starts a waiting job once Bunny has a file small enough to send. Several callers may race, so
 * the job is claimed on its updated_at first: only one of them can submit (and pay for) it.
 * Returns true while the job still needs waiting for.
 */
export async function resumeCaptionJobAfterEncoding(episodeId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data: episode } = await admin
    .from("episodes")
    .select("bunny_video_id, duration_seconds")
    .eq("id", episodeId)
    .maybeSingle();
  if (!episode?.bunny_video_id) return false;

  const { data } = await admin
    .from("caption_jobs")
    .select("*")
    .eq("episode_id", episodeId)
    .eq("video_version", episode.bunny_video_id)
    .maybeSingle();
  if (!data) return false;
  const job = asJob(data);
  if (!isWaitingForEncoding(job)) return false;

  const waitedMs = Date.now() - Date.parse(job.transcript?.encoding_wait_started_at ?? job.updated_at);
  if (waitedMs < ENCODING_GIVE_UP_MS) {
    try {
      await resolveCaptionMediaUrl(job.video_version);
    } catch {
      return true;
    }
  }

  const { data: claimed } = await admin
    .from("caption_jobs")
    .update({
      transcript: { ...job.transcript, waiting_reason: null },
      updated_at: nowIso(),
    })
    .eq("id", job.id)
    .eq("status", "queued")
    .eq("updated_at", job.updated_at)
    .select("*")
    .maybeSingle();
  if (!claimed) return false;

  await submitJob(asJob(claimed), episode.duration_seconds ?? null);
  return false;
}

/** Keeps checking in the background after an upload, so captions start without anyone waiting. */
export async function watchCaptionEncoding(episodeId: string): Promise<void> {
  const deadline = Date.now() + ENCODING_WATCH_MS;
  while (await resumeCaptionJobAfterEncoding(episodeId)) {
    if (Date.now() + ENCODING_POLL_MS > deadline) return;
    await new Promise((resolve) => setTimeout(resolve, ENCODING_POLL_MS));
  }
}

async function pollFalJobWithoutWebhook(
  jobId: string,
  requestId: string,
  model: string
): Promise<void> {
  for (let i = 0; i < 90; i++) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    try {
      const status = await fetchFalQueueStatus(model, requestId);
      if (status === "IN_PROGRESS" || status === "IN_QUEUE") continue;
      if (status === "COMPLETED") {
        const payload = await fetchFalQueueResult(model, requestId);
        const res = await handleFalCaptionResult({
          requestId,
          status: "OK",
          payload,
        });
        if (res !== "duplicate") {
          await advanceCaptionJob(jobId);
        }
        return;
      }
      let message = "fal transcription failed";
      try {
        await fetchFalQueueResult(model, requestId);
      } catch (err) {
        message = err instanceof Error ? err.message : message;
      }
      await handleFalCaptionResult({
        requestId,
        status: "ERROR",
        payload: null,
        error: message,
      });
      await advanceCaptionJob(jobId);
      return;
    } catch {
      // Transient local poll error; continue polling.
    }
  }
}

export async function handleFalCaptionResult(params: {
  requestId: string;
  status: string;
  payload: unknown;
  error?: string | null;
}): Promise<"processed" | "duplicate" | "ignored"> {
  const admin = createAdminClient();
  let found = await admin
    .from("caption_jobs")
    .select("*")
    .eq("fal_request_id", params.requestId)
    .maybeSingle();
  if (found.error && isMissingCaptionSchema(found.error)) return "ignored";
  if (!found.data) {
    found = await admin
      .from("caption_jobs")
      .select("*")
      .eq("transcript->>extract_request_id", params.requestId)
      .maybeSingle();
  }
  if (!found.data) return "ignored";

  const job = asJob(found.data);
  if (job.status === "translating" || job.status === "needs_review") {
    return "duplicate";
  }
  if (job.status === "ready" && hasCompletedScribeTranscript(job.transcript) && !isUnverifiedNoDialogue(job)) {
    return "duplicate";
  }

  const waitingOnExtract =
    Boolean(job.transcript?.isolation_attempted || job.transcript?.used_audio_extract) &&
    job.transcript?.extract_request_id === params.requestId &&
    (!job.fal_request_id || job.fal_request_id === params.requestId);

  if (params.requestId === job.transcript?.extract_request_id && job.fal_request_id !== params.requestId) {
    return "duplicate";
  }

  if (waitingOnExtract) {
    if (params.status !== "OK") {
      await admin
        .from("caption_jobs")
        .update({
          status: "failed",
          error: serializeFalCaptionError({ error: params.error, payload: params.payload }),
          updated_at: nowIso(),
        })
        .eq("id", job.id);
      notifyBulkRunAfterSettle();
      return "processed";
    }
    const directAudioUrl = (params.payload as { audio?: { url?: string } } | null)?.audio?.url;
    await finishAudioExtract(job, await seriesIdForJob(job), directAudioUrl);
    return "processed";
  }

  if (hasCompletedScribeTranscript(job.transcript) && (job.transcript?.words?.length || job.transcript?.text)) {
    return "duplicate";
  }

  if (params.status !== "OK") {
    const message = serializeFalCaptionError({ error: params.error, payload: params.payload });
    if (looksLikeUnsupportedMedia(message) && !job.transcript?.isolation_attempted) {
      await startAudioIsolation(job);
      return "processed";
    }
    await admin
      .from("caption_jobs")
      .update({ status: "failed", error: message, updated_at: nowIso() })
      .eq("id", job.id);
    notifyBulkRunAfterSettle();
    return "processed";
  }

  if (isIsolationPayload(params.payload)) {
    return "ignored";
  }

  const parsed = parseScribeTranscript(params.payload);
  if (!parsed.ok) {
    await admin
      .from("caption_jobs")
      .update({
        status: "failed",
        error: parsed.reason,
        updated_at: nowIso(),
      })
      .eq("id", job.id);
    notifyBulkRunAfterSettle();
    return "processed";
  }

  const transcript = transitionTranscriptStep(job.transcript, "translating", {
    text: parsed.transcript.text,
    language_code: parsed.transcript.language_code,
    language_probability: parsed.transcript.language_probability,
    words: parsed.transcript.words,
    media_url: job.transcript?.media_url ?? null,
    used_audio_extract: job.transcript?.used_audio_extract ?? false,
    isolation_attempted: job.transcript?.isolation_attempted ?? false,
    extract_request_id: job.transcript?.extract_request_id ?? null,
    scribe_completed: true,
  });

  await admin
    .from("caption_jobs")
    .update({
      transcript,
      source_language: transcript.language_code || null,
      updated_at: nowIso(),
    })
    .eq("id", job.id);

  return "processed";
}

export async function advanceCaptionJob(jobId: string): Promise<void> {
  const admin = createAdminClient();
  const { data, error } = await admin.from("caption_jobs").select("*").eq("id", jobId).maybeSingle();
  if (error || !data) return;
  const job = asJob(data);

  const { data: episode } = await admin
    .from("episodes")
    .select("id, series_id, bunny_video_id")
    .eq("id", job.episode_id)
    .maybeSingle();
  if (!episode || episode.bunny_video_id !== job.video_version) return;

  if (
    job.status === "transcribing" &&
    job.transcript?.extract_request_id &&
    (!job.fal_request_id || job.fal_request_id === job.transcript.extract_request_id)
  ) {
    await finishAudioExtract(job, episode.series_id);
    return;
  }

  if (job.status === "transcribing" && hasCompletedScribeTranscript(job.transcript)) {
    await beginTranslation(job, episode.series_id);
    return;
  }

  if (job.status === "translating") {
    await processPendingTracks(job, episode.series_id);
  }
}

async function finishAudioExtract(
  job: CaptionJobRow,
  seriesId: string,
  webhookAudioUrl?: string
): Promise<void> {
  const extractId = job.transcript?.extract_request_id;
  if (!extractId) return;
  if (job.fal_request_id && job.fal_request_id !== extractId) return;

  let audioUrl = webhookAudioUrl;
  if (!audioUrl) {
    const status = await fetchFalQueueStatus(FAL_AUDIO_EXTRACT_MODEL, extractId);
    if (status === "IN_PROGRESS" || status === "IN_QUEUE") return;
    if (status !== "COMPLETED") {
      try {
        await fetchFalQueueResult(FAL_AUDIO_EXTRACT_MODEL, extractId);
      } catch (error) {
        await markJobFailed(job.id, falErrorMessage(error));
        return;
      }
      await markJobFailed(job.id, "Audio extract failed");
      return;
    }
    const result = await fetchFalQueueResult<{ audio?: { url?: string } }>(
      FAL_AUDIO_EXTRACT_MODEL,
      extractId
    );
    audioUrl = result.audio?.url;
  }

  if (!audioUrl) {
    await markJobFailed(job.id, "Audio extract returned no file");
    return;
  }

  const admin = createAdminClient();
  const { data: episode } = await admin
    .from("episodes")
    .select("duration_seconds")
    .eq("id", job.episode_id)
    .maybeSingle();
  const resolvedDuration =
    (episode as { duration_seconds?: number | null } | null)?.duration_seconds ?? 110;
  const scribeCost =
    Math.round(Math.max(0.25, resolvedDuration / 60) * FAL_SCRIBE_USD_PER_MIN * 10000) / 10000;

  try {
    await assertCaptionBudgetAvailable();
  } catch (error) {
    if (isCaptionsPausedError(error)) {
      await patchJobTranscriptLocked(job.id, job.transcript, (cur) => ({
        ...cur,
        waiting_reason: error.message,
      }));
      return;
    }
    throw error;
  }

  const context = await loadSeriesCaptionContext(seriesId);
  const submitted = await submitScribeTranscription({
    audioUrl,
    keyterms: glossaryKeyterms(context.glossary, context.characterNames),
  });

  const scribeEvent = {
    provider: "fal" as const,
    step: "scribe" as const,
    model: FAL_SCRIBE_MODEL,
    cost_usd: scribeCost,
    created_at: nowIso(),
  };
  const nextTranscript = transitionTranscriptStep(job.transcript, "transcribing", {
    used_audio_extract: true,
    isolation_attempted: true,
    scribe_completed: false,
    fal_cost_usd: Math.round(((job.transcript?.fal_cost_usd ?? 0) + scribeCost) * 10000) / 10000,
    ai_usage_events: [...(job.transcript?.ai_usage_events ?? []), scribeEvent],
    waiting_reason: null,
  });

  await admin
    .from("caption_jobs")
    .update({
      fal_request_id: submitted.requestId,
      transcript: nextTranscript,
      updated_at: nowIso(),
    })
    .eq("id", job.id);

  if (!captionWebhookUrl()) {
    scheduleCaptionWork(pollFalJobWithoutWebhook(job.id, submitted.requestId, FAL_SCRIBE_MODEL));
  }
}

async function loadEpisodeSafeContext(params: {
  episodeId: string;
  seriesId: string;
  sourceCues: CaptionCue[];
}) {
  const admin = createAdminClient();
  const context = await loadSeriesCaptionContext(params.seriesId);
  const { data: episode } = await admin
    .from("episodes")
    .select("episode_number")
    .eq("id", params.episodeId)
    .maybeSingle();
  const episodeNumber = Number((episode as { episode_number?: number } | null)?.episode_number) || 1;

  let cast = context.glossary.cast ?? [];
  try {
    cast = cast.length ? cast : await ensureSeriesCastNotes(params.seriesId);
  } catch (error) {
    console.error("cast notes:", error);
  }
  let transcripts: Array<{ episodeNumber: number; text: string }> = [];
  try {
    transcripts = await loadSeriesEpisodeTranscripts(params.seriesId);
  } catch (error) {
    console.error("cast transcripts:", error);
  }

  const safe = captionContextForEpisode({
    episodeNumber,
    synopsis: context.synopsis,
    glossary: {
      ...glossaryWithTitleSuggestions(
        context.glossary,
        params.sourceCues.map((cue) => cue.text).join(" ")
      ),
      cast,
    },
    cast,
    characters: context.characters,
    transcripts,
  });

  return { rawContext: context, safe, cast: safe.cast };
}

async function beginTranslation(job: CaptionJobRow, seriesId: string): Promise<void> {
  const admin = createAdminClient();
  const transcript = job.transcript;
  if (!transcript) return;

  if (!hasCompletedScribeTranscript(transcript)) {
    await markJobFailed(job.id, "The caption service returned an empty transcript payload");
    return;
  }

  if (!hasDialogue(transcript.words, transcript.text)) {
    if (!transcript.isolation_attempted) {
      await startAudioIsolation(job);
      return;
    }
    const doneTranscript = transitionTranscriptStep(transcript, "published", {
      no_dialogue: true,
      source_cues: [],
      scribe_completed: true,
    });
    await admin
      .from("caption_jobs")
      .update({
        status: "ready",
        error: "No dialogue",
        transcript: doneTranscript,
        updated_at: nowIso(),
      })
      .eq("id", job.id);
    notifyBulkRunAfterSettle();
    return;
  }

  const builtCues = buildSourceCues(transcript.words);
  const sourceContext = await loadSeriesCaptionContext(seriesId);
  const mapped = mapFalLanguage(transcript.language_code);
  const sourceCues = correctCueNames({
    cues: builtCues,
    language: mapped ?? "en",
    fixMishearings: true,
    known: knownCaptionNames({
      glossary: sourceContext.glossary,
      cast: sourceContext.glossary.cast,
      characterNames: sourceContext.characterNames,
    }),
  }).cues;

  if (!sourceCues.length) {
    if (!transcript.isolation_attempted) {
      await startAudioIsolation(job);
      return;
    }
    const doneTranscript = transitionTranscriptStep(transcript, "published", {
      no_dialogue: true,
      source_cues: [],
      scribe_completed: true,
    });
    await admin
      .from("caption_jobs")
      .update({
        status: "ready",
        error: "No dialogue",
        transcript: doneTranscript,
        updated_at: nowIso(),
      })
      .eq("id", job.id);
    notifyBulkRunAfterSettle();
    return;
  }

  const lowConfidence = isLowConfidenceLanguage(transcript.language_probability);
  const { data: existingTracksRaw } = await admin
    .from("caption_tracks")
    .select("*")
    .eq("episode_id", job.episode_id)
    .eq("video_version", job.video_version);
  const existingByLang = new Map(
    (existingTracksRaw ?? []).map(asTrack).map((t) => [t.language, t])
  );

  for (const language of AUTO_CAPTION_LANGUAGES) {
    const isSource = mapped === language;
    const existingTrack = existingByLang.get(language);
    if (existingTrack && (existingTrack.manually_edited || existingTrack.status === "published")) {
      continue;
    }
    await admin.from("caption_tracks").upsert(
      {
        episode_id: job.episode_id,
        video_version: job.video_version,
        language,
        status: isSource ? "processing" : "pending",
        cues: isSource ? sourceCues : existingTrack?.cues ?? [],
        is_source: isSource,
        manually_edited: false,
        issues: [],
        attempts: 0,
        updated_at: nowIso(),
      },
      { onConflict: "episode_id,video_version,language" }
    );
  }

  // Source language track NEVER depends on a model to publish.
  let updatedAiCache = transcript.ai_cache ?? {};
  if (mapped && !existingByLang.get(mapped)?.manually_edited) {
    let reviewNotes: string[] = [];
    const sourceHash = computeSourceReviewCacheKey(sourceCues);
    const cachedSourceReview = updatedAiCache.source_review;

    if (cachedSourceReview && cachedSourceReview.hash === sourceHash) {
      reviewNotes = cachedSourceReview.issues;
    } else if (!isCaptionsAiEnabled()) {
      reviewNotes = [
        "Source transcript published as transcribed (CAPTIONS_AI_ENABLED=false; AI checks paused).",
      ];
    } else {
      try {
        const flagged = await reviewSourceTranscript({
          cues: sourceCues,
          transcriptText: transcript.text,
          jobId: job.id,
          episodeId: job.episode_id,
        });
        reviewNotes = flagged.map(ensureSourceReviewWarningPrefix);
        updatedAiCache = {
          ...updatedAiCache,
          source_review: {
            hash: sourceHash,
            issues: reviewNotes,
            updated_at: nowIso(),
          },
        };
      } catch (error) {
        const reason = sanitizeCaptionText(
          error instanceof Error ? error.message : "Source transcript review failed"
        );
        reviewNotes = [
          `Source transcript AI review failed (${reason}); published as transcribed.`,
        ];
      }
    }

    const structuralIssues = validateCaptionTrack({
      language: mapped,
      sourceLanguage: mapped,
      sourceCues,
      cues: sourceCues,
      glossary: { terms: [] },
    });
    const issues = [
      ...structuralIssues,
      ...lowConfidenceIssues(sourceCues, transcript.words),
      ...suspectSourceCueIssues(sourceCues),
      ...reviewNotes,
    ];
    const hasStructuralBlocker = blockingCaptionIssues(structuralIssues).length > 0;

    await admin
      .from("caption_tracks")
      .update({
        status: hasStructuralBlocker ? "needs_review" : "published",
        cues: sourceCues,
        issues,
        updated_at: nowIso(),
      })
      .eq("episode_id", job.episode_id)
      .eq("video_version", job.video_version)
      .eq("language", mapped);
  }

  // Re-read transcript so any usage events recorded during source review are preserved.
  const latestJobRow = await admin
    .from("caption_jobs")
    .select("transcript")
    .eq("id", job.id)
    .maybeSingle();
  const latestBase = ((latestJobRow.data as { transcript?: CaptionTranscript | null } | null)
    ?.transcript ?? transcript) as CaptionTranscript;
  const translatingTranscript = transitionTranscriptStep(latestBase, "translating", {
    ...transcript,
    ai_usage_events: latestBase.ai_usage_events ?? transcript.ai_usage_events,
    ai_cost_usd: latestBase.ai_cost_usd ?? transcript.ai_cost_usd,
    fal_cost_usd: latestBase.fal_cost_usd ?? transcript.fal_cost_usd,
    ai_cache: {
      ...(latestBase.ai_cache ?? {}),
      ...updatedAiCache,
    },
    source_cues: sourceCues,
  });

  await admin
    .from("caption_jobs")
    .update({
      status: "translating",
      source_language: transcript.language_code,
      transcript: translatingTranscript,
      error: lowConfidence ? "Low confidence language detection" : null,
      updated_at: nowIso(),
    })
    .eq("id", job.id);

  await processPendingTracks(
    {
      ...job,
      status: "translating",
      source_language: transcript.language_code,
      transcript: translatingTranscript,
    },
    seriesId
  );
}

async function ensureSourceTrackPublishedIfReady(
  job: CaptionJobRow,
  tracks: CaptionTrackRow[]
): Promise<boolean> {
  const sourceTrack = tracks.find((t) => t.is_source && !t.manually_edited);
  if (!sourceTrack || sourceTrack.status === "published") return false;

  const fallbackCues =
    sourceTrack.cues.length > 0
      ? sourceTrack.cues
      : job.transcript?.source_cues?.length
        ? job.transcript.source_cues
        : job.transcript?.words?.length
          ? buildSourceCues(job.transcript.words)
          : [];
  if (!fallbackCues.length) return false;

  const warningsOnly = sourceTrack.issues.map(ensureSourceReviewWarningPrefix);
  const admin = createAdminClient();
  await admin
    .from("caption_tracks")
    .update({
      status: "published",
      cues: fallbackCues,
      issues: warningsOnly,
      updated_at: nowIso(),
    })
    .eq("id", sourceTrack.id);
  return true;
}

async function processPendingTracks(job: CaptionJobRow, seriesId: string): Promise<void> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("caption_tracks")
    .select("*")
    .eq("episode_id", job.episode_id)
    .eq("video_version", job.video_version);
  let tracks = (data ?? []).map(asTrack);

  // Publish stuck/failed source track immediately without blocking on any model.
  if (await ensureSourceTrackPublishedIfReady(job, tracks)) {
    const refreshedSource = await admin
      .from("caption_tracks")
      .select("*")
      .eq("episode_id", job.episode_id)
      .eq("video_version", job.video_version);
    tracks = (refreshedSource.data ?? []).map(asTrack);
  }

  // Never select tracks already in "processing" — prevents concurrent polling stampedes!
  const pendingTargets = tracks.filter(
    (track) =>
      !track.is_source &&
      (track.status === "pending" || track.status === "failed") &&
      track.attempts < MAX_TRACK_ATTEMPTS &&
      !track.manually_edited
  );

  if (!pendingTargets.length) {
    await settleJob(job, tracks);
    return;
  }

  // Prepare shared context and cue speaker/listener map once for all 3 target languages!
  let sourceCues = repairZeroLengthCues(
    job.transcript?.source_cues?.length
      ? job.transcript.source_cues
      : job.transcript?.words?.length
        ? buildSourceCues(job.transcript.words)
        : []
  );

  let safeContextBundle: Awaited<ReturnType<typeof loadEpisodeSafeContext>>;
  try {
    safeContextBundle = await loadEpisodeSafeContext({
      episodeId: job.episode_id,
      seriesId,
      sourceCues,
    });
  } catch (error) {
    if (isCaptionsPausedError(error)) {
      await patchJobTranscriptLocked(job.id, job.transcript, (cur) => ({
        ...cur,
        waiting_reason: error.message,
      }));
      return;
    }
    throw error;
  }
  const { rawContext, safe, cast } = safeContextBundle;

  sourceCues = correctCueNames({
    cues: sourceCues,
    language: mapFalLanguage(job.source_language) ?? "en",
    known: knownCaptionNames({
      glossary: rawContext.glossary,
      cast: rawContext.glossary.cast,
      characterNames: rawContext.characterNames,
    }),
  }).cues;

  const addressHash = computeCueAddressCacheKey({
    sourceCues,
    synopsis: safe.synopsis,
    cast,
  });
  const cachedAddressEntry = job.transcript?.ai_cache?.cue_address;
  let address = (
    cachedAddressEntry && cachedAddressEntry.hash === addressHash
      ? cachedAddressEntry.address
      : job.transcript?.cue_address ?? {}
  ) as Record<string, CueAddress>;

  // Publish any target tracks that already hit the deterministic SHA-256 translation cache ($0.00, 0 API calls)!
  const uncachedTargets: CaptionTrackRow[] = [];
  for (const track of pendingTargets) {
    const cacheKey = computeTranslationCacheKey({
      target: track.language,
      sourceCues,
      glossary: safe.glossary,
      cast,
      address,
    });
    const cached = job.transcript?.ai_cache?.translations?.[track.language];
    if (cached && cached.hash === cacheKey && cached.cues.length > 0) {
      await admin
        .from("caption_tracks")
        .update({
          status: "published",
          cues: cached.cues,
          issues: cached.issues,
          updated_at: nowIso(),
        })
        .eq("id", track.id);
    } else {
      uncachedTargets.push(track);
    }
  }

  if (!uncachedTargets.length) {
    const refreshedAfterCache = await admin
      .from("caption_tracks")
      .select("*")
      .eq("episode_id", job.episode_id)
      .eq("video_version", job.video_version);
    await settleJob(job, (refreshedAfterCache.data ?? []).map(asTrack));
    return;
  }

  // If AI is disabled or daily budget is reached, wait cleanly without burning attempts or failing!
  if (!isCaptionsAiEnabled()) {
    await patchJobTranscriptLocked(job.id, job.transcript, (cur) => ({
      ...cur,
      waiting_reason: "Caption AI is disabled (CAPTIONS_AI_ENABLED=false) — jobs are waiting.",
    }));
    return;
  }

  try {
    await assertCaptionBudgetAvailable();
  } catch (error) {
    if (isCaptionsPausedError(error)) {
      await patchJobTranscriptLocked(job.id, job.transcript, (cur) => ({
        ...cur,
        waiting_reason: error.message,
      }));
      return;
    }
    throw error;
  }

  if (!Object.keys(address).length && sourceCues.length) {
    try {
      address = await assignCueAddress({
        cues: sourceCues,
        transcriptText: job.transcript?.text ?? "",
        synopsis: safe.synopsis,
        cast,
        jobId: job.id,
        episodeId: job.episode_id,
      });
      sourceCues = applyCueAddress(sourceCues, address);
      const updatedTranscript = await patchJobTranscriptLocked(job.id, job.transcript, (cur) => ({
        ...cur,
        source_cues: sourceCues,
        cue_address: address,
        waiting_reason: null,
        ai_cache: {
          ...(cur.ai_cache ?? {}),
          cue_address: {
            hash: addressHash,
            address,
            updated_at: nowIso(),
          },
        },
      }));
      job = { ...job, transcript: updatedTranscript };
    } catch (error) {
      if (isCaptionsPausedError(error)) {
        await patchJobTranscriptLocked(job.id, job.transcript, (cur) => ({
          ...cur,
          waiting_reason: error.message,
        }));
        return;
      }
      console.error("cue address:", error);
    }
  } else {
    sourceCues = applyCueAddress(sourceCues, address);
  }

  // Atomically claim each pending target track so concurrent requests can never duplicate work!
  const claimedTargets: CaptionTrackRow[] = [];
  for (const track of uncachedTargets) {
    if (await claimTrackForProcessing(admin, track)) {
      claimedTargets.push({ ...track, status: "processing", attempts: track.attempts + 1 });
    }
  }

  if (!claimedTargets.length) {
    return;
  }

  // Translate all claimed target languages (ES, AM, SW) concurrently!
  await Promise.allSettled(
    claimedTargets.map((track) =>
      translateTrack({
        job,
        track,
        sourceCues,
        safe,
        cast,
        address,
      })
    )
  );

  const checkingTranscript = await patchJobTranscriptLocked(job.id, job.transcript, (cur) =>
    transitionTranscriptStep(cur, "checking")
  );

  const refreshed = await admin
    .from("caption_tracks")
    .select("*")
    .eq("episode_id", job.episode_id)
    .eq("video_version", job.video_version);
  await settleJob({ ...job, transcript: checkingTranscript }, (refreshed.data ?? []).map(asTrack));
}

async function translateTrack(params: {
  job: CaptionJobRow;
  track: CaptionTrackRow;
  sourceCues: CaptionCue[];
  safe: {
    synopsis: string;
    glossary: CaptionGlossary;
    characters: CaptionCharacter[];
  };
  cast: CastNote[];
  address: Record<string, CueAddress>;
}): Promise<void> {
  const admin = createAdminClient();
  const { job, track, sourceCues, safe, cast, address } = params;
  const attempts = track.attempts;

  const cacheKey = computeTranslationCacheKey({
    target: track.language,
    sourceCues,
    glossary: safe.glossary,
    cast,
    address,
  });

  try {
    const cached = job.transcript?.ai_cache?.translations?.[track.language];
    if (cached && cached.hash === cacheKey && cached.cues.length > 0) {
      await admin
        .from("caption_tracks")
        .update({
          status: "published",
          cues: cached.cues,
          issues: cached.issues,
          updated_at: nowIso(),
        })
        .eq("id", track.id);
      return;
    }

    const plan = planTrackRetranslation(sourceCues, track);
    const raw = await translateCaptionCues({
      target: track.language,
      sourceLanguage: job.source_language || job.transcript?.language_code || "und",
      sourceCues,
      transcriptText: job.transcript?.text ?? "",
      synopsis: safe.synopsis,
      glossary: safe.glossary,
      characterNames: safe.characters.map((character) => character.name),
      characters: safe.characters,
      cast,
      address,
      previousErrors: plan.previousErrors,
      existing: plan.existing,
      jobId: job.id,
      episodeId: job.episode_id,
    });

    // Translate, review, and name/title fixes all run on the source cue IDs. The two-line
    // split runs once at the very end, so split IDs (c5.1, c5.2) always derive from the
    // final source IDs and the reviewer never sees or rekeys split parts.
    const parsed = parseTranslationPayload(raw, sourceCues);
    let cues = parsed.cues;
    let reviewIssues: string[] = [];
    // At most 1 correction/review pass (using cheaper check model). Skipped when every line
    // was reused from an earlier, already-reviewed attempt.
    if (plan.retranslate.length) {
      try {
        const reviewed = await reviewCaptionTranslation({
          target: track.language,
          sourceLanguage: job.source_language || job.transcript?.language_code || "en",
          sourceCues,
          translatedCues: cues,
          transcriptText: job.transcript?.text ?? "",
          characters: safe.characters,
          cast,
          address,
          jobId: job.id,
          episodeId: job.episode_id,
        });
        cues = cues.map((cue) => ({
          ...cue,
          text:
            typeof reviewed.cues[cue.id] === "string" && reviewed.cues[cue.id].trim()
              ? reviewed.cues[cue.id]
              : cue.text,
        }));
        reviewIssues = reviewed.issues;
      } catch (error) {
        if (isCaptionsPausedError(error)) throw error;
        const reason = sanitizeCaptionText(
          error instanceof Error ? error.message : "Translation review failed"
        );
        reviewIssues = [`c1: Review check note (${reason})`];
      }
    }

    cues = correctCueNames({
      cues,
      language: track.language,
      known: knownCaptionNames({
        glossary: safe.glossary,
        cast,
        characterNames: safe.characters.map((character) => character.name),
      }),
    }).cues;

    const royalAdjusted = enforceRoyalTitleRules({
      language: track.language,
      sourceCues,
      cues,
      cast,
      address,
    });
    cues = formatTranslatedCues(royalAdjusted.cues);

    if (!(await sourceCuesStillCurrent(job.id, sourceCues))) {
      await requeueTrackForChangedSource(admin, track.id, attempts);
      return;
    }

    const complete = trackCuesAreComplete(sourceCues, cues);
    const issues = Array.from(
      new Set([
        ...parsed.issues,
        ...reviewIssues,
        ...royalAdjusted.issues,
        ...negationIssues(track.language, sourceCues, cues),
        ...formalityIssues({ language: track.language, cues: applyCueAddress(cues, address), cast }),
        ...lowConfidenceAddressFlags(sourceCues),
        ...validateCaptionTrack({
          language: track.language,
          sourceLanguage: mapFalLanguage(job.source_language),
          sourceCues,
          cues,
          glossary: safe.glossary,
        }),
        ...(complete ? [] : ["Translation is missing one or more cues."]),
      ])
    );

    if (complete && !blockingCaptionIssues(issues).length) {
      const publishedCues = applyCueAddress(cues, address);
      await admin
        .from("caption_tracks")
        .update({
          status: "published",
          cues: publishedCues,
          issues,
          updated_at: nowIso(),
        })
        .eq("id", track.id);

      await patchJobTranscriptLocked(job.id, job.transcript, (cur) => ({
        ...cur,
        waiting_reason: null,
        ai_cache: {
          ...(cur.ai_cache ?? {}),
          translations: {
            ...(cur.ai_cache?.translations ?? {}),
            [track.language]: {
              hash: cacheKey,
              cues: publishedCues,
              issues,
              updated_at: nowIso(),
            },
          },
        },
      }));
      return;
    }

    const keepExisting = !complete && trackCuesAreComplete(sourceCues, track.cues);
    await safeNeq(
      admin
        .from("caption_tracks")
        .update({
          status: attempts >= MAX_TRACK_ATTEMPTS ? "needs_review" : "failed",
          cues: keepExisting ? track.cues : cues,
          issues,
          updated_at: nowIso(),
        })
        .eq("id", track.id),
      "status",
      "published"
    );
  } catch (error) {
    const partial = isTranslationIncompleteError(error)
      ? error.partial
      : ((error as { partial?: Record<string, string> } | null)?.partial ?? null);
    // Keep any lines that did translate so the next attempt only fills the gaps.
    const partialCues =
      partial && Object.keys(partial).length && !trackCuesAreComplete(sourceCues, track.cues)
        ? sourceCues
            .filter((cue) => partial[cue.id]?.trim())
            .map((cue) => ({ ...cue, text: partial[cue.id] }))
        : null;

    if (isCaptionsPausedError(error)) {
      // Revert track back to pending without burning an attempt or failing!
      await safeNeq(
        admin
          .from("caption_tracks")
          .update({
            status: "pending",
            attempts: Math.max(0, attempts - 1),
            ...(partialCues
              ? {
                  cues: partialCues,
                  issues: [
                    `Translation is missing cues: ${sourceCues
                      .filter((cue) => !partial?.[cue.id]?.trim())
                      .map((cue) => cue.id)
                      .join(", ")}`,
                  ],
                }
              : {}),
            updated_at: nowIso(),
          })
          .eq("id", track.id),
        "status",
        "published"
      );
      await patchJobTranscriptLocked(job.id, job.transcript, (cur) => ({
        ...cur,
        waiting_reason: error.message,
      }));
      return;
    }
    if (!(await sourceCuesStillCurrent(job.id, sourceCues))) {
      await requeueTrackForChangedSource(admin, track.id, attempts);
      return;
    }
    const message = sanitizeCaptionText(
      error instanceof Error ? error.message : "Translation failed"
    );
    await safeNeq(
      admin
        .from("caption_tracks")
        .update({
          status: attempts >= MAX_TRACK_ATTEMPTS ? "needs_review" : "failed",
          ...(partialCues ? { cues: partialCues } : {}),
          issues: [message],
          updated_at: nowIso(),
        })
        .eq("id", track.id),
      "status",
      "published"
    );
  }
}

function sourceCueKey(cues: CaptionCue[]): string {
  return cues.map((cue) => `${cue.id}@${cue.start.toFixed(2)}-${cue.end.toFixed(2)}`).join("|");
}

/**
 * True when the job's saved source cues still match the cues this translation was keyed to.
 * Source cue IDs are positional (c1…cN), so a concurrent pass that rebuilt the source would
 * otherwise attach every translated line to the wrong ID.
 */
async function sourceCuesStillCurrent(jobId: string, sourceCues: CaptionCue[]): Promise<boolean> {
  try {
    const admin = createAdminClient();
    const { data } = await admin.from("caption_jobs").select("transcript").eq("id", jobId).maybeSingle();
    const saved = (data as { transcript?: CaptionTranscript | null } | null)?.transcript?.source_cues;
    if (!Array.isArray(saved) || !saved.length) return true;
    return sourceCueKey(repairZeroLengthCues(saved)) === sourceCueKey(sourceCues);
  } catch {
    return true;
  }
}

async function requeueTrackForChangedSource(
  admin: ReturnType<typeof createAdminClient>,
  trackId: string,
  attempts: number
): Promise<void> {
  await safeNeq(
    admin
      .from("caption_tracks")
      .update({
        status: "pending",
        attempts: Math.max(0, attempts - 1),
        issues: [],
        updated_at: nowIso(),
      })
      .eq("id", trackId),
    "status",
    "published"
  );
}

function notifyBulkRunAfterSettle() {
  scheduleCaptionWork(
    import("@/lib/captions/auto/sweeper")
      .then((mod) => mod.advanceBulkRunIfActive())
      .catch(() => {})
  );
}

async function settleJob(job: CaptionJobRow, tracks: CaptionTrackRow[]): Promise<void> {
  const admin = createAdminClient();
  const unfinished = tracks.some(
    (track) =>
      !track.is_source &&
      !track.manually_edited &&
      (track.status === "pending" ||
        track.status === "processing" ||
        (track.status === "failed" && track.attempts < MAX_TRACK_ATTEMPTS))
  );
  if (unfinished) {
    await admin
      .from("caption_jobs")
      .update({ status: "translating", updated_at: nowIso() })
      .eq("id", job.id);
    return;
  }

  const hasFailedOrBlockingTrack = tracks.some(
    (track) => track.status === "needs_review" || track.status === "failed"
  );
  const finalStep: CaptionStep = hasFailedOrBlockingTrack ? "checking" : "published";
  const settledTranscript = job.transcript
    ? transitionTranscriptStep(job.transcript, finalStep)
    : null;

  await admin
    .from("caption_jobs")
    .update({
      status: hasFailedOrBlockingTrack ? "needs_review" : "ready",
      ...(settledTranscript ? { transcript: settledTranscript } : {}),
      updated_at: nowIso(),
    })
    .eq("id", job.id);

  notifyBulkRunAfterSettle();
}

async function markJobFailed(jobId: string, error: string): Promise<void> {
  const admin = createAdminClient();
  await admin
    .from("caption_jobs")
    .update({ status: "failed", error, updated_at: nowIso() })
    .eq("id", jobId);
  notifyBulkRunAfterSettle();
}

export async function retryCaptionLanguage(params: {
  episodeId: string;
  language?: AutoCaptionLanguage;
}): Promise<void> {
  const admin = createAdminClient();
  const { data: episode } = await admin
    .from("episodes")
    .select("bunny_video_id, series_id")
    .eq("id", params.episodeId)
    .maybeSingle();
  if (!episode?.bunny_video_id) return;

  const { data: jobRow } = await admin
    .from("caption_jobs")
    .select("*")
    .eq("episode_id", params.episodeId)
    .eq("video_version", episode.bunny_video_id)
    .maybeSingle();
  if (!jobRow) {
    await startCaptionJobForEpisode(params.episodeId, { retryFailed: true });
    return;
  }
  const job = asJob(jobRow);

  if (params.language) {
    const { data: trackRow } = await admin
      .from("caption_tracks")
      .select("*")
      .eq("episode_id", params.episodeId)
      .eq("video_version", episode.bunny_video_id)
      .eq("language", params.language)
      .maybeSingle();
    const track = trackRow ? asTrack(trackRow) : null;
    const sourceCues = (job.transcript?.source_cues ?? []) as CaptionCue[];

    // Source track never depends on a model to publish.
    if (track?.is_source && !track.manually_edited) {
      const cuesToPublish = track.cues.length ? track.cues : sourceCues;
      if (cuesToPublish.length) {
        await admin
          .from("caption_tracks")
          .update({
            status: "published",
            cues: cuesToPublish,
            issues: track.issues.map(ensureSourceReviewWarningPrefix),
            updated_at: nowIso(),
          })
          .eq("id", track.id);
        const { data: refreshed } = await admin
          .from("caption_tracks")
          .select("*")
          .eq("episode_id", params.episodeId)
          .eq("video_version", episode.bunny_video_id);
        await settleJob(job, (refreshed ?? []).map(asTrack));
        return;
      }
    }

    const savedComplete =
      track &&
      !track.manually_edited &&
      track.cues.length > 0 &&
      track.cues.every((cue) => cue.text.trim()) &&
      (!sourceCues.length || trackCuesAreComplete(sourceCues, track.cues));
    if (
      savedComplete &&
      track &&
      (track.status === "failed" || track.status === "needs_review") &&
      !blockingCaptionIssues(track.issues).length
    ) {
      await admin
        .from("caption_tracks")
        .update({
          status: "published",
          issues: track.issues,
          updated_at: nowIso(),
        })
        .eq("id", track.id);
      const { data: refreshed } = await admin
        .from("caption_tracks")
        .select("*")
        .eq("episode_id", params.episodeId)
        .eq("video_version", episode.bunny_video_id);
      await settleJob(job, (refreshed ?? []).map(asTrack));
      return;
    }

    // Issues are kept so the retry only redoes the lines they name.
    await admin
      .from("caption_tracks")
      .update({ status: "pending", attempts: 0, updated_at: nowIso() })
      .eq("episode_id", params.episodeId)
      .eq("video_version", episode.bunny_video_id)
      .eq("language", params.language)
      .eq("manually_edited", false);
    await admin
      .from("caption_jobs")
      .update({
        status: "translating",
        transcript: job.transcript ? transitionTranscriptStep(job.transcript, "translating") : null,
        updated_at: nowIso(),
      })
      .eq("id", job.id);
    await advanceCaptionJob(job.id);
    return;
  }

  // Full episode retry: if a valid Scribe transcript is already saved, startCaptionJobForEpisode reuses it!
  await startCaptionJobForEpisode(params.episodeId, { retryFailed: true });
}

async function startAudioIsolation(job: CaptionJobRow): Promise<void> {
  const admin = createAdminClient();
  if (job.transcript?.isolation_attempted) {
    await markJobFailed(job.id, "Audio isolation was already used for this video");
    return;
  }
  const { data: episode } = await admin
    .from("episodes")
    .select("duration_seconds")
    .eq("id", job.episode_id)
    .maybeSingle();
  const resolvedDuration =
    (episode as { duration_seconds?: number | null } | null)?.duration_seconds ?? 110;
  const extractCost =
    Math.round(Math.max(0.25, resolvedDuration / 60) * FAL_ISOLATION_USD_PER_MIN * 10000) / 10000;

  try {
    await assertCaptionBudgetAvailable();
  } catch (error) {
    if (isCaptionsPausedError(error)) {
      await patchJobTranscriptLocked(job.id, job.transcript, (cur) => ({
        ...cur,
        waiting_reason: error.message,
      }));
      return;
    }
    throw error;
  }

  const mediaUrl = job.transcript?.media_url || (await stageCaptionMediaForFal(job.video_version));
  const extracted = await submitAudioExtract(mediaUrl);

  const extractEvent = {
    provider: "fal" as const,
    step: "audio_isolation" as const,
    model: FAL_AUDIO_EXTRACT_MODEL,
    cost_usd: extractCost,
    created_at: nowIso(),
  };
  const cleaningTranscript = transitionTranscriptStep(job.transcript, "cleaning_audio", {
    text: "",
    language_code: "",
    language_probability: 0,
    words: [],
    extract_request_id: extracted.requestId,
    media_url: mediaUrl,
    used_audio_extract: true,
    isolation_attempted: true,
    scribe_completed: false,
    fal_cost_usd: Math.round(((job.transcript?.fal_cost_usd ?? 0) + extractCost) * 10000) / 10000,
    ai_usage_events: [...(job.transcript?.ai_usage_events ?? []), extractEvent],
    waiting_reason: null,
  });

  await admin
    .from("caption_jobs")
    .update({
      status: "transcribing",
      fal_request_id: extracted.requestId,
      transcript: cleaningTranscript,
      error: null,
      updated_at: nowIso(),
    })
    .eq("id", job.id);

  if (!captionWebhookUrl()) {
    scheduleCaptionWork(pollFalJobWithoutWebhook(job.id, extracted.requestId, FAL_AUDIO_EXTRACT_MODEL));
  }
}

async function seriesIdForJob(job: CaptionJobRow): Promise<string> {
  const admin = createAdminClient();
  const { data } = await admin.from("episodes").select("series_id").eq("id", job.episode_id).maybeSingle();
  return data?.series_id ?? "";
}

export async function rebuildCaptionsFromSavedTranscript(
  episodeId: string,
  overwriteManual = false
): Promise<void> {
  const admin = createAdminClient();
  const { data: episode } = await admin
    .from("episodes")
    .select("bunny_video_id, series_id")
    .eq("id", episodeId)
    .maybeSingle();
  if (!episode?.bunny_video_id) throw new Error("Episode video is missing");

  const { data: job } = await admin
    .from("caption_jobs")
    .select("*")
    .eq("episode_id", episodeId)
    .eq("video_version", episode.bunny_video_id)
    .maybeSingle();
  const transcript = (job?.transcript ?? null) as CaptionTranscript | null;
  if (!job || !transcript?.words?.length || !hasCompletedScribeTranscript(transcript)) {
    throw new Error("No saved transcript is available to rebuild captions");
  }

  const { data: tracks } = await admin
    .from("caption_tracks")
    .select("*")
    .eq("episode_id", episodeId)
    .eq("video_version", episode.bunny_video_id);
  const manual = (tracks ?? []).some((track) => track.manually_edited);
  if (manual && !overwriteManual) {
    throw new Error("Manual captions exist");
  }

  const sourceCues = buildSourceCues(transcript.words);
  if (!sourceCues.length) throw new Error("Saved transcript produced no captions");

  // Reset non-manual tracks so beginTranslation regenerates them cleanly.
  for (const track of (tracks ?? []).map(asTrack)) {
    if (track.manually_edited && !overwriteManual) continue;
    await admin
      .from("caption_tracks")
      .update({
        status: track.is_source ? "processing" : "pending",
        manually_edited: false,
        attempts: 0,
        issues: [],
        updated_at: nowIso(),
      })
      .eq("id", track.id);
  }

  await admin
    .from("caption_jobs")
    .update({
      status: "translating",
      transcript: transitionTranscriptStep(transcript, "translating", { source_cues: sourceCues }),
      error: null,
      updated_at: nowIso(),
    })
    .eq("id", job.id);

  await beginTranslation(
    {
      ...(job as CaptionJobRow),
      status: "transcribing",
      transcript: { ...transcript, source_cues: sourceCues, scribe_completed: true },
    },
    episode.series_id
  );
}

export async function rebuildSeriesTranslations(params: {
  seriesId: string;
  language?: AutoCaptionLanguage;
  overwriteManual?: boolean;
}): Promise<{ updated: number; skippedManual: number; missingTranscript: number }> {
  const admin = createAdminClient();
  const { data: episodes } = await admin
    .from("episodes")
    .select("id, bunny_video_id")
    .eq("series_id", params.seriesId);
  let updated = 0;
  let skippedManual = 0;
  let missingTranscript = 0;

  for (const episode of episodes ?? []) {
    if (!episode.bunny_video_id || String(episode.bunny_video_id).startsWith("demo-")) continue;
    const { data: job } = await admin
      .from("caption_jobs")
      .select("*")
      .eq("episode_id", episode.id)
      .eq("video_version", episode.bunny_video_id)
      .maybeSingle();
    const transcript = (job?.transcript ?? null) as CaptionTranscript | null;
    if (!job || !transcript?.words?.length || !hasCompletedScribeTranscript(transcript)) {
      missingTranscript += 1;
      continue;
    }

    const { data: tracks } = await admin
      .from("caption_tracks")
      .select("*")
      .eq("episode_id", episode.id)
      .eq("video_version", episode.bunny_video_id);
    const sourceCues =
      transcript.source_cues?.length ? transcript.source_cues : buildSourceCues(transcript.words);
    if (!sourceCues.length) {
      missingTranscript += 1;
      continue;
    }

    await admin
      .from("caption_jobs")
      .update({
        status: "translating",
        transcript: transitionTranscriptStep(transcript, "translating", {
          source_cues: sourceCues,
          cue_address: undefined,
        }),
        error: null,
        updated_at: nowIso(),
      })
      .eq("id", job.id);

    for (const track of (tracks ?? []).map(asTrack)) {
      if (track.is_source) continue;
      if (params.language && track.language !== params.language) continue;
      if (track.manually_edited && !params.overwriteManual) {
        skippedManual += 1;
        continue;
      }
      await admin
        .from("caption_tracks")
        .update({
          status: "pending",
          attempts: 0,
          issues: [],
          manually_edited: params.overwriteManual ? false : track.manually_edited,
          updated_at: nowIso(),
        })
        .eq("id", track.id);
      updated += 1;
    }

    await advanceCaptionJob(job.id);
  }

  return { updated, skippedManual, missingTranscript };
}

export async function regenerateCaptions(episodeId: string): Promise<void> {
  const admin = createAdminClient();
  const { data: episode } = await admin
    .from("episodes")
    .select("bunny_video_id")
    .eq("id", episodeId)
    .maybeSingle();
  if (!episode?.bunny_video_id) return;
  await admin
    .from("caption_tracks")
    .delete()
    .eq("episode_id", episodeId)
    .eq("video_version", episode.bunny_video_id);
  await admin
    .from("caption_jobs")
    .delete()
    .eq("episode_id", episodeId)
    .eq("video_version", episode.bunny_video_id);
  await startCaptionJobForEpisode(episodeId);
}

export async function unpublishCaptionTrack(episodeId: string, language: AutoCaptionLanguage): Promise<void> {
  const admin = createAdminClient();
  const { data: episode } = await admin
    .from("episodes")
    .select("bunny_video_id")
    .eq("id", episodeId)
    .maybeSingle();
  if (!episode?.bunny_video_id) return;
  await admin
    .from("caption_tracks")
    .update({ status: "needs_review", updated_at: nowIso() })
    .eq("episode_id", episodeId)
    .eq("video_version", episode.bunny_video_id)
    .eq("language", language);
}

export async function saveManualCues(params: {
  episodeId: string;
  language: AutoCaptionLanguage;
  cues: CaptionCue[];
}): Promise<void> {
  const admin = createAdminClient();
  const { data: episode } = await admin
    .from("episodes")
    .select("bunny_video_id, series_id")
    .eq("id", params.episodeId)
    .maybeSingle();
  if (!episode?.bunny_video_id) throw new Error("Episode video is missing");
  const context = await loadSeriesCaptionContext(episode.series_id);
  const sourceCues = params.cues.map((cue) => ({
    ...cue,
    text: wrapCueText(cue.text),
  }));
  const issues = validateCaptionTrack({
    language: params.language,
    sourceLanguage: params.language,
    sourceCues,
    cues: sourceCues,
    glossary: context.glossary,
  });
  if (blockingCaptionIssues(issues).length) throw new Error(blockingCaptionIssues(issues)[0]);

  const { data: existing } = await admin
    .from("caption_tracks")
    .select("is_source")
    .eq("episode_id", params.episodeId)
    .eq("video_version", episode.bunny_video_id)
    .eq("language", params.language)
    .maybeSingle();

  await admin.from("caption_tracks").upsert(
    {
      episode_id: params.episodeId,
      video_version: episode.bunny_video_id,
      language: params.language,
      status: "published",
      cues: sourceCues,
      is_source: Boolean(existing?.is_source),
      manually_edited: true,
      issues,
      updated_at: nowIso(),
    },
    { onConflict: "episode_id,video_version,language" }
  );
}

export async function updateTranslationsFromSource(params: {
  episodeId: string;
  overwriteManual: boolean;
}): Promise<void> {
  const admin = createAdminClient();
  const { data: episode } = await admin
    .from("episodes")
    .select("bunny_video_id, series_id")
    .eq("id", params.episodeId)
    .maybeSingle();
  if (!episode?.bunny_video_id) return;

  const { data: tracks } = await admin
    .from("caption_tracks")
    .select("*")
    .eq("episode_id", params.episodeId)
    .eq("video_version", episode.bunny_video_id);
  const source = (tracks ?? []).map(asTrack).find((track) => track.is_source);
  if (!source) throw new Error("Source captions are missing");

  const { data: job } = await admin
    .from("caption_jobs")
    .select("*")
    .eq("episode_id", params.episodeId)
    .eq("video_version", episode.bunny_video_id)
    .maybeSingle();
  if (job) {
    const transcript = (job.transcript ?? {}) as CaptionTranscript;
    await admin
      .from("caption_jobs")
      .update({
        status: "translating",
        transcript: transitionTranscriptStep(transcript, "translating", {
          source_cues: source.cues,
          text: source.cues.map((cue) => cue.text).join(" "),
        }),
        updated_at: nowIso(),
      })
      .eq("id", job.id);
  }

  for (const track of (tracks ?? []).map(asTrack)) {
    if (track.is_source) continue;
    if (track.manually_edited && !params.overwriteManual) continue;
    await admin
      .from("caption_tracks")
      .update({
        status: "pending",
        attempts: 0,
        manually_edited: params.overwriteManual ? false : track.manually_edited,
        issues: [],
        updated_at: nowIso(),
      })
      .eq("id", track.id);
  }

  if (job) await advanceCaptionJob(job.id);
}

export { FAL_SCRIBE_MODEL };
