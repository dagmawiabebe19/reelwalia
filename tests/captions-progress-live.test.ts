import { describe, expect, it } from "vitest";
import { buildFixtureDashboard } from "@/app/dev/captions-fixture/fixture-data";
import {
  LIVE_POLL_INTERVAL_MS,
  buildEpisodeProgress,
  captionStartDisabledReason,
  computeStepAveragesMs,
  formatEtaShort,
  isBulkRunStale,
  liveElapsedAndEta,
  realtimeIsFresh,
  shouldPollLiveUpdates,
  summarizeOverallProgress,
} from "@/lib/captions/auto/progress";
import type { CaptionJobRow, CaptionTrackRow } from "@/lib/captions/auto/types";
import { readForceCaptionsParam, resolveCaptionChoice } from "@/lib/captions/player-choice";

function makeJob(overrides: Partial<CaptionJobRow> = {}): CaptionJobRow {
  const now = new Date("2026-12-21T08:00:30Z").toISOString();
  return {
    id: "job-1",
    episode_id: "ep-1",
    video_version: "vid-1",
    status: "queued",
    source_language: "eng",
    fal_request_id: null,
    transcript: null,
    attempts: 1,
    error: null,
    created_at: "2026-12-21T08:00:00Z",
    updated_at: now,
    ...overrides,
  };
}

function makeTrack(
  language: "en" | "es" | "am" | "sw",
  status: CaptionTrackRow["status"],
  issues: string[] = [],
  isSource = language === "en"
): CaptionTrackRow {
  return {
    id: `t-${language}`,
    episode_id: "ep-1",
    video_version: "vid-1",
    language,
    status,
    cues: [{ id: "c1", start: 0, end: 1.5, text: "Hello" }],
    is_source: isSource,
    manually_edited: false,
    issues,
    attempts: 1,
    created_at: "2026-12-21T08:00:00Z",
    updated_at: "2026-12-21T08:00:30Z",
  };
}

describe("episode progress steps & ETA", () => {
  const nowMs = Date.parse("2026-12-21T08:00:20Z");

  it("maps every pipeline phase to plain-English step labels and progress bars", () => {
    expect(buildEpisodeProgress({ job: null, tracks: [], nowMs }).stepLabel).toBe("Not started");

    expect(
      buildEpisodeProgress({
        job: makeJob({
          status: "queued",
          transcript: {
            text: "",
            language_code: "",
            language_probability: 0,
            words: [],
            step: "queued",
            job_started_at: "2026-12-21T08:00:10Z",
            step_started_at: "2026-12-21T08:00:10Z",
          },
        }),
        tracks: [],
        nowMs,
      })
    ).toMatchObject({
      step: "queued",
      stepLabel: "Queued",
      isActive: true,
      elapsedSeconds: 10,
    });

    expect(
      buildEpisodeProgress({
        job: makeJob({
          status: "queued",
          transcript: {
            text: "",
            language_code: "",
            language_probability: 0,
            words: [],
            step: "preparing_video",
            job_started_at: "2026-12-21T08:00:05Z",
            step_started_at: "2026-12-21T08:00:15Z",
          },
        }),
        tracks: [],
        nowMs,
      }).stepLabel
    ).toBe("Preparing video");

    expect(
      buildEpisodeProgress({
        job: makeJob({
          status: "transcribing",
          fal_request_id: "ext-1",
          transcript: {
            text: "",
            language_code: "",
            language_probability: 0,
            words: [],
            extract_request_id: "ext-1",
            used_audio_extract: true,
            isolation_attempted: true,
            step: "cleaning_audio",
          },
        }),
        tracks: [],
        nowMs,
      }).stepLabel
    ).toBe("Cleaning audio");

    expect(
      buildEpisodeProgress({
        job: makeJob({
          status: "transcribing",
          fal_request_id: "scribe-1",
          transcript: {
            text: "",
            language_code: "",
            language_probability: 0,
            words: [],
            step: "transcribing",
          },
        }),
        tracks: [],
        nowMs,
      }).stepLabel
    ).toBe("Transcribing");

    const translating = buildEpisodeProgress({
      job: makeJob({
        status: "translating",
        transcript: {
          text: "Hello",
          language_code: "eng",
          language_probability: 0.99,
          words: [{ text: "Hello", start: 0, end: 1, type: "word" }],
          scribe_completed: true,
          step: "translating",
        },
      }),
      tracks: [
        makeTrack("en", "published"),
        makeTrack("es", "published"),
        makeTrack("am", "processing"),
        makeTrack("sw", "pending"),
      ],
      nowMs,
    });
    expect(translating.step).toBe("translating");
    expect(translating.stepLabel).toBe("Translating (ES: done · AM: working · SW: queued)");
    expect(translating.chips.en.state).toBe("published");
    expect(translating.chips.am.state).toBe("working");

    const checking = buildEpisodeProgress({
      job: makeJob({
        status: "translating",
        transcript: {
          text: "Hello",
          language_code: "eng",
          language_probability: 0.99,
          words: [{ text: "Hello", start: 0, end: 1, type: "word" }],
          scribe_completed: true,
          step: "checking",
        },
      }),
      tracks: [
        makeTrack("en", "published"),
        makeTrack("es", "published"),
        makeTrack("am", "processing"),
        makeTrack("sw", "published"),
      ],
      nowMs,
    });
    expect(checking.stepLabel).toBe("Checking");
  });

  it("estimates remaining time from real measured past step durations", () => {
    const historicalJobs = [
      makeJob({
        status: "ready",
        transcript: {
          text: "Done",
          language_code: "eng",
          language_probability: 1,
          words: [],
          step_durations_ms: {
            preparing_video: 4_000,
            transcribing: 16_000,
            translating: 14_000,
            checking: 4_000,
          },
        },
      }),
    ];
    const averages = computeStepAveragesMs(historicalJobs);
    expect(averages.transcribing).toBe(16_000);
    expect(averages.translating).toBe(14_000);

    const active = buildEpisodeProgress({
      job: makeJob({
        status: "transcribing",
        fal_request_id: "req-1",
        transcript: {
          text: "",
          language_code: "",
          language_probability: 0,
          words: [],
          step: "transcribing",
          job_started_at: "2026-12-21T08:00:10Z",
          step_started_at: "2026-12-21T08:00:14Z",
        },
      }),
      tracks: [],
      averages,
      nowMs,
    });
    // 6s into 16s transcribing => 10s left + 14s translating + 4s checking = 28s
    expect(active.etaSeconds).toBe(28);
  });
});

