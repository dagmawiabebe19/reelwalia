/** Viewer preferences for the new player, kept in localStorage. */

const KEYS = {
  sound: "rw-player-sound",
  volume: "rw-player-volume",
  speed: "rw-player-speed",
  theater: "rw-player-theater",
  likes: "rw-player-likes",
} as const;

export const PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

function get(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function set(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // private mode
  }
}

/** "on" | "off" when the viewer chose, null when they never did. */
export function readSoundChoice(): "on" | "off" | null {
  const value = get(KEYS.sound);
  return value === "on" || value === "off" ? value : null;
}

export function saveSoundChoice(on: boolean) {
  set(KEYS.sound, on ? "on" : "off");
}

export function readVolume(): number {
  const value = Number(get(KEYS.volume));
  return Number.isFinite(value) && value > 0 && value <= 1 ? value : 1;
}

export function saveVolume(volume: number) {
  if (volume > 0 && volume <= 1) set(KEYS.volume, volume.toFixed(2));
}

export function readSpeed(): number {
  const value = Number(get(KEYS.speed));
  return (PLAYBACK_SPEEDS as readonly number[]).includes(value) ? value : 1;
}

export function saveSpeed(speed: number) {
  set(KEYS.speed, String(speed));
}

export function readTheater(): boolean {
  return get(KEYS.theater) === "1";
}

export function saveTheater(on: boolean) {
  set(KEYS.theater, on ? "1" : "0");
}

export function readLikes(): Set<string> {
  try {
    const parsed = JSON.parse(get(KEYS.likes) || "[]");
    return new Set(Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveLikes(likes: Set<string>) {
  set(KEYS.likes, JSON.stringify(Array.from(likes).slice(-500)));
}
