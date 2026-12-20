#!/usr/bin/env node
/**
 * Player performance probe on a throttled mobile profile (installed Chrome,
 * because Playwright's bundled Chromium has no H.264).
 *
 *   node e2e/perf/measure-player.mjs --base http://localhost:3100 --episode <id> [--label before]
 *
 * Profile: 390x844 touch phone, 4x CPU slowdown, 12 Mbps down / 4 Mbps up, 70 ms RTT
 * ("good mobile data"). Prints JSON with time to first frame, swipe-to-playback,
 * frame drops while swiping, and memory after 10 swipes.
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, value, index, all) => {
    if (value.startsWith("--")) pairs.push([value.slice(2), all[index + 1]]);
    return pairs;
  }, [])
);
const base = args.base ?? "http://localhost:3100";
const episode = args.episode;
const label = args.label ?? "run";
const runs = Number(args.runs ?? 3);
if (!episode) throw new Error("--episode is required");

const PROBE = () => {
  const state = {
    firstFrameAt: null,
    firstPlayingAt: null,
    touchEndAt: null,
    swipeResults: [],
    pending: null,
    frames: [],
    recording: false,
  };
  window.__rwPerf = state;

  const visible = (video) => {
    const r = video.getBoundingClientRect();
    if (r.width < 50 || r.height < 50) return false;
    if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return false;
    const style = getComputedStyle(video);
    if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) return false;
    let el = video;
    while (el) {
      const s = getComputedStyle(el);
      if (s.display === "none" || s.visibility === "hidden") return false;
      el = el.parentElement;
    }
    return true;
  };

  const tick = () => {
    const now = performance.now();
    if (state.recording) state.frames.push(now);
    const videos = [...document.querySelectorAll("video")].filter(visible);
    for (const video of videos) {
      if (state.firstFrameAt == null && video.readyState >= 2) state.firstFrameAt = now;
      if (state.firstPlayingAt == null && !video.paused && video.currentTime > 0.05 && video.readyState >= 3) {
        state.firstPlayingAt = now;
      }
      if (state.pending && !video.paused && video.readyState >= 3) {
        const key = video.currentSrc + "|" + video.dataset.episodeId;
        if (key !== state.pending.fromKey && video.currentTime > state.pending.startTime(video) + 0.05) {
          state.swipeResults.push(now - state.pending.at);
          state.pending = null;
        }
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  window.__rwBeginSwipe = () => {
    const current = [...document.querySelectorAll("video")].filter(visible).find((v) => !v.paused) ??
      [...document.querySelectorAll("video")].filter(visible)[0];
    const fromKey = current ? current.currentSrc + "|" + current.dataset.episodeId : "";
    state.frames = [];
    state.recording = true;
    state.dropBase = [...document.querySelectorAll("video")].reduce(
      (sum, v) => sum + (v.getVideoPlaybackQuality?.().droppedVideoFrames ?? 0),
      0
    );
    addEventListener(
      "touchend",
      () => {
        const startTimes = new WeakMap();
        state.pending = {
          at: performance.now(),
          fromKey,
          startTime(video) {
            if (!startTimes.has(video)) startTimes.set(video, video.currentTime);
            return startTimes.get(video);
          },
        };
      },
      { once: true, capture: true }
    );
  };

  window.__rwEndSwipe = () => {
    state.recording = false;
    const deltas = state.frames.slice(1).map((t, i) => t - state.frames[i]);
    const long = deltas.filter((d) => d > 25).length;
    const dropped =
      [...document.querySelectorAll("video")].reduce(
        (sum, v) => sum + (v.getVideoPlaybackQuality?.().droppedVideoFrames ?? 0),
        0
      ) - (state.dropBase ?? 0);
    return { frames: deltas.length, longFrames: long, droppedVideoFrames: dropped };
  };

  window.__rwAudible = () =>
    [...document.querySelectorAll("video, audio")].filter((m) => !m.paused && !m.muted && m.volume > 0)
      .length;
};

async function swipe(page, cdp, direction) {
  const x = 195;
  const from = direction === "next" ? 640 : 220;
  const to = direction === "next" ? 220 : 640;
  await page.evaluate(() => window.__rwBeginSwipe());
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: from }] });
  const steps = 8;
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y: from + ((to - from) * i) / steps }],
    });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

async function measureOnce(browser, run) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  });
  await context.addInitScript(PROBE);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 70,
    downloadThroughput: (12 * 1024 * 1024) / 8,
    uploadThroughput: (4 * 1024 * 1024) / 8,
  });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Performance.enable");

  let bytes = 0;
  cdp.on("Network.loadingFinished", (event) => {
    bytes += event.encodedDataLength ?? 0;
  });

  await page.goto(`${base}/watch/${episode}${args.query ?? ""}`, { waitUntil: "commit" });
  await page.waitForFunction(() => window.__rwPerf?.firstPlayingAt != null, null, { timeout: 30000 }).catch(() => {});
  const startup = await page.evaluate(() => ({
    firstFrame: window.__rwPerf.firstFrameAt,
    firstPlaying: window.__rwPerf.firstPlayingAt,
    ttfb: performance.getEntriesByType("navigation")[0]?.responseStart ?? null,
    audible: window.__rwAudible(),
    videos: document.querySelectorAll("video").length,
  }));
  await page.waitForTimeout(2500);

  const swipes = [];
  const plan = ["next", "next", "next", "prev", "prev", "prev", "next", "next", "next", "prev"].slice(
    0,
    Number(args.swipes ?? 10)
  );
  const audibleAfter = [];
  for (const direction of plan) {
    await swipe(page, cdp, direction);
    const ok = await page
      .waitForFunction(() => window.__rwPerf.pending == null, null, { timeout: 15000 })
      .then(() => true)
      .catch(() => false);
    await page.waitForTimeout(600);
    const frameStats = await page.evaluate(() => window.__rwEndSwipe());
    const result = ok ? await page.evaluate(() => window.__rwPerf.swipeResults.at(-1)) : null;
    swipes.push({ direction, swipeToPlaybackMs: result == null ? null : Math.round(result), ...frameStats });
    audibleAfter.push(await page.evaluate(() => window.__rwAudible()));
    await page.waitForTimeout(1200);
  }
  const metrics = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  const dom = await page.evaluate(() => ({
    videos: document.querySelectorAll("video").length,
    url: location.pathname,
  }));
  await context.close();
  return {
    run,
    timeToFirstFrameMs: startup.firstFrame == null ? null : Math.round(startup.firstFrame),
    timeToPlayingMs: startup.firstPlaying == null ? null : Math.round(startup.firstPlaying),
    serverTtfbMs: startup.ttfb == null ? null : Math.round(startup.ttfb),
    firstFrameAfterHtmlMs:
      startup.firstFrame == null || startup.ttfb == null ? null : Math.round(startup.firstFrame - startup.ttfb),
    videoElementsAtStart: startup.videos,
    audibleAtStart: startup.audible,
    swipes,
    maxAudibleAfterSwipe: Math.max(0, ...audibleAfter),
    jsHeapMbAfter10Swipes: Math.round((metrics.JSHeapUsedSize / 1024 / 1024) * 10) / 10,
    domNodesAfter10Swipes: metrics.Nodes,
    videoElementsAfter10Swipes: dom.videos,
    endedOn: dom.url,
    networkMb: Math.round((bytes / 1024 / 1024) * 10) / 10,
  };
}

const median = (values) => {
  const sorted = values.filter((v) => v != null).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return sorted[Math.floor(sorted.length / 2)];
};

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--autoplay-policy=no-user-gesture-required"],
});
const results = [];
try {
  for (let run = 1; run <= runs; run++) results.push(await measureOnce(browser, run));
} finally {
  await browser.close();
}

const allSwipes = results.flatMap((r) => r.swipes);
const summary = {
  label,
  episode,
  runs,
  medianTimeToFirstFrameMs: median(results.map((r) => r.timeToFirstFrameMs)),
  medianTimeToPlayingMs: median(results.map((r) => r.timeToPlayingMs)),
  medianServerTtfbMs: median(results.map((r) => r.serverTtfbMs)),
  medianFirstFrameAfterHtmlMs: median(results.map((r) => r.firstFrameAfterHtmlMs)),
  medianSwipeToPlaybackMs: median(allSwipes.map((s) => s.swipeToPlaybackMs)),
  swipesThatNeverPlayed: allSwipes.filter((s) => s.swipeToPlaybackMs == null).length,
  totalSwipes: allSwipes.length,
  longFramesPerSwipe: median(allSwipes.map((s) => s.longFrames)),
  droppedVideoFramesPerSwipe: median(allSwipes.map((s) => s.droppedVideoFrames)),
  medianJsHeapMbAfter10Swipes: median(results.map((r) => r.jsHeapMbAfter10Swipes)),
  maxAudibleElements: Math.max(...results.map((r) => Math.max(r.audibleAtStart, r.maxAudibleAfterSwipe))),
  videoElementsAfter10Swipes: median(results.map((r) => r.videoElementsAfter10Swipes)),
  medianNetworkMb: median(results.map((r) => r.networkMb)),
};
const out = { summary, results };
fs.mkdirSync("e2e/perf/results", { recursive: true });
fs.writeFileSync(`e2e/perf/results/${label}.json`, JSON.stringify(out, null, 2));
console.log(JSON.stringify(summary, null, 2));
