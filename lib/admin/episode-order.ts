/** Pure helpers for ordering episodes and video files in the admin. */

const GENERIC_TITLE = /^episode\s+\d+$/i;

/** "Episode 3" follows the episode to its new number; a real title stays as written. */
export function titleForNumber(title: string, episodeNumber: number): string {
  return GENERIC_TITLE.test(title.trim()) ? `Episode ${episodeNumber}` : title;
}

/** Move one item to another position. Out-of-range moves return the same list. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  if (from === to || from < 0 || to < 0 || from >= next.length || to >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** Reads the episode number from names like "S01E03.mp4", "ep-3.mov" or "Episode 03 final.mp4". */
export function episodeNumberFromFileName(name: string): number | null {
  const match = /(?:^|[^a-z])(?:s\d+[\s._-]*)?(?:episode|ep|e)[\s._#-]*(\d{1,3})(?!\d)/i.exec(name);
  return match ? Number(match[1]) : null;
}

/** Put files in episode order: by the number in the name if every file has a different one, else 1, 2 … 10. */
export function sortEpisodeFiles<T extends { name: string }>(files: readonly T[]): T[] {
  const numbers = files.map((file) => episodeNumberFromFileName(file.name));
  const usable = numbers.every((n) => n !== null) && new Set(numbers).size === files.length;
  if (usable) {
    return [...files].sort((a, b) => episodeNumberFromFileName(a.name)! - episodeNumberFromFileName(b.name)!);
  }
  return [...files].sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" }));
}

/** Some systems report no type for .mkv or .mov files, so the extension counts too. */
export function isVideoFile(file: { name: string; type: string }): boolean {
  return file.type.startsWith("video/") || /\.(mp4|mov|m4v|mkv|webm|avi)$/i.test(file.name);
}
