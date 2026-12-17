import { beforeEach, describe, expect, it, vi } from "vitest";

const falCalls: string[] = [];
const updates: Array<Record<string, unknown>> = [];

vi.mock("@/lib/captions/auto/media", () => ({
  stageCaptionMediaForFal: async () => {
    falCalls.push("stage");
    throw new Error("fal should not run");
  },
}));
vi.mock("@/lib/captions/auto/fal", () => ({
  FAL_SCRIBE_MODEL: "scribe",
  FAL_AUDIO_EXTRACT_MODEL: "isolation",
  submitScribeTranscription: async () => {
    falCalls.push("scribe");
    return { requestId: "x" };
  },
  submitAudioExtract: async () => {
    falCalls.push("isolation");
    return { requestId: "y" };
  },
  fetchFalQueueStatus: async () => "COMPLETED",
  fetchFalQueueResult: async () => ({}),
  looksLikeUnsupportedMedia: () => false,
  falErrorMessage: (error: unknown) => (error instanceof Error ? error.message : "fail"),
}));
vi.mock("@/lib/captions/auto/translate", () => ({
  translateCaptionCues: async () => ({ cues: {} }),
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
    synopsis: "",
    glossary: { terms: [], cast: [] },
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
        if (table === "caption_jobs") {
          return {
            data: {
              id: "job-1",
              episode_id: "ep-1",
              video_version: "video-v2",
              status: "ready",
              source_language: "eng",
              transcript: {
                text: "Hello there.",
                language_code: "eng",
                language_probability: 0.9,
                words: [{ text: "Hello", start: 0, end: 0.4, type: "word" }, { text: "there.", start: 0.5, end: 1.2, type: "word" }],
                source_cues: [{ id: "c1", start: 0, end: 1.2, text: "Hello there." }],
                scribe_completed: true,
              },
            },
            error: null,
          };
        }
        if (table === "episodes") {
          return { data: { id: "ep-1", series_id: "series-1", bunny_video_id: "video-v2" }, error: null };
        }
        return { data: null, error: null };
      };
      q.update = (payload: Record<string, unknown>) => {
        updates.push({ table, ...payload });
        return q;
      };
      q.then = (resolve: (value: unknown) => unknown) => {
        if (table === "episodes") {
          return Promise.resolve({ data: [{ id: "ep-1", bunny_video_id: "video-v2" }], error: null }).then(resolve);
        }
        if (table === "caption_tracks") {
          return Promise.resolve({
            data: [
              { id: "t-am", language: "am", is_source: false, manually_edited: true, status: "published" },
              { id: "t-es", language: "es", is_source: false, manually_edited: false, status: "published" },
            ],
            error: null,
          }).then(resolve);
        }
        return Promise.resolve({ data: [], error: null }).then(resolve);
      };
      return q;
    },
  }),
}));

describe("rebuilding translations", () => {
  beforeEach(() => {
    falCalls.length = 0;
    updates.length = 0;
  });

  it("reuses saved transcripts, skips manual tracks, and does not call fal", async () => {
    const { rebuildSeriesTranslations } = await import("@/lib/captions/auto/pipeline");
    const result = await rebuildSeriesTranslations({ seriesId: "series-1", language: "es" });
    expect(falCalls).toEqual([]);
    expect(result.updated).toBe(1);
    expect(updates.some((row) => row.table === "caption_tracks" && row.status === "pending")).toBe(true);
  });
});
