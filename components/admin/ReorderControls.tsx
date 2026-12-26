"use client";

import { useState } from "react";

/** Up and down buttons for one row of an ordered list. */
export function MoveButtons({
  label,
  index,
  count,
  disabled = false,
  onMove,
}: {
  label: string;
  index: number;
  count: number;
  disabled?: boolean;
  onMove: (from: number, to: number) => void;
}) {
  const className =
    "min-h-9 min-w-9 rounded-md border border-white/[0.12] text-sm font-semibold text-zinc-300 transition hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-40";
  return (
    <div className="flex shrink-0 gap-1.5">
      <button
        type="button"
        className={className}
        disabled={disabled || index === 0}
        onClick={() => onMove(index, index - 1)}
        aria-label={`Move ${label} up`}
      >
        ↑
      </button>
      <button
        type="button"
        className={className}
        disabled={disabled || index === count - 1}
        onClick={() => onMove(index, index + 1)}
        aria-label={`Move ${label} down`}
      >
        ↓
      </button>
    </div>
  );
}

/**
 * Mouse drag-and-drop for rows; touch and keyboard use MoveButtons. `handle` starts
 * the drag and `row` receives the drop, so text fields in a row stay selectable.
 */
export function useRowDrag(onMove: (from: number, to: number) => void, disabled = false) {
  const [from, setFrom] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const reset = () => {
    setFrom(null);
    setOver(null);
  };

  return {
    handle: (index: number) => ({
      draggable: !disabled,
      onDragStart: (e: React.DragEvent<HTMLElement>) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(index));
        const row = e.currentTarget.closest("li");
        if (row) e.dataTransfer.setDragImage(row, 16, 16);
        setFrom(index);
      },
      onDragEnd: reset,
    }),
    row: (index: number) => ({
      "data-drop-target": over === index && from !== null && from !== index ? "" : undefined,
      onDragOver: (e: React.DragEvent) => {
        if (from === null) return;
        e.preventDefault();
        setOver(index);
      },
      onDrop: (e: React.DragEvent) => {
        if (from === null) return;
        e.preventDefault();
        onMove(from, index);
        reset();
      },
    }),
  };
}
