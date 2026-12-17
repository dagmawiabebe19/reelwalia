import "server-only";

import { signBunnyUrl } from "@/lib/video/bunnySign";

const CAPTION_MEDIA_TTL_SECONDS = 6 * 60 * 60;

function cdnHost(): string | null {
  return process.env.BUNNY_CDN_HOSTNAME?.trim() || null;
}

export function bunnyOriginalUrl(videoId: string): string | null {
  const host = cdnHost();
  if (!host || !videoId) return null;
  return `https://${host}/${videoId}/original`;
}

export function bunnyMp4FallbackUrls(videoId: string): string[] {
  const host = cdnHost();
  if (!host || !videoId) return [];
  return [720, 480, 360].map((height) => `https://${host}/${videoId}/play_${height}p.mp4`);
}

export function signCaptionMediaUrl(rawUrl: string, nowMs = Date.now()): string {
  if (rawUrl.includes("playlist.m3u8")) {
    throw new Error("HLS playlists cannot be sent for captioning");
  }
  const key = process.env.BUNNY_TOKEN_AUTH_KEY?.trim();
  if (!key) return rawUrl;
  const expires = Math.floor(nowMs / 1000) + CAPTION_MEDIA_TTL_SECONDS;
  const algorithm =
    process.env.BUNNY_TOKEN_AUTH_ALGORITHM?.trim().toLowerCase() === "sha256" ? "sha256" : "hmac";
  return signBunnyUrl({ url: rawUrl, securityKey: key, expires, algorithm });
}

async function urlLooksReachable(url: string): Promise<boolean> {
  try {
    const head = await fetch(url, { method: "HEAD", redirect: "follow", cache: "no-store" });
    if (head.ok) return true;
    if (head.status === 405 || head.status === 403) {
      const ranged = await fetch(url, {
        method: "GET",
        headers: { Range: "bytes=0-1" },
        cache: "no-store",
      });
      return ranged.ok || ranged.status === 206;
    }
    return false;
  } catch {
    return false;
  }
}

export async function resolveCaptionMediaUrl(videoId: string): Promise<string> {
  const candidates = [bunnyOriginalUrl(videoId), ...bunnyMp4FallbackUrls(videoId)].filter(
    (url): url is string => Boolean(url)
  );
  if (!candidates.length) {
    throw new Error("Bunny CDN hostname is not configured");
  }

  for (const candidate of candidates) {
    const signed = signCaptionMediaUrl(candidate);
    if (await urlLooksReachable(signed)) return signed;
  }

  // Original files are private until token auth is configured. Prefer the original
  // path over an HLS playlist even when the probe cannot confirm it yet.
  return signCaptionMediaUrl(candidates[0]);
}
