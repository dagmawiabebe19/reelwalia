/** Seeded/demo rows carry `demo-…` IDs that were never uploaded to Bunny. */
export function isPlaceholderBunnyId(id: string | null | undefined): boolean {
  return !id || id.startsWith("demo-");
}

export const PLACEHOLDER_VIDEO_REASON =
  "Video missing: this episode has a placeholder video ID and nothing was uploaded to Bunny. Upload the video to fix it.";

export const BUNNY_NOT_FOUND_REASON =
  "Video missing: Bunny returns 404 Not Found for this video ID. Re-upload the video or correct the ID.";
