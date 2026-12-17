import "server-only";

import { buildSourceCues, hasDialogue, wrapCueText } from "@/lib/captions/auto/cues";
import {
  blockingCaptionIssues,
  formalityIssues,
  lowConfidenceAddressFlags,
  lowConfidenceIssues,
  negationIssues,
  suspectSourceCueIssues,
} from "@/lib/captions/auto/quality";
import { ensureSeriesCastNotes, loadSeriesEpisodeTranscripts } from "@/lib/captions/auto/cast";
import { glossaryKeyterms, loadSeriesCaptionContext } from "@/lib/captions/auto/context";
import { captionContextForEpisode } from "@/lib/captions/auto/spoiler";
import {
  FAL_AUDIO_EXTRACT_MODEL,
  FAL_SCRIBE_MODEL,
  falErrorMessage,
  fetchFalQueueResult,
  fetchFalQueueStatus,
  looksLikeUnsupportedMedia,
  submitAudioExtract,
  submitScribeTranscription,
} from "@/lib/captions/auto/fal";
import { isLowConfidenceLanguage, mapFalLanguage } from "@/lib/captions/auto/language";
import {
  isPermanentCaptionError,
  serializeFalCaptionError,
} from "@/lib/captions/auto/errors";
import { stageCaptionMediaForFal } from "@/lib/captions/auto/media";
import {
  hasCompletedScribeTranscript,
  isIsolationPayload,
  isUnverifiedNoDialogue,
  parseScribeTranscript,
} from "@/lib/captions/auto/transcript";
import { trackCuesAreComplete } from "@/lib/captions/auto/batches";
import { correctCueNames, knownCaptionNames } from "@/lib/captions/auto/names";
import { parseTranslationPayload, validateCaptionTrack, warningCaptionIssues } from "@/lib/captions/auto/quality";
import { glossaryWithTitleSuggestions } from "@/lib/captions/auto/titles";
import { isMissingCaptionSchema } from "@/lib/captions/auto/schema";
import {
  applyCueAddress,
  assignCueAddress,
  formatTranslatedCues,
  reviewCaptionTranslation,
  reviewSourceTranscript,
  translateCaptionCues,
  type CueAddress,
} from "@/lib/captions/auto/translate";
import {
  AUTO_CAPTION_LANGUAGES,
  type AutoCaptionLanguage,
  type CaptionCue,
  type CaptionJobRow,
  type CaptionTrackRow,
  type CaptionTranscript,
} from "@/lib/captions/auto/types";
import { createAdminClient } from "@/lib/supabase/admin";

const MAX_TRACK_ATTEMPTS = 3;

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

export async function captionSchemaReady(): Promise<boolean> {
  const admin = createAdminClient();
  const { error } = await admin.from("caption_jobs").select("id").limit(1);
  if (error && isMissingCaptionSchema(error)) return false;
  return !error;
}

