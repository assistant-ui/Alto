// The shell's look: its theme, Light, Dark, or System (the default), Home's background and whether it moves,
// whether the sidebar is flat or floats, whether the top bar hides, and what is of glass, all kept per browser and picked in Customize. The page's startup script applies the kept theme before the first paint as
// <html data-theme="light|dark">, which the shell's styles key their dark set and dark: on; this keeps it current when a choice changes
// (here or in another tab) and, on System, when the system's does. The
// shell's frames follow the theme. Shell only: importing it sets the page's theme, so nothing @alto-os/shell
// ships may import it.
import { BACKGROUND_KEY, THEME_KEY } from "../../startup";
import type { IconName } from "../components/icon";
import type { ColorScheme } from "../../../../packages/shell/src/color-scheme";

export type Theme = ColorScheme | "system";

/** The themes, as the account menu and Customize offer them. System follows the device. */
export const THEMES: { value: Theme; label: string; icon: IconName }[] = [
  { value: "light", label: "Light", icon: "sun-03" },
  { value: "dark", label: "Dark", icon: "moon-02" },
  { value: "system", label: "System", icon: "computer" },
];

/**
 * Home's backgrounds: the kit's wallpapers by their names (alto-ui/kit/bg-colors), colour that flows slowly, and none.
 * In the order Customize has them, three in sight at first: the default, a blue one and none; then the others, the muted
 * ones last. Home's wallpaper draws the one picked.
 */
export const BACKGROUNDS = [
  { value: "graphite", label: "Graphite" },
  { value: "sky", label: "Sky" },
  { value: "none", label: "None" },
  { value: "dawn", label: "Dawn" },
  { value: "meadow", label: "Meadow" },
  { value: "dusk", label: "Dusk" },
  { value: "lagoon", label: "Lagoon" },
  { value: "ember", label: "Ember" },
  { value: "mist", label: "Mist" },
  { value: "slate", label: "Slate" },
  { value: "sage", label: "Sage" },
  { value: "sand", label: "Sand" },
  { value: "mauve", label: "Mauve" },
] as const;

export type Background = (typeof BACKGROUNDS)[number]["value"];
/** The one Home has until another is picked. */
const DEFAULT_BACKGROUND: Background = "graphite";

/** Where the shell keeps that Home's background holds still; none is that it moves. */
const MOTION_KEY = "alto:background-motion";
/** What can be of glass, which what is behind it shows through, or solid. All of it is glass until the person says. */
export const GLASS = [
  { value: "header", label: "Top bar" },
  { value: "sidebar", label: "Sidebar" },
  { value: "chat", label: "Chat" },
  { value: "panels", label: "Panels" },
  { value: "ask", label: "Ask Alto" },
] as const;
export type GlassPart = (typeof GLASS)[number]["value"];
/** Where it keeps that one is solid ("off"); none is that it is glass. */
const glassKey = (part: GlassPart) => `alto:${part}-glass`;
/** Where it keeps that the open sidebar floats; none is that it is flat. */
const FLOATS_KEY = "alto:sidebar-floats";
/** Where it keeps that the panels beside a page are flat; none is that they float. */
const PANELS_KEY = "alto:panels-flat";
/** Where it keeps that the top bar hides; none is that it is always there. */
const BAR_KEY = "alto:top-bar-hides";

const allGlass = () => Object.fromEntries(GLASS.map((g) => [g.value, true])) as Record<GlassPart, boolean>;

const DARK = "(prefers-color-scheme: dark)";
const listeners = new Set<() => void>();

function kept(): { theme: Theme; background: Background; motion: boolean; glass: Record<GlassPart, boolean>; floats: boolean; panelsFloat: boolean; barHides: boolean } {
  let theme: Theme = "system";
  let background: Background = DEFAULT_BACKGROUND;
  let motion = true;
  const glass = allGlass();
  let floats = false;
  let panelsFloat = true;
  let barHides = false;
  try {
    motion = localStorage.getItem(MOTION_KEY) !== "off";
    for (const { value } of GLASS) glass[value] = localStorage.getItem(glassKey(value)) !== "off";
    floats = localStorage.getItem(FLOATS_KEY) === "on";
    panelsFloat = localStorage.getItem(PANELS_KEY) !== "on";
    barHides = localStorage.getItem(BAR_KEY) === "on";
    const value = localStorage.getItem(THEME_KEY);
    if (value === "light" || value === "dark") theme = value;
    const picked = localStorage.getItem(BACKGROUND_KEY);
    background = BACKGROUNDS.find((b) => b.value === picked)?.value ?? background;
  } catch {
    // Storage blocked: System, and the default background, moving, and everything else as it starts.
  }
  return { theme, background, motion, glass, floats, panelsFloat, barHides };
}

let current = typeof document === "undefined" ? { theme: "system" as Theme, background: DEFAULT_BACKGROUND, motion: true, glass: allGlass(), floats: false, panelsFloat: true, barHides: false } : kept();

export function theme(): Theme {
  return current.theme;
}

export function background(): Background {
  return current.background;
}

