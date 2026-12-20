import "server-only";

import { unstable_cache } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getVideoStatus } from "@/lib/bunny";
import { createAdminClient } from "@/lib/supabase/admin";

export interface EpisodeDimensions {
  width: number;
  height: number;
}

function isMissingColumn(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  const message = (error.message ?? "").toLowerCase();
  return error.code === "42703" || message.includes("does not exist") || message.includes("schema cache");
}

function isDemoBunnyId(id: string | null | undefined): boolean {
  return !id || id.startsWith("demo-");
}

/** Bunny dimensions never change for a given video GUID; replacements get a new GUID. */
const cachedBunnyDimensions = unstable_cache(
  async (bunnyVideoId: string): Promise<EpisodeDimensions | null> => {
    try {
      const status = await getVideoStatus(bunnyVideoId);
      if (status.width > 0 && status.height > 0) return { width: status.width, height: status.height };
      return null;
    } catch {
      return null;
    }
  },
  ["bunny-video-dimensions"],
  { revalidate: 60 * 60 * 6 }
);

/**
 * Width/height per episode id: stored columns (migration 040) first, then a
 * cached Bunny lookup. Episodes with neither are left out; the player reads
 * the ratio from the loaded video.
 */
export async function loadEpisodeDimensions(
  episodeIds: string[]
): Promise<Map<string, EpisodeDimensions>> {
  const result = new Map<string, EpisodeDimensions>();
  if (!episodeIds.length) return result;
  const admin = createAdminClient();

  let rows: Array<{ id: string; bunny_video_id: string | null; video_width?: number | null; video_height?: number | null }> = [];
  const withColumns = await admin
    .from("episodes")
    .select("id, bunny_video_id, video_width, video_height")
    .in("id", episodeIds);
  if (withColumns.error && isMissingColumn(withColumns.error)) {
    const fallback = await admin.from("episodes").select("id, bunny_video_id").in("id", episodeIds);
    rows = fallback.data ?? [];
  } else {
    rows = withColumns.data ?? [];
  }

  const missing: Array<{ id: string; bunnyId: string }> = [];
  for (const row of rows) {
    if (row.video_width && row.video_height) {
      result.set(row.id, { width: row.video_width, height: row.video_height });
    } else if (!isDemoBunnyId(row.bunny_video_id)) {
      missing.push({ id: row.id, bunnyId: row.bunny_video_id! });
    }
  }

  const queue = [...missing];
  await Promise.all(
    Array.from({ length: Math.min(6, queue.length) }, async () => {
      while (queue.length) {
        const next = queue.shift()!;
        const dims = await cachedBunnyDimensions(next.bunnyId);
        if (dims) result.set(next.id, dims);
      }
    })
  );
  return result;
}

/**
 * Store dimensions after upload/replace. Silently skipped until migration 040
 * is applied, or while Bunny has not reported a size yet.
 */
export async function storeEpisodeDimensions(
  admin: SupabaseClient,
  episodeId: string,
  dims: { width: number; height: number }
): Promise<boolean> {
  if (!(dims.width > 0 && dims.height > 0)) return false;
  try {
    const { error } = await admin
      .from("episodes")
      .update({
        video_width: dims.width,
        video_height: dims.height,
        aspect_ratio: Math.round((dims.width / dims.height) * 10000) / 10000,
      })
      .eq("id", episodeId);
    if (error && !isMissingColumn(error)) {
      console.warn("[dimensions] store failed for episode", episodeId, error.message);
    }
    return !error;
  } catch (error) {
    console.warn("[dimensions] store failed for episode", episodeId, error instanceof Error ? error.message : error);
    return false;
  }
}
