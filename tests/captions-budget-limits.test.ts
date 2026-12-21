import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CaptionJobRow,
  CaptionTrackRow,
  SeriesCastMeta,
} from "@/lib/captions/auto/types";

interface FakeAnthropicCall {
  model: string;
  max_tokens: number;
  system: unknown;
  messages: Array<{ role: string; content: string }>;
  tools?: unknown[];
}

const anthropicCalls: FakeAnthropicCall[] = [];
const falCalls: string[] = [];

let mockJob: CaptionJobRow | null = null;
let extraJobs: CaptionJobRow[] = [];
let mockTracks: CaptionTrackRow[] = [];
let mockBulkRuns: Array<Record<string, unknown>> = [];
let mockSeriesGlossary: Record<string, unknown> = { terms: [] };
let mockSeriesEpisodes: Array<{
  id: string;
  series_id: string;
  episode_number: number;
  bunny_video_id: string;
  duration_seconds: number;
}> = [];
let failTranslationTarget: string | null = null;
let emitReviewWarning = false;

vi.mock("@/lib/captions/auto/media", () => ({
  stageCaptionMediaForFal: async () => {
    falCalls.push("stage");
    return "https://fal.media/staged.mp4";
  },
}));

vi.mock("@/lib/captions/auto/fal", async () => {
  const actual = await vi.importActual<typeof import("@/lib/captions/auto/fal")>(
    "@/lib/captions/auto/fal"
  );
  return {
    ...actual,
    submitScribeTranscription: async () => {
      falCalls.push("scribe");
      return { requestId: "req-scribe" };
    },
    submitAudioExtract: async () => {
      falCalls.push("isolation");
      return { requestId: "req-iso" };
    },
    fetchFalQueueStatus: async () => "COMPLETED",
    fetchFalQueueResult: async () => ({}),
  };
});

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      let inFilter: { col: string; vals: unknown[] } | null = null;
      let pendingUpdate: Record<string, unknown> | null = null;
      const q: Record<string, unknown> = {};
      const chain = () => q;
      q.select = chain;
      q.order = chain;
      q.limit = chain;
      q.eq = (col: string, val: unknown) => {
        filters[col] = val;
        return q;
      };
      q.in = (col: string, vals: unknown[]) => {
        inFilter = { col, vals };
        return q;
      };
      q.update = (payload: Record<string, unknown>) => {
        pendingUpdate = payload;
        return q;
      };
      q.upsert = async (payload: Record<string, unknown>) => {
        if (table === "caption_tracks") {
          const idx = mockTracks.findIndex((t) => t.language === payload.language);
          const next = {
            id: `t-${payload.language}`,
            attempts: 0,
            created_at: "2026-12-21T00:00:00Z",
            updated_at: "2026-12-21T00:00:00Z",
            ...(idx >= 0 ? mockTracks[idx] : {}),
            ...payload,
          } as CaptionTrackRow;
          if (idx >= 0) mockTracks[idx] = next;
          else mockTracks.push(next);
        }
        return { error: null };
      };
      q.maybeSingle = async () => {
        if (table === "episodes") {
          const ep =
            mockSeriesEpisodes.find((item) => item.id === filters.id) ??
            mockSeriesEpisodes[0] ??
            null;
          return { data: ep, error: null };
        }
        if (table === "series") {
          if (pendingUpdate) {
            if (pendingUpdate.caption_glossary) {
              mockSeriesGlossary = pendingUpdate.caption_glossary as Record<string, unknown>;
            }
            pendingUpdate = null;
            return { data: { id: filters.id }, error: null };
          }
          return {
            data: {
              id: filters.id ?? "series-1",
              description: "Royal drama",
              caption_glossary: mockSeriesGlossary,
              burned_in_captions: false,
              video_orientation: "vertical",
            },
            error: null,
          };
        }
        if (table === "caption_jobs") {
          if (pendingUpdate && mockJob) {
            mockJob = { ...mockJob, ...(pendingUpdate as Partial<CaptionJobRow>) };
            pendingUpdate = null;
          }
          return { data: mockJob, error: null };
        }
        if (table === "caption_tracks") {
          if (pendingUpdate) {
            let matched: CaptionTrackRow | null = null;
            mockTracks = mockTracks.map((t) => {
              const okId = filters.id ? t.id === filters.id : true;
              const okLang = filters.language ? t.language === filters.language : true;
              const okAttempts =
                filters.attempts !== undefined ? (t.attempts ?? 0) === filters.attempts : true;
              const okIn =
                inFilter && inFilter.col === "status"
                  ? inFilter.vals.includes(t.status)
                  : true;
              if (okId && okLang && okAttempts && okIn) {
                const updated = { ...t, ...(pendingUpdate as Partial<CaptionTrackRow>) };
                matched = updated;
                return updated;
              }
              return t;
            });
            pendingUpdate = null;
            return { data: matched, error: null };
          }
          const found =
            mockTracks.find(
              (t) =>
                (filters.id ? t.id === filters.id : true) &&
                (filters.language ? t.language === filters.language : true)
            ) ?? null;
          return { data: found, error: null };
        }
        return { data: null, error: null };
      };
      q.then = (resolve: (value: unknown) => unknown) => {
        if (pendingUpdate) {
          if (table === "caption_jobs" && mockJob) {
            mockJob = { ...mockJob, ...(pendingUpdate as Partial<CaptionJobRow>) };
          } else if (table === "series" && pendingUpdate.caption_glossary) {
            mockSeriesGlossary = pendingUpdate.caption_glossary as Record<string, unknown>;
          } else if (table === "caption_bulk_runs") {
            mockBulkRuns = mockBulkRuns.map((run) =>
              !filters.status || run.status === filters.status
                ? { ...run, ...pendingUpdate }
                : run
            );
          } else if (table === "caption_tracks") {
            mockTracks = mockTracks.map((t) => {
              const okId = filters.id ? t.id === filters.id : true;
              const okLang = filters.language ? t.language === filters.language : true;
              return okId && okLang
                ? { ...t, ...(pendingUpdate as Partial<CaptionTrackRow>) }
                : t;
            });
          }
          pendingUpdate = null;
          return Promise.resolve({ data: null, error: null }).then(resolve);
        }
        if (table === "caption_jobs") {
          const allJobs = [...(mockJob ? [mockJob] : []), ...extraJobs];
          return Promise.resolve({ data: allJobs, error: null }).then(resolve);
        }
        if (table === "caption_tracks") {
          return Promise.resolve({ data: mockTracks, error: null }).then(resolve);
        }
        if (table === "episodes") {
          return Promise.resolve({ data: mockSeriesEpisodes, error: null }).then(resolve);
        }
        if (table === "characters") {
          return Promise.resolve({
            data: [{ name: "King", role: "ruler", short_bio: "Royal king", gender: "man" }],
            error: null,
          }).then(resolve);
        }
        if (table === "caption_bulk_runs") {
          return Promise.resolve({ data: mockBulkRuns, error: null }).then(resolve);
        }
        return Promise.resolve({ data: [], error: null }).then(resolve);
      };
      return q;
    },
  }),
}));

