"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CaptionChipLegend,
  CaptionStatusChips,
  type ClientCaptionStatus,
} from "@/components/admin/CaptionStatusChips";
import {
  DAILY_BUDGET_PAUSED_LABEL,
  LIVE_POLL_INTERVAL_MS,
  captionStartDisabledReason,
  formatDurationCompact,
  formatEtaShort,
  isBulkRunStale,
  realtimeIsFresh,
  shouldPollLiveUpdates,
  type BulkRunSummary,
  type OverallCaptionProgress,
} from "@/lib/captions/auto/progress";
import { createClient } from "@/lib/supabase/client";

type Filter = "all" | "working" | "published" | "suggestions" | "failed" | "missing";

interface EpisodeSpendInfo {
  anthropicUsd: number;
  falUsd: number;
  totalUsd: number;
}

interface SpendSummaryInfo {
  aiEnabled: boolean;
  dailyBudgetUsd: number;
  remainingDailyUsd: number;
  budgetReached: boolean;
  todayUsd: number;
  todayAnthropicUsd: number;
  todayFalUsd: number;
  monthUsd: number;
  monthAnthropicUsd: number;
  monthFalUsd: number;
  totalUsd: number;
  totalAnthropicUsd: number;
  totalFalUsd: number;
  perEpisodeUsd: Record<string, EpisodeSpendInfo>;
  models: {
    translation: string;
    review: string;
    sourceCheck: string;
    speaker: string;
    cast: string;
  };
}

interface CaptionRow {
  id: string;
  title: string;
  episodeNumber: number;
  seriesId: string;
  seriesTitle: string;
  durationSeconds?: number | null;
  hasRealVideo: boolean;
  status: ClientCaptionStatus;
  episodeSpend?: EpisodeSpendInfo;
}

interface EpisodeOption {
  id: string;
  title: string;
  episodeNumber: number;
  seriesId: string;
  seriesTitle: string;
  hasRealVideo: boolean;
}

