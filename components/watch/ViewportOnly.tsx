"use client";

import { useSyncExternalStore, type ReactNode } from "react";

/** Same breakpoint as the page's `md:` classes. */
const DESKTOP_QUERY = "(min-width: 768px)";

type Surface = "mobile" | "desktop";

function subscribe(onChange: () => void) {
  const mq = window.matchMedia(DESKTOP_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

function getSnapshot(): Surface {
  return window.matchMedia(DESKTOP_QUERY).matches ? "desktop" : "mobile";
}

function getServerSnapshot(): Surface | null {
  return null;
}

/**
 * Mounts children only on the matching surface, so the watch page never has a
 * second (CSS-hidden) player. Server render and hydration show `fallback`.
 */
export function ViewportOnly({
  surface,
  children,
  fallback = null,
}: {
  surface: Surface;
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const current = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  if (current === null) return <>{fallback}</>;
  return current === surface ? <>{children}</> : null;
}