function installMockAnthropic() {
  return {
    messages: {
      create: async (params: Record<string, unknown>) => {
        const call: FakeAnthropicCall = {
          model: String(params.model),
          max_tokens: Number(params.max_tokens),
          system: params.system,
          messages: params.messages as Array<{ role: string; content: string }>,
          tools: params.tools as unknown[] | undefined,
        };
        anthropicCalls.push(call);
        const prompt = call.messages[0]?.content ?? "";
        const toolName = (
          (params.tool_choice as { name?: string } | undefined)?.name ?? ""
        );

        let toolInput: Record<string, unknown> = {};
        if (toolName === "submit_cast_notes") {
          toolInput = { cast: [] };
        } else if (toolName === "submit_source_issues") {
          toolInput = { issues: [] };
        } else if (toolName === "submit_cue_address") {
          toolInput = {
            cues: {
              c1: {
                speaker: "King",
                listener: "Advisor",
                confidence: 0.9,
                speakerGender: "man",
                listenerGender: "man",
              },
            },
          };
        } else if (toolName === "submit_caption_translations") {
          const combined = `${JSON.stringify(call.system)} ${prompt}`;
          if (failTranslationTarget && combined.includes(failTranslationTarget)) {
            throw new Error("Simulated malformed translation failure");
          }
          const translated = combined.includes("Amharic")
            ? "እባክህ ተጠንቀቅ።"
            : combined.includes("Swahili")
              ? "Tafadhali kuwa mwangalifu."
              : "Por favor, ten cuidado.";
          toolInput = { cues: { c1: translated } };
        } else if (toolName === "submit_caption_review") {
          toolInput = {
            cues: {},
            issues: emitReviewWarning
              ? ["c1: optional phrasing suggestion for review"]
              : [],
          };
        }

        return {
          content: [
            {
              type: "tool_use" as const,
              name: toolName || "json",
              input: toolInput,
            },
          ],
          stop_reason: "tool_use",
          usage: {
            input_tokens: 1_000,
            output_tokens: 200,
            cache_read_input_tokens: 0,
            cache_creation_input_tokens: 0,
          },
        };
      },
    },
  };
}

