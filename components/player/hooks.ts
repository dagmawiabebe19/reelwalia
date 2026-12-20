"use client";

import { useEffect, useRef, useState } from "react";

/** Play/pause state from the element's own events, never from intent. */
export function useMediaPlaying(video: HTMLVideoElement | null): boolean {
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!video) {
      setPlaying(false);
      return;
    }
    const sync = () => setPlaying(!video.paused && !video.ended);
    sync();
    video.addEventListener("play", sync);
    video.addEventListener("playing", sync);
    video.addEventListener("pause", sync);
    video.addEventListener("ended", sync);
    video.addEventListener("emptied", sync);
    return () => {
      video.removeEventListener("play", sync);
      video.removeEventListener("playing", sync);
      video.removeEventListener("pause", sync);
      video.removeEventListener("ended", sync);
      video.removeEventListener("emptied", sync);
    };
  }, [video]);
  return playing;
}

/** Coarse current time (4 Hz) for labels. */
export function useMediaTime(video: HTMLVideoElement | null): { time: number; duration: number } {
  const [state, setState] = useState({ time: 0, duration: 0 });
  useEffect(() => {
    if (!video) return;
    const sync = () =>
      setState({
        time: video.currentTime || 0,
        duration: Number.isFinite(video.duration) ? video.duration : 0,
      });
    sync();
    video.addEventListener("timeupdate", sync);
    video.addEventListener("durationchange", sync);
    video.addEventListener("seeked", sync);
    video.addEventListener("emptied", sync);
    return () => {
      video.removeEventListener("timeupdate", sync);
      video.removeEventListener("durationchange", sync);
      video.removeEventListener("seeked", sync);
      video.removeEventListener("emptied", sync);
    };
  }, [video]);
  return state;
}

/** Controls visibility: shown on activity, hidden after `ms` of none while playing. */
export function useAutoHide(playing: boolean, ms = 3000) {
  const [visible, setVisible] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pinned = useRef(false);

  const schedule = () => {
    if (timer.current) clearTimeout(timer.current);
    if (!playing || pinned.current) return;
    timer.current = setTimeout(() => setVisible(false), ms);
  };

  const show = () => {
    setVisible(true);
    schedule();
  };

  useEffect(() => {
    if (!playing) {
      if (timer.current) clearTimeout(timer.current);
      setVisible(true);
    } else {
      schedule();
    }
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  return {
    visible,
    show,
    hide: () => {
      if (timer.current) clearTimeout(timer.current);
      setVisible(false);
    },
    /** Keep visible (menu open, scrubbing). */
    pin: (on: boolean) => {
      pinned.current = on;
      if (on) {
        if (timer.current) clearTimeout(timer.current);
        setVisible(true);
      } else schedule();
    },
  };
}

/** Size of an element, updated on resize. */
export function useElementSize<T extends HTMLElement>(): [React.RefCallback<T>, { width: number; height: number }] {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const observer = useRef<ResizeObserver | null>(null);
  const ref = (el: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      setSize((prev) =>
        Math.round(prev.width) === Math.round(rect.width) && Math.round(prev.height) === Math.round(rect.height)
          ? prev
          : { width: rect.width, height: rect.height }
      );
    };
    measure();
    observer.current = new ResizeObserver(measure);
    observer.current.observe(el);
  };
  return [ref, size];
}

/** Viewport size (visual viewport where available, so iOS toolbars are respected). */
export function useViewport(): { width: number; height: number } {
  const [size, setSize] = useState(() =>
    typeof window === "undefined" ? { width: 390, height: 844 } : { width: window.innerWidth, height: window.innerHeight }
  );
  useEffect(() => {
    const measure = () => {
      setSize((prev) =>
        prev.width === window.innerWidth && prev.height === window.innerHeight
          ? prev
          : { width: window.innerWidth, height: window.innerHeight }
      );
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    const vv = window.visualViewport;
    vv?.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
      vv?.removeEventListener("resize", measure);
    };
  }, []);
  return size;
}

/** env(safe-area-inset-*) in px. */
export function useSafeArea(): { top: number; bottom: number; left: number; right: number } {
  const [insets, setInsets] = useState({ top: 0, bottom: 0, left: 0, right: 0 });
  useEffect(() => {
    const probe = document.createElement("div");
    probe.style.cssText =
      "position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
    document.body.appendChild(probe);
    const measure = () => {
      const cs = getComputedStyle(probe);
      setInsets({
        top: parseFloat(cs.paddingTop) || 0,
        right: parseFloat(cs.paddingRight) || 0,
        bottom: parseFloat(cs.paddingBottom) || 0,
        left: parseFloat(cs.paddingLeft) || 0,
      });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("resize", measure);
      probe.remove();
    };
  }, []);
  return insets;
}
