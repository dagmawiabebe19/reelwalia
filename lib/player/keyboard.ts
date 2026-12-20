export type PlayerKeyAction =
  | "toggle-play"
  | "back-10"
  | "forward-10"
  | "back-5"
  | "forward-5"
  | "fullscreen"
  | "mute"
  | "captions"
  | "prev-episode"
  | "next-episode"
  | "shortcuts"
  | "close";

export const SHORTCUTS: Array<{ keys: string; label: string }> = [
  { keys: "Space / K", label: "Play or pause" },
  { keys: "J / L", label: "Back or forward 10 seconds" },
  { keys: "← / →", label: "Back or forward 5 seconds" },
  { keys: "↑ / ↓", label: "Previous or next episode" },
  { keys: "F", label: "Full screen" },
  { keys: "M", label: "Mute" },
  { keys: "C", label: "Captions" },
  { keys: "?", label: "Show shortcuts" },
];

export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  const tag = el.tagName.toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(el.isContentEditable);
}

export function keyToAction(event: {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
}): PlayerKeyAction | null {
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  switch (event.key) {
    case " ":
    case "k":
    case "K":
      return "toggle-play";
    case "j":
    case "J":
      return "back-10";
    case "l":
    case "L":
      return "forward-10";
    case "ArrowLeft":
      return "back-5";
    case "ArrowRight":
      return "forward-5";
    case "f":
    case "F":
      return "fullscreen";
    case "m":
    case "M":
      return "mute";
    case "c":
    case "C":
      return "captions";
    case "ArrowUp":
      return "prev-episode";
    case "ArrowDown":
      return "next-episode";
    case "?":
      return "shortcuts";
    case "Escape":
      return "close";
    default:
      return null;
  }
}