export async function startCaptionJobForEpisode(
  episodeId: string,
  options?: { retryFailed?: boolean }
): Promise<void> {
  try {
    const admin = createAdminClient();
    const { data: episode, error } = await admin
      .from("episodes")
      .select("id, series_id, bunny_video_id")
      .eq("id", episodeId)
      .maybeSingle();
    if (error || !episode?.bunny_video_id || episode.bunny_video_id.startsWith("demo-")) return;

    const videoVersion = episode.bunny_video_id;
    const existing = await admin
      .from("caption_jobs")
      .select("*")
      .eq("episode_id", episodeId)
      .eq("video_version", videoVersion)
      .maybeSingle();
    if (existing.error && isMissingCaptionSchema(existing.error)) return;
    if (existing.data) {
      const job = asJob(existing.data);
      if (job.status === "queued") {
        await submitJob(job);
        return;
      }
      const stuck =
        (job.status === "transcribing" || job.status === "translating") &&
        Date.now() - new Date(job.updated_at).getTime() >= 15 * 60 * 1000;
      const retryable =
        job.status === "failed" ||
        isUnverifiedNoDialogue(job) ||
        (options?.retryFailed && (stuck || job.error === "No dialogue"));
      if (retryable) {
        if (job.status === "failed" && !options?.retryFailed && isPermanentCaptionError(job.error)) return;
        const reset = await admin
          .from("caption_jobs")
          .update({
            status: "queued",
            attempts: 0,
            error: null,
            fal_request_id: null,
            transcript: null,
            updated_at: nowIso(),
          })
          .eq("id", job.id)
          .select("*")
          .maybeSingle();
        await submitJob(asJob(reset.data ?? { ...job, status: "queued", attempts: 0, error: null, fal_request_id: null }));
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
    if (inserted.data) await submitJob(asJob(inserted.data));
  } catch (error) {
    console.error("startCaptionJobForEpisode:", error);
  }
}

async function submitJob(job: CaptionJobRow): Promise<void> {
  const admin = createAdminClient();
  try {
    const mediaUrl = await stageCaptionMediaForFal(job.video_version);
    const { data: episode } = await admin
      .from("episodes")
      .select("series_id")
      .eq("id", job.episode_id)
      .maybeSingle();
    const context = await loadSeriesCaptionContext(episode?.series_id ?? "");
    const submitted = await submitScribeTranscription({
      audioUrl: mediaUrl,
      keyterms: glossaryKeyterms(context.glossary, context.characterNames),
    });
    const transcript: CaptionTranscript = {
      text: "",
      language_code: "",
      language_probability: 0,
      words: [],
      media_url: mediaUrl,
      used_audio_extract: false,
      isolation_attempted: false,
      scribe_completed: false,
    };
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
  } catch (error) {
    const message = falErrorMessage(error);
    await admin
      .from("caption_jobs")
      .update({
        status: "failed",
        error: message,
        attempts: job.attempts + 1,
        updated_at: nowIso(),
      })
      .eq("id", job.id);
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
      return "processed";
    }
    await finishAudioExtract(job, await seriesIdForJob(job));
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
    return "processed";
  }

  const transcript: CaptionTranscript = {
    text: parsed.transcript.text,
    language_code: parsed.transcript.language_code,
    language_probability: parsed.transcript.language_probability,
    words: parsed.transcript.words,
    media_url: job.transcript?.media_url ?? null,
    used_audio_extract: job.transcript?.used_audio_extract ?? false,
    isolation_attempted: job.transcript?.isolation_attempted ?? false,
    extract_request_id: job.transcript?.extract_request_id ?? null,
    scribe_completed: true,
  };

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
    await processNextTrack(job, episode.series_id);
  }
}

async function finishAudioExtract(job: CaptionJobRow, seriesId: string): Promise<void> {
  const extractId = job.transcript?.extract_request_id;
  if (!extractId) return;
  if (job.fal_request_id && job.fal_request_id !== extractId) return;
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
  const audioUrl = result.audio?.url;
  if (!audioUrl) {
    await markJobFailed(job.id, "Audio extract returned no file");
    return;
  }
  const context = await loadSeriesCaptionContext(seriesId);
  const submitted = await submitScribeTranscription({
    audioUrl,
    keyterms: glossaryKeyterms(context.glossary, context.characterNames),
  });
  const admin = createAdminClient();
  await admin
    .from("caption_jobs")
    .update({
      fal_request_id: submitted.requestId,
      transcript: {
        ...(job.transcript ?? {
          text: "",
          language_code: "",
          language_probability: 0,
          words: [],
        }),
        used_audio_extract: true,
        isolation_attempted: true,
        scribe_completed: false,
      },
      updated_at: nowIso(),
    })
    .eq("id", job.id);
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
    await admin
      .from("caption_jobs")
      .update({
        status: "ready",
        error: "No dialogue",
        transcript: { ...transcript, no_dialogue: true, source_cues: [], scribe_completed: true },
        updated_at: nowIso(),
      })
      .eq("id", job.id);
    return;
  }

  const builtCues = buildSourceCues(transcript.words);
  const sourceContext = await loadSeriesCaptionContext(seriesId);
  const sourceCues = correctCueNames({
    cues: builtCues,
    language: mapFalLanguage(transcript.language_code) ?? "en",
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
    await admin
      .from("caption_jobs")
      .update({
        status: "ready",
        error: "No dialogue",
        transcript: { ...transcript, no_dialogue: true, source_cues: [], scribe_completed: true },
        updated_at: nowIso(),
      })
      .eq("id", job.id);
    return;
  }

  const mapped = mapFalLanguage(transcript.language_code);
  const lowConfidence = isLowConfidenceLanguage(transcript.language_probability);
  const targets = mapped ? AUTO_CAPTION_LANGUAGES : AUTO_CAPTION_LANGUAGES;

  for (const language of targets) {
    const isSource = mapped === language;
    await admin.from("caption_tracks").upsert(
      {
        episode_id: job.episode_id,
        video_version: job.video_version,
        language,
        status: isSource ? "processing" : "pending",
        cues: isSource ? sourceCues : [],
        is_source: isSource,
        manually_edited: false,
        issues: [],
        attempts: 0,
        updated_at: nowIso(),
      },
      { onConflict: "episode_id,video_version,language" }
    );
  }

  if (mapped) {
    const context = await loadSeriesCaptionContext(seriesId);
    let suspect: string[] = [];
    try {
      suspect = await reviewSourceTranscript({
        cues: sourceCues,
        transcriptText: transcript.text,
      });
    } catch (error) {
      suspect = [error instanceof Error ? error.message : "Source transcript review failed"];
    }
    const issues = [
      ...validateCaptionTrack({
        language: mapped,
        sourceLanguage: mapped,
        sourceCues,
        cues: sourceCues,
        glossary: context.glossary,
      }),
      ...lowConfidenceIssues(sourceCues, transcript.words),
      ...suspectSourceCueIssues(sourceCues),
      ...suspect,
    ];
    await admin
      .from("caption_tracks")
      .update({
        status: blockingCaptionIssues(issues).length ? "needs_review" : "published",
        cues: sourceCues,
        issues,
        updated_at: nowIso(),
      })
      .eq("episode_id", job.episode_id)
      .eq("video_version", job.video_version)
      .eq("language", mapped);
  }

  await admin
    .from("caption_jobs")
    .update({
      status: "translating",
      source_language: transcript.language_code,
      transcript: { ...transcript, source_cues: sourceCues },
      error: lowConfidence ? "Low confidence language detection" : null,
      updated_at: nowIso(),
    })
    .eq("id", job.id);

  await processNextTrack({ ...job, status: "translating", transcript: { ...transcript, source_cues: sourceCues } }, seriesId);
}

