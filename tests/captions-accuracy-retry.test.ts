import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  IPHONE_SE_MAX_LINE_PX,
  cueFitsTwoLinesOnIphoneSe,
  enforceTwoLineCues,
  estimateLineWidthPx,
  visualLineCountOnIphoneSe,
} from "@/lib/captions/auto/cues";
import {
  CaptionCutoffError,
  completeWithJsonRecovery,
  extractJsonSafely,
} from "@/lib/captions/auto/json-recovery";
import { cuesToVtt } from "@/lib/captions/auto/vtt";

const falCalls: string[] = [];
const trackUpdates: Array<Record<string, unknown>> = [];
const jobUpdates: Array<Record<string, unknown>> = [];
const translatedTargets: string[] = [];

vi.mock("@/lib/captions/auto/media", () => ({
  stageCaptionMediaForFal: async () => {
    falCalls.push("stage");
    return "https://fal.media/staged.mp4";
  },
}));

vi.mock("@/lib/captions/auto/fal", () => ({
  FAL_SCRIBE_MODEL: "fal-ai/elevenlabs/speech-to-text/scribe-v2",
  FAL_AUDIO_EXTRACT_MODEL: "fal-ai/elevenlabs/audio-isolation",
  captionWebhookUrl: () => "https://reelwalia.com/api/fal/captions/webhook",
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
  looksLikeUnsupportedMedia: () => false,
  falErrorMessage: (error: unknown) => (error instanceof Error ? error.message : "fail"),
}));

vi.mock("@/lib/captions/auto/translate", () => ({
  translateCaptionCues: async (params: { target: string }) => {
    translatedTargets.push(params.target);
    const map: Record<string, string> = {
      es: "Ten cuidado, Su Gracia.",
      am: "ይጠንቀቁ፣ ጌታዬ።",
      sw: "Kuwa mwangalifu, Mtukufu.",
    };
    return { cues: { c1: map[params.target] ?? "Hello." } };
  },
  reviewCaptionTranslation: async (params: { target: string }) => {
    const map: Record<string, string> = {
      es: "Ten cuidado, Su Gracia.",
      am: "ይጠንቀቁ፣ ጌታዬ።",
      sw: "Kuwa mwangalifu, Mtukufu.",
    };
    return { cues: { c1: map[params.target] ?? "Hello." }, issues: [] };
  },
  reviewSourceTranscript: async () => {
    throw new Error("Model output was not JSON");
  },
  formatTranslatedCues: (cues: unknown) => cues,
  assignCueAddress: async () => ({
    c1: {
      speaker: "Advisor",
      listener: "King",
      confidence: 0.9,
      speakerGender: "man",
      listenerGender: "man",
    },
  }),
  applyCueAddress: (cues: unknown) => cues,
}));

vi.mock("@/lib/captions/auto/cast", () => ({
  ensureSeriesCastNotes: async () => [
    { name: "King", gender: "man", relationships: "royal ruler", source: "confirmed" },
  ],
  loadSeriesEpisodeTranscripts: async () => [],
}));

vi.mock("@/lib/captions/auto/context", () => ({
  loadSeriesCaptionContext: async () => ({
    synopsis: "Royal drama",
    glossary: { terms: [], cast: [] },
    characterNames: ["King", "Advisor"],
    characters: [
      { name: "King", gender: "man" },
      { name: "Advisor", gender: "man" },
    ],
    burnedIn: false,
    orientation: "vertical",
  }),
  glossaryKeyterms: () => ["King"],
}));

