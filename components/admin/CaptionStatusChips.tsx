"use client";

import { useEffect, useState } from "react";

const LANGS = [
  { code: "en", label: "EN" },
  { code: "es", label: "ES" },
  { code: "am", label: "AM" },
  { code: "sw", label: "SW" },
] as const;

function chipClass(status: string): string {
  if (status === "published") return "border-emerald-500/40 text-emerald-300";
  if (status === "needs_review") return "border-amber-400/40 text-amber-300";
  if (status === "failed") return "border-red-400/40 text-red-300";
  if (status === "none") return "border-white/10 text-zinc-500";
  return "border-white/10 text-zinc-400";
}

export function CaptionStatusChips({ episodeId }: { episodeId: string }) {
  const [languages, setLanguages] = useState<Record<string, string> | null>(null);
  const [jobError, setJobError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/admin/episodes/${episodeId}/caption-status`);
        if (!res.ok) return;
        const data = (await res.json()) as {
          languages?: Record<string, string>;
          jobError?: string | null;
        } | null;
        if (!cancelled && data?.languages) {
          setLanguages(data.languages);
          setJobError(data.jobError ?? null);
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

  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {LANGS.map((lang) => (
        <span
          key={lang.code}
          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide ${chipClass(
            languages[lang.code] ?? "missing"
          )}`}
          title={languages[lang.code] ?? "missing"}
        >
          {lang.label}
        </span>
      ))}
      {jobError === "No dialogue" && (
        <span className="text-[10px] text-zinc-500">No dialogue</span>
      )}
    </div>
  );
}
