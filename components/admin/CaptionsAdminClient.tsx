"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { CaptionStatusChips } from "@/components/admin/CaptionStatusChips";

type Filter = "all" | "needs_review" | "failed" | "missing";

interface CaptionRow {
  id: string;
  title: string;
  episodeNumber: number;
  seriesId: string;
  seriesTitle: string;
}

export function CaptionsAdminClient() {
  const [filter, setFilter] = useState<Filter>("all");
  const [rows, setRows] = useState<CaptionRow[]>([]);
  const [estimate, setEstimate] = useState<{
    episodeCount: number;
    totalMinutes: number;
    estimatedUsd: number;
    schemaReady: boolean;
    skipped?: Array<{ episodeId: string; seriesTitle: string; episodeNumber: number; reason: string }>;
  } | null>(null);
  const [progress, setProgress] = useState<{
    published: number;
    working: number;
    needsReview: number;
    failed: number;
  } | null>(null);
  const [bulk, setBulk] = useState<{
    status: string | null;
    remaining: number;
    pauseReason?: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [testEpisodeId, setTestEpisodeId] = useState("");
  const [testStatus, setTestStatus] = useState<string | null>(null);
  const [episodeOptions, setEpisodeOptions] = useState<CaptionRow[]>([]);
  const [rebuildSeriesId, setRebuildSeriesId] = useState("");
  const [rebuildLanguage, setRebuildLanguage] = useState("am");
  const runActive = bulk?.status === "running";

  const load = useCallback(async (nextFilter: Filter) => {
    const res = await fetch(`/api/admin/captions?filter=${nextFilter}`);
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Could not load captions");
      return;
    }
    setRows(data.rows ?? []);
    setEstimate(data.estimate ?? null);
    setProgress(data.progress ?? null);
    setBulk(data.bulk ?? null);
    setError(null);
    if (nextFilter === "all") {
      setEpisodeOptions(data.rows ?? []);
      if (!testEpisodeId && data.rows?.[0]?.id) setTestEpisodeId(data.rows[0].id);
    }
  }, [testEpisodeId]);

  useEffect(() => {
    void load(filter);
  }, [filter, load]);

  useEffect(() => {
    if (!testEpisodeId || !testStatus) return;
    const timer = window.setInterval(async () => {
      const res = await fetch(`/api/admin/episodes/${testEpisodeId}/caption-status`);
      if (!res.ok) return;
      const data = await res.json();
      const languages = data?.languages ? Object.values(data.languages).join(", ") : "";
      setTestStatus(
        [data?.jobStatus ?? "not started", data?.jobError, languages].filter(Boolean).join(" · ")
      );
    }, 4000);
    return () => window.clearInterval(timer);
  }, [testEpisodeId, testStatus]);

  const runBulk = async (action?: "cancel" | "resume" | "test-one") => {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/captions/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          action === "test-one" ? { action, episodeId: testEpisodeId } : action ? { action } : {}
        ),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Bulk caption failed");
      if (action === "test-one") setTestStatus("queued");
      await load(filter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bulk caption failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        {(["all", "needs_review", "failed", "missing"] as Filter[]).map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setFilter(item)}
            className={`rounded-md border px-3 py-1.5 text-xs ${
              filter === item ? "border-obsidian-red text-white" : "border-white/10 text-zinc-400"
            }`}
          >
            {item === "all" ? "All" : item === "needs_review" ? "Needs review" : item === "failed" ? "Failed" : "Missing"}
          </button>
        ))}
      </div>

      <div className="rounded-lg border border-white/[0.08] p-4 text-sm text-zinc-300">
        <p className="font-medium text-white">Caption all existing episodes</p>
        {estimate?.schemaReady === false ? (
          <p className="mt-2 text-zinc-500">Automatic captions are unavailable until migration 038 is applied.</p>
        ) : (
          <p className="mt-2">
            {estimate?.episodeCount ?? 0} episodes · {estimate?.totalMinutes ?? 0} minutes · estimated $
            {estimate?.estimatedUsd ?? 0} fal isolation and transcription. Translation is billed separately.
          </p>
        )}
        {(estimate?.skipped?.length ?? 0) > 0 && (
          <details className="mt-2 text-xs text-amber-300">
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
        <p className="mt-2 text-xs text-zinc-400">
          Published {progress?.published ?? 0}, Working {progress?.working ?? 0}, Needs review{" "}
          {progress?.needsReview ?? 0}, Failed {progress?.failed ?? 0}
        </p>
        {bulk?.status && (
          <p className="mt-1 text-xs text-zinc-500">
            Bulk run: {bulk.status}
            {bulk.remaining ? ` · ${bulk.remaining} remaining` : ""}
            {bulk.pauseReason ? ` · ${bulk.pauseReason}` : ""}
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy || runActive || estimate?.schemaReady === false}
            onClick={() => void runBulk()}
            className="rounded-md bg-obsidian-red px-3 py-1.5 text-xs text-white disabled:opacity-50"
          >
            Start
          </button>
          <select
            value={testEpisodeId}
            onChange={(event) => setTestEpisodeId(event.target.value)}
            className="rounded-md border border-white/10 bg-black px-2 py-1.5 text-xs"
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
            disabled={busy || runActive || !testEpisodeId || estimate?.schemaReady === false}
            onClick={() => void runBulk("test-one")}
            className="rounded-md border border-white/10 px-3 py-1.5 text-xs disabled:opacity-50"
          >
            Test one episode
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void runBulk("resume")}
            className="rounded-md border border-white/10 px-3 py-1.5 text-xs"
          >
            Resume
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void runBulk("cancel")}
            className="rounded-md border border-white/10 px-3 py-1.5 text-xs"
          >
            Cancel
          </button>
        </div>
        {testStatus && <p className="mt-2 text-xs text-zinc-400">Test progress: {testStatus}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <select
            value={rebuildSeriesId}
            onChange={(event) => setRebuildSeriesId(event.target.value)}
            className="rounded-md border border-white/10 bg-black px-2 py-1.5 text-xs"
          >
            <option value="">Choose series</option>
            {Array.from(new Map(episodeOptions.map((row) => [row.seriesId, row.seriesTitle])).entries()).map(
              ([id, title]) => (
                <option key={id} value={id}>
                  {title}
                </option>
              )
            )}
          </select>
          <select
            value={rebuildLanguage}
            onChange={(event) => setRebuildLanguage(event.target.value)}
            className="rounded-md border border-white/10 bg-black px-2 py-1.5 text-xs"
          >
            <option value="es">ES</option>
            <option value="am">AM</option>
            <option value="sw">SW</option>
            <option value="">All translations</option>
          </select>
          <button
            type="button"
            disabled={busy || !rebuildSeriesId || estimate?.schemaReady === false}
            onClick={async () => {
              setBusy(true);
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
                await load(filter);
              } catch (err) {
                setError(err instanceof Error ? err.message : "Rebuild failed");
              } finally {
                setBusy(false);
              }
            }}
            className="rounded-md border border-white/10 px-3 py-1.5 text-xs disabled:opacity-50"
          >
            Rebuild translations
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-red-400">{error}</p>}

      <ul className="divide-y divide-white/[0.08] rounded-lg border border-white/[0.08]">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm text-white">
                {row.seriesTitle} · #{row.episodeNumber} {row.title}
              </p>
              <CaptionStatusChips episodeId={row.id} />
            </div>
            <Link
              href={`/admin/episodes/${row.id}/captions`}
              className="text-xs text-obsidian-red hover:underline"
            >
              Edit captions
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