async function processNextTrack(job: CaptionJobRow, seriesId: string): Promise<void> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("caption_tracks")
    .select("*")
    .eq("episode_id", job.episode_id)
    .eq("video_version", job.video_version);
  const tracks = (data ?? []).map(asTrack);
  const pending = tracks.find(
    (track) =>
      !track.is_source &&
      (track.status === "pending" || track.status === "failed" || track.status === "processing") &&
      track.attempts < MAX_TRACK_ATTEMPTS &&
      !track.manually_edited
  );

  if (!pending) {
    await settleJob(job, tracks);
    return;
  }

  await translateTrack(job, pending, seriesId);
  const refreshed = await admin
    .from("caption_tracks")
    .select("*")
    .eq("episode_id", job.episode_id)
    .eq("video_version", job.video_version);
  await settleJob(job, (refreshed.data ?? []).map(asTrack));
}

async function translateTrack(
  job: CaptionJobRow,
  track: CaptionTrackRow,
  seriesId: string
): Promise<void> {
  const admin = createAdminClient();
  let sourceCues = job.transcript?.source_cues ?? [];
  const context = await loadSeriesCaptionContext(seriesId);
  sourceCues = correctCueNames({
    cues: sourceCues,
    language: mapFalLanguage(job.source_language) ?? "en",
    known: knownCaptionNames({
      glossary: context.glossary,
      cast: context.glossary.cast,
      characterNames: context.characterNames,
    }),
  }).cues;
  const { data: episode } = await admin
    .from("episodes")
    .select("episode_number")
    .eq("id", job.episode_id)
    .maybeSingle();
  const episodeNumber = Number(episode?.episode_number) || 1;
  let cast = context.glossary.cast ?? [];
  try {
    cast = cast.length ? cast : await ensureSeriesCastNotes(seriesId);
  } catch (error) {
    console.error("cast notes:", error);
  }
  let transcripts: Array<{ episodeNumber: number; text: string }> = [];
  try {
    transcripts = await loadSeriesEpisodeTranscripts(seriesId);
  } catch (error) {
    console.error("cast transcripts:", error);
  }
  const safe = captionContextForEpisode({
    episodeNumber,
    synopsis: context.synopsis,
    glossary: {
      ...glossaryWithTitleSuggestions(
        context.glossary,
        sourceCues.map((cue) => cue.text).join(" ")
      ),
      cast,
    },
    cast,
    characters: context.characters,
    transcripts,
  });
  cast = safe.cast;
  let address = (job.transcript?.cue_address ?? {}) as Record<string, CueAddress>;
  if (!Object.keys(address).length && sourceCues.length) {
    try {
      address = await assignCueAddress({
        cues: sourceCues,
        transcriptText: job.transcript?.text ?? "",
        synopsis: safe.synopsis,
        cast,
      });
      sourceCues = applyCueAddress(sourceCues, address);
      await admin
        .from("caption_jobs")
        .update({
          transcript: { ...(job.transcript ?? {}), source_cues: sourceCues, cue_address: address },
          updated_at: nowIso(),
        })
        .eq("id", job.id);
    } catch (error) {
      console.error("cue address:", error);
    }
  } else {
    sourceCues = applyCueAddress(sourceCues, address);
  }
  await admin
    .from("caption_tracks")
    .update({ status: "processing", attempts: track.attempts + 1, updated_at: nowIso() })
    .eq("id", track.id);

  try {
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
      previousErrors: track.issues,
    });
    const parsed = parseTranslationPayload(raw, sourceCues);
    let cues = formatTranslatedCues(parsed.cues);
    let reviewIssues: string[] = [];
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
      });
      cues = formatTranslatedCues(
        cues.map((cue) => ({
          ...cue,
          text:
          typeof reviewed.cues[cue.id] === "string" && reviewed.cues[cue.id].trim()
            ? reviewed.cues[cue.id]
            : cue.text,
        }))
      );
      reviewIssues = reviewed.issues;
    } catch (error) {
      reviewIssues = [error instanceof Error ? error.message : "Translation review failed"];
    }
    const named = correctCueNames({
      cues,
      language: track.language,
      known: knownCaptionNames({
        glossary: safe.glossary,
        cast,
        characterNames: safe.characters.map((character) => character.name),
      }),
    });
    cues = named.cues;
    const complete = trackCuesAreComplete(sourceCues, cues);
    const issues = [
      ...parsed.issues,
      ...reviewIssues,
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
    ];

    if (complete && !blockingCaptionIssues(issues).length) {
      let publishedCues = cues;
      let publishedIssues = issues;
      const warnings = warningCaptionIssues(issues);
      if (warnings.length) {
        try {
          const correctedRaw = await translateCaptionCues({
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
            previousErrors: warnings,
          });
          const correctedParsed = parseTranslationPayload(correctedRaw, sourceCues);
          let correctedCues = formatTranslatedCues(correctedParsed.cues);
          let correctedReview: string[] = [];
          try {
            const reviewed = await reviewCaptionTranslation({
              target: track.language,
              sourceLanguage: job.source_language || job.transcript?.language_code || "en",
              sourceCues,
              translatedCues: correctedCues,
              transcriptText: job.transcript?.text ?? "",
              characters: safe.characters,
              cast,
              address,
            });
            correctedCues = formatTranslatedCues(
              correctedCues.map((cue) => ({
                ...cue,
                text:
                  typeof reviewed.cues[cue.id] === "string" && reviewed.cues[cue.id].trim()
                    ? reviewed.cues[cue.id]
                    : cue.text,
              }))
            );
            correctedReview = reviewed.issues;
          } catch (error) {
            correctedReview = [error instanceof Error ? error.message : "Translation review failed"];
          }
          correctedCues = correctCueNames({
            cues: correctedCues,
            language: track.language,
            known: knownCaptionNames({
              glossary: safe.glossary,
              cast,
              characterNames: safe.characters.map((character) => character.name),
            }),
          }).cues;
          const correctedComplete = trackCuesAreComplete(sourceCues, correctedCues);
          const correctedIssues = [
            ...correctedParsed.issues,
            ...correctedReview,
            ...negationIssues(track.language, sourceCues, correctedCues),
            ...formalityIssues({ language: track.language, cues: applyCueAddress(correctedCues, address), cast }),
            ...lowConfidenceAddressFlags(sourceCues),
            ...validateCaptionTrack({
              language: track.language,
              sourceLanguage: mapFalLanguage(job.source_language),
              sourceCues,
              cues: correctedCues,
              glossary: safe.glossary,
            }),
            ...(correctedComplete ? [] : ["Translation is missing one or more cues."]),
          ];
          if (correctedComplete && !blockingCaptionIssues(correctedIssues).length) {
            publishedCues = correctedCues;
            publishedIssues = correctedIssues;
          }
        } catch (error) {
          console.error("caption warning correction:", error);
        }
      }
      await admin
        .from("caption_tracks")
        .update({
          status: "published",
          cues: applyCueAddress(publishedCues, address),
          issues: publishedIssues,
          updated_at: nowIso(),
        })
        .eq("id", track.id);
      return;
    }

    const attempts = track.attempts + 1;
    const keepExisting = !complete && trackCuesAreComplete(sourceCues, track.cues);
    await admin
      .from("caption_tracks")
      .update({
        status: attempts >= MAX_TRACK_ATTEMPTS ? "needs_review" : "failed",
        cues: keepExisting ? track.cues : cues,
        issues,
        updated_at: nowIso(),
      })
      .eq("id", track.id);
  } catch (error) {
    const attempts = track.attempts + 1;
    const message = error instanceof Error ? error.message : "Translation failed";
    await admin
      .from("caption_tracks")
      .update({
        status: attempts >= MAX_TRACK_ATTEMPTS ? "needs_review" : "failed",
        issues: [message],
        updated_at: nowIso(),
      })
      .eq("id", track.id);
  }
}

