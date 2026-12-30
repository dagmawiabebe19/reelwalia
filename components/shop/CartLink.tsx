"use client";

import Link from "next/link";
import { useCart } from "@/components/shop/cart-store";
import { useT } from "#i18n";
import { MAX_PER_LINE } from "@/lib/shop/pricing";

export function CartLink() {
  const tr = useT();
  const { count } = useCart(MAX_PER_LINE);
  return (
    <Link href="/shop/cart" className="inline-flex min-h-11 items-center gap-2 text-base font-semibold text-white transition hover:text-zinc-300">
      {tr("Cart")}
      <span aria-live="polite" className="inline-flex h-7 min-w-7 items-center justify-center rounded-full bg-white px-2 text-sm font-bold tabular-nums text-black">
        {count}
      </span>
    </Link>
  );
}
