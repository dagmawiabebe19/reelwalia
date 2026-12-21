import "server-only";

import type Anthropic from "@anthropic-ai/sdk";
import { getAnthropic } from "@/lib/chat/memory";
import { isAnthropicBillingError, isRateLimitError } from "@/lib/captions/auto/errors";
import { isMissingCaptionSchema } from "@/lib/captions/auto/schema";
import type {
  CaptionAiUsageEvent,
  CaptionGlossary,
  CaptionTranscript,
} from "@/lib/captions/auto/types";
import { createAdminClient } from "@/lib/supabase/admin";

export const DEFAULT_DAILY_BUDGET_USD = 5;
export const DEFAULT_TRANSLATION_MODEL = "claude-sonnet-5";
export const DEFAULT_CHECK_MODEL = "claude-haiku-4-5";

export type CaptionAiStep =
  | "translate"
  | "review"
  | "source_check"
  | "speaker_address"
  | "cast_notes";

export interface ModelRatesPerMTok {
  inputUsd: number;
  outputUsd: number;
  cacheWriteUsd: number;
  cacheReadUsd: number;
}

export class CaptionsPausedError extends Error {
  readonly code: "ai_disabled" | "daily_budget_reached";

  constructor(code: "ai_disabled" | "daily_budget_reached", message: string) {
    super(message);
    this.name = "CaptionsPausedError";
    this.code = code;
  }
}

export function isCaptionsPausedError(error: unknown): error is CaptionsPausedError {
  return (
    error instanceof CaptionsPausedError ||
    (Boolean(error) &&
      typeof error === "object" &&
      (error as { name?: string }).name === "CaptionsPausedError")
  );
}

export function isCaptionsAiEnabled(): boolean {
  const raw = process.env.CAPTIONS_AI_ENABLED?.trim().toLowerCase();
  if (!raw) return true;
  if (raw === "false" || raw === "0" || raw === "no" || raw === "off") return false;
  return true;
}

export function getCaptionsDailyBudgetUsd(): number {
  const raw = process.env.CAPTIONS_DAILY_BUDGET_USD?.trim();
  if (!raw) return DEFAULT_DAILY_BUDGET_USD;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_DAILY_BUDGET_USD;
  return Math.round(parsed * 10000) / 10000;
}

export function captionTranslationModel(): string {
  return process.env.CAPTION_TRANSLATION_MODEL?.trim() || DEFAULT_TRANSLATION_MODEL;
}

export function captionReviewModel(): string {
  return process.env.CAPTION_REVIEW_MODEL?.trim() || DEFAULT_CHECK_MODEL;
}

export function captionSourceCheckModel(): string {
  return process.env.CAPTION_SOURCE_CHECK_MODEL?.trim() || DEFAULT_CHECK_MODEL;
}

export function captionSpeakerModel(): string {
  return process.env.CAPTION_SPEAKER_MODEL?.trim() || DEFAULT_CHECK_MODEL;
}

export function captionCastModel(): string {
  return process.env.CAPTION_CAST_MODEL?.trim() || DEFAULT_CHECK_MODEL;
}

export function getConfiguredCaptionModels() {
  return {
    translation: captionTranslationModel(),
    review: captionReviewModel(),
    sourceCheck: captionSourceCheckModel(),
    speaker: captionSpeakerModel(),
    cast: captionCastModel(),
  };
}

export function getModelRatesPerMTok(model: string): ModelRatesPerMTok {
  const lower = model.trim().toLowerCase();
  if (lower.includes("haiku")) {
    return {
      inputUsd: 1.0,
      outputUsd: 5.0,
      cacheWriteUsd: 1.25,
      cacheReadUsd: 0.1,
    };
  }
  if (lower.includes("opus") || lower.includes("mythos")) {
    return {
      inputUsd: 15.0,
      outputUsd: 75.0,
      cacheWriteUsd: 18.75,
      cacheReadUsd: 1.5,
    };
  }
  return {
    inputUsd: 3.0,
    outputUsd: 15.0,
    cacheWriteUsd: 3.75,
    cacheReadUsd: 0.3,
  };
}

