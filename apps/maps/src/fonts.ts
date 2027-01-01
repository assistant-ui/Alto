// The map's labels in Geist, the kit's type: the style's font-faces draw each letter Geist has from its file, and
// MapLibre takes the rest (Greek, Arabic, Devanagari...) from Protomaps' Noto glyphs, so the stacks keep Noto's names.
// Regular is the kit's own files, which the page has loaded already. Medium is a static wght 500 cut of each, made with
// fonttools' varLib.instancer, since a declared face draws at its default weight. Chinese, Japanese and Korean are drawn
// from the system's fonts (MapLibre's localIdeographFontFamily, on by default).
import type { FontFacesSpecification, MLFontFace } from "maplibre-gl";
import cyrillicExt from "alto-ui/fonts/geist-cyrillic-ext-wght-normal.woff2?no-inline";
import cyrillic from "alto-ui/fonts/geist-cyrillic-wght-normal.woff2?no-inline";
import latinExt from "alto-ui/fonts/geist-latin-ext-wght-normal.woff2?no-inline";
import latin from "alto-ui/fonts/geist-latin-wght-normal.woff2?no-inline";
import vietnamese from "alto-ui/fonts/geist-vietnamese-wght-normal.woff2?no-inline";
import cyrillicExt500 from "./fonts/geist-cyrillic-ext-500.woff2?no-inline";
import cyrillic500 from "./fonts/geist-cyrillic-500.woff2?no-inline";
import latinExt500 from "./fonts/geist-latin-ext-500.woff2?no-inline";
import latin500 from "./fonts/geist-latin-500.woff2?no-inline";
import vietnamese500 from "./fonts/geist-vietnamese-500.woff2?no-inline";

/** What each file has, from its cmap, less what a file before it has: a codepoint outside these isn't drawn from Geist. */
const COVERS = [
  "20-7E,A0-AC,AE-FF,102,131,152-153,2BC,2C6,2DA,2DC,300-301,303-304,308-309,323,2013-2014,2018-201A,201C-201E,2022,2026,2032-2033,2039-203A,2044,20AC,2122,2191,2193,2212",
  "100-101,103-113,116-12B,12E-130,132-137,139-13E,141-148,14A-14D,150-151,154-17E,18F,192,1A0-1A1,1AF-1B0,1CD-1CE,1E4-1E9,218-21B,237,259,2B9,2C7-2C8,2DD,1E20-1E21,1E80-1E85,1E9E,1EF2-1EF9,2020,20AA,20B1,20B4,20B9,20BD,A78B-A78C",
  "1EA0-1EF1",
  "400-45F,490-491,4B0-4B1,2116",
  "462-463,46A-46B,472-475,492-493,496-497,49A-49B,4A2-4A3,4AE-4AF,4B2-4B3,4B6-4B7,4BA-4BB,4C0,4CF,4D8-4D9,4E2-4E3,4E8-4E9,4EE-4EF",
];

const faces = (urls: string[]): MLFontFace[] => urls.map((url, i) => ({ url, "unicode-range": COVERS[i].split(",").map((range) => `U+${range}`) }));
const regular = faces([latin, latinExt, vietnamese, cyrillic, cyrillicExt]);

/** Geist has no italic: water is named in Regular, set apart by its color. */
export const FONT_FACES: FontFacesSpecification = {
  "Noto Sans Regular": regular,
  "Noto Sans Italic": regular,
  "Noto Sans Medium": faces([latin500, latinExt500, vietnamese500, cyrillic500, cyrillicExt500]),
};