export function CaptionsAdminClient({ disableRealtime = false }: { disableRealtime?: boolean } = {}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [rows, setRows] = useState<CaptionRow[]>([]);
  const [episodeOptions, setEpisodeOptions] = useState<EpisodeOption[]>([]);
  const [estimate, setEstimate] = useState<{
    episodeCount: number;
    failedCount: number;
    reusedTranscriptCount: number;
    totalMinutes: number;
    estimatedUsd: number;
    estimatedWithAudioCleanUsd: number;
    concurrency: number;
    schemaReady: boolean;
    skipped?: Array<{ episodeId: string; seriesTitle: string; episodeNumber: number; reason: string }>;
  } | null>(null);
  const [progress, setProgress] = useState<OverallCaptionProgress | null>(null);
  const [spend, setSpend] = useState<SpendSummaryInfo | null>(null);
  const [bulk, setBulk] = useState<{
    id: string;
    status: string | null;
    remaining: number;
    pauseReason?: string | null;
    createdAt: string | null;
    updatedAt: string | null;
    summary: BulkRunSummary | null;
  } | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [testEpisodeId, setTestEpisodeId] = useState("");
  const [rebuildSeriesId, setRebuildSeriesId] = useState("");
  const [rebuildLanguage, setRebuildLanguage] = useState("am");
  const [lastRealtimeAt, setLastRealtimeAt] = useState<number | null>(null);
  const [watchWindowUntil, setWatchWindowUntil] = useState<number>(0);
  const [fetchedAtMs, setFetchedAtMs] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const filterRef = useRef(filter);
  filterRef.current = filter;

  const load = useCallback(async (nextFilter: Filter) => {
    try {
      const res = await fetch(`/api/admin/captions?filter=${nextFilter}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not load captions");
        return;
      }
      setRows(data.rows ?? []);
      setEstimate(data.estimate ?? null);
      setProgress(data.progress ?? null);
      setBulk(data.bulk ?? null);
      setSpend(data.spend ?? null);
      setFetchedAtMs(Date.now());
      setError(null);

      const options = (data.allEpisodes ?? data.rows ?? []) as EpisodeOption[];
      const realOptions = options.filter((ep) => ep.hasRealVideo);
      setEpisodeOptions(realOptions);
      setTestEpisodeId((current) => current || realOptions[0]?.id || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load captions");
    } finally {
      setLoadingInitial(false);
    }
  }, []);

  useEffect(() => {
    void load(filter);
  }, [filter, load]);

  // Subscribe to Supabase Realtime if events are available; fall back to 3s polling while work is active.
  useEffect(() => {
    if (disableRealtime) return;
    let supabase: ReturnType<typeof createClient> | null = null;
    try {
      supabase = createClient();
    } catch {
      return;
    }
    const onChange = () => {
      setLastRealtimeAt(Date.now());
      void load(filterRef.current);
    };
    const channel = supabase
      .channel("admin-captions-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "caption_jobs" }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "caption_tracks" }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "caption_bulk_runs" }, onChange)
      .subscribe();

    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [disableRealtime, load]);

  const realtimeReceiving = realtimeIsFresh(lastRealtimeAt, nowMs);
  const recentlyTriggered = watchWindowUntil > nowMs;
  const bulkStale = isBulkRunStale(bulk, nowMs);
  const anyWork = (progress?.working ?? 0) > 0 || (bulk?.status === "running" && !bulkStale);
  const isPollingActive =
    shouldPollLiveUpdates({
      workingCount: (progress?.working ?? 0) + (recentlyTriggered ? 1 : 0),
      bulkStatus: bulkStale ? "stale" : bulk?.status,
      realtimeConnected: realtimeReceiving,
    });

  // 1s clock so elapsed time and time left keep moving between data updates.
  useEffect(() => {
    if (!anyWork && !recentlyTriggered) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [anyWork, recentlyTriggered]);

  useEffect(() => {
    if (!isPollingActive) return;
    const timer = window.setInterval(() => {
      void load(filterRef.current);
    }, LIVE_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [isPollingActive, load]);

  const busy = busyAction !== null;
  const runActive = bulk?.status === "running";
  const schemaUnavailable = estimate?.schemaReady === false;

  const aiDisabled = spend?.aiEnabled === false;
  const dailyBudgetReached = spend?.budgetReached === true;
  const spendBlockedReason = aiDisabled
    ? "Caption AI is disabled (CAPTIONS_AI_ENABLED=false) — jobs are waiting without failing."
    : dailyBudgetReached
      ? `${DAILY_BUDGET_PAUSED_LABEL} ($${(spend?.todayUsd ?? 0).toFixed(2)} of $${(spend?.dailyBudgetUsd ?? 5).toFixed(2)} spent today).`
      : null;

  const startDisabledReason = captionStartDisabledReason({
    loading: loadingInitial,
    schemaUnavailable,
    spendBlockedReason,
    busyAction,
    bulk,
    eligibleCount: estimate?.episodeCount ?? 0,
    nowMs,
  });

  const retryFailedDisabledReason = useMemo(() => {
    if (loadingInitial) return "Loading current episode status…";
    if (schemaUnavailable) return "Automatic captions require migration 038.";
    if (spendBlockedReason) return spendBlockedReason;
    if (busy) return `Waiting for "${busyAction}"…`;
    if (runActive && !bulkStale) return "A bulk run is in progress. Cancel it first, or wait for it to finish.";
    if ((progress?.failed ?? 0) === 0 && (estimate?.failedCount ?? 0) === 0) {
      return "There are no failed episodes to retry.";
    }
    return null;
  }, [loadingInitial, schemaUnavailable, spendBlockedReason, busy, busyAction, runActive, bulkStale, progress?.failed, estimate?.failedCount]);

  const testOneDisabledReason = useMemo(() => {
    if (loadingInitial) return "Loading episodes…";
    if (schemaUnavailable) return "Automatic captions require migration 038.";
    if (spendBlockedReason) return spendBlockedReason;
    if (busy) return `Waiting for "${busyAction}"…`;
    if (!testEpisodeId) return "Choose an episode from the dropdown first.";
    return null;
  }, [loadingInitial, schemaUnavailable, spendBlockedReason, busy, busyAction, testEpisodeId]);

  // Resume stays enabled while the daily budget is reached: the run continues once spend
  // is under the budget again, and pauses itself again if it is still over.
  const resumeDisabledReason = useMemo(() => {
    if (aiDisabled) return spendBlockedReason;
    if (busy) return `Waiting for "${busyAction}"…`;
    if (bulk?.status !== "paused") {
      return "Resume is only enabled when a bulk run is paused.";
    }
    return null;
  }, [aiDisabled, spendBlockedReason, busy, busyAction, bulk?.status]);

  const cancelDisabledReason = useMemo(() => {
    if (busy) return `Waiting for "${busyAction}"…`;
    if (bulk?.status !== "running" && bulk?.status !== "paused") {
      return "No active or paused bulk run to cancel.";
    }
    return null;
  }, [busy, busyAction, bulk?.status]);

  const rebuildDisabledReason = useMemo(() => {
    if (schemaUnavailable) return "Automatic captions require migration 038.";
    if (spendBlockedReason) return spendBlockedReason;
    if (busy) return `Waiting for "${busyAction}"…`;
    if (!rebuildSeriesId) return "Choose a series first to rebuild its saved translations.";
    return null;
  }, [schemaUnavailable, spendBlockedReason, busy, busyAction, rebuildSeriesId]);

  const runBulk = async (action?: "cancel" | "resume" | "test-one" | "retry-failed") => {
    const label = action ?? "start";
    setBusyAction(label);
    setError(null);
    try {
      const res = await fetch("/api/admin/captions/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          action === "test-one"
            ? { action, episodeId: testEpisodeId }
            : action
              ? { action }
              : {}
        ),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Caption action failed");
      if (action !== "cancel") {
        setWatchWindowUntil(Date.now() + 45_000);
      }
      await load(filterRef.current);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Caption action failed");
    } finally {
      setBusyAction(null);
    }
  };

  const totalEpisodes = progress?.totalEpisodes ?? 0;
  const segment = (count: number) => (totalEpisodes > 0 ? (count / totalEpisodes) * 100 : 0);
  const overallEtaSeconds =
    progress?.etaSeconds != null && fetchedAtMs
      ? Math.max(0, progress.etaSeconds - Math.round((nowMs - fetchedAtMs) / 1000))
      : progress?.etaSeconds ?? null;
  const overallEtaText = (progress?.working ?? 0) > 0 ? formatEtaShort(overallEtaSeconds) : null;
  const spendSoFarUsd = spend?.todayUsd ?? 0;
  const budgetUsd = spend?.dailyBudgetUsd ?? 5;
  const spendPercent = budgetUsd > 0 ? Math.min(100, (spendSoFarUsd / budgetUsd) * 100) : 100;
  const visibleDisabledReasons = [
    startDisabledReason ? `Start: ${startDisabledReason}` : null,
    retryFailedDisabledReason ? `Retry all failed: ${retryFailedDisabledReason}` : null,
    testOneDisabledReason ? `Test one episode: ${testOneDisabledReason}` : null,
    resumeDisabledReason ? `Resume: ${resumeDisabledReason}` : null,
    cancelDisabledReason ? `Cancel: ${cancelDisabledReason}` : null,
  ].filter((item): item is string => Boolean(item));

  return (
    <div className="space-y-6">
      {/* Top Progress & Controls Panel */}
      <div
        className="space-y-4 rounded-lg border border-white/[0.08] bg-white/[0.02] p-4 text-sm text-zinc-300"
        data-testid="overall-progress-panel"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-base font-semibold text-white">Caption all existing episodes</p>
            <p className="mt-0.5 text-xs text-zinc-400" data-testid="overall-progress-headline">
              {progress
                ? progress.headline
                : "Loading episode progress…"}
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] ${
              isPollingActive || realtimeReceiving
                ? "border-sky-400/40 bg-sky-500/10 text-sky-200"
                : "border-white/10 bg-white/[0.03] text-zinc-400"
            }`}
            data-testid="live-update-badge"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                isPollingActive || realtimeReceiving ? "animate-pulse bg-sky-400" : "bg-zinc-500"
              }`}
            />
            {realtimeReceiving
              ? "Live · Realtime connected"
              : isPollingActive
                ? "Live · updating every 3s"
                : "Idle · up to date"}
          </span>
        </div>

        {spendBlockedReason && (
          <div
            className="rounded-md border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
            data-testid="spend-guard-banner"
          >
            {dailyBudgetReached ? (
              <>
                <strong>{spendBlockedReason}</strong>
                {bulk?.status === "paused" ? " Press Resume to continue once the budget allows." : ""}
              </>
            ) : (
              <>
                <strong>Paused by spend guard:</strong> {spendBlockedReason}
              </>
            )}
          </div>
        )}

        {spend && (
          <div
            className="grid grid-cols-1 gap-2.5 rounded-md border border-white/[0.08] bg-black/30 p-3 text-xs sm:grid-cols-3"
            data-testid="ai-spend-summary"
          >
            <div>
              <p className="text-[11px] text-zinc-400">AI spend today (UTC)</p>
              <p className="mt-0.5 text-sm font-semibold text-white">
                ${spend.todayUsd.toFixed(2)}{" "}
                <span className="text-xs font-normal text-zinc-400">
                  / ${spend.dailyBudgetUsd.toFixed(2)} daily cap
                </span>
              </p>
              <p className="text-[11px] text-zinc-500">
                Anthropic ${spend.todayAnthropicUsd.toFixed(3)} · fal ${spend.todayFalUsd.toFixed(3)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-zinc-400">AI spend this month</p>
              <p className="mt-0.5 text-sm font-semibold text-white">
                ${spend.monthUsd.toFixed(2)}
              </p>
              <p className="text-[11px] text-zinc-500">
                Anthropic ${spend.monthAnthropicUsd.toFixed(3)} · fal ${spend.monthFalUsd.toFixed(3)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-zinc-400">Hard limits &amp; models</p>
              <p className="mt-0.5 text-[11px] text-zinc-200">
                AI: <strong>{spend.aiEnabled ? "enabled" : "disabled"}</strong> · Max 2 attempts/lang · 1 review pass
              </p>
              <p className="text-[11px] text-zinc-500">
                Translate: {spend.models.translation} · Checks: {spend.models.review}
              </p>
            </div>
          </div>
        )}

        {/* Single Overall Progress Bar: green published, blue working, red failed */}
        <div className="space-y-2" data-testid="overall-progress-bar">
          <div
            className="flex h-3 w-full overflow-hidden rounded-full bg-white/[0.08]"
            role="progressbar"
            aria-label="Episodes published"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress?.percent ?? 0}
          >
            <div
              className="h-full bg-emerald-500 transition-all duration-500"
              style={{ width: `${segment(progress?.published ?? 0)}%` }}
            />
            <div
              className="h-full animate-pulse bg-sky-400 transition-all duration-500"
              style={{ width: `${segment(progress?.working ?? 0)}%` }}
            />
            <div
              className="h-full bg-red-500/80 transition-all duration-500"
              style={{ width: `${segment(progress?.failed ?? 0)}%` }}
            />
          </div>

          <div
            className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-5"
            data-testid="overall-progress-stats"
          >
            <div className="rounded-md border border-white/[0.07] bg-white/[0.02] px-2.5 py-1.5">
              <p className="text-[11px] text-zinc-400">Published</p>
              <p className="font-semibold text-emerald-300">
                {progress?.published ?? 0}
                <span className="font-normal text-zinc-500"> / {totalEpisodes}</span>
              </p>
            </div>
            <div className="rounded-md border border-white/[0.07] bg-white/[0.02] px-2.5 py-1.5">
              <p className="text-[11px] text-zinc-400">Working</p>
              <p className="font-semibold text-sky-300">{progress?.working ?? 0}</p>
            </div>
            <div className="rounded-md border border-white/[0.07] bg-white/[0.02] px-2.5 py-1.5">
              <p className="text-[11px] text-zinc-400">Failed</p>
              <p className="font-semibold text-red-300">{progress?.failed ?? 0}</p>
            </div>
            <div className="rounded-md border border-white/[0.07] bg-white/[0.02] px-2.5 py-1.5">
              <p className="text-[11px] text-zinc-400">Time left</p>
              <p className="font-semibold tabular-nums text-white" data-testid="overall-time-left">
                {overallEtaText ?? ((progress?.working ?? 0) > 0 ? "estimating…" : "—")}
              </p>
            </div>
            <div
              className="col-span-2 rounded-md border border-white/[0.07] bg-white/[0.02] px-2.5 py-1.5 sm:col-span-1"
              data-testid="overall-spend-vs-budget"
              title={
                spend
                  ? `Anthropic $${spend.todayAnthropicUsd.toFixed(3)} + fal $${spend.todayFalUsd.toFixed(3)} today (UTC)`
                  : undefined
              }
            >
              <p className="text-[11px] text-zinc-400">AI spend today vs budget</p>
              <p
                className={`font-semibold tabular-nums ${
                  spend?.budgetReached ? "text-red-300" : spendPercent >= 80 ? "text-amber-300" : "text-white"
                }`}
              >
                ${spendSoFarUsd.toFixed(2)}
                <span className="font-normal text-zinc-500"> / ${budgetUsd.toFixed(2)}</span>
              </p>
              <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className={`h-full ${
                    spend?.budgetReached ? "bg-red-500" : spendPercent >= 80 ? "bg-amber-400" : "bg-emerald-500"
                  }`}
                  style={{ width: `${spendPercent}%` }}
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
            <span data-testid="per-language-counts">
              Per-language published:{" "}
              <strong className="font-medium text-zinc-200">
                EN {progress?.perLanguagePublished.en ?? 0}/{totalEpisodes}
              </strong>{" "}
              ·{" "}
              <strong className="font-medium text-zinc-200">
                ES {progress?.perLanguagePublished.es ?? 0}/{totalEpisodes}
              </strong>{" "}
              ·{" "}
              <strong className="font-medium text-zinc-200">
                AM {progress?.perLanguagePublished.am ?? 0}/{totalEpisodes}
              </strong>{" "}
              ·{" "}
              <strong className="font-medium text-zinc-200">
                SW {progress?.perLanguagePublished.sw ?? 0}/{totalEpisodes}
              </strong>
              {(progress?.publishedWithSuggestions ?? 0) > 0 && (
                <span className="ml-2 text-amber-300">
                  ({progress!.publishedWithSuggestions} with suggestions)
                </span>
              )}
            </span>

            <span data-testid="fal-cost-summary">
              fal cost so far:{" "}
              <strong className="text-white">
                ${(progress?.falCostSoFarUsd ?? 0).toFixed(2)}
              </strong>{" "}
              vs{" "}
              <strong className="text-zinc-200">
                ~${(estimate?.estimatedUsd ?? 0).toFixed(2)}
              </strong>{" "}
              remaining direct estimate
              {(estimate?.reusedTranscriptCount ?? 0) > 0 && (
                <span className="text-emerald-300">
                  {" "}
                  ({estimate!.reusedTranscriptCount} saved transcript
                  {estimate!.reusedTranscriptCount === 1 ? "" : "s"} reused for $0 fal)
                </span>
              )}
            </span>
          </div>
        </div>

        {schemaUnavailable ? (
          <p className="text-xs text-red-300">
            Automatic captions are unavailable until migration 038 is applied.
          </p>
        ) : (
          <p className="text-xs text-zinc-400">
            Queue ready: {estimate?.episodeCount ?? 0} episode
            {estimate?.episodeCount === 1 ? "" : "s"} ({estimate?.totalMinutes ?? 0} new audio
            minutes · up to {estimate?.concurrency ?? 8} episodes in parallel · audio cleaning
            used only as fallback; if needed, up to $
            {(estimate?.estimatedWithAudioCleanUsd ?? 0).toFixed(2)}). Anthropic translation is
            billed separately.
          </p>
        )}

        {(estimate?.skipped?.length ?? 0) > 0 && (
          <details className="text-xs text-amber-300">
            <summary className="cursor-pointer">
              Skipping {estimate!.skipped!.length} episodes with no video on Bunny
            </summary>
            <p className="mt-1 text-amber-200/80">{estimate!.skipped![0].reason}</p>
            <ul className="mt-1 space-y-0.5 text-amber-200/70">
              {Object.entries(
                estimate!.skipped!.reduce<Record<string, number[]>>((groups, item) => {
                  (groups[item.seriesTitle] ??= []).push(item.episodeNumber);
                  return groups;
                }, {})
              ).map(([title, numbers]) => (
                <li key={title}>
                  {title}: episodes {numbers.join(", ")}
                </li>
              ))}
            </ul>
          </details>
        )}

        {/* Primary Action Buttons — every button explains why it is disabled */}
        <div className="space-y-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="start-bulk-btn"
              disabled={Boolean(startDisabledReason)}
              title={
                startDisabledReason ??
                `Start captioning ${estimate?.episodeCount ?? 0} episodes (reuses saved transcripts)`
              }
              onClick={() => void runBulk()}
              className="rounded-md bg-obsidian-red px-3.5 py-1.5 text-xs font-medium text-white hover:bg-obsidian-red/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Start ({estimate?.episodeCount ?? 0})
            </button>

            <button
              type="button"
              data-testid="retry-all-failed-btn"
              disabled={Boolean(retryFailedDisabledReason)}
              title={
                retryFailedDisabledReason ??
                `Retry all ${progress?.failed ?? estimate?.failedCount ?? 0} failed episodes`
              }
              onClick={() => void runBulk("retry-failed")}
              className="rounded-md border border-red-400/40 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-200 hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Retry all failed ({progress?.failed ?? estimate?.failedCount ?? 0})
            </button>

            <select
              value={testEpisodeId}
              onChange={(event) => setTestEpisodeId(event.target.value)}
              aria-label="Choose episode to test"
              className="max-w-xs rounded-md border border-white/15 bg-black px-2.5 py-1.5 text-xs text-zinc-200"
            >
              <option value="">Choose episode</option>
              {episodeOptions.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.seriesTitle} · #{row.episodeNumber} {row.title}
                </option>
              ))}
            </select>

            <button
              type="button"
              data-testid="test-one-btn"
              disabled={Boolean(testOneDisabledReason)}
              title={testOneDisabledReason ?? "Run captioning on the selected single episode"}
              onClick={() => void runBulk("test-one")}
              className="rounded-md border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs text-white hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-45"
            >
              Test one episode
            </button>

            <button
              type="button"
              disabled={Boolean(resumeDisabledReason)}
              title={resumeDisabledReason ?? "Resume paused bulk run"}
              onClick={() => void runBulk("resume")}
              className="rounded-md border border-white/15 px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Resume
            </button>

            <button
              type="button"
              disabled={Boolean(cancelDisabledReason)}
              title={cancelDisabledReason ?? "Cancel running bulk run"}
              onClick={() => void runBulk("cancel")}
              className="rounded-md border border-white/15 px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Cancel
            </button>
          </div>

          {/* Every disabled button's reason, visible without hovering */}
          {visibleDisabledReasons.length > 0 && (
            <ul
              className="space-y-0.5 text-[11px] text-zinc-500"
              data-testid="disabled-reasons-note"
            >
              {visibleDisabledReasons.map((reason) => (
                <li key={reason}>
                  <span className="text-zinc-400">Disabled —</span> {reason}
                </li>
              ))}
            </ul>
          )}
          {bulkStale && (
            <p className="text-[11px] text-amber-300" data-testid="stale-run-note">
              The last bulk run stopped making progress over 10 minutes ago. Start will replace it.
            </p>
          )}
        </div>

        {/* Rebuild Translations Row */}
        <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
          <select
            value={rebuildSeriesId}
            onChange={(event) => setRebuildSeriesId(event.target.value)}
            aria-label="Choose series to rebuild translations"
            className="rounded-md border border-white/15 bg-black px-2.5 py-1.5 text-xs text-zinc-200"
          >
            <option value="">Choose series to rebuild</option>
            {Array.from(
              new Map(episodeOptions.map((row) => [row.seriesId, row.seriesTitle])).entries()
            ).map(([id, title]) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
          <select
            value={rebuildLanguage}
            onChange={(event) => setRebuildLanguage(event.target.value)}
            aria-label="Choose translation language"
            className="rounded-md border border-white/15 bg-black px-2.5 py-1.5 text-xs text-zinc-200"
          >
            <option value="es">ES</option>
            <option value="am">AM</option>
            <option value="sw">SW</option>
            <option value="">All translations</option>
          </select>
          <button
            type="button"
            disabled={Boolean(rebuildDisabledReason)}
            title={
              rebuildDisabledReason ??
              "Rebuild translations from saved transcripts without re-running fal transcription"
            }
            onClick={async () => {
              setBusyAction("rebuild-translations");
              setError(null);
              try {
                const res = await fetch("/api/admin/captions/bulk", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    action: "rebuild-translations",
                    seriesId: rebuildSeriesId,
                    language: rebuildLanguage || undefined,
                  }),
                });
                const data = await res.json();
                if (res.status === 409 && data.needsConfirmation) {
                  const confirmed = window.confirm(
                    "Some translations were edited by hand. Rebuild and overwrite those tracks?"
                  );
                  if (!confirmed) return;
                  const retry = await fetch("/api/admin/captions/bulk", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      action: "rebuild-translations",
                      seriesId: rebuildSeriesId,
                      language: rebuildLanguage || undefined,
                      overwriteManual: true,
                    }),
                  });
                  const retryData = await retry.json();
                  if (!retry.ok) throw new Error(retryData.error ?? "Rebuild failed");
                } else if (!res.ok) {
                  throw new Error(data.error ?? "Rebuild failed");
                }
                setWatchWindowUntil(Date.now() + 45_000);
                await load(filterRef.current);
              } catch (err) {
                setError(err instanceof Error ? err.message : "Rebuild failed");
              } finally {
                setBusyAction(null);
              }
            }}
            className="rounded-md border border-white/15 px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-45"
          >
            Rebuild translations
          </button>
          {rebuildDisabledReason && (
            <span className="text-[11px] text-zinc-500">{rebuildDisabledReason}</span>
          )}
        </div>
      </div>

      {/* Finished / Paused / Cancelled Bulk Run Summary Card */}
      {bulk?.summary && bulk.status !== "running" && (
        <div
          className="space-y-3 rounded-lg border border-white/12 bg-zinc-950/80 p-4 text-sm"
          data-testid="bulk-run-summary"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-white">
                {bulk.status === "completed"
                  ? "Bulk run finished"
                  : bulk.status === "paused"
                    ? "Bulk run paused"
                    : "Bulk run cancelled"}
                {bulk.summary.completedAt && (
                  <span className="ml-2 text-xs font-normal text-zinc-500">
                    {new Date(bulk.summary.completedAt).toLocaleString()}
                  </span>
                )}
              </p>
              {bulk.pauseReason && (
                <p className="mt-0.5 text-xs text-amber-300">
                  Paused reason: {bulk.pauseReason}
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={Boolean(retryFailedDisabledReason)}
              title={
                retryFailedDisabledReason ??
                `Retry all ${bulk.summary.failed || progress?.failed || 0} failed episodes`
              }
              onClick={() => void runBulk("retry-failed")}
              className="rounded-md bg-obsidian-red px-3 py-1.5 text-xs font-medium text-white hover:bg-obsidian-red/90 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Retry all failed ({progress?.failed ?? bulk.summary.failed})
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="rounded-md border border-white/[0.07] bg-white/[0.02] p-2.5">
              <p className="text-[11px] text-zinc-400">Published cleanly</p>
              <p className="mt-0.5 text-lg font-semibold text-emerald-300">
                {Math.max(0, bulk.summary.published - bulk.summary.publishedWithSuggestions)}
              </p>
            </div>
            <div className="rounded-md border border-white/[0.07] bg-white/[0.02] p-2.5">
              <p className="text-[11px] text-zinc-400">Published w/ suggestions</p>
              <p className="mt-0.5 text-lg font-semibold text-amber-300">
                {bulk.summary.publishedWithSuggestions}
              </p>
            </div>
            <div className="rounded-md border border-white/[0.07] bg-white/[0.02] p-2.5">
              <p className="text-[11px] text-zinc-400">Failed</p>
              <p className="mt-0.5 text-lg font-semibold text-red-300">
                {bulk.summary.failed}
              </p>
            </div>
            <div className="rounded-md border border-white/[0.07] bg-white/[0.02] p-2.5">
              <p className="text-[11px] text-zinc-400">Total time</p>
              <p className="mt-0.5 text-lg font-semibold text-white">
                {formatDurationCompact(bulk.summary.totalDurationSeconds)}
              </p>
            </div>
            <div className="rounded-md border border-white/[0.07] bg-white/[0.02] p-2.5">
              <p className="text-[11px] text-zinc-400">Total cost</p>
              <p className="mt-0.5 text-lg font-semibold text-white">
                ${(bulk.summary.totalFalCostUsd + (bulk.summary.totalAiCostUsd ?? 0)).toFixed(2)}
              </p>
              <p className="text-[10px] text-zinc-500">
                fal ${bulk.summary.totalFalCostUsd.toFixed(2)} · AI $
                {(bulk.summary.totalAiCostUsd ?? 0).toFixed(2)}
              </p>
            </div>
          </div>
          {retryFailedDisabledReason && bulk.summary.failed > 0 && (
            <p className="text-[11px] text-zinc-500">
              Retry all failed is disabled: {retryFailedDisabledReason}
            </p>
          )}

          {bulk.summary.failedReasons.length > 0 && (
            <div className="rounded-md border border-red-500/20 bg-red-500/[0.05] px-3 py-2 text-xs">
              <p className="font-medium text-red-200">Failure reasons:</p>
              <ul className="mt-1 space-y-0.5 text-red-300/90">
                {bulk.summary.failedReasons.map((item) => (
                  <li key={item.reason}>
                    {item.count}× {item.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: "all", label: `All (${rows.length})` },
              { id: "working", label: `Working (${progress?.working ?? 0})` },
              { id: "published", label: `Published (${progress?.published ?? 0})` },
              {
                id: "suggestions",
                label: `Suggestions (${progress?.publishedWithSuggestions ?? 0})`,
              },
              { id: "failed", label: `Failed (${progress?.failed ?? 0})` },
              { id: "missing", label: `Not started (${progress?.notStarted ?? 0})` },
            ] as Array<{ id: Filter; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilter(item.id)}
              className={`rounded-md border px-3 py-1.5 text-xs transition ${
                filter === item.id
                  ? "border-obsidian-red bg-obsidian-red/10 text-white"
                  : "border-white/10 text-zinc-400 hover:border-white/25 hover:text-zinc-200"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Chip Color Legend */}
      <CaptionChipLegend />

      {error && (
        <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
          {error}
        </div>
      )}

      {/* Episode List */}
      <ul className="divide-y divide-white/[0.08] rounded-lg border border-white/[0.08]">
        {rows.map((row) => (
          <li
            key={row.id}
            data-testid={`caption-row-${row.id}`}
            className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium text-white">
                  {row.seriesTitle} · #{row.episodeNumber} {row.title}
                </p>
                {row.hasRealVideo && (
                  <span
                    className="rounded border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-zinc-400"
                    data-testid={`episode-spend-${row.id}`}
                    title={`Anthropic: $${(row.episodeSpend?.anthropicUsd ?? 0).toFixed(4)} · fal: $${(row.episodeSpend?.falUsd ?? 0).toFixed(4)}`}
                  >
                    AI spend: ${(row.episodeSpend?.totalUsd ?? 0).toFixed(3)}
                  </span>
                )}
              </div>
              <CaptionStatusChips
                episodeId={row.id}
                status={row.status}
                hasRealVideo={row.hasRealVideo}
                fetchedAtMs={fetchedAtMs}
                nowMs={nowMs}
                onChanged={() => {
                  setWatchWindowUntil(Date.now() + 45_000);
                  void load(filterRef.current);
                }}
              />
            </div>

            <div className="flex shrink-0 items-center gap-3 pt-0.5">
              {row.hasRealVideo ? (
                <Link
                  href={`/watch/${row.id}?captions=on`}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid={`watch-with-captions-${row.id}`}
                  className="rounded border border-white/15 bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-zinc-200 hover:border-white/30 hover:text-white"
                >
                  Watch
                </Link>
              ) : (
                <span
                  title="Disabled because this episode has no video uploaded to Bunny yet."
                  className="cursor-not-allowed rounded border border-white/[0.07] px-2.5 py-1 text-xs text-zinc-600"
                >
                  Watch (no video)
                </span>
              )}
              <Link
                href={`/admin/episodes/${row.id}/captions`}
                className="text-xs text-obsidian-red hover:underline"
              >
                Edit captions
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
