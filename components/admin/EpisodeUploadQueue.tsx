"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AdminPageHeader } from "@/components/admin/admin-ui";
import { MoveButtons, useRowDrag } from "@/components/admin/ReorderControls";
import { isVideoFile, moveItem, sortEpisodeFiles } from "@/lib/admin/episode-order";
import { finalizeNewEpisode, initBunnyUpload, uploadVideoToBunny } from "@/lib/admin/episode-upload";

const MAX_FILES = 30;

type ItemState = "waiting" | "uploading" | "saving" | "done" | "failed";

interface QueueItem {
  key: string;
  file: File;
  /** null = "Episode N", following its position in the list. */
  title: string | null;
  state: ItemState;
  percent: number;
  error?: string;
  /** Set once the video is on Bunny, so a retry never uploads it twice. */
  videoId?: string;
}

const STATE_LABEL: Record<ItemState, string> = {
  waiting: "Waiting",
  uploading: "Uploading",
  saving: "Saving",
  done: "Done",
  failed: "Failed",
};

let keyCounter = 0;

export function EpisodeUploadQueue({
  seriesId,
  seriesTitle,
  seriesIsLive,
  existingNumbers,
}: {
  seriesId: string;
  seriesTitle: string;
  seriesIsLive: boolean;
  existingNumbers: number[];
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<QueueItem[]>([]);
  const [start, setStart] = useState(String(Math.max(0, ...existingNumbers) + 1));
  const [running, setRunning] = useState(false);
  const [started, setStarted] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const startNumber = Number(start);
  const startValid = Number.isInteger(startNumber) && startNumber >= 1;
  const numberAt = (index: number) => startNumber + index;
  const titleOf = (item: QueueItem, index: number) => item.title ?? `Episode ${numberAt(index)}`;
  const taken = startValid && !started ? items.map((_, i) => numberAt(i)).filter((n) => existingNumbers.includes(n)) : [];
  const blocked = !startValid || taken.length > 0 || items.some((item) => item.title !== null && !item.title.trim());
  const doneCount = items.filter((item) => item.state === "done").length;
  const failedCount = items.filter((item) => item.state === "failed").length;
  const allDone = items.length > 0 && doneCount === items.length;

  const move = (from: number, to: number) => setItems((prev) => moveItem(prev, from, to));
  const drag = useRowDrag(move, started);

  useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);

  const addFiles = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (!files.length || started) return;
    const usable = files.filter((file) => isVideoFile(file) && file.size > 0);
    const isDuplicate = (file: File) =>
      items.some((item) => item.file.name === file.name && item.file.size === file.size);
    const fresh = usable.filter((file) => !isDuplicate(file));
    const accepted = sortEpisodeFiles(fresh).slice(0, MAX_FILES - items.length);

    const notes: string[] = [];
    if (usable.length < files.length) {
      notes.push(
        `${files.length - usable.length} skipped: not a video, or empty. Download iCloud or Drive files to this computer first.`
      );
    }
    if (fresh.length < usable.length) notes.push(`${usable.length - fresh.length} already in the list.`);
    if (accepted.length < fresh.length) notes.push(`Only ${MAX_FILES} videos fit in one batch.`);
    setNotice(notes.join(" ") || null);

    setItems((prev) => [
      ...prev,
      ...accepted.map((file) => ({
        key: `file-${++keyCounter}`,
        file,
        title: null,
        state: "waiting" as const,
        percent: 0,
      })),
    ]);
  };

  const patch = (key: string, change: Partial<QueueItem>) =>
    setItems((prev) => prev.map((item) => (item.key === key ? { ...item, ...change } : item)));

  const run = async () => {
    setStarted(true);
    setRunning(true);
    // The list is locked once started, so positions (and episode numbers) cannot change below.
    for (const [index, item] of items.entries()) {
      if (item.state === "done") continue;
      const title = titleOf(item, index).trim();
      try {
        let videoId = item.videoId;
        if (!videoId) {
          patch(item.key, { state: "uploading", percent: 0, error: undefined });
          const credentials = await initBunnyUpload(`${seriesTitle} — ${title}`);
          await uploadVideoToBunny(item.file, credentials, (percent) => patch(item.key, { percent }));
          videoId = credentials.videoId;
        }
        patch(item.key, { state: "saving", percent: 100, error: undefined, videoId });
        await finalizeNewEpisode({ seriesId, videoId, title, episodeNumber: numberAt(index) });
        patch(item.key, { state: "done" });
      } catch (err) {
        // Keep going: one bad file should not stop the rest, and its number stays reserved for a retry.
        const message = err instanceof Error ? err.message : "Upload failed";
        // If Bunny itself rejected the file, a retry has to upload it again.
        const rejected = /^Bunny (reported|never)/.test(message);
        patch(item.key, { state: "failed", error: message, ...(rejected && { videoId: undefined }) });
      }
    }
    setRunning(false);
    router.refresh();
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <AdminPageHeader
        title="Upload Episodes"
        subtitle={seriesTitle}
        backHref={`/admin/series/${seriesId}`}
        backLabel="Back to series"
      />

      {!started && (
        <div className="rw-admin-panel">
          <button
            type="button"
            className="flex min-h-[140px] w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-white/[0.12] bg-black/40 p-6 text-sm transition hover:border-obsidian-red/40 hover:bg-white/[0.02]"
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              addFiles(e.dataTransfer.files);
            }}
          >
            <span className="text-white">{items.length ? "Add more videos" : "Drop all your episodes here"}</span>
            <span className="text-zinc-400">or click to choose several files at once</span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="video/*,.mkv"
            multiple
            className="hidden"
            data-testid="episode-files"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          {notice && (
            <p className="mt-3 text-sm text-amber-300" role="status">
              {notice}
            </p>
          )}
        </div>
      )}

      {items.length > 0 && (
        <div className="rw-admin-panel space-y-4">
          {!started && (
            <div className="flex flex-wrap items-end justify-between gap-3">
              <p className="max-w-sm text-sm text-zinc-400">
                Check the order. Drag the number or use the arrows to fix it before you upload.
              </p>
              <label className="space-y-1.5">
                <span className="rw-form-label block">First episode number</span>
                <input
                  type="number"
                  min={1}
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                  className="rw-form-input w-28"
                />
              </label>
            </div>
          )}

          <ol className="divide-y divide-white/[0.08] rounded-lg border border-white/[0.08]">
            {items.map((item, index) => (
              <li
                key={item.key}
                {...drag.row(index)}
                className="flex flex-wrap items-center gap-3 p-3 data-[drop-target]:bg-white/10 sm:flex-nowrap"
              >
                <span
                  {...drag.handle(index)}
                  className={`flex min-h-9 min-w-10 shrink-0 items-center gap-2 text-sm font-semibold tabular-nums ${
                    started ? "" : "cursor-grab"
                  }`}
                >
                  {!started && (
                    <span aria-hidden="true" className="text-zinc-500">
                      ⠿
                    </span>
                  )}
                  {startValid ? numberAt(index) : "?"}
                </span>
                <div className="min-w-0 flex-1 basis-40">
                  {started ? (
                    <p className="truncate text-sm">{titleOf(item, index)}</p>
                  ) : (
                    <input
                      value={titleOf(item, index)}
                      onChange={(e) => setItems((prev) =>
                        prev.map((row) => (row.key === item.key ? { ...row, title: e.target.value } : row))
                      )}
                      aria-label={`Title for ${item.file.name}`}
                      className="w-full rounded-md border border-white/[0.08] bg-black px-2 py-1.5 text-sm"
                    />
                  )}
                  <p className="mt-1 truncate text-xs text-zinc-400" title={item.file.name}>
                    {item.file.name} · {(item.file.size / 1048576).toFixed(1)} MB
                  </p>
                  {started && (item.state === "uploading" || item.state === "saving") && (
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
                      <div className="h-full bg-obsidian-red transition-all" style={{ width: `${item.percent}%` }} />
                    </div>
                  )}
                  {item.error && <p className="mt-1 text-xs text-red-400">{item.error}</p>}
                </div>
                {started ? (
                  <span
                    className={`shrink-0 text-xs ${
                      item.state === "done"
                        ? "text-emerald-400"
                        : item.state === "failed"
                          ? "text-red-400"
                          : "text-zinc-400"
                    }`}
                  >
                    {STATE_LABEL[item.state]}
                    {item.state === "uploading" && ` ${item.percent}%`}
                  </span>
                ) : (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <MoveButtons label={item.file.name} index={index} count={items.length} onMove={move} />
                    <button
                      type="button"
                      onClick={() => setItems((prev) => prev.filter((row) => row.key !== item.key))}
                      className="min-h-9 min-w-9 rounded-md border border-white/[0.12] text-sm text-red-300 hover:bg-red-500/10"
                      aria-label={`Remove ${item.file.name}`}
                    >
                      ✕
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ol>

          {taken.length > 0 && (
            <p className="text-sm text-red-400" role="alert">
              This series already has episode {taken.join(", ")}. Change the first episode number.
            </p>
          )}

          <div role="status" className="text-sm text-zinc-400">
            {!started &&
              (seriesIsLive
                ? "This series is published, so each episode goes live as soon as it finishes uploading."
                : "This series is not published, so viewers will not see these episodes yet.")}
            {running && `${doneCount} of ${items.length} done. Keep this tab open.`}
            {!running && started && allDone && `All ${items.length} uploaded. Captions are being made.`}
            {!running && failedCount > 0 && `${doneCount} uploaded, ${failedCount} failed. The others are saved.`}
          </div>

          <div className="flex flex-wrap gap-2">
            {!allDone && (
              <button
                type="button"
                disabled={running || blocked}
                onClick={() => void run()}
                className="rw-btn-primary min-h-11 px-6 disabled:opacity-50"
              >
                {running
                  ? "Uploading…"
                  : failedCount > 0
                    ? `Retry ${failedCount} failed`
                    : `Upload ${items.length} episode${items.length === 1 ? "" : "s"}`}
              </button>
            )}
            {!running && started && (
              <button
                type="button"
                onClick={() => router.push(`/admin/series/${seriesId}`)}
                className="rw-btn-secondary min-h-11 px-6"
              >
                Back to series
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
