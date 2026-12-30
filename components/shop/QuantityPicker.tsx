"use client";

import { useT } from "#i18n";
import { MAX_PER_LINE } from "@/lib/shop/pricing";

export function QuantityPicker({ value, onChange, min = 1 }: { value: number; onChange: (n: number) => void; min?: number }) {
  const tr = useT();
  const button = "flex h-12 w-12 items-center justify-center text-xl transition hover:bg-white/10 disabled:text-zinc-600";
  return (
    <div role="group" aria-label={tr("Quantity")} className="inline-flex items-center overflow-hidden rounded-lg border border-white/30">
      <button type="button" aria-label={tr("Fewer")} className={button} disabled={value <= min} onClick={() => onChange(value - 1)}>
        −
      </button>
      <span aria-live="polite" className="w-9 text-center text-base font-semibold tabular-nums">{value}</span>
      <button type="button" aria-label={tr("More")} className={button} disabled={value >= MAX_PER_LINE} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}
