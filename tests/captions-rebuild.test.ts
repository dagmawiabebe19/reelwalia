import { beforeEach, describe, expect, it, vi } from "vitest";

const falCalls: string[] = [];
const updates: Array<Record<string, unknown>> = [];
let jobRow: Record<string, unknown> | null = null;

vi.mock("@/lib/captions/auto/media", () => ({
  stageCaptionMediaForFal: async () => {
    falCalls.push("stage");
    throw new Error("fal should not run");
  },
}));
vi.mock("@/lib/captions/auto/fal", () => ({
  FAL_SCRIBE_MODEL: "fal-ai/elevenlabs/speech-to-text/scribe-v2",
  FAL_AUDIO_EXTRACT_MODEL: "fal-ai/elevenlabs/audio-isolation",
  submitScribeTranscription: async () => {
    falCalls.push("scribe");
    return { requestId: "req-new" };
  },
  submitAudioExtract: async () => {
    falCalls.push("isolation");
    return { requestId: "extract-1" };
  },
  fetchFalQueueStatus: async () => "COMPLETED",
  fetchFalQueueResult: async () => ({ audio: { url: "https://fal.media/a.mp3" } }),
  looksLikeUnsupportedMedia: () => false,
  falErrorMessage: (error: unknown) => (error instanceof Error ? error.message : "Caption submit failed"),
}));
vi.mock("@/lib/captions/auto/translate", () => ({
  translateCaptionCues: async () => ({ cues: { c1: "Hola." } }),
  reviewCaptionTranslation: async () => ({ cues: { c1: "Hola." }, issues: [] }),
  reviewSourceTranscript: async () => [],
  formatTranslatedCues: (cues: Array<{ text: string }>) => cues,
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
    characters: [],
    burnedIn: false,
    orientation: "vertical",
  }),
  glossaryKeyterms: () => [],
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      const chain = () => q;
      q.select = chain;
      q.eq = chain;
      q.in = chain;
      q.order = chain;
      q.limit = chain;
      q.maybeSingle = async () => {
        if (table === "episodes") {
          return { data: { id: "ep-1", series_id: "series-1", bunny_video_id: "video-v2" }, error: null };
        }
        if (table === "caption_jobs") return { data: jobRow, error: null };
        return { data: null, error: null };
      };
      q.update = (payload: Record<string, unknown>) => {
        updates.push({ table, ...payload });
        if (table === "caption_jobs" && jobRow) jobRow = { ...jobRow, ...payload };
        return q;
      };
      q.upsert = async (payload: Record<string, unknown>) => {
        updates.push({ table, ...payload });
        return { error: null };
      };
      q.select = (...args: unknown[]) => {
        void args;
        return q;
      };
      return q;
    },
  }),
}));

describe("rebuilding captions from a saved transcript", () => {
  beforeEach(() => {
    falCalls.length = 0;
    updates.length = 0;
    jobRow = {
      id: "job-1",
      episode_id: "ep-1",
      video_version: "video-v2",
      status: "needs_review",
      source_language: "eng",
      fal_request_id: "old-req",
      transcript: {
        text: "Hello there.",
        language_code: "eng",
        language_probability: 0.99,
        words: [
          { text: "Hello", start: 0, end: 0.4, type: "word", speaker_id: "speaker_0" },
          { text: "there.", start: 0.5, end: 1.2, type: "word", speaker_id: "speaker_0" },
        ],
        scribe_completed: true,
        isolation_attempted: true,
      },
      attempts: 1,
      error: null,
    };
  });

  it("reuses the saved transcript and does not call fal", async () => {
    const { rebuildCaptionsFromSavedTranscript } = await import("@/lib/captions/auto/pipeline");
    await rebuildCaptionsFromSavedTranscript("ep-1");
    expect(falCalls).toEqual([]);
    expect(updates.some((row) => row.table === "caption_jobs" && row.status === "translating")).toBe(true);
    const rebuilt = updates.find((row) => row.table === "caption_tracks" && row.language === "en");
    expect(rebuilt?.cues).toEqual([
      expect.objectContaining({ text: "Hello there." }),
    ]);
  });
});
