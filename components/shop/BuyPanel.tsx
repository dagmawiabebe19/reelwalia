"use client";

import Link from "next/link";
import { useState } from "react";
import { useCart } from "@/components/shop/cart-store";
import { QuantityPicker } from "@/components/shop/QuantityPicker";
import { useT } from "#i18n";
import { MAX_PER_LINE } from "@/lib/shop/pricing";

export type BuyOption = { id: string; size: string; price: string };

export function BuyPanel({ options, selling }: { options: BuyOption[]; selling: boolean }) {
  const tr = useT();
  const cart = useCart(MAX_PER_LINE);
  const [chosen, setChosen] = useState<string | null>(options.length === 1 ? options[0].id : null);
  const [quantity, setQuantity] = useState(1);
  const [added, setAdded] = useState(false);
  const [missing, setMissing] = useState(false);
  const current = options.find((o) => o.id === chosen);

  if (!selling) {
    return (
      <div>
        <p className="text-2xl font-semibold tabular-nums">{options[0].price}</p>
        <p className="mt-4 text-base text-zinc-300">{options.map((o) => tr.maybe(o.size)).join(" · ")}</p>
        <p className="mt-6 inline-flex min-h-12 items-center rounded-lg border border-white/30 px-6 text-base font-bold">{tr("Coming soon")}</p>
      </div>
    );
  }

  return (
    <div>
      <p className="text-2xl font-semibold tabular-nums">{(current ?? options[0]).price}</p>
      {options.length > 1 ? (
        <fieldset className="mt-6">
          <legend className="text-base font-semibold">{tr("Size")}</legend>
          <div className="mt-3 flex flex-wrap gap-2">
            {options.map((o) => (
              <button
                key={o.id}
                type="button"
                aria-pressed={o.id === chosen}
                onClick={() => {
                  setChosen(o.id);
                  setMissing(false);
                  setAdded(false);
                }}
                className={`h-12 min-w-14 rounded-lg border px-4 text-base font-semibold transition duration-150 ${
                  o.id === chosen ? "border-white bg-white text-black" : "border-white/30 text-white hover:border-white"
                }`}
              >
                {o.size}
              </button>
            ))}
          </div>
          <p role="alert" className="mt-2 min-h-6 text-base text-red-400">{missing ? tr("Choose a size first") : ""}</p>
        </fieldset>
      ) : (
        <p className="mt-4 text-base text-zinc-300">{tr.maybe(options[0].size)}</p>
      )}
      <div className={`flex flex-wrap items-center gap-3 ${options.length > 1 ? "mt-2" : "mt-6"}`}>
        <QuantityPicker value={quantity} onChange={setQuantity} />
        <button
          type="button"
          onClick={() => {
            if (!chosen) return setMissing(true);
            cart.add(chosen, quantity);
            setQuantity(1);
            setAdded(true);
          }}
          className="inline-flex min-h-12 flex-1 items-center justify-center whitespace-nowrap rounded-lg bg-white px-6 text-base font-bold text-black transition duration-150 hover:bg-zinc-200 active:scale-[0.99]"
        >
          {tr("Add to cart")}
        </button>
      </div>
      <p aria-live="polite" className="mt-3 min-h-7 text-base">
        {added && (
          <>
            {tr("Added.")}{" "}
            <Link href="/shop/cart" className="font-semibold underline underline-offset-4">{tr("Go to cart")}</Link>
          </>
        )}
      </p>
    </div>
  );
}
