import { beforeEach, describe, expect, it, vi } from "vitest";

const updates: Array<Record<string, unknown>> = [];
const extracts: string[] = [];
const scribes: string[] = [];
let jobRow: Record<string, unknown> | null = null;

vi.mock("@/lib/captions/auto/media", () => ({
  stageCaptionMediaForFal: async () => "https://fal.media/staged.mp4",
}));
vi.mock("@/lib/captions/auto/fal", () => ({
  FAL_SCRIBE_MODEL: "fal-ai/elevenlabs/speech-to-text/scribe-v2",
  FAL_AUDIO_EXTRACT_MODEL: "fal-ai/elevenlabs/audio-isolation",
  submitScribeTranscription: async (params: { audioUrl: string }) => {
    scribes.push(params.audioUrl);
    return { requestId: "req-new" };
  },
  submitAudioExtract: async (url: string) => {
    extracts.push(url);
    return { requestId: "extract-retry" };
  },
  fetchFalQueueStatus: async () => "COMPLETED",
  fetchFalQueueResult: async () => ({ audio: { url: "https://fal.media/a.mp3" } }),
  looksLikeUnsupportedMedia: () => false,
  falErrorMessage: (error: unknown) => (error instanceof Error ? error.message : "Caption submit failed"),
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
      q.insert = chain;
      q.delete = chain;
      return q;
    },
  }),
}));

describe("retrying failed caption jobs", () => {
  beforeEach(() => {
    updates.length = 0;
    extracts.length = 0;
    scribes.length = 0;
    jobRow = {
      id: "job-1",
      episode_id: "ep-1",
      video_version: "video-v2",
      status: "failed",
      fal_request_id: "old-req",
      transcript: null,
      attempts: 3,
      error: JSON.stringify({
        summary: "Unexpected status code: 422",
        detail: [{ loc: ["body", "audio_url"], msg: "Failed to download the file.", type: "file_download_error" }],
      }),
    };
  });

  it("resets attempts and clears the old error before submitting again", async () => {
    const { startCaptionJobForEpisode } = await import("@/lib/captions/auto/pipeline");
    await startCaptionJobForEpisode("ep-1", { retryFailed: true });
    expect(updates.some((row) => row.attempts === 0 && row.error === null && row.status === "queued")).toBe(true);
    expect(scribes).toEqual(["https://fal.media/staged.mp4"]);
    expect(updates.some((row) => row.status === "transcribing" && row.fal_request_id === "req-new")).toBe(true);
  });

  it("does not auto-retry a permanent failure", async () => {
    const { startCaptionJobForEpisode } = await import("@/lib/captions/auto/pipeline");
    await startCaptionJobForEpisode("ep-1");
    expect(extracts).toEqual([]);
    expect(scribes).toEqual([]);
    expect(updates).toEqual([]);
  });
});
