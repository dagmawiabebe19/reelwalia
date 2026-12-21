import { afterEach } from "vitest";

const BLOCKED_LIVE_HOSTS = [
  "api.anthropic.com",
  "fal.run",
  "queue.fal.run",
  "fal.ai",
  "rest.alpha.fal.ai",
];

function isBlockedHost(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    for (const blocked of BLOCKED_LIVE_HOSTS) {
      if (host === blocked || host.endsWith(`.${blocked}`)) {
        return host;
      }
    }
  } catch {
    // Relative or non-URL input is local.
  }
  return null;
}

const originalFetch = globalThis.fetch;

if (typeof originalFetch === "function") {
  const guardedFetch: typeof fetch = async (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const blockedHost = isBlockedHost(url);
    if (blockedHost && process.env.LIVE_AI !== "1") {
      throw new Error(
        `Blocked live network request to ${blockedHost} during tests. Set LIVE_AI=1 explicitly to run live AI proof tests.`
      );
    }
    return originalFetch(input, init);
  };
  globalThis.fetch = guardedFetch;
}

afterEach(() => {
  // Ensure global fetch remains guarded even if a test restores globals.
  if (typeof originalFetch === "function" && globalThis.fetch === originalFetch) {
    globalThis.fetch = async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const blockedHost = isBlockedHost(url);
      if (blockedHost && process.env.LIVE_AI !== "1") {
        throw new Error(
          `Blocked live network request to ${blockedHost} during tests. Set LIVE_AI=1 explicitly to run live AI proof tests.`
        );
      }
      return originalFetch(input, init);
    };
  }
});