export function computeAnthropicUsageCostUsd(params: {
  model: string;
  inputTokens?: number | null;
  outputTokens?: number | null;
  cacheWriteTokens?: number | null;
  cacheReadTokens?: number | null;
}): number {
  const rates = getModelRatesPerMTok(params.model);
  const input = Math.max(0, Number(params.inputTokens ?? 0));
  const output = Math.max(0, Number(params.outputTokens ?? 0));
  const cacheWrite = Math.max(0, Number(params.cacheWriteTokens ?? 0));
  const cacheRead = Math.max(0, Number(params.cacheReadTokens ?? 0));
  const total =
    (input * rates.inputUsd +
      output * rates.outputUsd +
      cacheWrite * rates.cacheWriteUsd +
      cacheRead * rates.cacheReadUsd) /
    1_000_000;
  return Math.round(total * 1_000_000) / 1_000_000;
}

export function assertTestModeAllowsLiveSpend(provider: "anthropic" | "fal"): void {
  const inTest =
    process.env.VITEST === "true" ||
    Boolean(process.env.VITEST) ||
    process.env.NODE_ENV === "test";
  if (inTest && process.env.LIVE_AI !== "1") {
    throw new Error(
      `Live ${provider} API calls are blocked during tests. Set LIVE_AI=1 explicitly to run live proof tests.`
    );
  }
}

type MockableAnthropicClient = {
  messages: {
    create: (
      params: Anthropic.MessageCreateParamsNonStreaming
    ) => Promise<Anthropic.Message>;
  };
};

let injectedAnthropicForTests: MockableAnthropicClient | null = null;

export function setCaptionAnthropicClientForTests(
  client: MockableAnthropicClient | null
): void {
  injectedAnthropicForTests = client;
}

// Per-job mutex so parallel ES/AM/SW tracks never clobber each other's transcript JSONB updates.
const jobLocks = new Map<string, Promise<unknown>>();

export async function withCaptionJobTranscriptLock<T>(
  jobId: string,
  fn: () => Promise<T>
): Promise<T> {
  const previous = jobLocks.get(jobId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => current, () => current);
  jobLocks.set(jobId, chained);

  await previous.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (jobLocks.get(jobId) === chained) {
      jobLocks.delete(jobId);
    }
  }
}

interface TrackedMemEvent {
  key: string;
  episodeId?: string;
  event: CaptionAiUsageEvent;
  recordedAtMs: number;
}

const recentInProcessEvents: TrackedMemEvent[] = [];

export function clearInProcessSpendEventsForTests(): void {
  recentInProcessEvents.length = 0;
}

function eventSignature(event: CaptionAiUsageEvent): string {
  return `${event.provider}|${event.step}|${event.model}|${event.created_at}|${event.cost_usd}`;
}

function pruneRecentMemEvents(nowMs = Date.now()): void {
  for (let i = recentInProcessEvents.length - 1; i >= 0; i--) {
    if (nowMs - recentInProcessEvents[i].recordedAtMs > 30_000) {
      recentInProcessEvents.splice(i, 1);
    }
  }
}

export interface EpisodeSpendBreakdown {
  anthropicUsd: number;
  falUsd: number;
  totalUsd: number;
}

export interface CaptionSpendSummary {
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
  perEpisodeUsd: Record<string, EpisodeSpendBreakdown>;
  models: ReturnType<typeof getConfiguredCaptionModels>;
}