/** Whether Home's background moves. */
export function backgroundMotion(): boolean {
  return current.motion;
}

/** What is of glass now. The same object until a choice changes. */
export function glassParts(): Record<GlassPart, boolean> {
  return current.glass;
}

/** Whether the open sidebar is a card, as the panels across from it are; else it is flat, along the window's side. */
export function sidebarFloats(): boolean {
  return current.floats;
}

/** Whether the panels beside a page, a start page's, Explore's and More, are cards; else they are flat, along the window's end. */
export function panelsFloat(): boolean {
  return current.panelsFloat;
}

/** Whether the top bar is out of sight until the pointer is at the window's top, where it can be. */
export function topBarHides(): boolean {
  return current.barHides;
}

/** The scheme the shell shows now: the choice, or on System the system's. */
export function shellScheme(): ColorScheme {
  if (current.theme !== "system") return current.theme;
  return typeof matchMedia === "function" && matchMedia(DARK).matches ? "dark" : "light";
}

/** The scheme the page last showed. */
let shown: ColorScheme | undefined;

/**
 * Safari on an iPhone or iPad colors its own bars, and the strip under the clock, by what it finds fixed at the page's
 * edges, and looks once: the shell is fixed there, so after a change of scheme the bars kept the old color until the page
 * was loaded again, whatever theme-color said. A strip of the new ground at each edge, for a moment, has it look
 * again. Tried in the iPhone simulator (iOS 27.3, Dec 29, 2026): a strip 1px high, or a clear one, doesn't.
 */
function tintBars(ground: string): void {
  if (typeof CSS === "undefined" || !CSS.supports("-webkit-touch-callout", "none")) return;
  for (const edge of ["top", "bottom"]) {
    const strip = document.createElement("div");
    strip.style.cssText = `position:fixed;left:0;right:0;${edge}:0;height:14px;z-index:2147483647;pointer-events:none;background:${ground}`;
    document.body.append(strip);
    setTimeout(() => strip.remove(), 400);
  }
}

function apply() {
  const scheme = shellScheme();
  const ground = scheme === "dark" ? "#0a0a0a" : "#ffffff";
  document.documentElement.dataset.theme = scheme;
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) meta.content = ground;
  if (shown && shown !== scheme) tintBars(ground);
  shown = scheme;
  for (const listener of listeners) listener();
}

/** Keeps a choice under `key`, or drops the key for the default. */
function keep(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Not kept, but still shown for this page.
  }
}

/**
 * Shows a change of look: the page fades from the one to the other (::view-transition), where the browser
 * can and motion isn't reduced; else at once. The fade starts once the page has drawn the change.
 */
function shift(change: () => void): void {
  if (typeof document.startViewTransition !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches) return change();
  document.startViewTransition(async () => {
    change();
    await new Promise((drawn) => setTimeout(drawn));
  });
}

export function setTheme(next: Theme): void {
  keep(THEME_KEY, next === "system" ? null : next);
  shift(() => {
    current = { ...current, theme: next };
    apply();
  });
}

/** The other of light and dark from what shows. Back on what the system has, it is System again, and follows it. */
export function toggleTheme(): void {
  const next = shellScheme() === "dark" ? "light" : "dark";
  const system = typeof matchMedia === "function" && matchMedia(DARK).matches ? "dark" : "light";
  setTheme(next === system ? "system" : next);
}

export function setBackground(next: Background): void {
  keep(BACKGROUND_KEY, next === DEFAULT_BACKGROUND ? null : next);
  shift(() => {
    current = { ...current, background: next };
    apply();
  });
}

export function setBackgroundMotion(next: boolean): void {
  keep(MOTION_KEY, next ? null : "off");
  current = { ...current, motion: next };
  apply();
}

export function setGlass(part: GlassPart, next: boolean): void {
  keep(glassKey(part), next ? null : "off");
  current = { ...current, glass: { ...current.glass, [part]: next } };
  apply();
}

export function setSidebarFloats(next: boolean): void {
  keep(FLOATS_KEY, next ? "on" : null);
  current = { ...current, floats: next };
  apply();
}

export function setPanelsFloat(next: boolean): void {
  keep(PANELS_KEY, next ? null : "on");
  current = { ...current, panelsFloat: next };
  apply();
}

export function setTopBarHides(next: boolean): void {
  keep(BAR_KEY, next ? "on" : null);
  shift(() => {
    current = { ...current, barHides: next };
    apply();
  });
}

/** Calls `listener` whenever a choice or the shown scheme may have changed. Returns a stop function. */
export function onThemeChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

if (typeof document !== "undefined") {
  apply();
  if (typeof matchMedia === "function") matchMedia(DARK).addEventListener("change", () => current.theme === "system" && apply());
  addEventListener("storage", (e: StorageEvent) => {
    if (e.key !== null && ![THEME_KEY, BACKGROUND_KEY, MOTION_KEY, FLOATS_KEY, PANELS_KEY, BAR_KEY, ...GLASS.map((g) => glassKey(g.value))].includes(e.key)) return;
    current = kept();
    apply();
  });
}
