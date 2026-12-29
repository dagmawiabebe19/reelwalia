import { beforeEach, describe, expect, it, vi } from "vitest";

const updates: Array<Record<string, unknown>> = [];
let jobUpdatedAt = new Date(Date.now() - 16 * 60 * 1000).toISOString();

vi.mock("@/lib/captions/auto/fal", () => ({
  FAL_SCRIBE_MODEL: "fal-ai/elevenlabs/speech-to-text/scribe-v2",
  FAL_AUDIO_EXTRACT_MODEL: "fal-ai/elevenlabs/audio-isolation",
  fetchFalQueueStatus: async () => "ERROR",
  fetchFalQueueResult: async () => {
    throw new Error("Bunny did not allow the file to be downloaded");
  },
}));
vi.mock("@/lib/captions/auto/pipeline", () => ({
  isWaitingForEncoding: () => false,
  resumeCaptionJobAfterEncoding: async () => false,
  advanceCaptionJob: async () => undefined,
  handleFalCaptionResult: async () => "processed",
  startCaptionJobForEpisode: async () => undefined,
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
      q.limit = () => q;
      q.maybeSingle = async () => ({ data: null, error: null });
      q.then = (resolve: (value: unknown) => unknown) => {
        if (table !== "caption_jobs") return Promise.resolve({ data: [], error: null }).then(resolve);
        return Promise.resolve({
          data: [
            {
              id: "job-stuck",
              episode_id: "ep-1",
              video_version: "video-v2",
              status: "transcribing",
              fal_request_id: "req-stuck",
              transcript: null,
              attempts: 3,
              error: null,
              updated_at: jobUpdatedAt,
            },
          ],
          error: null,
        }).then(resolve);
      };
      q.update = (payload: Record<string, unknown>) => {
        updates.push({ table, ...payload });
        return q;
      };
      return q;
    },
  }),
}));

describe("stuck caption recovery", () => {
  beforeEach(() => {
    updates.length = 0;
    jobUpdatedAt = new Date(Date.now() - 16 * 60 * 1000).toISOString();
  });

  it("marks a 15-minute stalled job failed when attempts are used up", async () => {
    const { sweepCaptionJobs } = await import("@/lib/captions/auto/sweeper");
    await sweepCaptionJobs();
    expect(updates.some((row) => row.status === "failed")).toBe(true);
  });
});