function roundUsd(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export async function getCaptionSpendSummary(nowMs = Date.now()): Promise<CaptionSpendSummary> {
  const aiEnabled = isCaptionsAiEnabled();
  const dailyBudgetUsd = getCaptionsDailyBudgetUsd();
  const models = getConfiguredCaptionModels();
  const nowIso = new Date(nowMs).toISOString();
  const todayPrefix = nowIso.slice(0, 10); // YYYY-MM-DD (UTC)
  const monthPrefix = nowIso.slice(0, 7); // YYYY-MM (UTC)

  const perEpisodeUsd: Record<string, EpisodeSpendBreakdown> = {};
  const seenKeys = new Set<string>();

  let todayAnthropicUsd = 0;
  let todayFalUsd = 0;
  let monthAnthropicUsd = 0;
  let monthFalUsd = 0;
  let totalAnthropicUsd = 0;
  let totalFalUsd = 0;

  const addEvent = (episodeId: string | undefined, event: CaptionAiUsageEvent, key: string) => {
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    const cost = Math.max(0, Number(event.cost_usd ?? 0));
    if (!Number.isFinite(cost) || cost <= 0) return;
    const created = String(event.created_at ?? "");
    const isToday = created.startsWith(todayPrefix);
    const isMonth = created.startsWith(monthPrefix);

    if (event.provider === "fal") {
      totalFalUsd += cost;
      if (isMonth) monthFalUsd += cost;
      if (isToday) todayFalUsd += cost;
    } else {
      totalAnthropicUsd += cost;
      if (isMonth) monthAnthropicUsd += cost;
      if (isToday) todayAnthropicUsd += cost;
    }

    if (episodeId) {
      const bucket = (perEpisodeUsd[episodeId] ??= {
        anthropicUsd: 0,
        falUsd: 0,
        totalUsd: 0,
      });
      if (event.provider === "fal") bucket.falUsd += cost;
      else bucket.anthropicUsd += cost;
      bucket.totalUsd = bucket.anthropicUsd + bucket.falUsd;
    }
  };

  try {
    const admin = createAdminClient();
    const [jobsRes, seriesRes] = await Promise.all([
      admin
        .from("caption_jobs")
        .select("id, episode_id, created_at, updated_at, transcript"),
      admin.from("series").select("id, caption_glossary"),
    ]);

    if (!jobsRes.error && Array.isArray(jobsRes.data)) {
      for (const row of jobsRes.data) {
        const episodeId = String((row as { episode_id?: string }).episode_id ?? "");
        const transcript = ((row as { transcript?: CaptionTranscript | null }).transcript ??
          null) as CaptionTranscript | null;
        const events = Array.isArray(transcript?.ai_usage_events)
          ? transcript!.ai_usage_events!
          : [];
        let hasFalEvent = false;
        for (const ev of events) {
          if (ev.provider === "fal") hasFalEvent = true;
          addEvent(episodeId, ev, `${episodeId}|${eventSignature(ev)}`);
        }
        // Include historical fal_cost_usd for episodes recorded before ai_usage_events existed.
        if (!hasFalEvent && typeof transcript?.fal_cost_usd === "number" && transcript.fal_cost_usd > 0) {
          const fallbackTs = String(
            transcript.job_started_at ??
              (row as { updated_at?: string }).updated_at ??
              (row as { created_at?: string }).created_at ??
              ""
          );
          const legacyEvent: CaptionAiUsageEvent = {
            provider: "fal",
            step: "scribe",
            model: "fal-ai/elevenlabs/speech-to-text/scribe-v2",
            cost_usd: transcript.fal_cost_usd,
            created_at: fallbackTs,
          };
          addEvent(episodeId, legacyEvent, `${episodeId}|legacy_fal|${transcript.fal_cost_usd}`);
        }
      }
    }

    if (!seriesRes.error && Array.isArray(seriesRes.data)) {
      for (const sRow of seriesRes.data) {
        const seriesId = String((sRow as { id?: string }).id ?? "");
        const glossary = ((sRow as { caption_glossary?: CaptionGlossary | null }).caption_glossary ??
          null) as CaptionGlossary | null;
        const castEvents = Array.isArray(glossary?.cast_meta?.ai_usage_events)
          ? glossary!.cast_meta!.ai_usage_events!
          : [];
        for (const ev of castEvents) {
          addEvent(undefined, ev, `series:${seriesId}|${eventSignature(ev)}`);
        }
      }
    }
  } catch {
    // Allow pure unit tests with minimal DB mocks to keep functioning.
  }

  pruneRecentMemEvents(nowMs);
  for (const item of recentInProcessEvents) {
    addEvent(item.episodeId, item.event, item.key);
  }

  for (const epId of Object.keys(perEpisodeUsd)) {
    perEpisodeUsd[epId] = {
      anthropicUsd: roundUsd(perEpisodeUsd[epId].anthropicUsd, 4),
      falUsd: roundUsd(perEpisodeUsd[epId].falUsd, 4),
      totalUsd: roundUsd(perEpisodeUsd[epId].totalUsd, 4),
    };
  }

  const todayUsd = roundUsd(todayAnthropicUsd + todayFalUsd, 4);
  const monthUsd = roundUsd(monthAnthropicUsd + monthFalUsd, 4);
  const totalUsd = roundUsd(totalAnthropicUsd + totalFalUsd, 4);
  const remainingDailyUsd = roundUsd(Math.max(0, dailyBudgetUsd - todayUsd), 4);
  const budgetReached = todayUsd >= dailyBudgetUsd;

  return {
    aiEnabled,
    dailyBudgetUsd,
    remainingDailyUsd,
    budgetReached,
    todayUsd,
    todayAnthropicUsd: roundUsd(todayAnthropicUsd, 4),
    todayFalUsd: roundUsd(todayFalUsd, 4),
    monthUsd,
    monthAnthropicUsd: roundUsd(monthAnthropicUsd, 4),
    monthFalUsd: roundUsd(monthFalUsd, 4),
    totalUsd,
    totalAnthropicUsd: roundUsd(totalAnthropicUsd, 4),
    totalFalUsd: roundUsd(totalFalUsd, 4),
    perEpisodeUsd,
    models,
  };
}

export function dailyBudgetPauseMessage(summary: { todayUsd: number; dailyBudgetUsd: number }): string {
  return `Paused: daily budget reached ($${summary.todayUsd.toFixed(2)} of $${summary.dailyBudgetUsd.toFixed(2)} spent today). Press Resume after the budget resets at midnight UTC or is raised.`;
}

export async function pauseActiveBulkRuns(reason: string): Promise<void> {
  try {
    const admin = createAdminClient();
    const updated = await admin
      .from("caption_bulk_runs")
      .update({
        status: "paused",
        pause_reason: reason,
        updated_at: new Date().toISOString(),
      })
      .eq("status", "running");

    if (updated.error && !isMissingCaptionSchema(updated.error)) {
      await admin
        .from("caption_bulk_runs")
        .update({ status: "cancelled", updated_at: new Date().toISOString() })
        .eq("status", "running");
    }
  } catch {
    // Ignore when mocked DB does not implement caption_bulk_runs.
  }
}

export async function assertCaptionBudgetAvailable(): Promise<CaptionSpendSummary> {
  const summary = await getCaptionSpendSummary();
  if (summary.budgetReached) {
    const message = dailyBudgetPauseMessage(summary);
    await pauseActiveBulkRuns(message);
    throw new CaptionsPausedError("daily_budget_reached", message);
  }
  return summary;
}

export async function recordCaptionUsageEvent(params: {
  jobId?: string | null;
  episodeId?: string | null;
  seriesId?: string | null;
  event: CaptionAiUsageEvent;
}): Promise<void> {
  const keyPrefix = params.episodeId
    ? params.episodeId
    : params.seriesId
      ? `series:${params.seriesId}`
      : "global";
  const key = `${keyPrefix}|${eventSignature(params.event)}`;
  recentInProcessEvents.push({
    key,
    episodeId: params.episodeId ?? undefined,
    event: params.event,
    recordedAtMs: Date.now(),
  });

  try {
    const admin = createAdminClient();
    if (params.jobId || params.episodeId) {
      let targetJobId = params.jobId ?? null;
      if (!targetJobId && params.episodeId) {
        const { data: found } = await admin
          .from("caption_jobs")
          .select("id")
          .eq("episode_id", params.episodeId)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        targetJobId = (found as { id?: string } | null)?.id ?? null;
      }

      if (targetJobId) {
        await withCaptionJobTranscriptLock(targetJobId, async () => {
          const { data: row } = await admin
            .from("caption_jobs")
            .select("transcript")
            .eq("id", targetJobId!)
            .maybeSingle();
          const current = ((row as { transcript?: CaptionTranscript | null } | null)?.transcript ?? {
            text: "",
            language_code: "",
            language_probability: 0,
            words: [],
          }) as CaptionTranscript;
          const prevEvents = Array.isArray(current.ai_usage_events)
            ? current.ai_usage_events
            : [];
          const nextEvents = [...prevEvents, params.event];
          const prevAi = Number(current.ai_cost_usd ?? 0);
          const prevFal = Number(current.fal_cost_usd ?? 0);
          const nextTranscript: CaptionTranscript = {
            ...current,
            ai_usage_events: nextEvents,
            ai_cost_usd:
              params.event.provider === "anthropic"
                ? roundUsd(prevAi + params.event.cost_usd, 6)
                : prevAi,
            fal_cost_usd:
              params.event.provider === "fal"
                ? roundUsd(prevFal + params.event.cost_usd, 6)
                : prevFal,
          };
          await admin
            .from("caption_jobs")
            .update({ transcript: nextTranscript })
            .eq("id", targetJobId!);
        });
      }
    } else if (params.seriesId) {
      const { data: sRow } = await admin
        .from("series")
        .select("caption_glossary")
        .eq("id", params.seriesId)
        .maybeSingle();
      const glossary = ((sRow as { caption_glossary?: CaptionGlossary | null } | null)
        ?.caption_glossary ?? { terms: [] }) as CaptionGlossary;
      const prevMeta = glossary.cast_meta ?? {
        generated_at: params.event.created_at,
        episode_numbers: [],
        transcript_hash: "",
      };
      const prevEvents = Array.isArray(prevMeta.ai_usage_events)
        ? prevMeta.ai_usage_events
        : [];
      await admin
        .from("series")
        .update({
          caption_glossary: {
            ...glossary,
            cast_meta: {
              ...prevMeta,
              ai_usage_events: [...prevEvents, params.event],
            },
          },
        })
        .eq("id", params.seriesId);
    }
  } catch {
    // Keep non-fatal if mocked test DB omits optional columns.
  }

  // If this call pushed today's spend to or above the daily budget, pause active bulk runs right away.
  const updatedSummary = await getCaptionSpendSummary();
  if (updatedSummary.budgetReached) {
    await pauseActiveBulkRuns(dailyBudgetPauseMessage(updatedSummary));
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function callCaptionAnthropic(params: {
  step: CaptionAiStep;
  model: string;
  maxTokens: number;
  systemPrompt?: string;
  userPrompt: string;
  tools?: Anthropic.Tool[];
  toolChoice?: Anthropic.ToolChoice;
  jobId?: string | null;
  episodeId?: string | null;
  seriesId?: string | null;
}): Promise<Anthropic.Message> {
  if (!isCaptionsAiEnabled()) {
    throw new CaptionsPausedError(
      "ai_disabled",
      "Caption AI is disabled (CAPTIONS_AI_ENABLED=false) — jobs are waiting."
    );
  }

  await assertCaptionBudgetAvailable();

  const client: MockableAnthropicClient = injectedAnthropicForTests ?? (() => {
    assertTestModeAllowsLiveSpend("anthropic");
    return getAnthropic();
  })();

  const toolsWithCache = params.tools?.length
    ? params.tools.map((tool, index) =>
        index === params.tools!.length - 1
          ? ({ ...tool, cache_control: { type: "ephemeral" } } as Anthropic.Tool)
          : tool
      )
    : undefined;

  const createParams: Anthropic.MessageCreateParamsNonStreaming = {
    model: params.model,
    max_tokens: params.maxTokens,
    ...(params.systemPrompt
      ? {
          system: [
            {
              type: "text",
              text: params.systemPrompt,
              cache_control: { type: "ephemeral" },
            },
          ],
        }
      : {}),
    ...(toolsWithCache ? { tools: toolsWithCache } : {}),
    ...(params.toolChoice ? { tool_choice: params.toolChoice } : {}),
    messages: [{ role: "user", content: params.userPrompt }],
  };

  let lastError: unknown;
  for (let attempt = 0; attempt <= 2; attempt++) {
    try {
      const response = await client.messages.create(createParams);
      const usage = response.usage as {
        input_tokens?: number | null;
        output_tokens?: number | null;
        cache_creation_input_tokens?: number | null;
        cache_read_input_tokens?: number | null;
      } | null;

      const costUsd = computeAnthropicUsageCostUsd({
        model: params.model,
        inputTokens: usage?.input_tokens ?? 0,
        outputTokens: usage?.output_tokens ?? 0,
        cacheWriteTokens: usage?.cache_creation_input_tokens ?? 0,
        cacheReadTokens: usage?.cache_read_input_tokens ?? 0,
      });

      await recordCaptionUsageEvent({
        jobId: params.jobId,
        episodeId: params.episodeId,
        seriesId: params.seriesId,
        event: {
          provider: "anthropic",
          step: params.step,
          model: params.model,
          input_tokens: Math.max(0, Number(usage?.input_tokens ?? 0)),
          output_tokens: Math.max(0, Number(usage?.output_tokens ?? 0)),
          cache_write_tokens: Math.max(0, Number(usage?.cache_creation_input_tokens ?? 0)),
          cache_read_tokens: Math.max(0, Number(usage?.cache_read_input_tokens ?? 0)),
          cost_usd: costUsd,
          created_at: new Date().toISOString(),
        },
      });

      return response;
    } catch (error) {
      lastError = error;
      if (isCaptionsPausedError(error)) throw error;
      const msg = error instanceof Error ? error.message : String(error);
      if (isAnthropicBillingError(msg)) throw error;
      if (isRateLimitError(error) && attempt < 2) {
        await sleep(Math.min(10_000, 1500 * 2 ** attempt));
        continue;
      }
      throw error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Anthropic request failed");
}
