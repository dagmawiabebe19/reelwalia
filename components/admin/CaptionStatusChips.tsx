"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  LIVE_POLL_INTERVAL_MS,
  formatDurationCompact,
  formatEtaShort,
  liveElapsedAndEta,
  type ChipVisualState,
  type EpisodeProgressSnapshot,
} from "@/lib/captions/auto/progress";
import { plainEnglishCaptionIssue, warningCaptionIssues } from "@/lib/captions/auto/quality";
import type { AutoCaptionLanguage } from "@/lib/captions/auto/types";

const LANGS: ReadonlyArray<{ code: AutoCaptionLanguage; label: string }> = [
  { code: "en", label: "EN" },
  { code: "es", label: "ES" },
  { code: "am", label: "AM" },
  { code: "sw", label: "SW" },
];

export interface ClientCaptionStatus {
  episodeId: string;
  videoVersion: string | null;
  hasRealVideo?: boolean;
  jobStatus: string | null;
  jobError: string | null;
  startedAt: string | null;
  languages: Record<AutoCaptionLanguage, string>;
  languageIssues: Record<AutoCaptionLanguage, string[]>;
  languageReasons: Record<AutoCaptionLanguage, string | null>;
  progress?: EpisodeProgressSnapshot;
}

function chipClasses(state: ChipVisualState): string {
  switch (state) {
    case "working":
      return "animate-pulse border-sky-400/55 bg-sky-500/15 text-sky-200";
    case "published":
      return "border-emerald-500/45 bg-emerald-500/15 text-emerald-300";
    case "published_with_suggestions":
      return "border-amber-400/55 bg-amber-400/15 text-amber-200";
    case "failed":
      return "border-red-400/55 bg-red-500/15 text-red-300";
    case "not_started":
    default:
      return "border-white/15 bg-zinc-800/60 text-zinc-400";
  }
}

function stepBarColor(step: string): string {
  if (step === "published" || step === "no_dialogue") return "bg-emerald-500";
  if (step === "failed") return "bg-red-500";
  return "bg-sky-400";
}

export function CaptionChipLegend() {
  return (
    <div
      className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-md border border-white/[0.08] bg-white/[0.02] px-3 py-2 text-[11px] text-zinc-300"
      data-testid="caption-chip-legend"
    >
      <span className="font-medium text-zinc-400">Chip legend:</span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-full border border-white/25 bg-zinc-700" />
        Grey = not started
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 animate-pulse rounded-full border border-sky-400 bg-sky-400/60" />
        Blue pulsing = working
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-full border border-emerald-400 bg-emerald-500/70" />
        Green = published
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-full border border-amber-400 bg-amber-400/75" />
        Yellow = published with suggestions
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-full border border-red-400 bg-red-500/75" />
        Red = failed
      </span>
      <span className="text-zinc-500">(hover or tap any chip for status &amp; reason)</span>
    </div>
  );
}

