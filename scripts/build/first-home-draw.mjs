// Draws Home for a first visit (workers/dashboard/src/first-home.tsx, built by scripts/build/first-home.ts) and prints it.
// A process of its own: the shell reads the window as it loads, so what stands in for the browser is set before, for one
// look at a time. Usage: node first-home-draw.mjs <bundle> <width> <light|dark>
import { pathToFileURL } from "node:url";

const [, , bundle, width, scheme] = process.argv;
const nothing = () => {};
const listens = { addEventListener: nothing, removeEventListener: nothing, dispatchEvent: () => true };
const storage = () => ({ length: 0, key: () => null, getItem: () => null, setItem: nothing, removeItem: nothing, clear: nothing });
const element = () => ({ ...listens, style: { setProperty: nothing, removeProperty: nothing }, dataset: {}, classList: { add: nothing, remove: nothing, toggle: nothing, contains: () => false }, relList: { supports: () => true }, append: nothing, remove: nothing, setAttribute: nothing, getAttribute: () => null, hasAttribute: () => false, querySelector: () => null, querySelectorAll: () => [] });
class Watches {
  observe() {}
  unobserve() {}
  disconnect() {}
}
class Channel extends EventTarget {
  postMessage() {}
  close() {}
}
const queries = (query) => {
  const [, side, px] = /\((min|max)-width:\s*([\d.]+)px\)/.exec(query) ?? [];
  const matches = side ? (side === "max" ? innerWidth <= +px : innerWidth >= +px) : query.includes(`prefers-color-scheme: ${scheme}`);
  return { ...listens, matches, media: query, addListener: nothing, removeListener: nothing };
};
const window = {
  ...listens,
  innerWidth: +width,
  innerHeight: 900,
  devicePixelRatio: 2,
  location: new URL("https://alto-os.com/"),
  history: { state: null, length: 1, pushState: nothing, replaceState: nothing },
  navigation: { ...listens, canGoBack: false, canGoForward: false },
  localStorage: storage(),
  sessionStorage: storage(),
  matchMedia: queries,
  getComputedStyle: () => ({ getPropertyValue: () => "" }),
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: nothing,
  scrollTo: nothing,
  ResizeObserver: Watches,
  MutationObserver: Watches,
  IntersectionObserver: Watches,
  BroadcastChannel: Channel,
  Element: class {},
  HTMLElement: class {},
  Node: class {},
  navigator: { ...listens, userAgent: "", platform: "", language: "en-US", languages: ["en-US"], maxTouchPoints: 0, onLine: true },
  document: { ...element(), documentElement: element(), body: element(), head: element(), createElement: element, createTextNode: element, getElementById: () => null, cookie: "", hidden: false, visibilityState: "visible", readyState: "loading", fonts: { add: nothing } },
  // Nobody is signed in, and nothing else is asked.
  fetch: async (url) => (String(url).endsWith("/api/auth/session") ? Response.json({ user: null }) : Response.json({}, { status: 404 })),
};
for (const [name, value] of Object.entries(window)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
Object.assign(globalThis, { window: globalThis, self: globalThis, top: globalThis, parent: globalThis });
document.documentElement.dataset.theme = scheme;

const { draw, script, welcome, welcomeScript } = await import(pathToFileURL(bundle).href);
process.stdout.write(JSON.stringify({ html: await draw(), script, welcome, welcomeScript }), () => process.exit());
