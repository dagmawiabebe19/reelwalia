import { enforceTwoLineCues } from "@/lib/captions/auto/cues";
import type { CaptionCue } from "@/lib/captions/auto/types";

export function escapeCueText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/-->/g, "--&gt;");
}

function pad(value: number, size = 2): string {
  return String(value).padStart(size, "0");
}

export function formatVttTimestamp(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)}.${pad(ms, 3)}`;
}

export function formatSrtTimestamp(seconds: number): string {
  return formatVttTimestamp(seconds).replace(".", ",");
}

export function cuesToVtt(cues: CaptionCue[]): string {
  const normalized = enforceTwoLineCues(cues);
  const body = normalized
    .map((cue, index) => {
      const text = escapeCueText(cue.text);
      return `${index + 1}\n${formatVttTimestamp(cue.start)} --> ${formatVttTimestamp(cue.end)}\n${text}`;
    })
    .join("\n\n");
  return `WEBVTT\n\n${body}\n`;
}

export function cuesToSrt(cues: CaptionCue[]): string {
  const normalized = enforceTwoLineCues(cues);
  return (
    normalized
      .map((cue, index) => {
        return `${index + 1}\n${formatSrtTimestamp(cue.start)} --> ${formatSrtTimestamp(cue.end)}\n${cue.text}`;
      })
      .join("\n\n") + "\n"
  );
}
