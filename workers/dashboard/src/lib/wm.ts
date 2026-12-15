/**
 * The window manager's core (wiki appos-navigation-model, "Decision"): which screens are open, in which window, and
 * what back and forward mean. nomOS and appOS each keep a copy of this file, the same in both (nomOS: apps/web/src/lib/wm.ts);
 * it imports nothing, and a change goes into both.
 *
 * - A screen is a URL: it names an app and a place in it. The host draws it and maps it to its own address bar.
 * - A window is a stack of screens with a place in it (`at`): back and forward walk it, an open drops what was forward.
 * - There are two windows: `main`, always there, and `side`, beside it while something is open in it.
 * - A narrow display shows them as one stack, the side window's screens over the main one's (`screens`), and every
 *   open goes on top. A wide one shows them side by side, and `target` says which window an open goes to.
 *
 * The host keeps each screen in a stack mounted, so going back finds it as it was (its scroll, its drafts); it puts
 * the state in its history entries, and writes the URL.
 */
export type Stack = { urls: string[]; at: number };
export type Win = "main" | "side";
export type Wm = { main: Stack; side: Stack | null };
/** Where a link opens: in the window it was clicked in, or in the side window. */
export type Where = "here" | "beside";

/** The most screens one window keeps. */
const MAX = 40;

export const start = (url: string): Wm => ({ main: { urls: [url], at: 0 }, side: null });

/** The window in front on a narrow display. */
export const top = (wm: Wm): Win => (wm.side ? "side" : "main");

/** The screen a window shows (null: no side window). */
export const current = (wm: Wm, win: Win): string | null => wm[win]?.urls[wm[win]!.at] ?? null;

export const can = (wm: Wm, win: Win) => {
  const s = wm[win];
  return { back: !!s && s.at > 0, forward: !!s && s.at < s.urls.length - 1 };
};

/**
 * The window an open goes to. Narrow: the one in front. Wide: the side window when asked for (`beside`), the window
 * the link is in when asked for (`here`), and by default the side window for a link in it or for a screen the host
 * opens beside (`prefersSide`), else the main one.
 */
export function target(wm: Wm, o: { wide: boolean; from: Win; where?: Where; prefersSide: boolean }): Win {
  if (!o.wide) return top(wm);
  if (o.where) return o.where === "beside" ? "side" : o.from;
  return o.from === "side" || o.prefersSide ? "side" : "main";
}

/**
 * Opens a screen in a window, on top of the one it shows; what was forward of it goes. Already showing: nothing.
 * The screen just under it: back to it (opening where you came from doesn't stack it twice).
 */
export function open(wm: Wm, win: Win, url: string): Wm {
  const s = wm[win];
  if (!s) return { ...wm, [win]: { urls: [url], at: 0 } };
  if (s.urls[s.at] === url) return wm;
  if (s.at > 0 && s.urls[s.at - 1] === url) return back(wm, win);
  let urls = [...s.urls.slice(0, s.at + 1), url];
  // Over the cap, the oldest goes; the first (the window's home) stays.
  if (urls.length > MAX) urls = [urls[0]!, ...urls.slice(2)];
  return { ...wm, [win]: { urls, at: urls.length - 1 } };
}

/** A screen changed its own URL (a filter, a tab, a page of the same view): the same entry, no step. */
export function replace(wm: Wm, win: Win, url: string, at?: number): Wm {
  const s = wm[win];
  if (!s) return wm;
  const i = at ?? s.at;
  if (i < 0 || i >= s.urls.length || s.urls[i] === url) return wm;
  return { ...wm, [win]: { ...s, urls: s.urls.map((u, j) => (j === i ? url : u)) } };
}

/** Back in a window. From the side window's first screen: it closes. */
export function back(wm: Wm, win: Win): Wm {
  const s = wm[win];
  if (!s) return wm;
  if (s.at > 0) return { ...wm, [win]: { ...s, at: s.at - 1 } };
  return win === "side" ? close(wm) : wm;
}

export function forward(wm: Wm, win: Win): Wm {
  const s = wm[win];
  return s && s.at < s.urls.length - 1 ? { ...wm, [win]: { ...s, at: s.at + 1 } } : wm;
}

/** Closes the side window. */
export const close = (wm: Wm): Wm => (wm.side ? { ...wm, side: null } : wm);

/** The screens that can be gone back to and the one showing, bottom to top: a narrow display's one stack. */
export function screens(wm: Wm): { win: Win; at: number; url: string }[] {
  const of = (win: Win) => (wm[win] ? wm[win]!.urls.slice(0, wm[win]!.at + 1).map((url, at) => ({ win, at, url })) : []);
  return [...of("main"), ...of("side")];
}

/** A state read back from storage (a history entry), or null if it isn't one. */
export function parse(value: unknown): Wm | null {
  const stack = (v: unknown): Stack | null => {
    const s = v as Stack | null;
    if (!s || typeof s !== "object" || !Array.isArray(s.urls) || !s.urls.length || s.urls.length > MAX) return null;
    if (!s.urls.every((u) => typeof u === "string") || !Number.isInteger(s.at) || s.at < 0 || s.at >= s.urls.length) return null;
    return { urls: [...s.urls], at: s.at };
  };
  const o = value as { main?: unknown; side?: unknown } | null;
  if (!o || typeof o !== "object") return null;
  const main = stack(o.main);
  if (!main) return null;
  return { main, side: o.side == null ? null : stack(o.side) };
}