describe("Published count, yellow suggestions chip, and live update polling", () => {
  it("counts an episode as Published only when all 4 languages are published and tracks per-language counts", () => {
    const partialEpisode = buildEpisodeProgress({
      job: makeJob({ status: "needs_review" }),
      tracks: [
        makeTrack("en", "published"),
        makeTrack("es", "published", [
          "c11: 'Your Grace' se tradujo como 'Su Alteza'. 'Su Gracia' sería más fiel.",
        ]),
        makeTrack("am", "failed", ["400 credit balance is too low"]),
        makeTrack("sw", "published"),
      ],
    });
    expect(partialEpisode.allAvailableLanguagesPublished).toBe(false);
    expect(partialEpisode.chips.es.state).toBe("published_with_suggestions");
    expect(partialEpisode.chips.es.suggestionCount).toBe(1);
    expect(partialEpisode.chips.am.state).toBe("failed");
    expect(partialEpisode.chips.am.reason).toContain("Anthropic API credit balance is too low");

    const completeWithSuggestions = buildEpisodeProgress({
      job: makeJob({ status: "ready" }),
      tracks: [
        makeTrack("en", "published"),
        makeTrack("es", "published"),
        makeTrack("am", "published", [
          'Cue c11 uses royal title "Your Grace" for King (translated as "ጌታዬ") — review royal title choice.',
        ]),
        makeTrack("sw", "published"),
      ],
    });
    expect(completeWithSuggestions.allAvailableLanguagesPublished).toBe(true);
    expect(completeWithSuggestions.hasSuggestions).toBe(true);
    expect(completeWithSuggestions.chips.am.state).toBe("published_with_suggestions");

    const overall = summarizeOverallProgress({
      episodes: [
        { hasRealVideo: true, progress: partialEpisode },
        { hasRealVideo: true, progress: completeWithSuggestions },
        { hasRealVideo: false, progress: buildEpisodeProgress({ job: null, tracks: [] }) },
      ],
      queuedInBulkRun: 0,
      concurrency: 8,
    });

    expect(overall.totalEpisodes).toBe(2);
    expect(overall.published).toBe(1);
    expect(overall.publishedWithSuggestions).toBe(1);
    expect(overall.failed).toBe(1);
    expect(overall.perLanguagePublished).toEqual({
      en: 2,
      es: 2,
      am: 1,
      sw: 2,
    });
    expect(overall.headline).toBe("1 of 2 episodes published, 1 failed");
  });

  it("polls every 3 seconds only while work is active and stops when idle", () => {
    expect(LIVE_POLL_INTERVAL_MS).toBe(3000);
    expect(shouldPollLiveUpdates({ workingCount: 0, bulkStatus: "completed" })).toBe(false);
    expect(shouldPollLiveUpdates({ workingCount: 2, bulkStatus: "completed" })).toBe(true);
    expect(shouldPollLiveUpdates({ workingCount: 0, bulkStatus: "running" })).toBe(true);
    expect(
      shouldPollLiveUpdates({ workingCount: 2, bulkStatus: "running", realtimeConnected: true })
    ).toBe(false);
  });

  it("turns captions ON in both players when opened via Watch (?captions=on)", () => {
    expect(readForceCaptionsParam("?captions=on")).toBe(true);
    expect(readForceCaptionsParam("?captions=am")).toBe("am");
    expect(
      resolveCaptionChoice({
        available: ["en", "es", "am", "sw"],
        saved: "off",
        browserLanguages: ["en-US"],
        burnedIn: true,
        forceCaptions: readForceCaptionsParam("?captions=on"),
      })
    ).toBe("en");
    expect(
      resolveCaptionChoice({
        available: ["en", "es", "am", "sw"],
        saved: "off",
        browserLanguages: ["en-US"],
        burnedIn: false,
        forceCaptions: readForceCaptionsParam("?captions=am"),
      })
    ).toBe("am");
  });
});

