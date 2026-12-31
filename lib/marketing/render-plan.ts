/**
 * Turns an approved cut list into one ffmpeg command plus an ASS text file.
 * Pure functions: the same plan runs in tests, locally and in the render sandbox.
 */

export const AD_WIDTH = 1080;
export const AD_HEIGHT = 1920;
export const END_CARD_SECONDS = 2.6;
const HOOK_SECONDS = 3.2;

export type AdSegment = { episodeId: string; start: number; end: number };
export type AdCue = { start: number; end: number; text: string };

export type RenderPlanInput = {
  segments: { sourceIndex: number; start: number; end: number; landscape: boolean }[];
  /** Subtitles in episode time, one list per segment. Empty when the show has text burned in. */
  cuesPerSegment: AdCue[][];
  hook: string;
  title: string;
  cta: string;
  language: string;
};

export type RenderPlan = {
  ass: string;
  filter: string;
  /** Uses src<N>.mp4, logo.png, ad.ass, fonts/ in the working folder and writes out.mp4. */
  args: string[];
  durationSeconds: number;
};

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Greedy wrap for the line count, then the narrowest width that keeps it, so lines come out even. */
export function wrapText(text: string, maxChars: number): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const wrap = (width: number) => {
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      if (line && `${line} ${word}`.length > width) {
        lines.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    if (line) lines.push(line);
    return lines;
  };
  const best = wrap(maxChars);
  for (let width = maxChars - 1; width > 6; width--) {
    const lines = wrap(width);
    if (lines.length > best.length || lines.some((l) => l.length > maxChars)) break;
    best.splice(0, best.length, ...lines);
  }
  return best;
}

/** Braces and backslashes are commands in ASS, so they never reach the file. */
export function assSafe(text: string): string {
  return text.replace(/[{}\\]/g, "").replace(/[\u0000-\u0009\u000b-\u001f]/g, "").trim();
}

