import "server-only";

const BUNNY_API_BASE = "https://video.bunnycdn.com";

function getConfig() {
  const libraryId = process.env.BUNNY_STREAM_LIBRARY_ID;
  const apiKey = process.env.BUNNY_STREAM_API_KEY;
  const cdnHostname = process.env.BUNNY_CDN_HOSTNAME;

  if (!libraryId || !apiKey || !cdnHostname) {
    throw new Error("Missing Bunny Stream environment variables");
  }

  return { libraryId, apiKey, cdnHostname };
}

function bunnyHeaders(apiKey: string) {
  return {
    AccessKey: apiKey,
    "Content-Type": "application/json",
  };
}

export interface BunnyCreateVideoResult {
  videoId: string;
  uploadUrl: string;
}

export interface BunnyVideoStatus {
  videoId: string;
  status: number;
  encodeProgress: number;
  length: number;
  storageSize: number;
  originalHash: string | null;
  title: string;
  width: number;
  height: number;
}

/** Bunny status codes: 0=created, 1=uploaded, 2=processing, 3=transcoding, 4=finished, 5=error, 6=uploadFailed */
const BUNNY_STATUS_CREATED = 0;
const BUNNY_STATUS_UPLOADED = 1;
const BUNNY_STATUS_ERROR = 5;
const BUNNY_STATUS_UPLOAD_FAILED = 6;

/** Bunny status codes: 0=created, 1=uploaded, 2=processing, 3=transcoding, 4=finished, 5=error */
export function isVideoReady(status: number): boolean {
  return status === 4;
}

/**
 * True when Bunny has accepted the source for this GUID.
 * Prefer status ≥ uploaded — originalHash is only set when "Keep original files"
 * is enabled in the Stream library encoding settings, and storageSize can stay 0
 * until encoding starts.
 */
export function bunnyVideoHasSource(status: BunnyVideoStatus): boolean {
  if (status.status === BUNNY_STATUS_ERROR || status.status === BUNNY_STATUS_UPLOAD_FAILED) {
    return false;
  }
  if (status.status >= BUNNY_STATUS_UPLOADED) return true;
  return Boolean(status.originalHash?.trim()) || status.storageSize > 0;
}

export function bunnyVideoPlaybackIssue(status: BunnyVideoStatus): string | null {
  if (status.status === BUNNY_STATUS_ERROR || status.status === BUNNY_STATUS_UPLOAD_FAILED) {
    return "Bunny reported an encoding/upload error — re-upload this episode.";
  }
  if (!bunnyVideoHasSource(status)) {
    return "No source file on Bunny for this GUID — re-upload the episode video.";
  }
  if (!isVideoReady(status.status)) {
    return "Video is still transcoding on Bunny — playback works when encoding finishes.";
  }
  return null;
}

export async function createVideo(title: string): Promise<BunnyCreateVideoResult> {
  const { libraryId, apiKey } = getConfig();

  const res = await fetch(`${BUNNY_API_BASE}/library/${libraryId}/videos`, {
    method: "POST",
    headers: bunnyHeaders(apiKey),
    body: JSON.stringify({ title }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Bunny createVideo failed: ${res.status} ${text}`);
  }

  const data = (await res.json()) as { guid: string };
  const videoId = data.guid;
  const uploadUrl = `${BUNNY_API_BASE}/library/${libraryId}/videos/${videoId}`;

  return { videoId, uploadUrl };
}

/** Read-only lookup that returns Bunny's raw answer instead of throwing. */
export async function getVideoRaw(videoId: string): Promise<{ status: number; body: string }> {
  const { libraryId, apiKey } = getConfig();
  const res = await fetch(`${BUNNY_API_BASE}/library/${libraryId}/videos/${videoId}`, {
    headers: { AccessKey: apiKey },
    cache: "no-store",
  });
  return { status: res.status, body: await res.text() };
}

export async function getVideoStatus(videoId: string): Promise<BunnyVideoStatus> {
  const { libraryId, apiKey } = getConfig();

  const res = await fetch(
    `${BUNNY_API_BASE}/library/${libraryId}/videos/${videoId}`,
    { headers: { AccessKey: apiKey }, cache: "no-store" }
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Bunny getVideoStatus failed: ${res.status} ${text}`);
  }

  const data = (await res.json()) as {
    guid: string;
    status: number;
    encodeProgress: number;
    length: number;
    storageSize: number;
    originalHash: string | null;
    title: string;
    width?: number;
    height?: number;
  };

  return {
    videoId: data.guid,
    status: data.status,
    encodeProgress: data.encodeProgress,
    length: data.length,
    storageSize: data.storageSize ?? 0,
    originalHash: data.originalHash ?? null,
    title: data.title,
    width: data.width ?? 0,
    height: data.height ?? 0,
  };
}

/** Poll Bunny until the source is accepted (status ≥ uploaded) or hash/size appear. */
export async function waitForBunnyVideoSource(
  videoId: string,
  options?: { maxAttempts?: number; delayMs?: number }
): Promise<BunnyVideoStatus> {
  const maxAttempts = options?.maxAttempts ?? 45;
  const delayMs = options?.delayMs ?? 4000;
  let last: BunnyVideoStatus | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    last = await getVideoStatus(videoId);
    if (bunnyVideoHasSource(last)) return last;
    if (
      last.status === BUNNY_STATUS_ERROR ||
      last.status === BUNNY_STATUS_UPLOAD_FAILED
    ) {
      throw new Error(
        `Bunny reported upload/encoding failure for video ${videoId} (status=${last.status}). Re-upload the episode.`
      );
    }
    if (attempt < maxAttempts - 1) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw new Error(
    `Bunny never accepted the source for video ${videoId} (status=${last?.status ?? BUNNY_STATUS_CREATED}, originalHash missing, storageSize=${last?.storageSize ?? 0}). The browser upload may not have reached Bunny — try again, or check the Stream library API key / library ID.`
  );
}

export function getPlaybackUrl(videoId: string): string {
  const { cdnHostname } = getConfig();
  return `https://${cdnHostname}/${videoId}/playlist.m3u8`;
}

export function getThumbnailUrl(videoId: string): string {
  const { cdnHostname } = getConfig();
  return `https://${cdnHostname}/${videoId}/thumbnail.jpg`;
}

export async function deleteVideo(videoId: string): Promise<void> {
  const { libraryId, apiKey } = getConfig();

  const res = await fetch(
    `${BUNNY_API_BASE}/library/${libraryId}/videos/${videoId}`,
    { method: "DELETE", headers: { AccessKey: apiKey } }
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Bunny deleteVideo failed: ${res.status} ${text}`);
  }
}
