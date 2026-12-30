"use client";

import { useCallback, useSyncExternalStore } from "react";

export type CartEntry = { variantId: string; quantity: number };

const KEY = "rw_shop_cart";
const EVENT = "rw-shop-cart";
const EMPTY: CartEntry[] = [];
let cachedRaw: string | null = null;
let cached: CartEntry[] = EMPTY;

function read(): CartEntry[] {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    return cached;
  }
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  try {
    const parsed = JSON.parse(raw ?? "[]") as CartEntry[];
    cached = Array.isArray(parsed) ? parsed.filter((e) => typeof e?.variantId === "string" && e.quantity >= 1) : EMPTY;
  } catch {
    cached = EMPTY;
  }
  return cached;
}

function write(next: CartEntry[]) {
  cached = next;
  cachedRaw = JSON.stringify(next);
  try {
    window.localStorage.setItem(KEY, cachedRaw);
  } catch {
    // Private mode: the cart still works until the page is closed.
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

const noop = () => () => {};

export function useCart(max: number) {
  const entries = useSyncExternalStore(subscribe, read, () => EMPTY);
  const ready = useSyncExternalStore(noop, () => true, () => false);
  const setQuantity = useCallback(
    (variantId: string, quantity: number) => {
      const rest = read().filter((e) => e.variantId !== variantId);
      const old = read().findIndex((e) => e.variantId === variantId);
      if (quantity < 1) return write(rest);
      const entry = { variantId, quantity: Math.min(max, quantity) };
      write(old < 0 ? [...rest, entry] : [...rest.slice(0, old), entry, ...rest.slice(old)]);
    },
    [max]
  );
  const add = useCallback(
    (variantId: string, quantity: number) =>
      setQuantity(variantId, (read().find((e) => e.variantId === variantId)?.quantity ?? 0) + quantity),
    [setQuantity]
  );
  return { entries, ready, count: entries.reduce((n, e) => n + e.quantity, 0), add, setQuantity };
}

export function clearCart() {
  write([]);
}
