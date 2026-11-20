// Light or dark, as the shell says (appOS, or a site embedding the app).
//
//   import { theme } from "appos-client";
//   theme.get();                       // "light" | "dark"
//   const off = theme.onChange((s) => …);
//
// Applied for you by default: the "dark" class on <html> and its CSS
// color-scheme, so Tailwind/shadcn class-based dark mode and `light-dark()`
// just work. Inside appOS the sandbox does it before the app's first paint
// (sandbox/src/inject.ts), from data-appos-color-scheme on <html>. To style
// it yourself, opt out with <html data-appos-theme="manual"> (before the
// first paint) or theme.autoApply(false), and use get()/onChange().
//
// Outside a shell (a plain dev server) it follows the system.

export type ColorScheme = "light" | "dark";

const EVENT = "appos:color-scheme";
const DARK_QUERY = "(prefers-color-scheme: dark)";
const hasDom =
  typeof document !== "undefined" &&
  !!document.documentElement &&
  typeof window !== "undefined" &&
  typeof window.addEventListener === "function";

function isScheme(v: unknown): v is ColorScheme {
  return v === "light" || v === "dark";
}

/** The shell's scheme, if the sandbox has set one on this page. */
function fromShell(): ColorScheme | undefined {
  const v = hasDom ? document.documentElement.dataset.apposColorScheme : undefined;
  return isScheme(v) ? v : undefined;
}

function fromSystem(): ColorScheme {
  return hasDom && typeof matchMedia === "function" && matchMedia(DARK_QUERY).matches ? "dark" : "light";
}

function get(): ColorScheme {
  return fromShell() ?? fromSystem();
}

const manual = () => document.documentElement.dataset.apposTheme === "manual";

function apply(scheme: ColorScheme) {
  if (!hasDom || manual()) return;
  const root = document.documentElement;
  root.classList.toggle("dark", scheme === "dark");
  root.style.colorScheme = scheme;
}

/** Calls `fn` with the new scheme on every change. Returns an unsubscribe. */
function onChange(fn: (scheme: ColorScheme) => void): () => void {
  if (!hasDom) return () => {};
  let last = get();
  const check = () => {
    const now = get();
    if (now === last) return;
    last = now;
    fn(now);
  };
  // The sandbox's event; the media query for pages it didn't set up.
  window.addEventListener(EVENT, check);
  const query = typeof matchMedia === "function" ? matchMedia(DARK_QUERY) : undefined;
  query?.addEventListener("change", check);
  return () => {
    window.removeEventListener(EVENT, check);
    query?.removeEventListener("change", check);
  };
}

/**
 * Whether the SDK keeps <html>'s "dark" class and color-scheme in step
 * (default true). false leaves them as they are: style from get() and
 * onChange() yourself. Same as <html data-appos-theme="manual">.
 */
function autoApply(on: boolean) {
  if (!hasDom) return;
  if (on) {
    delete document.documentElement.dataset.apposTheme;
    apply(get());
  } else {
    document.documentElement.dataset.apposTheme = "manual";
  }
}

// The sandbox applies the shell's scheme itself, before the first paint;
// pages it didn't set up (a dev server) follow the system from here.
if (hasDom && !fromShell()) {
  apply(get());
  onChange(apply);
}

export const theme = { get, onChange, autoApply };
