import { track } from "@vercel/analytics";

export type PlayerEventName =
  | "swipe_next"
  | "swipe_previous"
  | "rotate_to_landscape"
  | "theater_mode"
  | "long_press_speed"
  | "double_tap_like"
  | "episode_sheet_opened";

export interface PlayerEventProps {
  episode_id: string;
  series_slug: string;
  episode_number: number;
  orientation?: "vertical" | "horizontal" | "square";
  surface?: "phone" | "desktop";
  enabled?: boolean;
  [key: string]: string | number | boolean | undefined;
}

/** New-player interaction events (Vercel Analytics, same pipeline as the funnel events). */
export function trackPlayerEvent(name: PlayerEventName, props: PlayerEventProps): void {
  try {
    const clean: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(props)) {
      if (value !== undefined) clean[key] = value;
    }
    track(name, clean);
  } catch {
    // Analytics must never break playback
  }
}
