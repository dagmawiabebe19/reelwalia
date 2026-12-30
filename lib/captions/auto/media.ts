import "server-only";

import { VideoStillEncodingError } from "@/lib/captions/auto/errors";
import { uploadStreamToFalStorage } from "@/lib/captions/auto/fal";
import { signBunnyUrl } from "@/lib/video/bunnySign";

const CAPTION_MEDIA_TTL_SECONDS = 6 * 60 * 60;
/** fal rejects single uploads of roughly 100 MB and up with a 413. */
export const MAX_CAPTION_UPLOAD_BYTES = 90 * 1024 * 1024;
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

interface MediaProbe {
  reachable: boolean;
  /** Full file size, when Bunny reports it. */
  bytes: number | null;
}

async function probeMedia(url: string): Promise<MediaProbe> {
  try {
    const ranged = await fetch(url, {
      method: "GET",
      headers: bunnyFetchHeaders("bytes=0-1"),
      redirect: "follow",
      cache: "no-store",
    });
    // Never await body.cancel() here: under Next's patched fetch it does not resolve.
    const contentType = ranged.headers.get("content-type") ?? "";
    const total = Number(ranged.headers.get("content-range")?.split("/")[1]);
    return {
      reachable: ranged.ok && MEDIA_TYPE.test(contentType),
      bytes: Number.isFinite(total) && total > 0 ? total : null,
    };
  } catch {
    return { reachable: false, bytes: null };
  }
}

export async function urlLooksReachable(url: string): Promise<boolean> {
  return (await probeMedia(url)).reachable;
}

export async function resolveCaptionMediaUrl(videoId: string): Promise<string> {
  const candidates = [...bunnyMp4FallbackUrls(videoId), bunnyOriginalUrl(videoId)].filter(
    (url): url is string => Boolean(url)
  );
  if (!candidates.length) {
    throw new Error("Bunny CDN hostname is not configured");
  }

  let tooLarge = false;
  for (const candidate of candidates) {
    const signed = signCaptionMediaUrl(candidate);
    const probe = await probeMedia(signed);
    if (!probe.reachable) continue;
    if (probe.bytes !== null && probe.bytes > MAX_CAPTION_UPLOAD_BYTES) {
      tooLarge = true;
      continue;
    }
    return signed;
  }

  // Right after an upload only the original exists; the small MP4s appear once encoding finishes.
  if (tooLarge) throw new VideoStillEncodingError();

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
