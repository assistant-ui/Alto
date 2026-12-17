// The icons Create app draws: each is a small SVG file, saved in the app as its icon (DEV_ICON), so it is the app's
// own to edit. The plain letter has none: an app without an icon file shows its first letter.
import { APP_GLYPHS } from "./app-glyphs";

/**
 * The tile colours: Tailwind's hues with slate, each as its 50 (the tile), 600 (the glyph on it) and 500 (the letter), as hex,
 * since the file is read outside the page.
 */
export const ICON_COLORS = [
  { name: "Red", bg: "#fef2f2", ink: "#e7000b", letter: "#fb2c36" },
  { name: "Orange", bg: "#fff7ed", ink: "#f54900", letter: "#ff6900" },
  { name: "Amber", bg: "#fffbeb", ink: "#e17100", letter: "#fe9a00" },
  { name: "Yellow", bg: "#fefce8", ink: "#d08700", letter: "#f0b100" },
  { name: "Lime", bg: "#f7fee7", ink: "#5ea500", letter: "#7ccf00" },
  { name: "Green", bg: "#f0fdf4", ink: "#00a63e", letter: "#00c950" },
  { name: "Emerald", bg: "#ecfdf5", ink: "#009966", letter: "#00bc7d" },
  { name: "Teal", bg: "#f0fdfa", ink: "#009689", letter: "#00bba7" },
  { name: "Cyan", bg: "#ecfeff", ink: "#0092b8", letter: "#00b8db" },
  { name: "Sky", bg: "#f0f9ff", ink: "#0084d1", letter: "#00a6f4" },
  { name: "Blue", bg: "#eff6ff", ink: "#155dfc", letter: "#2b7fff" },
  { name: "Indigo", bg: "#eef2ff", ink: "#4f39f6", letter: "#615fff" },
  { name: "Violet", bg: "#f5f3ff", ink: "#7f22fe", letter: "#8e51ff" },
  { name: "Purple", bg: "#faf5ff", ink: "#9810fa", letter: "#ad46ff" },
  { name: "Fuchsia", bg: "#fdf4ff", ink: "#c800de", letter: "#e12afb" },
  { name: "Pink", bg: "#fdf2f8", ink: "#e60076", letter: "#f6339a" },
  { name: "Rose", bg: "#fff1f2", ink: "#ec003f", letter: "#ff2056" },
  { name: "Slate", bg: "#f8fafc", ink: "#45556c", letter: "#62748e" },
] as const;
export type IconColor = (typeof ICON_COLORS)[number];

export const EMOJI = [
  "😀", "😎", "🤖", "👻", "🐱", "🐶", "🦊", "🐼", "🦄", "🐝", "🌱", "🌸", "🌈", "⭐️", "🔥", "⚡️",
  "🌙", "☀️", "🌍", "🍎", "🍕", "☕️", "🎂", "🎮", "🎲", "🎨", "🎵", "🎬", "📷", "📚", "✏️", "📝",
  "📅", "📌", "📦", "💡", "🔑", "🔒", "🧭", "🗺️", "🚀", "✈️", "🚲", "🏠", "💰", "🛒", "💬", "✉️",
  "❤️", "✅", "⏰", "🏆", "🧩", "🧪", "🔭", "💎", "🎁", "🏃", "🧘", "🎯", "📈", "🛠️", "🧠", "👋",
] as const;

/** The image's side in the file. Icons are drawn at 96px and under, twice that on a dense screen. */
export const IMAGE_SIZE = 256;

const tile = (color: IconColor, inner: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">\n  <rect width="96" height="96" fill="${color.bg}" />\n  ${inner}\n</svg>\n`;

const text = (color: IconColor, size: number, attrs: string, of: string) =>
  tile(color, `<text x="48" y="50" font-size="${size}" text-anchor="middle" dominant-baseline="central"${attrs}>${of.replace(/[<>&]/g, "")}</text>`);

export function glyphIcon(glyph: string, color: IconColor): string {
  const paths = APP_GLYPHS[glyph].map((d) => `<path d="${d}" />`).join("");
  return tile(color, `<g transform="translate(24 24) scale(2)" fill="none" stroke="${color.ink}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${paths}</g>`);
}

export const emojiIcon = (emoji: string, color: IconColor) => text(color, 50, "", emoji);

/** The letter an app without an icon shows (AppIcon), on a colour of the person's choosing. */
export const letterIcon = (name: string, color: IconColor) =>
  text(color, 42, ` font-family="system-ui, sans-serif" font-weight="700" fill="${color.letter}"`, [...name.trim()][0]?.toUpperCase() ?? "?");

/** `image` is a data: URL of a square picture. */
export function imageIcon(image: string): string {
  const n = IMAGE_SIZE;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}">\n  <image width="${n}" height="${n}" href="${image}" />\n</svg>\n`;
}

export { APP_GLYPHS };
