// The glyphs a page's icon may be (shared/glyphs.ts has their names), drawn for Pages: small line pictures on a
// 24 grid, in one line 1.5 wide with round ends, in the color of where they stand. What a thing is is drawn in full;
// what is inside it or behind it is lighter, by opacity, so a glyph reads the same in light and in dark. They are
// shown from 16px to 44px, so each is a few lines and nothing is finer than the grid.
import { File01Icon } from "@hugeicons/core-free-icons";
import { Icon } from "alto-ui/kit";
import type { ReactNode } from "react";
import type { GlyphName } from "../shared/glyphs";

/** What a page's icon starts with when it is a glyph: "glyph:rocket". */
export const GLYPH = "glyph:";

/** How much of the line's color a drawing's lighter parts have. */
const SOFT = 0.45;

/**
 * A dot: a ring as wide as its line, so it is filled without a fill. `accent`: it is the part of its glyph that takes
 * the accent under the pointer, in a glyph with no lighter part to take it (the picker's and the page's styles turn
 * every lighter part, and what is marked data-accent, blue there).
 */
const dot = (cx: number, cy: number, soft?: boolean, accent?: boolean) => <circle cx={cx} cy={cy} r=".75" opacity={soft ? SOFT : undefined} data-accent={accent ? "" : undefined} />;