function resetSavedTranscriptJob() {
  mockSeriesEpisodes = [
    {
      id: "ep-1",
      series_id: "series-1",
      episode_number: 1,
      bunny_video_id: "vid-1",
      duration_seconds: 120,
    },
  ];
  mockSeriesGlossary = { terms: [] };
  mockBulkRuns = [{ id: "bulk-1", status: "running", pause_reason: null }];
  mockTracks = [];
  extraJobs = [];
  mockJob = {
    id: "job-1",
    episode_id: "ep-1",
    video_version: "vid-1",
    status: "failed",
    source_language: "eng",
    fal_request_id: "done-scribe",
    transcript: {
      text: "Please be careful.",
      language_code: "eng",
      language_probability: 0.99,
      words: [
        { text: "Please", start: 0, end: 0.4, type: "word", speaker_id: "s0" },
        { text: "be", start: 0.45, end: 0.7, type: "word", speaker_id: "s0" },
        { text: "careful.", start: 0.75, end: 1.4, type: "word", speaker_id: "s0" },
      ],
      scribe_completed: true,
      used_audio_extract: false,
    },
    attempts: 1,
    error: "Previous failure",
    created_at: "2026-12-21T00:00:00Z",
    updated_at: "2026-12-21T00:00:00Z",
  };
}

