import "server-only";

import { uploadStreamToFalStorage } from "@/lib/captions/auto/fal";
import { signBunnyUrl } from "@/lib/video/bunnySign";

const CAPTION_MEDIA_TTL_SECONDS = 6 * 60 * 60;
const MEDIA_TYPE = /video|audio|mpegurl|octet-stream/i;

function cdnHost(): string | null {
  return process.env.BUNNY_CDN_HOSTNAME?.trim() || null;
}

export function captionBunnyReferer(): string {
  const site = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (site && /^https:\/\//i.test(site) && !/localhost/i.test(site)) {
    return site.endsWith("/") ? site : `${site}/`;
  }
  return "https://reelwalia.com/";
}

export function bunnyOriginalUrl(videoId: string): string | null {
  const host = cdnHost();
  if (!host || !videoId) return null;
  return `https://${host}/${videoId}/original`;
}

export function bunnyMp4FallbackUrls(videoId: string): string[] {
  const host = cdnHost();
  if (!host || !videoId) return [];
  return [240, 360, 480, 720].map((height) => `https://${host}/${videoId}/play_${height}p.mp4`);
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

function bunnyFetchHeaders(range?: string): HeadersInit {
  const headers: Record<string, string> = { Referer: captionBunnyReferer() };
  if (range) headers.Range = range;
  return headers;
}

export async function urlLooksReachable(url: string): Promise<boolean> {
  try {
    const ranged = await fetch(url, {
      method: "GET",
      headers: bunnyFetchHeaders("bytes=0-1"),
      redirect: "follow",
      cache: "no-store",
    });
    const contentType = ranged.headers.get("content-type") ?? "";
    if ((ranged.ok || ranged.status === 206) && MEDIA_TYPE.test(contentType)) return true;
    return false;
  } catch {
    return false;
  }
}

export async function resolveCaptionMediaUrl(videoId: string): Promise<string> {
  const candidates = [...bunnyMp4FallbackUrls(videoId), bunnyOriginalUrl(videoId)].filter(
    (url): url is string => Boolean(url)
  );
  if (!candidates.length) {
    throw new Error("Bunny CDN hostname is not configured");
  }

  for (const candidate of candidates) {
    const signed = signCaptionMediaUrl(candidate);
    if (await urlLooksReachable(signed)) return signed;
  }

  throw new Error("Bunny did not allow the file to be downloaded");
}

export async function stageCaptionMediaForFal(videoId: string): Promise<string> {
  const sourceUrl = await resolveCaptionMediaUrl(videoId);
  const source = await fetch(sourceUrl, {
    method: "GET",
    headers: bunnyFetchHeaders(),
    redirect: "follow",
    cache: "no-store",
  });
  const contentType = source.headers.get("content-type") ?? "";
  if (!source.ok || !MEDIA_TYPE.test(contentType) || !source.body) {
    throw new Error("Bunny did not allow the file to be downloaded");
  }

  const extension = contentType.includes("mp4") || sourceUrl.includes(".mp4") || sourceUrl.endsWith("/original")
    ? "mp4"
    : "bin";
  return uploadStreamToFalStorage({
    body: source.body,
    contentType: contentType.split(";")[0] || "video/mp4",
    contentLength: source.headers.get("content-length"),
    fileName: `caption-source.${extension}`,
  });
}
