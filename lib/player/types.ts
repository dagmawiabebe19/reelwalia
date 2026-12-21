import type { CaptionTrackForPlayer } from "@/lib/captions/server";
import type { SeriesOrientation } from "@/lib/series-orientation";

export type PlayerCaptionTrack = CaptionTrackForPlayer;

export interface PlayerEpisode {
  id: string;
  number: number;
  title: string;
  description: string | null;
  thumbnailUrl: string | null;
  locked: boolean;
  /** Signed stream URL; null when locked. */
  videoUrl: string | null;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  /** Server-side watch history (signed-in viewers). */
  progressSeconds: number;
  completed: boolean;
  viewCount: number | null;
  /** Watchable, but there is no video to stream (e.g. never uploaded to Bunny). */
  unavailable?: boolean;
}

export interface PlayerSeries {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  genre: string[];
  posterUrl: string | null;
  orientation: SeriesOrientation;
  totalViews: number;
}

export interface PlayerOtherSeries {
  id: string;
  title: string;
  slug: string;
  tagline: string | null;
  poster_url: string | null;
  genre: string[];
}

export interface PlayerCharacter {
  id: string;
  name: string;
  short_bio: string | null;
  personality_summary: string | null;
  avatar_url: string | null;
}

export interface NewWatchData {
  series: PlayerSeries;
  episodes: PlayerEpisode[];
  initialEpisodeId: string;
  initialCaptionTracks: PlayerCaptionTrack[];
  initialProgress: number;
  burnedInCaptions: boolean;
  isAuthenticated: boolean;
  isSubscribed: boolean;
  justSubscribed: boolean;
  isBinge: boolean;
  inWatchlist: boolean;
  otherSeries: PlayerOtherSeries[];
  characters: PlayerCharacter[];
}