let mockTracks: Array<Record<string, unknown>> = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      let pendingUpdate: Record<string, unknown> | null = null;
      const q: Record<string, unknown> = {};
      const chain = () => q;
      q.select = chain;
      q.eq = (col: string, val: unknown) => {
        filters[col] = val;
        return q;
      };
      q.in = chain;
      q.order = chain;
      q.limit = chain;
      q.maybeSingle = async () => {
        if (table === "episodes") {
          return {
            data: {
              id: "ep-wedded-1",
              series_id: "series-wedded",
              bunny_video_id: "vid-wedded-1",
              duration_seconds: 120,
              episode_number: 1,
            },
            error: null,
          };
        }
        if (table === "caption_jobs") {
          return {
            data: {
              id: "job-wedded-1",
              episode_id: "ep-wedded-1",
              video_version: "vid-wedded-1",
              status: "failed",
              source_language: "eng",
              fal_request_id: "done-req",
              transcript: {
                text: "Careful, Your Grace.",
                language_code: "eng",
                language_probability: 0.99,
                words: [
                  { text: "Careful,", start: 0, end: 0.6, type: "word", speaker_id: "s0" },
                  { text: "Your", start: 0.65, end: 0.95, type: "word", speaker_id: "s0" },
                  { text: "Grace.", start: 1.0, end: 1.6, type: "word", speaker_id: "s0" },
                ],
                scribe_completed: true,
                used_audio_extract: false,
                fal_cost_usd: 0.0208,
              },
              attempts: 2,
              error: "Previous translation error",
              created_at: "2026-12-20T00:00:00Z",
              updated_at: "2026-12-20T00:01:00Z",
            },
            error: null,
          };
        }
        if (table === "caption_tracks") {
          if (pendingUpdate) {
            trackUpdates.push({ op: "update", ...filters, ...pendingUpdate });
            let matched: Record<string, unknown> | null = null;
            mockTracks = mockTracks.map((t) => {
              const matchesId = filters.id ? t.id === filters.id : true;
              const matchesLang = filters.language ? t.language === filters.language : true;
              const matchesAttempts =
                filters.attempts !== undefined ? (t.attempts ?? 0) === filters.attempts : true;
              if (matchesId && matchesLang && matchesAttempts) {
                const updated = { ...t, ...pendingUpdate };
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
      q.upsert = async (payload: Record<string, unknown>) => {
        trackUpdates.push({ op: "upsert", ...payload });
        const idx = mockTracks.findIndex((t) => t.language === payload.language);
        const next = { id: `id-${payload.language}`, ...payload };
        if (idx >= 0) mockTracks[idx] = { ...mockTracks[idx], ...next };
        else mockTracks.push(next);
        return { error: null };
      };
      q.update = (payload: Record<string, unknown>) => {
        pendingUpdate = payload;
        if (table === "caption_jobs") {
          jobUpdates.push(payload);
        }
        return q;
      };
      q.then = (resolve: (value: unknown) => unknown) => {
        if (pendingUpdate && table === "caption_tracks") {
          trackUpdates.push({ op: "update", ...filters, ...pendingUpdate });
          mockTracks = mockTracks.map((t) => {
            if (
              (filters.id && t.id === filters.id) ||
              (filters.language && t.language === filters.language)
            ) {
              return { ...t, ...pendingUpdate };
            }
            return t;
          });
          pendingUpdate = null;
          return Promise.resolve({ data: null, error: null }).then(resolve);
        }
        if (table === "caption_tracks") {
          return Promise.resolve({ data: mockTracks, error: null }).then(resolve);
        }
        return Promise.resolve({ data: [], error: null }).then(resolve);
      };
      return q;
    },
  }),
}));

describe("JSON recovery & cut-off handling", () => {
  it("extracts JSON safely from fenced blocks, surrounding prose, unescaped newlines, and trailing commas", () => {
    const fenced = 'Here is the result:\n```json\n{"cues":{"c1":"Hola\nmundo",}}\n```\nDone!';
    expect(extractJsonSafely(fenced)).toEqual({ cues: { c1: "Hola\nmundo" } });

    const withInlineBraces =
      'Note about {placeholder}: {"cues":{"c1":"ይጠንቀቁ፣ ጌታዬ።","c2":"እሺ።"}}';
    expect(extractJsonSafely(withInlineBraces)).toEqual({
      cues: { c1: "ይጠንቀቁ፣ ጌታዬ።", c2: "እሺ።" },
    });
  });

  it("prefers structured tool input, retries once with the parse error on bad text, and treats max_tokens as retryable", async () => {
    const toolOut = await completeWithJsonRecovery({
      prompt: "Translate c1",
      callModel: async () => ({
        toolInput: { cues: { c1: "Hola." } },
        text: "",
        stopReason: "tool_use",
      }),
    });
    expect(toolOut).toEqual({ cues: { c1: "Hola." } });

    const promptsSeen: string[] = [];
    const recovered = await completeWithJsonRecovery({
      prompt: "Translate c1",
      callModel: async ({ prompt }) => {
        promptsSeen.push(prompt);
        if (promptsSeen.length === 1) {
          return { text: "I could not format that properly", stopReason: "end_turn" };
        }
        return { text: '{"cues":{"c1":"Recovered!"}}', stopReason: "end_turn" };
      },
    });
    expect(recovered).toEqual({ cues: { c1: "Recovered!" } });
    expect(promptsSeen).toHaveLength(2);
    expect(promptsSeen[1]).toContain("Model output was not JSON");

    await expect(
      completeWithJsonRecovery({
        prompt: "Long batch",
        callModel: async () => ({
          text: '{"cues":{"c1":"cut off',
          stopReason: "max_tokens",
        }),
      })
    ).rejects.toBeInstanceOf(CaptionCutoffError);
  });
});

