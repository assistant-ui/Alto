// The page a file is drawn as, under its app's icon: a sheet with its corner folded, and on it what such a file holds.
// It says the kind of file, never what is in this one. Browse draws its files with it, and so does Alto's shell (its
// sidebar and Library), so a file looks the same in both.

const bars = (color: string, list: [x: number, y: number, width: number, height: number][]) => list.map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(6, h / 2)}" fill="${color}"/>`).join("");
const INK = "#b9c0cd";
const PALE = "#dbe0e8";
const LINES = bars(INK, [[74, 100, 108, 12], [74, 126, 92, 12], [74, 152, 60, 12]]);

/** By the app's extension, else by the last part of its DID. Each keeps to the top and the left, as the icon covers the rest. */
const INSIDE = new Map([
  ["docs", bars("#1766C9", [[70, 56, 56, 16]]) + bars(INK, [[70, 90, 114, 11], [70, 112, 100, 11], [70, 134, 54, 11], [70, 156, 54, 11], [70, 178, 40, 11]])],
  ["slides", `<rect x="66" y="56" width="64" height="44" rx="9" fill="#FF6A4D"/>${bars("#fff", [[77, 70, 34, 7], [77, 83, 24, 6]])}<rect x="66" y="110" width="64" height="44" rx="9" fill="${PALE}"/><rect x="66" y="164" width="64" height="44" rx="9" fill="${PALE}"/>`],
  ["calendar", bars("#FF6A4D", [[70, 54, 52, 15]]) + Array.from({ length: 16 }, (_, i) => bars([1, 4, 8].includes(i) ? "#FF6A4D" : PALE, [[68 + (i % 4) * 31, 88 + Math.floor(i / 4) * 30, 24, 22]])).join("")],
  ["canvas", `<path d="M92 92v64M92 98h70" fill="none" stroke="#aeb6c4" stroke-width="8" stroke-linecap="round"/><circle cx="94" cy="84" r="26" fill="#86B0FF"/><rect x="138" y="92" width="52" height="32" rx="9" fill="#3D5CE0"/><rect x="68" y="140" width="54" height="42" rx="10" fill="#cfd5e0"/>`],
  ["md", `<path d="M80 54l-5 36M96 54l-5 36M69 65h32M67 79h32" fill="none" stroke="#4C88E6" stroke-width="7" stroke-linecap="round"/>${bars("#7c8698", [[110, 64, 26, 15]])}${bars(INK, [[70, 104, 112, 11], [90, 130, 42, 12], [90, 154, 36, 12], [90, 178, 30, 12]])}${bars("#4C88E6", [[70, 130, 12, 12], [70, 154, 12, 12], [70, 178, 12, 12]])}`],
  ["draw", `<path d="M70 150c4-66 42-92 46-58s-28 62-10 60 26-62 44-54 2 22 32 6" fill="none" stroke="#1766C9" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/>`],
  ["braindump", `<rect x="66" y="56" width="62" height="32" rx="16" fill="${PALE}"/><rect x="92" y="96" width="96" height="32" rx="16" fill="#F0589F"/><rect x="66" y="136" width="58" height="32" rx="16" fill="${PALE}"/>`],
]);

const drawn = new Map<string, string>();
/** The page's picture, as an address. `plain`: with nothing on it, where it is too small to make out. */
export function sheetPicture(app: { did: string; ext?: string }, plain: boolean): string {
  const inside = plain ? "" : (INSIDE.get(app.ext ?? "") ?? INSIDE.get(app.did.split(":").at(-1)!) ?? LINES);
  const had = drawn.get(inside);
  if (had) return had;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><defs><linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="#eceff4"/></linearGradient><linearGradient id="b" x1="0" y1="1" x2="1" y2="0"><stop stop-color="#e3e7ee"/><stop offset="1" stop-color="#cdd3de"/></linearGradient></defs><g transform="translate(-22 -6)"><path d="M72 20h74l62 62v128a26 26 0 0 1-26 26H72a26 26 0 0 1-26-26V46a26 26 0 0 1 26-26Z" fill="url(#a)" stroke="#0f172a" stroke-opacity=".18" stroke-width="4"/>${inside}<path d="M146 20l62 62h-40a22 22 0 0 1-22-22Z" fill="url(#b)"/></g></svg>`;
  const picture = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  drawn.set(inside, picture);
  return picture;
}