/** Every glyph's lines. A name in shared/glyphs.ts with none here is a type error. */
const DRAWN: Record<GlyphName, ReactNode> = {
  document: (
    <>
      <path d="M13.5 3.5h-6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-10z" />
      <path d="M13.5 3.5V7A1.5 1.5 0 0 0 15 8.5h3.5" />
      <path opacity={SOFT} d="M9 13h6M9 16.5h3.5" />
    </>
  ),
  notes: (
    <>
      <rect x="6" y="3.5" width="13.5" height="17" rx="2" />
      <path d="M4 8h4M4 12h4M4 16h4" />
      <path opacity={SOFT} d="M11.5 8.5h4.5M11.5 12h3" />
    </>
  ),
  list: (
    <>
      {dot(5, 6.5, false, true)}
      {dot(5, 12, false, true)}
      {dot(5, 17.5, false, true)}
      <path d="M9.5 6.5h10.5M9.5 12h10.5M9.5 17.5h10.5" />
    </>
  ),
  checklist: (
    <>
      <path data-accent="" d="M3.5 7l2 2 3.5-4M3.5 16l2 2 3.5-4" />
      <path d="M13 7.5h7.5M13 16.5h7.5" />
    </>
  ),
  table: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <path d="M3.5 10h17" />
      <path opacity={SOFT} d="M3.5 14.5h17M9.5 10v9" />
    </>
  ),
  calendar: (
    <>
      <rect x="4" y="5" width="16" height="15.5" rx="2" />
      <path d="M8.5 3.5v3M15.5 3.5v3" />
      <path opacity={SOFT} d="M4 10.5h16" />
      {dot(15.5, 15.5)}
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path data-accent="" d="M12 7.5V12l3 2" />
    </>
  ),
  chart: (
    <>
      <path opacity={SOFT} d="M4 4.5V18a2 2 0 0 0 2 2h14" />
      <path d="M8.5 16.5V11M12.5 16.5v-10M16.5 16.5V9" />
    </>
  ),
  trend: (
    <>
      <path d="M3.5 15L9 9.5l4 4L20.5 6" />
      <path d="M15.5 6h5v5" />
      <path opacity={SOFT} d="M3.5 19.5h17" />
    </>
  ),
  code: (
    <>
      <path d="M8.5 7l-5 5 5 5M15.5 7l5 5-5 5" />
      <path opacity={SOFT} d="M13.75 5l-3.5 14" />
    </>
  ),
  terminal: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M7.5 9.5L10 12l-2.5 2.5" />
      <path opacity={SOFT} d="M13 14.5h3.5" />
    </>
  ),
  window: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M3.5 9h17M6.5 6.75h.01M9 6.75h.01" />
      <path opacity={SOFT} d="M7 13h7M7 16h4" />
    </>
  ),
  phone: (
    <>
      <rect x="7" y="3" width="10" height="18" rx="2.5" />
      <path opacity={SOFT} d="M10.5 18h3" />
    </>
  ),
  layers: (
    <>
      <path d="M12 3.5L20.5 8 12 12.5 3.5 8z" />
      <path opacity={SOFT} d="M3.5 12l8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5" />
    </>
  ),
  cloud: <path d="M7 18.5a4 4 0 0 1 .02-8 5 5 0 0 1 9.95 1.04A3.5 3.5 0 0 1 17.5 18.5z" />,
  database: (
    <>
      <ellipse cx="12" cy="6.5" rx="7.5" ry="3" />
      <path d="M4.5 6.5v11c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3v-11" />
      <path opacity={SOFT} d="M4.5 12c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3" />
    </>
  ),
  book: (
    <>
      <path d="M12 7C10.4 5.7 8.2 5 5.5 5h-1a1 1 0 0 0-1 1v10.5a1 1 0 0 0 1 1h1c2.7 0 4.9.7 6.5 2 1.6-1.3 3.8-2 6.5-2h1a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-1c-2.7 0-4.9.7-6.5 2z" />
      <path opacity={SOFT} d="M12 7v12.5" />
    </>
  ),
  bookmark: (
    <>
      <path d="M7.5 4h9A1.5 1.5 0 0 1 18 5.5V20l-6-4.25L6 20V5.5A1.5 1.5 0 0 1 7.5 4z" />
      <path opacity={SOFT} d="M9.5 8.5h5" />
    </>
  ),
  folder: (
    <>
      <path d="M3.5 7a2 2 0 0 1 2-2h3.7a2 2 0 0 1 1.4.6l1.3 1.3a2 2 0 0 0 1.4.6h5.2a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
      <path opacity={SOFT} d="M3.5 11h17" />
    </>
  ),
  inbox: (
    <>
      <path d="M3.5 13l2.7-7a2 2 0 0 1 1.9-1.3h7.8A2 2 0 0 1 17.8 6l2.7 7v4.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
      <path d="M3.5 13h4.75l1.25 2.5h5l1.25-2.5h4.75" />
      <path opacity={SOFT} d="M8.75 8.75h6.5" />
    </>
  ),
  mail: (
    <>
      <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
      <path data-accent="" d="M4 7.5l6.9 5a1.9 1.9 0 0 0 2.2 0l6.9-5" />
    </>
  ),
  chat: (
    <>
      <path d="M5.5 4.5h13a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7L7 20v-3.5H5.5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z" />
      <path opacity={SOFT} d="M7.5 9h9M7.5 12.5h5.5" />
    </>
  ),
  person: (
    <>
      <circle data-accent="" cx="12" cy="8" r="3.75" />
      <path d="M4.75 20c.5-3.6 3.5-6 7.25-6s6.75 2.4 7.25 6" />
    </>
  ),
  people: (
    <>
      <circle cx="9" cy="8.5" r="3.25" />
      <path d="M3 19.5c.4-3.1 2.9-5.25 6-5.25s5.6 2.15 6 5.25" />
      <path opacity={SOFT} d="M15.5 5.4a3.25 3.25 0 0 1 0 6.2M17.5 14.6c1.9.7 3.2 2.5 3.5 4.9" />
    </>
  ),
  idea: (
    <>
      <path d="M9.25 16.5v-.3c0-.9-.5-1.6-1.3-2.27a6 6 0 1 1 8.1 0c-.8.67-1.3 1.37-1.3 2.27v.3z" />
      <path d="M9.75 19.5h4.5" />
      <path opacity={SOFT} d="M12 16.5V12" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" opacity={SOFT} />
      {dot(12, 12)}
    </>
  ),
  flag: (
    <>
      <path d="M5.5 20.5V4" />
      <path data-accent="" d="M5.5 4.75c2-1 4-1 6.5 0s4.5 1 6.5 0v8.5c-2 1-4 1-6.5 0s-4.5-1-6.5 0" />
    </>
  ),
  star: <path d="M12 3.5l2.41 5.68 6.15.54-4.66 4.05 1.39 6.01L12 16.6l-5.29 3.18 1.39-6.01-4.66-4.05 6.15-.54z" />,
  heart: <path d="M12 20.25c-.3 0-.6-.1-.85-.3C8.6 18 3.5 13.9 3.5 9.4a4.65 4.65 0 0 1 8.5-2.6 4.65 4.65 0 0 1 8.5 2.6c0 4.5-5.1 8.6-7.65 10.55-.25.2-.55.3-.85.3z" />,
  sparkles: (
    <>
      <path d="M10 5.5c.6 3.9 2.6 6.4 7 7.5-4.4 1.1-6.4 3.6-7 7.5-.6-3.9-2.6-6.4-7-7.5 4.4-1.1 6.4-3.6 7-7.5z" />
      <path opacity={SOFT} d="M18.5 3.5v5M16 6h5" />
    </>
  ),
  rocket: (
    <>
      <path d="M12 3c2.9 2.4 4.5 5.6 4.5 9.2V17h-9v-4.8C7.5 8.6 9.1 5.4 12 3z" />
      <path d="M7.5 12.5l-3 3V19l3-2M16.5 12.5l3 3V19l-3-2" />
      <circle cx="12" cy="10.5" r="1.75" opacity={SOFT} />
      <path opacity={SOFT} d="M12 19.5v2" />
    </>
  ),
  compass: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path data-accent="" d="M15.75 8.25l-2.1 5.4-5.4 2.1 2.1-5.4z" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21s-6.5-5.2-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.8 12 21 12 21z" />
      <circle cx="12" cy="10.5" r="2.25" opacity={SOFT} />
    </>
  ),
  home: (
    <>
      <path d="M4 10.5L12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z" />
      <path opacity={SOFT} d="M9.75 20.5V15h4.5v5.5" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <ellipse cx="12" cy="12" rx="3.75" ry="8.5" opacity={SOFT} />
      <path opacity={SOFT} d="M3.5 12h17" />
    </>
  ),
  image: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M3.5 16l5.25-5.25 8.75 8.75" />
      <circle cx="15.5" cy="9.5" r="1.5" opacity={SOFT} />
    </>
  ),
  camera: (
    <>
      <path d="M3.5 9a2 2 0 0 1 2-2H8l1.5-2.5h5L16 7h2.5a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
      <circle data-accent="" cx="12" cy="13" r="3.5" />
    </>
  ),
  music: (
    <>
      <path d="M9 17.5V6l10-2v11.5" />
      <circle cx="6.75" cy="17.5" r="2.25" />
      <circle cx="16.75" cy="15.5" r="2.25" />
      <path opacity={SOFT} d="M9 10l10-2" />
    </>
  ),
  palette: (
    <>
      <path d="M12 3.5a8.5 8.5 0 0 0 0 17c1 0 1.8-.7 1.8-1.7 0-.9-.9-1.4-.9-2.4 0-1 .8-1.9 2-1.9h1.6c2.2 0 4-1.8 4-4 0-4-3.8-7-8.5-7z" />
      {dot(8, 11.5, true)}
      {dot(10.5, 7.5, true)}
      {dot(15, 7.5, true)}
    </>
  ),
  pen: (
    <>
      <path d="M4.5 19.5l.9-4.2L16.1 4.6a1.5 1.5 0 0 1 2.1 0l1.2 1.2a1.5 1.5 0 0 1 0 2.1L8.7 18.6z" />
      <path opacity={SOFT} d="M14 6.7l3.3 3.3" />
    </>
  ),
  link: (
    <>
      <path d="M10 14a3.5 3.5 0 0 0 4.95 0l3.5-3.5a3.5 3.5 0 0 0-4.95-4.95L12 7.05" />
      <path data-accent="" d="M14 10a3.5 3.5 0 0 0-4.95 0l-3.5 3.5a3.5 3.5 0 0 0 4.95 4.95l1.5-1.5" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
      <path opacity={SOFT} d="M12 14.5v2" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="16" r="4" />
      <path d="M10.83 13.17L20 4M17 7l2.5 2.5" />
      <path opacity={SOFT} d="M14.25 9.75l2 2" />
    </>
  ),
  gift: (
    <>
      <rect x="3.5" y="7.5" width="17" height="4" rx="1" />
      <path d="M5 11.5v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
      <path d="M12 7.5c-.8-2.5-2-4-3.5-4a2 2 0 0 0 0 4zM12 7.5c.8-2.5 2-4 3.5-4a2 2 0 0 1 0 4z" />
      <path opacity={SOFT} d="M12 7.5v13" />
    </>
  ),
  cart: (
    <>
      <path d="M3 4.5h1.6a1 1 0 0 1 1 .8L7.7 15h9.9l1.9-7.5H6.1" />
      <circle cx="8.75" cy="18.75" r="1.25" />
      <circle cx="16.25" cy="18.75" r="1.25" />
      <path opacity={SOFT} d="M6.9 11.25h11.6" />
    </>
  ),
  wallet: (
    <>
      <path d="M18.5 7.5V6A1.5 1.5 0 0 0 17 4.5H5.75a2.25 2.25 0 0 0 0 4.5H18.5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V6.75" />
      {dot(16.5, 14.5, false, true)}
    </>
  ),
  wrench: <path transform="translate(-.3 .3) rotate(45 12 12)" d="M10.5 2.26V6.5h3V2.26a4.5 4.5 0 0 1 .25 8.39v9.85a1.75 1.75 0 0 1-3.5 0v-9.85a4.5 4.5 0 0 1 .25-8.39z" />,
  flask: (
    <>
      <path d="M9 3.5h6M10 3.5v5.6l-5 8.5a1.9 1.9 0 0 0 1.65 2.9h10.7a1.9 1.9 0 0 0 1.65-2.9l-5-8.5V3.5" />
      <path opacity={SOFT} d="M7.5 15h9" />
    </>
  ),
};

