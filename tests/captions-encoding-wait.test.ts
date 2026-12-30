import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VIDEO_ENCODING_WAIT_REASON } from "@/lib/captions/auto/errors";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
let job: Row;
let submits = 0;

vi.mock("@/lib/captions/auto/ai-budget", async (original) => ({
  ...(await original<object>()),
  assertCaptionBudgetAvailable: async () => undefined,
}));
vi.mock("@/lib/captions/auto/fal", () => ({
  FAL_SCRIBE_MODEL: "scribe",
  FAL_AUDIO_EXTRACT_MODEL: "isolation",
  captionWebhookUrl: () => "https://example.com/hook",
  uploadStreamToFalStorage: async () => "https://fal.example/file.mp4",
  submitScribeTranscription: async () => {
    submits += 1;
    return { requestId: `req-${submits}` };
  },
  falErrorMessage: (error: unknown) => (error as Error).message,
}));
vi.mock("@/lib/captions/auto/context", () => ({
  loadSeriesCaptionContext: async () => ({ glossary: { terms: [] }, characterNames: [] }),
  glossaryKeyterms: () => [],
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const filters: Row = {};
      let patch: Row | null = null;
      const run = () => {
        if (table === "episodes") {
          return { id: "ep-1", series_id: "s-1", bunny_video_id: "vid-1", duration_seconds: 200 };
        }
        const hit = Object.entries(filters).every(([key, value]) => job[key] === value);
        if (!hit) return null;
        if (patch) job = { ...job, ...patch };
        return { ...job };
      };
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (key: string, value: unknown) => ((filters[key] = value), q),
        update: (payload: Row) => ((patch = payload), q),
        maybeSingle: async () => ({ data: run(), error: null }),
        then: (resolve: (value: unknown) => void) => resolve({ data: run(), error: null }),
      };
      return q;
    },
  }),
}));

const MB = 1024 * 1024;
let originalBytes = 140 * MB;
let encoded = false;

function stubBunny() {
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.includes("play_") && !encoded) return new Response("", { status: 404 });
    const bytes = url.endsWith("/original") ? originalBytes : 12 * MB;
    return new Response("ab", {
      status: 206,
      headers: { "content-type": "video/mp4", "content-range": `bytes 0-1/${bytes}` },
    });
  });
}

beforeEach(() => {
  vi.stubEnv("BUNNY_CDN_HOSTNAME", "cdn.example");
  vi.stubEnv("BUNNY_TOKEN_AUTH_KEY", "");
  submits = 0;
  encoded = false;
  originalBytes = 140 * MB;
  job = {
    id: "job-1",
    episode_id: "ep-1",
    video_version: "vid-1",
    status: "queued",
    transcript: null,
    attempts: 0,
    error: null,
    updated_at: new Date(Date.now() - 1000).toISOString(),
  };
  stubBunny();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("captions for a video Bunny is still encoding", () => {
  it("waits instead of failing when only a large original exists", async () => {
    const { startCaptionJobForEpisode } = await import("@/lib/captions/auto/pipeline");
    await startCaptionJobForEpisode("ep-1");
    expect(job.status).toBe("queued");
    expect(job.attempts).toBe(0);
    expect((job.transcript as Row).waiting_reason).toBe(VIDEO_ENCODING_WAIT_REASON);
    expect(submits).toBe(0);
  });

  it("starts once the small copy exists, and only once when two checks race", async () => {
    const { startCaptionJobForEpisode, resumeCaptionJobAfterEncoding } = await import(
      "@/lib/captions/auto/pipeline"
    );
    await startCaptionJobForEpisode("ep-1");
    expect(await resumeCaptionJobAfterEncoding("ep-1")).toBe(true);
    job.updated_at = new Date(Date.now() - 5000).toISOString();
    encoded = true;
    await Promise.all([
      resumeCaptionJobAfterEncoding("ep-1"),
      resumeCaptionJobAfterEncoding("ep-1"),
    ]);
    expect(submits).toBe(1);
    expect(job.status).toBe("transcribing");
  });

  it("still uses a small original straight away", async () => {
    originalBytes = 20 * MB;
    const { resolveCaptionMediaUrl } = await import("@/lib/captions/auto/media");
    expect(await resolveCaptionMediaUrl("vid-1")).toBe("https://cdn.example/vid-1/original");
  });

  it("does not hang when the response body never finishes cancelling", async () => {
    encoded = true;
    vi.stubGlobal("fetch", async () => {
      const body = new ReadableStream({ cancel: () => new Promise<void>(() => undefined) });
      return new Response(body, {
        status: 206,
        headers: { "content-type": "video/mp4", "content-range": `bytes 0-1/${12 * MB}` },
      });
    });
    const { resolveCaptionMediaUrl } = await import("@/lib/captions/auto/media");
    expect(await resolveCaptionMediaUrl("vid-1")).toContain("play_");
  });

  it("gives up with a clear message after two hours", async () => {
    job.transcript = {
      waiting_reason: VIDEO_ENCODING_WAIT_REASON,
      encoding_wait_started_at: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
    };
    const { resumeCaptionJobAfterEncoding } = await import("@/lib/captions/auto/pipeline");
    await resumeCaptionJobAfterEncoding("ep-1");
    expect(job.status).toBe("failed");
    expect(job.error).toBe("Bunny did not finish processing this video");
  });
});
