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
  const [reasons, setReasons] = useState<Record<string, string | null>>({});
  const [jobError, setJobError] = useState<string | null>(null);
  const [jobStatus, setJobStatus] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openLang, setOpenLang] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await fetch(`/api/admin/episodes/${episodeId}/caption-status`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        languages?: Record<string, string>;
        languageReasons?: Record<string, string | null>;
        jobError?: string | null;
        jobStatus?: string | null;
        startedAt?: string | null;
      } | null;
      if (data?.languages) {
        setLanguages(data.languages);
        setReasons(data.languageReasons ?? {});
        setJobError(data.jobError ?? null);
        setJobStatus(data.jobStatus ?? null);
        setStartedAt(data.startedAt ?? null);
      }
    } catch {
      // Captions stay silent until the schema and jobs are available.
    }
  };

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!cancelled) await load();
    };
    void run();
    const timer = window.setInterval(() => void run(), 8000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // Load status for this episode and refresh while the job runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeId]);

  if (!languages) return null;

  const working =
    jobStatus === "queued" || jobStatus === "transcribing" || jobStatus === "translating";
  const openStatus = openLang ? languages[openLang] : null;
  const failedOpen = openStatus === "failed" || openStatus === "needs_review";

  return (
    <div className="mt-2 space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {LANGS.map((lang) => {
          const status = languages[lang.code] ?? "missing";
          const clickable = status === "failed" || status === "needs_review";
          const className = `rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide ${chipClass(
            status,
            jobStatus
          )}`;
          if (!clickable) {
            return (
              <span key={lang.code} className={className} title={status}>
                {lang.label}
              </span>
            );
          }
          return (
            <button
              key={lang.code}
              type="button"
              className={className}
              title={reasons[lang.code] ?? status}
              onClick={() => setOpenLang((current) => (current === lang.code ? null : lang.code))}
            >
              {lang.label}
            </button>
          );
        })}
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
      {failedOpen && openLang && (
        <div className="rounded-md border border-white/10 bg-black/40 px-2 py-1.5 text-[11px] text-zinc-300">
          <p>{reasons[openLang] || "This language failed."}</p>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await fetch(`/api/admin/episodes/${episodeId}/captions/auto`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "retry", language: openLang }),
                });
                await load();
              } finally {
                setBusy(false);
              }
            }}
            className="mt-1 rounded border border-white/10 px-2 py-0.5 text-[10px] text-zinc-200 disabled:opacity-50"
          >
            Retry this language
          </button>
        </div>
      )}
    </div>
  );
}