/** The glyph a page's icon names, if it is one that is drawn here: an icon is one emoji, or "glyph:" and a name. */
export function glyphOf(icon: string): GlyphName | undefined {
  const name = icon.startsWith(GLYPH) ? icon.slice(GLYPH.length) : undefined;
  return name !== undefined && Object.hasOwn(DRAWN, name) ? (name as GlyphName) : undefined;
}

/** The glyph of this name, `size` wide and high, in the color of the words around it. Nothing for a name with no drawing. */
export function Glyph({ name, size = 20 }: { name: string; size?: number }) {
  if (!Object.hasOwn(DRAWN, name)) return null;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {DRAWN[name as GlyphName]}
    </svg>
  );
}

/** Whether a page's icon is one this page draws: an emoji, or a glyph it has. A glyph it doesn't know is no icon. */
export const drawn = (icon: string) => !!icon && (!icon.startsWith(GLYPH) || !!glyphOf(icon));
/** A page's icon as it is drawn: its emoji as itself, its glyph at `size`. */
export const PageIcon = ({ icon, size }: { icon: string; size: number }) => (icon.startsWith(GLYPH) ? <Glyph name={glyphOf(icon) ?? ""} size={size} /> : icon);
/** A page's icon in a list of pages: its emoji or its glyph, or the plain page's. */
export const PageMark = ({ icon }: { icon: string }) => (
  <span className="page-row-icon" aria-hidden>
    {drawn(icon) ? <PageIcon icon={icon} size={16} /> : <Icon name={File01Icon} />}
  </span>
);
