import { bunnyVideoPlaybackIssue, getVideoStatus } from "@/lib/bunny";
import { BUNNY_NOT_FOUND_REASON, PLACEHOLDER_VIDEO_REASON, isPlaceholderBunnyId } from "@/lib/video/missing-video";

type EpisodeBunnyRow = {
  id: string;
  bunny_video_id: string | null;
};

/** Admin-only: surface missing videos and Bunny upload/transcode problems per episode. */
export async function getEpisodeBunnyHealthFlags(
  episodes: EpisodeBunnyRow[]
): Promise<Record<string, string>> {
  const flags: Record<string, string> = {};

  for (const ep of episodes) {
    if (isPlaceholderBunnyId(ep.bunny_video_id)) {
      flags[ep.id] = PLACEHOLDER_VIDEO_REASON;
      continue;
    }

    try {
      const status = await getVideoStatus(ep.bunny_video_id!);
      const issue = bunnyVideoPlaybackIssue(status);
      if (issue) flags[ep.id] = issue;
    } catch (err) {
      if (err instanceof Error && /failed: 404\b/.test(err.message)) {
        flags[ep.id] = BUNNY_NOT_FOUND_REASON;
        continue;
      }
      console.warn("Bunny health check failed for episode", ep.id, err);
      flags[ep.id] = "Could not verify Bunny video — check the GUID in the dashboard.";
    }
  }

  return flags;
}

export function isMissingVideoFlag(flag: string | undefined): boolean {
  return flag === PLACEHOLDER_VIDEO_REASON || flag === BUNNY_NOT_FOUND_REASON;
}
