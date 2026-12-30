"use client";

import { useState } from "react";

/** Uploaded pictures, in order. The first one is the main picture. */
export function FileField({ name, label, hint, initial, multiple = false }: { name: string; label: string; hint?: string; initial: string[]; multiple?: boolean }) {
  const [urls, setUrls] = useState(initial);
  const [state, setState] = useState<string | null>(null);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setState("Uploading…");
    try {
      const added: string[] = [];
      for (const file of Array.from(files)) {
        const body = new FormData();
        body.append("file", file);
        const res = await fetch("/api/admin/upload-image", { method: "POST", body });
        const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
        if (!res.ok || !data.url) throw new Error(data.error ?? "Upload failed. The file may be larger than 4 MB.");
        added.push(data.url);
      }
      setUrls((u) => (multiple ? [...u, ...added] : added.slice(0, 1)));
      setState("Uploaded. Press Save to keep it.");
    } catch (err) {
      setState(err instanceof Error ? err.message : "Upload failed");
    }
  }

  return (
    <fieldset>
      <legend className="text-sm font-semibold text-white">{label}</legend>
      {hint && <p className="mt-1 text-sm text-zinc-400">{hint}</p>}
      <input type="hidden" name={name} value={urls.join("\n")} />
      <ul className="mt-3 flex flex-wrap gap-3">
        {urls.map((url, i) => (
          <li key={url} className="w-28">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt="" className="h-32 w-28 rounded-lg bg-zinc-800 object-contain" />
            <div className="mt-1 flex justify-between text-sm">
              {multiple && i > 0 ? (
                <button type="button" className="min-h-9 text-zinc-200 underline" onClick={() => setUrls((u) => [url, ...u.filter((x) => x !== url)])}>Make first</button>
              ) : <span />}
              <button type="button" className="min-h-9 text-red-300 underline" onClick={() => setUrls((u) => u.filter((x) => x !== url))}>Remove</button>
            </div>
          </li>
        ))}
      </ul>
      <input type="file" accept="image/png,image/jpeg,image/webp" multiple={multiple} onChange={(e) => void upload(e.target.files)} className="mt-3 text-sm text-zinc-300 file:mr-3 file:min-h-11 file:rounded-lg file:border-0 file:bg-white/10 file:px-4 file:font-semibold file:text-white" />
      <p aria-live="polite" className="mt-1 min-h-5 text-sm text-zinc-300">{state}</p>
    </fieldset>
  );
}
