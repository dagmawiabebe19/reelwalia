"use client";

import { useState } from "react";
import { MoveButtons, useRowDrag } from "@/components/admin/ReorderControls";
import { moveItem, titleForNumber } from "@/lib/admin/episode-order";
import { PAYWALL_FREE_EPISODE_COUNT } from "@/lib/access";

interface OrderableEpisode {
  id: string;
  episode_number: number;
  title: string;
  thumbnail_url: string | null;
}

export interface SavedOrder {
  id: string;
  episode_number: number;
  title: string;
}

export function EpisodeOrderEditor({
  seriesId,
  episodes,
  onSaved,
  onCancel,
  onBusyChange,
}: {
  seriesId: string;
  episodes: OrderableEpisode[];
  onSaved: (order: SavedOrder[]) => void;
  onCancel: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [items, setItems] = useState(episodes);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const move = (from: number, to: number) => setItems((prev) => moveItem(prev, from, to));
  const drag = useRowDrag(move, saving);
  const changed = items.some((ep, i) => ep.episode_number !== i + 1);

  const save = async () => {
    setSaving(true);
    onBusyChange?.(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/series/${seriesId}/episodes/order`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ episodeIds: items.map((ep) => ep.id) }),
      });
      const data = (await res.json()) as { error?: string; episodes?: SavedOrder[] };
      if (!res.ok || !data.episodes) throw new Error(data.error ?? "The new order was not saved.");
      onSaved(data.episodes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The new order was not saved.");
    } finally {
      setSaving(false);
      onBusyChange?.(false);
    }
  };

  return (
    <>
      <p className="mb-3 text-sm text-gray-400">
        Drag episodes or use the arrows. Views and captions move with each video. Episodes 1 to{" "}
        {PAYWALL_FREE_EPISODE_COUNT} are always free to watch.
      </p>
      <ol className="max-h-[55vh] divide-y divide-white/[0.08] overflow-y-auto rounded-lg border border-white/[0.08]">
        {items.map((ep, index) => (
          <li
            key={ep.id}
            {...drag.row(index)}
            {...drag.handle(index)}
            className="flex cursor-grab items-center gap-3 px-3 py-2 data-[drop-target]:bg-white/10"
          >
            <span className="w-6 shrink-0 text-center text-sm font-semibold tabular-nums">{index + 1}</span>
            <div className="h-12 w-8 shrink-0 overflow-hidden rounded bg-zinc-900">
              {ep.thumbnail_url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={ep.thumbnail_url} alt="" draggable={false} className="h-full w-full object-cover" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm">{titleForNumber(ep.title, index + 1)}</p>
              <p className="text-xs text-gray-400">
                {index < PAYWALL_FREE_EPISODE_COUNT ? "Free" : "Subscribers"}
                {ep.episode_number !== index + 1 && ` · was episode ${ep.episode_number}`}
              </p>
            </div>
            <MoveButtons
              label={`episode ${index + 1}`}
              index={index}
              count={items.length}
              disabled={saving}
              onMove={move}
            />
          </li>
        ))}
      </ol>
      {error && (
        <p className="mt-3 text-sm text-red-400" role="alert">
          {error}
        </p>
      )}
      <div className="mt-4 flex gap-2">
        <button
          type="button"
          disabled={saving || !changed}
          onClick={() => void save()}
          className="rw-btn-primary text-sm disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save order"}
        </button>
        <button type="button" disabled={saving} onClick={onCancel} className="rw-btn-secondary text-sm">
          Cancel
        </button>
      </div>
    </>
  );
}
