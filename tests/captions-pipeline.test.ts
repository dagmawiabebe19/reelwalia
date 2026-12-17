import { beforeEach, describe, expect, it, vi } from "vitest";

const updates: Array<Record<string, unknown>> = [];
let jobStatus = "transcribing";
let bunnyId = "video-v2";

vi.mock("@/lib/captions/auto/media", () => ({
  resolveCaptionMediaUrl: async () => "https://cdn.example/video-v2/original?token=1",
  stageCaptionMediaForFal: async () => "https://fal.media/staged.mp4",
}));
vi.mock("@/lib/captions/auto/fal", () => ({
  FAL_SCRIBE_MODEL: "fal-ai/elevenlabs/speech-to-text/scribe-v2",
  FAL_AUDIO_EXTRACT_MODEL: "fal-ai/elevenlabs/audio-isolation",
  submitScribeTranscription: async () => ({ requestId: "req-new" }),
  submitAudioExtract: async () => ({ requestId: "extract-1" }),
  fetchFalQueueStatus: async () => "COMPLETED",
  fetchFalQueueResult: async () => ({ audio: { url: "https://fal.media/a.mp3" } }),
  looksLikeUnsupportedMedia: () => false,
  falErrorMessage: (error: unknown) => (error instanceof Error ? error.message : "Caption submit failed"),
}));
vi.mock("@/lib/captions/auto/translate", () => ({
  translateCaptionCues: async () => {
    throw new Error("Model output was not JSON");
  },
  reviewCaptionTranslation: async () => ({ cues: {}, issues: [] }),
  reviewSourceTranscript: async () => [],
  formatTranslatedCues: (cues: unknown) => cues,
  assignCueAddress: async () => ({}),
  applyCueAddress: (cues: unknown) => cues,
}));
vi.mock("@/lib/captions/auto/cast", () => ({
  ensureSeriesCastNotes: async () => [],
  loadSeriesEpisodeTranscripts: async () => [],
}));
vi.mock("@/lib/captions/auto/context", () => ({
  loadSeriesCaptionContext: async () => ({
    synopsis: "A drama",
    glossary: { terms: [] },
    characterNames: [],
    burnedIn: false,
    orientation: "vertical",
  }),
  glossaryKeyterms: () => [],
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const state: { filters: Record<string, string> } = { filters: {} };
      const q: Record<string, unknown> = {};
      const chain = () => q;
      q.select = chain;
      q.eq = (col: string, value: string) => {
        state.filters[col] = value;
        return q;
      };
      q.in = chain;
      q.order = chain;
      q.limit = chain;
      q.maybeSingle = async () => {
        if (table === "caption_jobs") {
          return {
            data: {
              id: "job-1",
              episode_id: "ep-1",
              video_version: "video-v2",
              status: jobStatus,
              source_language: "eng",
              fal_request_id: "req-1",
              transcript: {
                text: "",
                language_code: "eng",
                language_probability: 0.99,
                words: [],
                isolation_attempted: true,
                used_audio_extract: true,
                scribe_completed: true,
              },
              attempts: 1,
              error: null,
            },
            error: null,
          };
        }
        if (table === "episodes") {
          return {
            data: { id: "ep-1", series_id: "series-1", bunny_video_id: bunnyId },
            error: null,
          };
        }
        return { data: null, error: null };
      };
      q.update = (payload: Record<string, unknown>) => {
        updates.push({ table, ...payload });
        return q;
      };
      q.upsert = async (payload: Record<string, unknown>) => {
        updates.push({ table, ...payload });
        return { error: null };
      };
      q.insert = chain;
      q.delete = chain;
      return q;
    },
  }),
}));

describe("caption pipeline guards", () => {
  beforeEach(() => {
    updates.length = 0;
    jobStatus = "transcribing";
    bunnyId = "video-v2";
  });

  it("marks a silent episode ready with No dialogue and publishes no tracks", async () => {
    const { advanceCaptionJob } = await import("@/lib/captions/auto/pipeline");
    await advanceCaptionJob("job-1");
    expect(updates.some((row) => row.error === "No dialogue" && row.status === "ready")).toBe(true);
    expect(updates.some((row) => row.table === "caption_tracks")).toBe(false);
  });

  it("does not advance captions onto a replaced video version", async () => {
    bunnyId = "video-v3";
    const { advanceCaptionJob } = await import("@/lib/captions/auto/pipeline");
    await advanceCaptionJob("job-1");
    expect(updates).toEqual([]);
  });
});
