/**
 * Generate static favicon + PWA icon PNGs from the ReelWalia mark.
 * Run: npx tsx scripts/generate-brand-icons.ts
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { BRAND_GOLD, BRAND_INK, BRAND_MARK_PATH, BRAND_MARK_SMALL_PATH } from "../lib/brand-mark-paths";

const ROOT = path.join(process.cwd(), "app");
const PUBLIC = path.join(process.cwd(), "public");

/** Dark ibex on gold. Only the browser-tab icon gets its own rounded corners. */
function png(size: number, rounded = false): Promise<Buffer> {
  const small = size < 64;
  const scale = small ? 0.84 : 0.7;
  const at = (480 * (1 - scale)) / 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 480" width="${size}" height="${size}">
  <rect width="480" height="480" rx="${rounded ? 96 : 0}" fill="${BRAND_GOLD}"/>
  <path transform="translate(${at} ${at}) scale(${scale})" d="${small ? BRAND_MARK_SMALL_PATH : BRAND_MARK_PATH}" fill="${BRAND_INK}"/>
</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function main() {
  await mkdir(PUBLIC, { recursive: true });

  // Browsers and Stripe accept a PNG named .ico.
  const faviconPng = await png(48, true);
  const icon192 = await png(192);
  const icon512 = await png(512);
  const apple180 = await png(180);

  await writeFile(path.join(ROOT, "favicon.ico"), faviconPng);
  await writeFile(path.join(PUBLIC, "icon-192.png"), icon192);
  await writeFile(path.join(PUBLIC, "icon-512.png"), icon512);
  await writeFile(path.join(PUBLIC, "apple-touch-icon.png"), apple180);

  console.log("Wrote app/favicon.ico");
  console.log("Wrote public/icon-192.png, icon-512.png, apple-touch-icon.png");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
