"use client";

import { useEffect, useState } from "react";

const LANGS = [
  { code: "en", label: "EN" },
  { code: "es", label: "ES" },
  { code: "am", label: "AM" },
  { code: "sw", label: "SW" },
] as const;

function chipClass(status: string, jobStatus?: string | null): string {
  if (status === "published") return "border-emerald-500/40 bg-emerald-500/10 text-emerald-300";
  if (status === "failed" || jobStatus === "failed") return "border-red-400/40 bg-red-500/10 text-red-300";
  if (
    status === "needs_review" ||
    status === "pending" ||
    status === "processing" ||
    jobStatus === "queued" ||
    jobStatus === "transcribing" ||
    jobStatus === "translating"
  ) {
    return "border-amber-400/40 bg-amber-400/10 text-amber-200";
  }
  return "border-white/10 bg-white/[0.03] text-zinc-500";
}

function startedLabel(startedAt?: string | null): string | null {
  if (!startedAt) return null;
  const minutes = Math.max(0, Math.round((Date.now() - new Date(startedAt).getTime()) / 60000));
  return `Started ${minutes} minute${minutes === 1 ? "" : "s"} ago`;
}

export function CaptionStatusChips({ episodeId }: { episodeId: string }) {
  const [languages, setLanguages] = useState<Record<string, string> | null>(null);
  const [jobError, setJobError] = useState<string | null>(null);
  const [jobStatus, setJobStatus] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/admin/episodes/${episodeId}/caption-status`);
        if (!res.ok) return;
        const data = (await res.json()) as {
          languages?: Record<string, string>;
          jobError?: string | null;
          jobStatus?: string | null;
          startedAt?: string | null;
        } | null;
        if (!cancelled && data?.languages) {
          setLanguages(data.languages);
          setJobError(data.jobError ?? null);
          setJobStatus(data.jobStatus ?? null);
          setStartedAt(data.startedAt ?? null);
        }
      } catch {
        // Captions stay silent until the schema and jobs are available.
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 8000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [episodeId]);

  if (!languages) return null;

  const working =
    jobStatus === "queued" || jobStatus === "transcribing" || jobStatus === "translating";

  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {LANGS.map((lang) => (
        <span
          key={lang.code}
          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide ${chipClass(
            languages[lang.code] ?? "missing",
            jobStatus
          )}`}
          title={languages[lang.code] ?? "missing"}
        >
          {lang.label}
        </span>
      ))}
      {working && startedLabel(startedAt) && (
        <span className="text-[10px] text-amber-200">{startedLabel(startedAt)}</span>
      )}
      {jobError === "No dialogue" && (
        <>
          <span className="text-[10px] text-zinc-500">No dialogue</span>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await fetch(`/api/admin/episodes/${episodeId}/captions/auto`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "retry" }),
                });
              } finally {
                setBusy(false);
              }
            }}
            className="rounded border border-white/10 px-2 py-0.5 text-[10px] text-zinc-300 disabled:opacity-50"
          >
            Run again
          </button>
        </>
      )}
      {jobError && jobError !== "No dialogue" && (
        <span className="text-[10px] text-red-300">{jobError}</span>
      )}
    </div>
  );
}
