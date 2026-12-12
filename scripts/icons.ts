// Draws the appOS icon and renders the PWA icons into public/icons/:
//   node scripts/icons.ts
// The mark: four app tiles on a dark square, one in the accent blue.
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = join(import.meta.dirname, "../public/icons");
const BG = "#0a0a0a";
const TILE = "#ededed";
const ACCENT = "#3b8eff";

/** The mark on a 512 square. `scale` shrinks the tiles (maskable safe zone);
 * `round` gives the square rounded corners (otherwise it's full bleed). */
function svg({ scale = 1, round = true } = {}): string {
  const size = 112 * scale;
  const gap = 32 * scale;
  const start = 256 - size - gap / 2;
  const tile = (i: number) => {
    const x = start + (i % 2) * (size + gap);
    const y = start + Math.floor(i / 2) * (size + gap);
    const fill = i === 1 ? ACCENT : TILE;
    return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${28 * scale}" fill="${fill}"/>`;
  };
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">`,
    `<rect width="512" height="512"${round ? ' rx="112"' : ""} fill="${BG}"/>`,
    ...[0, 1, 2, 3].map(tile),
    `</svg>`,
  ].join("");
}

const files: { name: string; svg: string; size: number }[] = [
  { name: "icon-192.png", svg: svg(), size: 192 },
  { name: "icon-512.png", svg: svg(), size: 512 },
  // Maskable: full bleed, the mark inside the central 80% safe zone.
  { name: "maskable-512.png", svg: svg({ scale: 0.8, round: false }), size: 512 },
  // iOS rounds the corners itself and fills transparency with black.
  { name: "apple-touch-icon-180.png", svg: svg({ round: false }), size: 180 },
];

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "icon.svg"), svg() + "\n");
const browser = await chromium.launch();
const page = await browser.newPage();
for (const { name, svg: source, size } of files) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${source}`,
  );
  await page.screenshot({ path: join(OUT, name), omitBackground: true });
  console.log(name);
}
await browser.close();
