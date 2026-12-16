// The icons Create app draws: each is a small SVG file, saved in the app as its icon (DEV_ICON), so it is the app's
// own to edit. The letter has none: an app without an icon file shows its first letter.
import { APP_GLYPHS } from "./app-glyphs";

/** The tile colours, the monogram's (AppIcon: oklch(0.62 0.11 hue)) as hex, since the file is read outside the page. */
export const ICON_COLORS = [
  { name: "Blue", value: "#5788c7" },
  { name: "Violet", value: "#807cc6" },
  { name: "Purple", value: "#a36faf" },
  { name: "Red", value: "#c06a64" },
  { name: "Orange", value: "#bb7146" },
  { name: "Green", value: "#59985b" },
  { name: "Teal", value: "#359b75" },
  { name: "Cyan", value: "#1195b4" },
] as const;

export const EMOJI = [
  "😀", "😎", "🤖", "👻", "🐱", "🐶", "🦊", "🐼", "🦄", "🐝", "🌱", "🌸", "🌈", "⭐️", "🔥", "⚡️",
  "🌙", "☀️", "🌍", "🍎", "🍕", "☕️", "🎂", "🎮", "🎲", "🎨", "🎵", "🎬", "📷", "📚", "✏️", "📝",
  "📅", "📌", "📦", "💡", "🔑", "🔒", "🧭", "🗺️", "🚀", "✈️", "🚲", "🏠", "💰", "🛒", "💬", "✉️",
  "❤️", "✅", "⏰", "🏆", "🧩", "🧪", "🔭", "💎", "🎁", "🏃", "🧘", "🎯", "📈", "🛠️", "🧠", "👋",
] as const;

/** The image's side in the file. Icons are drawn at 96px and under, twice that on a dense screen. */
export const IMAGE_SIZE = 256;

const tile = (color: string, inner: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">\n  <rect width="96" height="96" fill="${color}" />\n  ${inner}\n</svg>\n`;

export function glyphIcon(glyph: string, color: string): string {
  const paths = APP_GLYPHS[glyph].map((d) => `<path d="${d}" />`).join("");
  return tile(color, `<g transform="translate(24 24) scale(2)" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${paths}</g>`);
}

export function emojiIcon(emoji: string, color: string): string {
  const text = emoji.replace(/[<>&]/g, "");
  return tile(color, `<text x="48" y="50" font-size="50" text-anchor="middle" dominant-baseline="central">${text}</text>`);
}

/** `image` is a data: URL of a square picture. */
export function imageIcon(image: string): string {
  const n = IMAGE_SIZE;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}">\n  <image width="${n}" height="${n}" href="${image}" />\n</svg>\n`;
}

export { APP_GLYPHS };