export function CaptionStatusChips({
  episodeId,
  status: controlledStatus,
  hasRealVideo = true,
  onChanged,
  fetchedAtMs,
  nowMs,
}: {
  episodeId: string;
  status?: ClientCaptionStatus | null;
  hasRealVideo?: boolean;
  onChanged?: () => void;
  /** When the status snapshot was fetched; with nowMs, keeps elapsed/ETA ticking between updates. */
  fetchedAtMs?: number | null;
  nowMs?: number;
}) {
  const [fetched, setFetched] = useState<ClientCaptionStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [pinnedLang, setPinnedLang] = useState<AutoCaptionLanguage | null>(null);
  const [hoveredLang, setHoveredLang] = useState<AutoCaptionLanguage | null>(null);

  const effective = controlledStatus !== undefined ? controlledStatus : fetched;
  const isSelfManaged = controlledStatus === undefined;

  const loadSingle = async () => {
    try {
      const res = await fetch(`/api/admin/episodes/${episodeId}/caption-status`);
      if (!res.ok) return;
      const data = (await res.json()) as ClientCaptionStatus | null;
      if (data) setFetched(data);
    } catch {
      // Keep current state on transient network error.
    }
  };

  useEffect(() => {
    if (!isSelfManaged) return;
    void loadSingle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeId, isSelfManaged]);

  useEffect(() => {
    if (!isSelfManaged) return;
    const active =
      fetched?.progress?.isActive ||
      fetched?.jobStatus === "queued" ||
      fetched?.jobStatus === "transcribing" ||
      fetched?.jobStatus === "translating";
    if (!active) return;
    const timer = window.setInterval(() => {
      void loadSingle();
    }, LIVE_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    episodeId,
    isSelfManaged,
    fetched?.progress?.isActive,
    fetched?.jobStatus,
  ]);

  if (!effective) return null;

  const progress = effective.progress;
  const timing = progress
    ? liveElapsedAndEta(progress, fetchedAtMs, nowMs ?? Date.now())
    : { elapsedSeconds: null, etaSeconds: null };
  const etaText = formatEtaShort(timing.etaSeconds);
  const activeLang = pinnedLang ?? hoveredLang;
  const activeChip = activeLang && progress ? progress.chips[activeLang] : null;
  const activeWarnings = activeChip ? warningCaptionIssues(activeChip.issues) : [];

  if (!hasRealVideo) {
    return (
      <div className="mt-2 space-y-1.5">
        <p className="text-xs text-amber-300/90">
          Skipped — video file is not uploaded to Bunny yet.
        </p>
      </div>
    );
  }

  const triggerRetry = async (language?: AutoCaptionLanguage) => {
    setBusy(true);
    try {
      await fetch(`/api/admin/episodes/${episodeId}/captions/auto`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(language ? { action: "retry", language } : { action: "retry" }),
      });
      if (onChanged) {
        onChanged();
      } else {
        await loadSingle();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 space-y-2" data-testid={`episode-progress-${episodeId}`}>
      {progress && (
        <div className="max-w-xl space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-zinc-200" data-testid="episode-step-label">
              {progress.stepLabel}
            </span>
            <span className="text-[11px] tabular-nums text-zinc-400" data-testid="episode-timing">
              {progress.isActive ? (
                <>
                  Elapsed {formatDurationCompact(timing.elapsedSeconds)}
                  {etaText && ` · ${etaText}`}
                </>
              ) : progress.step === "published" || progress.step === "no_dialogue" ? (
                progress.elapsedSeconds != null && progress.elapsedSeconds > 0 ? (
                  `Finished in ${formatDurationCompact(progress.elapsedSeconds)}`
                ) : (
                  "100%"
                )
              ) : progress.step === "failed" && effective.jobError ? (
                <span className="text-red-300">{effective.jobError}</span>
              ) : null}
            </span>
          </div>
          <div
            className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.percent}
          >
            <div
              className={`h-full transition-all duration-500 ${stepBarColor(progress.step)} ${
                progress.isActive ? "animate-pulse" : ""
              }`}
              style={{ width: `${Math.max(progress.step === "not_started" ? 0 : 4, progress.percent)}%` }}
            />
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {LANGS.map((lang) => {
          const chip = progress?.chips[lang.code];
          const state: ChipVisualState = chip?.state ?? "not_started";
          const suggestionCount = chip?.suggestionCount ?? 0;
          const tooltip =
            chip?.reason ??
            effective.languageReasons[lang.code] ??
            `${lang.label}: ${effective.languages[lang.code] ?? "not started"}`;
          const selected = pinnedLang === lang.code;

          return (
            <button
              key={lang.code}
              type="button"
              data-testid={`chip-${episodeId}-${lang.code}`}
              data-chip-state={state}
              title={tooltip}
              onMouseEnter={() => setHoveredLang(lang.code)}
              onMouseLeave={() =>
                setHoveredLang((current) => (current === lang.code ? null : current))
              }
              onClick={() =>
                setPinnedLang((current) => (current === lang.code ? null : lang.code))
              }
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold tracking-wide transition ${chipClasses(
                state
              )} ${selected ? "ring-1 ring-white/50" : ""}`}
            >
              <span>{lang.label}</span>
              {state === "published_with_suggestions" && suggestionCount > 0 && (
                <span className="rounded-full bg-amber-300/20 px-1 text-[9px] text-amber-100">
                  {suggestionCount}
                </span>
              )}
            </button>
          );
        })}

        {effective.jobError === "No dialogue" && (
          <button
            type="button"
            disabled={busy}
            title={
              busy
                ? "Retry request is already in progress"
                : "Re-check this episode with audio isolation to confirm whether it has dialogue"
            }
            onClick={() => void triggerRetry()}
            className="rounded border border-white/15 px-2 py-0.5 text-[10px] text-zinc-300 hover:border-white/30 disabled:opacity-50"
          >
            Re-verify audio
          </button>
        )}

        {progress?.step === "failed" && (
          <button
            type="button"
            disabled={busy}
            title={
              busy
                ? "Retry request is already in progress"
                : "Retry failed tracks for this episode (reuses saved transcript when available)"
            }
            onClick={() => void triggerRetry()}
            className="rounded border border-red-400/35 bg-red-500/10 px-2 py-0.5 text-[10px] text-red-200 hover:bg-red-500/20 disabled:opacity-50"
          >
            {busy ? "Retrying…" : "Retry episode"}
          </button>
        )}
      </div>

      {activeChip && activeLang && (
        <div
          className="max-w-xl rounded-md border border-white/12 bg-zinc-950/95 px-3 py-2 text-xs text-zinc-200 shadow-lg"
          data-testid={`chip-detail-${episodeId}-${activeLang}`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-white">
              {activeLang.toUpperCase()} · {activeChip.statusLabel}
            </span>
            {pinnedLang === activeLang && (
              <button
                type="button"
                onClick={() => setPinnedLang(null)}
                className="text-[11px] text-zinc-400 hover:text-white"
              >
                Close
              </button>
            )}
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-zinc-300">{activeChip.reason}</p>

          {activeWarnings.length > 0 && (
            <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11px] text-amber-200/90">
              {(() => {
                const counts = new Map<string, { text: string; count: number; priority: number }>();
                for (const issue of activeWarnings) {
                  const text = plainEnglishCaptionIssue(issue);
                  const priority = /royal title|ጌታዬ|እመቤቴ|Your Grace/i.test(text)
                    ? 0
                    : /formality|gender/i.test(text)
                      ? 1
                      : /uncertain/i.test(text)
                        ? 3
                        : 2;
                  const existing = counts.get(text);
                  if (existing) {
                    existing.count += 1;
                    existing.priority = Math.min(existing.priority, priority);
                  } else {
                    counts.set(text, { text, count: 1, priority });
                  }
                }
                return Array.from(counts.values())
                  .sort((a, b) => a.priority - b.priority)
                  .slice(0, 4)
                  .map((item, idx) => (
                    <li key={idx}>
                      {item.text}
                      {item.count > 1 ? ` (${item.count} cues)` : ""}
                    </li>
                  ));
              })()}
            </ul>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-2">
            {activeChip.state === "failed" && (
              <button
                type="button"
                disabled={busy}
                title={busy ? "Retrying…" : `Retry ${activeLang.toUpperCase()} captions`}
                onClick={() => void triggerRetry(activeLang)}
                className="rounded border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[11px] text-white hover:bg-white/10 disabled:opacity-50"
              >
                {busy ? "Retrying…" : "Retry this language"}
              </button>
            )}
            {activeChip.state === "published_with_suggestions" && (
              <Link
                href={`/admin/episodes/${episodeId}/captions`}
                className="text-[11px] text-amber-300 hover:underline"
              >
                Review {activeChip.suggestionCount} suggestion
                {activeChip.suggestionCount === 1 ? "" : "s"} in editor →
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
