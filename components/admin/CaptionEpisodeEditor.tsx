"use client";

import { useEffect, useMemo, useState } from "react";
import {
  blockingCaptionIssues,
  plainEnglishCaptionIssue,
  warningCaptionIssues,
} from "@/lib/captions/auto/quality";

const LANGS = ["en", "es", "am", "sw"] as const;

interface Cue {
  id: string;
  start: number;
  end: number;
  text: string;
}

interface Track {
  language: string;
  status: string;
  cues: Cue[];
  issues?: string[];
  is_source: boolean;
  manually_edited: boolean;
}

export function CaptionEpisodeEditor({ episodeId }: { episodeId: string }) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [language, setLanguage] = useState<(typeof LANGS)[number]>("en");
  const [cues, setCues] = useState<Cue[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [jobError, setJobError] = useState<string | null>(null);
  const [jobStatus, setJobStatus] = useState<string | null>(null);

  const active = useMemo(
    () => tracks.find((track) => track.language === language) ?? null,
    [tracks, language]
  );
  const suggestionCount = warningCaptionIssues(active?.issues ?? []).length;

  const load = async () => {
    const res = await fetch(`/api/admin/episodes/${episodeId}/captions/auto`);
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Could not load captions");
      return;
    }
    setPreviewUrl(data.episode?.previewUrl ?? null);
    setTracks(data.tracks ?? []);
    setJobError(data.status?.jobError ?? null);
    setJobStatus(data.status?.jobStatus ?? null);
  };

  useEffect(() => {
    void load();
    // Load once per episode; subsequent reloads happen after admin actions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeId]);

  useEffect(() => {
    setCues(active?.cues ?? []);
  }, [active]);

  const act = async (body: Record<string, unknown>) => {
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/admin/episodes/${episodeId}/captions/auto`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (res.status === 409 && data.needsConfirmation) {
      const confirmed = window.confirm(
        body.action === "rebuild"
          ? "Some captions were edited by hand. Rebuild and overwrite those tracks?"
          : "Some translations were edited by hand. Overwrite those tracks?"
      );
      if (confirmed) await act({ ...body, overwriteManual: true });
      return;
    }
    if (!res.ok) {
      setError(data.error ?? "Action failed");
      return;
    }
    setMessage("Saved");
    await load();
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-3">
        {previewUrl ? (
          <video src={previewUrl} controls className="w-full rounded-lg bg-black" />
        ) : (
          <p className="text-sm text-zinc-500">Preview unavailable</p>
        )}
        {(jobStatus || jobError) && (
          <p className="text-xs text-zinc-400">
            Status: {jobStatus ?? "not started"}
            {jobError ? ` · ${jobError}` : ""}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void act({ action: "retry" })} className="rounded-md border border-white/10 px-3 py-1.5 text-xs">
            Retry
          </button>
          <button type="button" onClick={() => void act({ action: "regenerate" })} className="rounded-md border border-white/10 px-3 py-1.5 text-xs">
            Regenerate
          </button>
          <button type="button" onClick={() => void act({ action: "rebuild" })} className="rounded-md border border-white/10 px-3 py-1.5 text-xs">
            Rebuild captions from saved transcript
          </button>
          <button
            type="button"
            onClick={() => void act({ action: "unpublish", language })}
            className="rounded-md border border-white/10 px-3 py-1.5 text-xs"
          >
            Unpublish
          </button>
          <a
            href={`/api/admin/episodes/${episodeId}/captions/auto?download=1&language=${language}&format=vtt`}
            className="rounded-md border border-white/10 px-3 py-1.5 text-xs"
          >
            Download VTT
          </a>
          <a
            href={`/api/admin/episodes/${episodeId}/captions/auto?download=1&language=${language}&format=srt`}
            className="rounded-md border border-white/10 px-3 py-1.5 text-xs"
          >
            Download SRT
          </a>
          <a
            href={`/api/admin/episodes/${episodeId}/captions/auto?download=all`}
            className="rounded-md border border-white/10 px-3 py-1.5 text-xs"
          >
            Download all
          </a>
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {LANGS.map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => setLanguage(code)}
              className={`rounded-md border px-3 py-1.5 text-xs uppercase ${
                language === code ? "border-obsidian-red text-white" : "border-white/10 text-zinc-400"
              }`}
            >
              {code}
            </button>
          ))}
        </div>
        <p className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
          <span>{active ? `${active.status}${active.manually_edited ? " · edited" : ""}` : "No track yet"}</span>
          {suggestionCount > 0 && (
            <span className="rounded-full border border-white/10 px-2 py-0.5 text-[10px] text-zinc-400">
              Suggestions {suggestionCount}
            </span>
          )}
        </p>
        {(active?.status === "failed" || active?.status === "needs_review") && (
          <div className="rounded-md border border-white/10 px-3 py-2 text-xs text-zinc-300">
            <p>
              {(() => {
                const reason = blockingCaptionIssues(active.issues ?? [])[0] ?? active.issues?.[0];
                return reason ? plainEnglishCaptionIssue(reason) : "This language failed.";
              })()}
            </p>
            <button
              type="button"
              onClick={() => void act({ action: "retry", language })}
              className="mt-2 rounded-md border border-white/10 px-3 py-1.5 text-xs"
            >
              Retry this language
            </button>
          </div>
        )}
        <div className="max-h-[32rem] space-y-3 overflow-y-auto">
          {cues.map((cue, index) => (
            <div key={cue.id} className="rounded-md border border-white/[0.08] p-3">
              <div className="mb-2 flex gap-2 text-xs">
                <input
                  type="number"
                  step="0.01"
                  value={cue.start}
                  onChange={(e) => {
                    const next = [...cues];
                    next[index] = { ...cue, start: Number(e.target.value) };
                    setCues(next);
                  }}
                  className="w-20 rounded border border-white/10 bg-black px-2 py-1"
                />
                <input
                  type="number"
                  step="0.01"
                  value={cue.end}
                  onChange={(e) => {
                    const next = [...cues];
                    next[index] = { ...cue, end: Number(e.target.value) };
                    setCues(next);
                  }}
                  className="w-20 rounded border border-white/10 bg-black px-2 py-1"
                />
              </div>
              <textarea
                value={cue.text}
                onChange={(e) => {
                  const next = [...cues];
                  next[index] = { ...cue, text: e.target.value };
                  setCues(next);
                }}
                rows={2}
                className="w-full rounded border border-white/10 bg-black px-2 py-1 text-sm"
              />
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void act({ action: "save", language, cues })}
            className="rounded-md bg-obsidian-red px-3 py-1.5 text-xs text-white"
          >
            Save and publish
          </button>
          {active?.is_source && (
            <button
              type="button"
              onClick={() => void act({ action: "update-translations" })}
              className="rounded-md border border-white/10 px-3 py-1.5 text-xs"
            >
              Update translations
            </button>
          )}
        </div>
        {message && <p className="text-xs text-emerald-300">{message}</p>}
        {error && <p className="text-xs text-red-400">{error}</p>}
      </div>
    </div>
  );
}