describe("Start button, live clock, and realtime fallback", () => {
  const nowMs = Date.parse("2026-12-21T10:00:00Z");
  const base = {
    loading: false,
    schemaUnavailable: false,
    spendBlockedReason: null,
    busyAction: null,
    eligibleCount: 5,
    nowMs,
  };

  it("is never blocked by a finished or stuck bulk run, and always explains a block", () => {
    expect(captionStartDisabledReason({ ...base, bulk: { status: "completed" } })).toBeNull();
    expect(captionStartDisabledReason({ ...base, bulk: { status: "cancelled" } })).toBeNull();

    const stuck = { status: "running", updatedAt: new Date(nowMs - 11 * 60_000).toISOString(), remaining: 3 };
    expect(isBulkRunStale(stuck, nowMs)).toBe(true);
    expect(captionStartDisabledReason({ ...base, bulk: stuck })).toBeNull();

    const active = { status: "running", updatedAt: new Date(nowMs - 20_000).toISOString(), remaining: 3 };
    expect(captionStartDisabledReason({ ...base, bulk: active })).toMatch(/3 episodes still queued/);

    expect(captionStartDisabledReason({ ...base, bulk: null, eligibleCount: 0 })).toMatch(/Nothing to do/);
    expect(captionStartDisabledReason({ ...base, bulk: null, spendBlockedReason: "Budget reached" })).toBe(
      "Budget reached"
    );
  });

  it("keeps elapsed time and time left moving between data updates", () => {
    const snapshot = { isActive: true, elapsedSeconds: 30, etaSeconds: 20 };
    expect(liveElapsedAndEta(snapshot, nowMs - 5_000, nowMs)).toEqual({ elapsedSeconds: 35, etaSeconds: 15 });
    expect(liveElapsedAndEta(snapshot, nowMs - 60_000, nowMs).etaSeconds).toBe(0);
    expect(formatEtaShort(0)).toBe("finishing up");
    expect(formatEtaShort(95)).toBe("~1m 35s left");
    const done = { isActive: false, elapsedSeconds: 52, etaSeconds: null };
    expect(liveElapsedAndEta(done, nowMs - 5_000, nowMs)).toEqual({ elapsedSeconds: 52, etaSeconds: null });
  });

  it("falls back to polling when realtime goes quiet", () => {
    expect(realtimeIsFresh(nowMs - 5_000, nowMs)).toBe(true);
    expect(realtimeIsFresh(nowMs - 20_000, nowMs)).toBe(false);
    expect(realtimeIsFresh(null, nowMs)).toBe(false);
    expect(
      shouldPollLiveUpdates({
        workingCount: 2,
        bulkStatus: "running",
        realtimeConnected: realtimeIsFresh(nowMs - 20_000, nowMs),
      })
    ).toBe(true);
  });
});

describe("mocked Captions page fixture", () => {
  const start = Date.parse("2026-12-21T10:00:00Z");
  const labelFor = (seconds: number, id: string) =>
    buildFixtureDashboard({ startMs: start, nowMs: start + seconds * 1000, filter: "all" }).rows.find(
      (row) => row.id === id
    )!.status.progress.stepLabel;

  it("walks an episode through every step in words", () => {
    expect(labelFor(2, "love-1")).toBe("Preparing video");
    expect(labelFor(10, "love-1")).toBe("Transcribing");
    expect(labelFor(18, "love-1")).toBe("Translating (ES: working · AM: working · SW: queued)");
    expect(labelFor(25, "love-1")).toBe("Translating (ES: done · AM: working · SW: working)");
    expect(labelFor(36, "love-1")).toBe("Checking");
    expect(labelFor(45, "love-1")).toBe("Published");
    expect(labelFor(8, "flying-2")).toBe("Cleaning audio");
  });

  it("reports overall counts, time left, spend vs budget, and a finished summary with failures", () => {
    const live = buildFixtureDashboard({ startMs: start, nowMs: start + 10_000, filter: "all" });
    expect(live.progress.working).toBe(3);
    expect(live.progress.failed).toBe(2);
    expect(live.progress.etaSeconds).toBeGreaterThan(0);
    expect(live.spend.todayUsd).toBeLessThan(live.spend.dailyBudgetUsd);
    expect(live.bulk.status).toBe("running");

    const done = buildFixtureDashboard({ startMs: start, nowMs: start + 70_000, filter: "all" });
    expect(done.progress.working).toBe(0);
    expect(done.bulk.status).toBe("completed");
    expect(done.bulk.summary?.failed).toBe(2);
    expect(done.bulk.summary?.failedReasons.length).toBe(2);
    expect(done.estimate.episodeCount).toBeGreaterThan(0);
  });
});
