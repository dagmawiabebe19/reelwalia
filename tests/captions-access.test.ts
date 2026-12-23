import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getCaptions } from "@/app/api/episodes/[id]/captions/[language]/route";
import { GET as getAdminCaptions } from "@/app/api/admin/captions/route";
import { POST as falWebhook } from "@/app/api/fal/captions/webhook/route";

const EP_LOCKED = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5";
const EP_FREE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";

let currentUser: { id: string } | null = null;
const hasActiveAccess = vi.fn();
const requireAdminApi = vi.fn();
const verifyFalWebhookSignature = vi.fn();
const handleFalCaptionResult = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: currentUser } }) } }),
}));
vi.mock("@/lib/payments/access", () => ({
  hasActiveAccess: (id: string | null) => hasActiveAccess(id),
}));
vi.mock("@/lib/stripe/server", () => ({
  verifyCheckoutSession: async () => null,
}));
vi.mock("@/lib/admin", () => ({
  requireAdminApi: () => requireAdminApi(),
}));
vi.mock("@/lib/captions/auto/webhook-verify", () => ({
  verifyFalWebhookSignature: (...args: unknown[]) => verifyFalWebhookSignature(...args),
}));
vi.mock("@/lib/captions/auto/pipeline", () => ({
  handleFalCaptionResult: (...args: unknown[]) => handleFalCaptionResult(...args),
  advanceCaptionJob: async () => undefined,
}));
vi.mock("@/lib/captions/auto/sweeper", () => ({
  sweepCaptionJobs: async () => ({ checked: 0, recovered: 0, schemaReady: false }),
  estimateBulkCaptionCost: async () => ({
    episodeCount: 0,
    totalMinutes: 0,
    estimatedUsd: 0,
    schemaReady: false,
  }),
  getBulkCaptionRun: async () => null,
}));

const episodes: Record<string, { episode_number: number; bunny: string }> = {
  [EP_FREE]: { episode_number: 1, bunny: "video-free" },
  [EP_LOCKED]: { episode_number: 5, bunny: "video-locked" },
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      let id = "";
      const q: Record<string, unknown> = {};
      const chain = () => q;
      q.select = chain;
      q.eq = (col: string, value: string) => {
        if (col === "id" || col === "episode_id") id = value;
        return q;
      };
      q.order = chain;
      q.limit = chain;
      q.in = chain;
      q.maybeSingle = async () => {
        if (table === "episodes") {
          const ep = episodes[id];
          return {
            data: ep
              ? {
                  id,
                  episode_number: ep.episode_number,
                  video_url: "https://vz-test.b-cdn.net/x/playlist.m3u8",
                  duration_seconds: 90,
                  bunny_video_id: ep.bunny,
                  series_id: "series",
                  series: { status: "published" },
                }
              : null,
            error: null,
          };
        }
        if (table === "caption_jobs") {
          return { data: { id: "job-1", status: "transcribing" }, error: null };
        }
        if (table === "caption_tracks") {
          return {
            data: {
              cues: [{ id: "c1", start: 0, end: 1.2, text: "Secret line" }],
              status: "published",
              video_version: episodes[id]?.bunny ?? "video-free",
            },
            error: null,
          };
        }
        return { data: null, error: { message: 'relation "caption_jobs" does not exist', code: "42P01" } };
      };
      q.then = undefined;
      return q;
    },
  }),
}));

describe("caption access and webhook guards", () => {
  beforeEach(() => {
    currentUser = null;
    hasActiveAccess.mockReset().mockResolvedValue(false);
    requireAdminApi.mockReset();
    verifyFalWebhookSignature.mockReset();
    handleFalCaptionResult.mockReset().mockResolvedValue("processed");
  });
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("does not leak locked episode dialogue", async () => {
    const res = await getCaptions(new Request(`https://example.test/api/episodes/${EP_LOCKED}/captions/en`), {
      params: Promise.resolve({ id: EP_LOCKED, language: "en" }),
    });
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain("Secret line");
  });

  it("serves published captions for a free episode with private caching", async () => {
    const res = await getCaptions(new Request(`https://example.test/api/episodes/${EP_FREE}/captions/en`), {
      params: Promise.resolve({ id: EP_FREE, language: "en" }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("private");
    expect(await res.text()).toContain("Secret line");
  });

  it("rejects non-admin caption admin access", async () => {
    requireAdminApi.mockResolvedValue({ error: "Not authorized", status: 403, user: null });
    const res = await getAdminCaptions(new Request("https://example.test/api/admin/captions"));
    expect(res.status).toBe(403);
  });

  it("rejects a forged fal webhook", async () => {
    verifyFalWebhookSignature.mockResolvedValue(false);
    const res = await falWebhook(
      new Request("https://example.test/api/fal/captions/webhook", {
        method: "POST",
        body: JSON.stringify({ request_id: "req-1", status: "OK" }),
      })
    );
    expect(res.status).toBe(401);
    expect(handleFalCaptionResult).not.toHaveBeenCalled();
  });

  it("accepts a verified webhook and ignores a duplicate delivery", async () => {
    verifyFalWebhookSignature.mockResolvedValue(true);
    handleFalCaptionResult.mockResolvedValueOnce("processed").mockResolvedValueOnce("duplicate");
    const request = () =>
      falWebhook(
        new Request("https://example.test/api/fal/captions/webhook", {
          method: "POST",
          headers: {
            "x-fal-webhook-request-id": "req-1",
            "x-fal-webhook-user-id": "user-1",
            "x-fal-webhook-timestamp": "1",
            "x-fal-webhook-signature": "ab",
          },
          body: JSON.stringify({ request_id: "req-1", status: "OK", payload: { text: "Hi" } }),
        })
      );
    expect((await request()).status).toBe(200);
    expect((await request()).status).toBe(200);
    expect(handleFalCaptionResult).toHaveBeenCalledTimes(2);
  });
});
