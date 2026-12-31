/** The shell script that runs inside the render sandbox. Pure, so it can be tested and run locally. */

const FFMPEG_URL =
  "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-linux-x64.gz";
const FFMPEG_SHA256 = "17c1ae10b52ac499180679fe6ba77e17642390c4eedb0f1e3b0ac045da55128f";

export const RENDER_FONTS = ["Montserrat-Black.ttf", "Montserrat-Bold.ttf", "NotoSansEthiopic-Bold.ttf"];

export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function buildRenderScript(params: {
  sources: string[];
  referer: string;
  /** Public folder that holds the fonts and the end-card logo. */
  assetBase: string;
  ffmpegArgs: string[];
  uploadUrl: string;
  callbackUrl: string;
  callbackToken: string;
}): string {
  const q = shellQuote;
  const get = "curl -fsSL --retry 3 --max-time 120";
  return [
    "#!/bin/bash",
    "set -Eeuo pipefail",
    'cd "$(dirname "$0")"',
    'step="starting"',
    "report() {",
    `  curl -fsS --retry 5 --retry-all-errors --max-time 60 -X POST -H "Content-Type: application/json" -H ${q(`x-render-token: ${params.callbackToken}`)} -d "$1" ${q(params.callbackUrl)} >/dev/null`,
    "}",
    // Only the step name is reported, never a web address.
    `trap 'report "{\\"ok\\":false,\\"step\\":\\"$step\\"}" || true' ERR`,
    'step="getting the video tool"',
    `${get} -o ffmpeg.gz ${q(FFMPEG_URL)}`,
    `echo "${FFMPEG_SHA256}  ffmpeg.gz" | sha256sum -c - >/dev/null`,
    "gunzip -f ffmpeg.gz && chmod +x ffmpeg",
    'step="getting the logo and fonts"',
    "mkdir -p fonts",
    ...RENDER_FONTS.map((f) => `${get} -o fonts/${f} ${q(`${params.assetBase}/${f}`)}`),
    `${get} -o logo.png ${q(`${params.assetBase}/ad-logo.png`)}`,
    'step="getting the episode"',
    ...params.sources.map(
      (url, i) => `${get} -H ${q(`Referer: ${params.referer}`)} -o src${i}.mp4 ${q(url)}`
    ),
    'step="cutting the video"',
    `./ffmpeg ${params.ffmpegArgs.map(q).join(" ")} </dev/null`,
    'step="saving the video"',
    `curl -fsS --retry 3 --max-time 180 -X PUT -H "Content-Type: video/mp4" -T out.mp4 ${q(params.uploadUrl)} >/dev/null`,
    'step="reporting back"',
    'report "{\\"ok\\":true,\\"bytes\\":$(stat -c %s out.mp4)}"',
    "",
  ].join("\n");
}
