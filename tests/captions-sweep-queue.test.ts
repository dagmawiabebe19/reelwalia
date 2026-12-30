import { beforeEach, describe, expect, it, vi } from "vitest";

const started: string[] = [];
const advanced: string[] = [];
const old = new Date(Date.now() - 60 * 60 * 1000).toISOString();
let jobs: Array<Record<string, unknown>> = [];
let claimWorks = true;
let clock = 0;

vi.mock("@/lib/captions/auto/fal", () => ({
  FAL_SCRIBE_MODEL: "scribe",
  FAL_AUDIO_EXTRACT_MODEL: "extract",
  fetchFalQueueStatus: async () => "IN_PROGRESS",
  fetchFalQueueResult: async () => ({}),
}));
vi.mock("@/lib/captions/auto/pipeline", () => ({
  MAX_TRACK_ATTEMPTS: 2,
  isWaitingForEncoding: () => false,
  resumeCaptionJobAfterEncoding: async () => false,
  handleFalCaptionResult: async () => "processed",
  advanceCaptionJob: async (id: string) => {
    advanced.push(id);
  },
  startCaptionJobForEpisode: async (id: string) => {
    started.push(id);
    clock += 100_000;
    if (id === "ep-bad") throw new Error("boom");
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "order", "limit", "update", "eq", "gte"]) q[m] = () => q;
      let statuses: string[] = [];
      q.in = (_: string, v: string[]) => ((statuses = v), q);
      q.maybeSingle = async () => ({ data: table === "caption_jobs" && claimWorks ? { id: "x" } : null, error: null });
      q.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: table === "caption_jobs" && statuses.length ? jobs : [], error: null }).then(resolve);
      return q;
    },
  }),
}));

const job = (id: string, status: string) => ({ id: `job-${id}`, episode_id: `ep-${id}`, video_version: "v", status, attempts: 0, transcript: null, error: null, updated_at: old });

describe("caption sweep queue", () => {
  beforeEach(() => {
    started.length = 0;
    advanced.length = 0;
    claimWorks = true;
    clock = 0;
    const real = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => real + clock);
  });

  it("carries on when one episode throws", async () => {
    jobs = [job("bad", "queued"), job("good", "queued")];
    const { sweepCaptionJobs } = await import("@/lib/captions/auto/sweeper");
    await sweepCaptionJobs();
    expect(started).toEqual(["ep-bad", "ep-good"]);
  });

  it("stops picking up jobs before the function is cut off", async () => {
    jobs = [job("1", "queued"), job("2", "queued"), job("3", "queued")];
    const { sweepCaptionJobs } = await import("@/lib/captions/auto/sweeper");
    await sweepCaptionJobs();
    expect(started).toEqual(["ep-1", "ep-2"]);
  });

  it("skips a translating job another run already claimed", async () => {
    jobs = [job("1", "translating")];
    const { sweepCaptionJobs } = await import("@/lib/captions/auto/sweeper");
    claimWorks = false;
    await sweepCaptionJobs();
    expect(advanced).toEqual([]);
    claimWorks = true;
    await sweepCaptionJobs();
    expect(advanced).toEqual(["job-1"]);
  });
});