describe("hard caption AI spending limits, caching, model tiering, and test guards", () => {
  const savedEnv = { ...process.env };

  beforeEach(async () => {
    anthropicCalls.length = 0;
    falCalls.length = 0;
    failTranslationTarget = null;
    emitReviewWarning = false;
    process.env = { ...savedEnv };
    delete process.env.CAPTIONS_AI_ENABLED;
    delete process.env.CAPTIONS_DAILY_BUDGET_USD;
    delete process.env.CAPTION_TRANSLATION_MODEL;
    delete process.env.CAPTION_REVIEW_MODEL;
    delete process.env.CAPTION_SOURCE_CHECK_MODEL;
    delete process.env.CAPTION_SPEAKER_MODEL;
    delete process.env.CAPTION_CAST_MODEL;
    delete process.env.LIVE_AI;
    resetSavedTranscriptJob();

    const budget = await import("@/lib/captions/auto/ai-budget");
    budget.clearInProcessSpendEventsForTests();
    budget.setCaptionAnthropicClientForTests(
      installMockAnthropic() as unknown as Parameters<
        typeof budget.setCaptionAnthropicClientForTests
      >[0]
    );
  });

  afterEach(async () => {
    const budget = await import("@/lib/captions/auto/ai-budget");
    budget.setCaptionAnthropicClientForTests(null);
    budget.clearInProcessSpendEventsForTests();
    process.env = { ...savedEnv };
  });

  it("CAPTIONS_AI_ENABLED=false makes zero Anthropic calls and leaves jobs waiting instead of failing", async () => {
    process.env.CAPTIONS_AI_ENABLED = "false";
    const { startCaptionJobForEpisode } = await import("@/lib/captions/auto/pipeline");

    await startCaptionJobForEpisode("ep-1", { retryFailed: true });

    expect(anthropicCalls).toHaveLength(0);
    expect(falCalls).toHaveLength(0);
    expect(mockJob?.status).not.toBe("failed");
    expect(mockJob?.transcript?.waiting_reason).toContain("CAPTIONS_AI_ENABLED=false");
    for (const lang of ["es", "am", "sw"] as const) {
      const track = mockTracks.find((t) => t.language === lang);
      expect(track?.status).toBe("pending");
      expect(track?.attempts).toBe(0);
    }
  });

  it("tracks real token usage in the DB, enforces CAPTIONS_DAILY_BUDGET_USD, and pauses bulk caption work when reached", async () => {
    process.env.CAPTIONS_DAILY_BUDGET_USD = "0.005"; // Reached mid-episode after initial calls
    const { startCaptionJobForEpisode } = await import("@/lib/captions/auto/pipeline");
    const { getCaptionSpendSummary } = await import("@/lib/captions/auto/ai-budget");

    await startCaptionJobForEpisode("ep-1", { retryFailed: true });

    const events = mockJob?.transcript?.ai_usage_events ?? [];
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((ev) => ev.cost_usd > 0)).toBe(true);

    // Budget was reached mid-episode -> remaining target tracks wait ("pending"), bulk run paused!
    expect(mockJob?.status).not.toBe("failed");
    expect(mockJob?.transcript?.waiting_reason).toContain("Paused: daily budget reached");
    expect(mockBulkRuns[0]?.status).toBe("paused");
    expect(String(mockBulkRuns[0]?.pause_reason)).toContain("Paused: daily budget reached");

    const summary = await getCaptionSpendSummary();
    expect(summary.budgetReached).toBe(true);
    expect(summary.todayUsd).toBeGreaterThanOrEqual(0.005);
    expect(summary.monthUsd).toBeGreaterThanOrEqual(summary.todayUsd);
    expect(summary.perEpisodeUsd["ep-1"]?.anthropicUsd).toBeGreaterThan(0);
  });

  it("uses claude-sonnet-5 ONLY for translation and claude-haiku-4-5 for checks/speaker/cast (all configurable via env vars)", async () => {
    emitReviewWarning = true; // Verify at most 1 review pass and NO post-review re-translation loop!
    const { startCaptionJobForEpisode } = await import("@/lib/captions/auto/pipeline");
    const { getConfiguredCaptionModels } = await import("@/lib/captions/auto/ai-budget");

    expect(getConfiguredCaptionModels()).toEqual({
      translation: "claude-sonnet-5",
      review: "claude-haiku-4-5",
      sourceCheck: "claude-haiku-4-5",
      speaker: "claude-haiku-4-5",
      cast: "claude-haiku-4-5",
    });

    await startCaptionJobForEpisode("ep-1", { retryFailed: true });

    const sonnetCalls = anthropicCalls.filter((c) => c.model === "claude-sonnet-5");
    const haikuCalls = anthropicCalls.filter((c) => c.model === "claude-haiku-4-5");

    // 1 cue => 1 batch x 3 target languages = exactly 3 Sonnet calls (even with review warnings!)
    expect(sonnetCalls).toHaveLength(3);
    // Cast (1) + Source check (1) + Speaker address (1) + Review x 3 langs (3) = 6 Haiku calls
    expect(haikuCalls).toHaveLength(6);

    // Env overrides work for every step
    process.env.CAPTION_TRANSLATION_MODEL = "claude-sonnet-custom";
    process.env.CAPTION_REVIEW_MODEL = "claude-haiku-review";
    process.env.CAPTION_SOURCE_CHECK_MODEL = "claude-haiku-source";
    process.env.CAPTION_SPEAKER_MODEL = "claude-haiku-speaker";
    process.env.CAPTION_CAST_MODEL = "claude-haiku-cast";
    expect(getConfiguredCaptionModels()).toEqual({
      translation: "claude-sonnet-custom",
      review: "claude-haiku-review",
      sourceCheck: "claude-haiku-source",
      speaker: "claude-haiku-speaker",
      cast: "claude-haiku-cast",
    });
  });

  it("caches translations, reviews, speaker address, and series cast notes so repeated runs on unchanged text cost $0", async () => {
    const { startCaptionJobForEpisode, rebuildCaptionsFromSavedTranscript } = await import(
      "@/lib/captions/auto/pipeline"
    );
    const { ensureSeriesCastNotes } = await import("@/lib/captions/auto/cast");

    await startCaptionJobForEpisode("ep-1", { retryFailed: true });
    const callsAfterFirstRun = anthropicCalls.length;
    expect(callsAfterFirstRun).toBe(9); // 3 Sonnet + 6 Haiku

    // Cast notes generated once per series (even when cast is []!)
    const castMeta = mockSeriesGlossary.cast_meta as SeriesCastMeta | undefined;
    expect(castMeta?.episode_numbers).toEqual([1]);
    await ensureSeriesCastNotes("series-1");
    expect(anthropicCalls).toHaveLength(callsAfterFirstRun); // 0 extra cast calls!

    // Rebuilding from unchanged transcript hits SHA-256 ai_cache -> 0 Anthropic calls!
    await rebuildCaptionsFromSavedTranscript("ep-1");
    expect(anthropicCalls).toHaveLength(callsAfterFirstRun);

    // Cast notes update ONLY when a new episode arrives or refreshAuto (button) is clicked
    mockSeriesEpisodes.push({
      id: "ep-2",
      series_id: "series-1",
      episode_number: 2,
      bunny_video_id: "vid-2",
      duration_seconds: 110,
    });
    extraJobs.push({
      id: "job-2",
      episode_id: "ep-2",
      video_version: "vid-2",
      status: "ready",
      source_language: "eng",
      fal_request_id: "done-2",
      transcript: {
        text: "Welcome back to the palace.",
        language_code: "eng",
        language_probability: 0.99,
        words: [{ text: "Welcome", start: 0, end: 0.5, type: "word" }],
        scribe_completed: true,
      },
      attempts: 1,
      error: null,
      created_at: "2026-12-21T00:05:00Z",
      updated_at: "2026-12-21T00:05:00Z",
    });
    await ensureSeriesCastNotes("series-1");
    expect(anthropicCalls).toHaveLength(callsAfterFirstRun + 1);

    await ensureSeriesCastNotes("series-1", { refreshAuto: true });
    expect(anthropicCalls).toHaveLength(callsAfterFirstRun + 2);
  });

  it("caps per-episode retries to at most 2 full attempts per language and never loops", async () => {
    failTranslationTarget = "Latin American Spanish";
    const { startCaptionJobForEpisode, advanceCaptionJob } = await import(
      "@/lib/captions/auto/pipeline"
    );

    // Attempt 1
    await startCaptionJobForEpisode("ep-1", { retryFailed: true });
    expect(mockTracks.find((t) => t.language === "es")?.attempts).toBe(1);
    expect(mockTracks.find((t) => t.language === "es")?.status).toBe("failed");

    // Attempt 2 via advanceCaptionJob -> reaches MAX_TRACK_ATTEMPTS (2) and settles terminally as needs_review
    mockJob!.status = "translating";
    await advanceCaptionJob("job-1");
    expect(mockTracks.find((t) => t.language === "es")?.attempts).toBe(2);
    expect(mockTracks.find((t) => t.language === "es")?.status).toBe("needs_review");

    const callsAfterTwoAttempts = anthropicCalls.length;

    // Attempt 3 MUST NOT RUN — capped at 2 attempts per language!
    mockJob!.status = "translating";
    await advanceCaptionJob("job-1");
    expect(anthropicCalls).toHaveLength(callsAfterTwoAttempts);
    expect(mockTracks.find((t) => t.language === "es")?.attempts).toBe(2);
    expect(mockJob?.status).toBe("needs_review");
  });

  it("blocks unmocked Anthropic and fal network calls during npm test unless LIVE_AI=1", async () => {
    const budget = await import("@/lib/captions/auto/ai-budget");
    budget.setCaptionAnthropicClientForTests(null);

    expect(() => budget.assertTestModeAllowsLiveSpend("anthropic")).toThrow(/LIVE_AI=1/);
    expect(() => budget.assertTestModeAllowsLiveSpend("fal")).toThrow(/LIVE_AI=1/);

    await expect(fetch("https://api.anthropic.com/v1/messages")).rejects.toThrow(/LIVE_AI=1/);
    await expect(fetch("https://queue.fal.run/fal-ai/elevenlabs/scribe")).rejects.toThrow(
      /LIVE_AI=1/
    );
  });
});