function assTime(seconds: number): string {
  const cs = Math.max(0, Math.round(seconds * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
}

export function buildRenderPlan(input: RenderPlanInput): RenderPlan {
  if (!input.segments.length) throw new Error("This ad has no scenes");
  const ethiopic = input.language === "am" || input.language === "ti";
  const heavy = ethiopic ? "Noto Sans Ethiopic" : "Montserrat Black";
  const bold = ethiopic ? "Noto Sans Ethiopic" : "Montserrat";
  const events: string[] = [];
  const add = (style: string, start: number, end: number, text: string) =>
    events.push(`Dialogue: 0,${assTime(start)},${assTime(end)},${style},,0,0,0,,${text}`);

  let offset = 0;
  input.segments.forEach((seg, i) => {
    const length = seg.end - seg.start;
    if (!(length > 0)) throw new Error("A scene has no length");
    const cues = input.cuesPerSegment[i] ?? [];
    for (const [k, cue] of cues.entries()) {
      const start = Math.max(cue.start, seg.start);
      // Two captions on screen at once would push each other up.
      const end = Math.min(cue.end + 0.15, seg.end, Math.max(cue.end, cues[k + 1]?.start ?? Infinity));
      if (end - start < 0.3) continue;
      const text = wrapText(assSafe(cue.text.replace(/\n/g, " ")), ethiopic ? 22 : 26).join("\\N");
      if (text) add("Sub", offset + start - seg.start, offset + end - seg.start, text);
    }
    offset += length;
  });
  const body = round(offset);
  const total = round(body + END_CARD_SECONDS);

  const hook = wrapText(assSafe(input.hook), ethiopic ? 17 : 19).join("\\N");
  if (hook) add("Hook", 0, Math.min(HOOK_SECONDS, body), `{\\fad(0,180)}${hook}`);
  add("Title", body, total, `{\\fad(150,0)}${wrapText(assSafe(input.title), 20).join("\\N")}`);
  add("Cta", body, total, `{\\fad(150,0)}${wrapText(assSafe(input.cta), 24).join("\\N")}`);
  add("Site", body, total, "{\\fad(150,0)}reelwalia.com");

  // Colours are &HAABBGGRR. Margins keep text clear of the Instagram and TikTok buttons.
  const style = (
    name: string, font: string, size: number, color: string, outline: string, back: string,
    border: number, width: number, align: number, marginV: number
  ) =>
    `Style: ${name},${font},${size},${color},${color},${outline},${back},-1,0,0,0,100,100,0,0,${border},${width},0,${align},90,90,${marginV},1`;
  const ass = [
    "[Script Info]", "ScriptType: v4.00+", `PlayResX: ${AD_WIDTH}`, `PlayResY: ${AD_HEIGHT}`,
    "WrapStyle: 2", "ScaledBorderAndShadow: yes", "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    style("Hook", heavy, 92, "&H0014100C", "&H0024A5F5", "&H0024A5F5", 3, 18, 8, 270),
    style("Sub", bold, 78, "&H00FFFFFF", "&H00000000", "&H00000000", 1, 5, 2, 470),
    style("Title", heavy, 104, "&H00FFFFFF", "&H00000000", "&H00000000", 1, 0, 8, 960),
    style("Cta", bold, 74, "&H0024A5F5", "&H00000000", "&H00000000", 1, 0, 8, 1230),
    style("Site", "Montserrat", 58, "&H00FFFFFF", "&H00000000", "&H00000000", 1, 0, 8, 1420),
    "", "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...events, "",
  ].join("\n");

  const size = `${AD_WIDTH}:${AD_HEIGHT}`;
  const parts: string[] = [];
  const args = ["-y", "-hide_banner", "-loglevel", "error"];
  input.segments.forEach((seg, i) => {
    const length = round(seg.end - seg.start);
    args.push("-ss", String(round(seg.start)), "-t", String(length), "-i", `src${seg.sourceIndex}.mp4`);
    parts.push(
      seg.landscape
        ? `[${i}:v]fps=30,split[a${i}][b${i}];` +
            `[a${i}]scale=270:480:force_original_aspect_ratio=increase,crop=270:480,gblur=sigma=14,eq=brightness=-0.12,scale=${size}[bg${i}];` +
            `[b${i}]crop=ih*0.9:ih,scale=${AD_WIDTH}:-2[fg${i}];` +
            `[bg${i}][fg${i}]overlay=0:(H-h)/2,setsar=1,format=yuv420p,setpts=PTS-STARTPTS[v${i}]`
        : `[${i}:v]fps=30,scale=${size}:force_original_aspect_ratio=increase:flags=lanczos,crop=${size},setsar=1,format=yuv420p,setpts=PTS-STARTPTS[v${i}]`,
      `[${i}:a]aresample=48000,aformat=channel_layouts=stereo,apad,atrim=0:${length},asetpts=PTS-STARTPTS,` +
        `afade=t=in:d=0.05,afade=t=out:st=${round(Math.max(0, length - 0.12))}:d=0.12[s${i}]`
    );
  });
  const n = input.segments.length;
  args.push("-loop", "1", "-t", String(END_CARD_SECONDS), "-i", "logo.png");
  parts.push(
    `color=c=0x0A0A0A:s=${AD_WIDTH}x${AD_HEIGHT}:r=30:d=${END_CARD_SECONDS}[card]`,
    `[${n}:v]fps=30,format=rgba[logo]`,
    `[card][logo]overlay=(W-w)/2:620:shortest=1,setsar=1,format=yuv420p[v${n}]`,
    `anullsrc=r=48000:cl=stereo:d=${END_CARD_SECONDS}[s${n}]`,
    Array.from({ length: n + 1 }, (_, i) => `[v${i}][s${i}]`).join("") + `concat=n=${n + 1}:v=1:a=1[vc][ac]`,
    `[vc]ass=ad.ass:fontsdir=fonts[v]`,
    `[ac]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[a]`
  );
  const filter = parts.join(";");
  args.push(
    "-filter_complex", filter, "-map", "[v]", "-map", "[a]",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", "30",
    "-c:a", "aac", "-b:a", "160k", "-t", String(total), "-movflags", "+faststart", "out.mp4"
  );
  return { ass, filter, args, durationSeconds: total };
}