describe("iPhone SE two-line limit (Latin + Ethiopic)", () => {
  it("re-splits long Latin and Amharic cues by clause so no cue ever exceeds 2 visual lines on iPhone SE", () => {
    const longEnglish = {
      id: "c9",
      start: 10,
      end: 15.5,
      text: "Listen carefully before the council arrives tonight, because nobody in this palace will protect you once the doors close.",
    };
    const longAmharic = {
      id: "c10",
      start: 16,
      end: 21.5,
      text: "ምክር ቤቱ ዛሬ ማታ ከመድረሱ በፊት በጥንቃቄ አዳምጡ፣ ምክንያቱም በዚህ ቤተ መንግሥት ውስጥ ማንም አይጠብቃችሁም።",
    };

    const split = enforceTwoLineCues([longEnglish, longAmharic]);
    expect(split.length).toBeGreaterThan(2);

    for (const cue of split) {
      expect(cueFitsTwoLinesOnIphoneSe(cue.text)).toBe(true);
      expect(visualLineCountOnIphoneSe(cue.text)).toBeLessThanOrEqual(2);
      for (const line of cue.text.split("\n")) {
        expect(estimateLineWidthPx(line)).toBeLessThanOrEqual(IPHONE_SE_MAX_LINE_PX);
      }
    }

    // Also verify VTT output enforces <= 2 lines for legacy stored cues
    const vtt = cuesToVtt([longAmharic]);
    const cueBodies = vtt
      .trim()
      .split(/\n\n+/)
      .slice(1)
      .map((block) => block.split("\n").slice(2).join("\n"));
    expect(cueBodies.length).toBeGreaterThan(1);
    for (const body of cueBodies) {
      expect(visualLineCountOnIphoneSe(body)).toBeLessThanOrEqual(2);
    }
  });
});

describe("retry without double fal charges & source track independence", () => {
  beforeEach(() => {
    falCalls.length = 0;
    trackUpdates.length = 0;
    jobUpdates.length = 0;
    translatedTargets.length = 0;
    mockTracks = [];
  });

  it("reuses a saved transcript without calling fal, publishes source EN even if AI review fails, and translates ES/AM/SW", async () => {
    const { startCaptionJobForEpisode } = await import("@/lib/captions/auto/pipeline");
    await startCaptionJobForEpisode("ep-wedded-1", { retryFailed: true });

    // ZERO fal calls (no staging, no Scribe, no audio isolation) -> $0 double charge!
    expect(falCalls).toEqual([]);

    // Source track EN published with warning despite reviewSourceTranscript throwing "Model output was not JSON"
    const enTrack = mockTracks.find((t) => t.language === "en");
    expect(enTrack?.status).toBe("published");
    expect(
      (enTrack?.issues as string[]).some((issue) => issue.includes("published as transcribed"))
    ).toBe(true);

    // All 3 target languages translated and published
    expect(translatedTargets.sort()).toEqual(["am", "es", "sw"]);
    for (const lang of ["es", "am", "sw"]) {
      expect(mockTracks.find((t) => t.language === lang)?.status).toBe("published");
    }

    // Job settled as ready
    expect(jobUpdates.at(-1)?.status).toBe("ready");
  });
});