async function settleJob(job: CaptionJobRow, tracks: CaptionTrackRow[]): Promise<void> {
  const admin = createAdminClient();
  const unfinished = tracks.some(
    (track) =>
      track.status === "pending" ||
      track.status === "processing" ||
      (track.status === "failed" && track.attempts < MAX_TRACK_ATTEMPTS)
  );
  if (unfinished) {
    await admin
      .from("caption_jobs")
      .update({ status: "translating", updated_at: nowIso() })
      .eq("id", job.id);
    return;
  }

  const review =
    tracks.some((track) => track.status === "needs_review" || track.status === "failed") ||
    Boolean(job.error?.includes("Low confidence"));
  await admin
    .from("caption_jobs")
    .update({
      status: review ? "needs_review" : "ready",
      updated_at: nowIso(),
    })
    .eq("id", job.id);
}

async function markJobFailed(jobId: string, error: string): Promise<void> {
  const admin = createAdminClient();
  await admin
    .from("caption_jobs")
    .update({ status: "failed", error, updated_at: nowIso() })
    .eq("id", jobId);
}

export async function retryCaptionLanguage(params: {
  episodeId: string;
  language?: AutoCaptionLanguage;
}): Promise<void> {
  const admin = createAdminClient();
  const { data: episode } = await admin
    .from("episodes")
    .select("bunny_video_id")
    .eq("id", params.episodeId)
    .maybeSingle();
  if (!episode?.bunny_video_id) return;

  const { data: job } = await admin
    .from("caption_jobs")
    .select("*")
    .eq("episode_id", params.episodeId)
    .eq("video_version", episode.bunny_video_id)
    .maybeSingle();
  if (!job) {
    await startCaptionJobForEpisode(params.episodeId);
    return;
  }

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
      await settleJob(asJob(job), (refreshed ?? []).map(asTrack));
      return;
    }

    await admin
      .from("caption_tracks")
      .update({ status: "pending", attempts: 0, issues: [], updated_at: nowIso() })
      .eq("episode_id", params.episodeId)
      .eq("video_version", episode.bunny_video_id)
      .eq("language", params.language)
      .eq("manually_edited", false);
    await admin
      .from("caption_jobs")
      .update({ status: "translating", updated_at: nowIso() })
      .eq("id", job.id);
    await advanceCaptionJob(job.id);
    return;
  }

  await admin
    .from("caption_jobs")
    .update({
      status: "queued",
      fal_request_id: null,
      error: null,
      attempts: 0,
      transcript: null,
      updated_at: nowIso(),
    })
    .eq("id", job.id);
  await startCaptionJobForEpisode(params.episodeId, { retryFailed: true });
}

async function startAudioIsolation(job: CaptionJobRow): Promise<void> {
  const admin = createAdminClient();
  if (job.transcript?.isolation_attempted) {
    await markJobFailed(job.id, "Audio isolation was already used for this video");
    return;
  }
  const mediaUrl = job.transcript?.media_url || (await stageCaptionMediaForFal(job.video_version));
  const extracted = await submitAudioExtract(mediaUrl);
  await admin
    .from("caption_jobs")
    .update({
      status: "transcribing",
      fal_request_id: extracted.requestId,
      transcript: {
        text: "",
        language_code: "",
        language_probability: 0,
        words: [],
        extract_request_id: extracted.requestId,
        media_url: mediaUrl,
        used_audio_extract: true,
        isolation_attempted: true,
        scribe_completed: false,
      },
      error: null,
      updated_at: nowIso(),
    })
    .eq("id", job.id);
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

  await admin
    .from("caption_jobs")
    .update({
      status: "translating",
      transcript: { ...transcript, source_cues: sourceCues },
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
        transcript: { ...transcript, source_cues: sourceCues, cue_address: undefined },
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
        transcript: { ...transcript, source_cues: source.cues, text: source.cues.map((cue) => cue.text).join(" ") },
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
