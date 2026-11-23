import { APP_HOST_SUFFIXES, RESERVED_PREFIX } from "./config";
import { frameParent } from "./frame-policy";

// A small script the service worker puts at the top of every HTML document
// it serves. It forwards the app's console output and errors to the appOS
// parent (for the log panel and get_app_logs), reports the current path,
// so a dev reload can come back to the same page, moves the page to a
// route the shell names (appos:navigate), tells the shell of ⌘/Ctrl keys the
// app didn't take (appos:key), and applies the shell's light or dark scheme
// before the app paints.

/**
 * Runs inside the app's page. Kept free of imports; it is stringified, with
 * frame-policy.ts's frameParent passed in as `policy` and config.ts's
 * RESERVED_PREFIX as `reserved`. Under another app (appOS → app A → app B)
 * the page stops before the app's own scripts run: B would be on appOS's
 * storage with A as its shell.
 */
function apposAgent(parents: string[], suffixes: string[], policy: typeof frameParent, reserved: string) {
  if (window.parent === window) return;
  let chain: string[] | undefined;
  try {
    chain = location.ancestorOrigins ? Array.from(location.ancestorOrigins) : undefined;
  } catch {
    chain = undefined;
  }
  const parent = policy(chain, undefined, parents, suffixes);
  if ("appAncestor" in parent && parent.appAncestor) {
    window.stop();
    document.documentElement.replaceChildren();
    throw new Error(`appOS: ${parent.refused}`);
  }
  if (!("trusted" in parent)) return;
  const target = parent.origin;

  // Light or dark, from the shell (src/lib/color-scheme.ts). Applied here,
  // before the app's own scripts and its first paint: the "dark" class on
  // <html> and its color-scheme, unless <html data-appos-theme="manual">.
  // data-appos-color-scheme always says the shell's scheme; appos-client's
  // theme reads it and hears the "appos:color-scheme" event. The boot page
  // keeps the first value in sessionStorage; later ones come as messages.
  const root = document.documentElement;
  const SCHEME_KEY = "appos:color-scheme";
  const applyScheme = (scheme: "light" | "dark") => {
    const changed = root.dataset.apposColorScheme !== scheme;
    root.dataset.apposColorScheme = scheme;
    if (root.dataset.apposTheme !== "manual") {
      root.classList.toggle("dark", scheme === "dark");
      root.style.colorScheme = scheme;
    }
    if (changed) window.dispatchEvent(new CustomEvent("appos:color-scheme", { detail: scheme }));
  };
  let stored: string | null = null;
  try {
    stored = sessionStorage.getItem(SCHEME_KEY);
  } catch {
    // Storage blocked: fall back to the media query.
  }
  applyScheme(
    stored === "light" || stored === "dark"
      ? stored
      : matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light",
  );
  window.addEventListener("message", (e) => {
    if (e.source !== window.parent || e.origin !== target) return;
    const d = e.data as { type?: unknown; scheme?: unknown } | null;
    if (!d || d.type !== "appos:color-scheme" || (d.scheme !== "light" && d.scheme !== "dark")) return;
    try {
      sessionStorage.setItem(SCHEME_KEY, d.scheme);
    } catch {
      // The next page falls back to the media query.
    }
    applyScheme(d.scheme);
  });

  const post = (data: unknown) => {
    try {
      window.parent.postMessage(data, target);
    } catch {
      // Unclonable or detached; nothing to do.
    }
  };
  const fmt = (a: unknown): string => {
    if (typeof a === "string") return a;
    if (a instanceof Error) return a.stack || `${a.name}: ${a.message}`;
    try {
      const s = JSON.stringify(a);
      return s === undefined ? String(a) : s;
    } catch {
      return String(a);
    }
  };
  const send = (level: string, args: unknown[]) =>
    post({
      type: "appos:log",
      level,
      text: args.map(fmt).join(" ").slice(0, 4000),
      time: Date.now(),
      path: location.pathname,
    });
  const c = console as unknown as Record<string, (...a: unknown[]) => void>;
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    const original = c[level];
    c[level] = function (this: unknown, ...args: unknown[]) {
      send(level, args);
      return original.apply(this, args);
    };
  }
  window.addEventListener(
    "error",
    (e) => {
      const el = e.target as (Element & { src?: string; href?: string }) | null;
      if (el && el !== (window as unknown) && "tagName" in el) {
        send("error", [`Failed to load ${el.src || el.href || el.tagName}`]);
        return;
      }
      const ev = e as ErrorEvent;
      send("error", [
        ev.error ?? `${ev.message} (${ev.filename}:${ev.lineno}:${ev.colno})`,
      ]);
    },
    true,
  );
  window.addEventListener("unhandledrejection", (e) =>
    send("error", ["Unhandled rejection:", e.reason]),
  );
  const where = () =>
    post({
      type: "appos:location",
      path: location.pathname + location.search + location.hash,
    });
  where();
  const pushState = history.pushState;
  for (const name of ["pushState", "replaceState"] as const) {
    const original = history[name];
    history[name] = function (this: History, ...args: Parameters<History["pushState"]>) {
      const result = original.apply(this, args);
      where();
      return result;
    } as History["pushState"];
  }
  window.addEventListener("popstate", where);
  window.addEventListener("hashchange", where);

  // The shell takes the app to a route after boot: { type: "appos:navigate",
  // path }, from any parent that may open the app (embedders too). A step in
  // history, then a popstate as back and forward give, so the app's router
  // follows. The popstate is the one location report (the unwrapped
  // pushState says nothing). Only a path on this origin, "/a?b#c": never
  // "//host" or "/\host" (the URL parser reads a backslash as a slash), a
  // URL, or the sandbox's own /__appos/. Nothing when the page is already
  // there, so an app that handles the message itself with the same meaning
  // moves once.
  window.addEventListener("message", (e) => {
    if (e.source !== window.parent || e.origin !== target) return;
    const d = e.data as { type?: unknown; path?: unknown } | null;
    if (!d || d.type !== "appos:navigate") return;
    const path = d.path;
    if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\")) return;
    let url: URL;
    try {
      url = new URL(path, location.href);
    } catch {
      return;
    }
    if (url.origin !== location.origin || url.pathname.startsWith(reserved)) return;
    if (url.pathname + url.search === location.pathname + location.search && (!url.hash || url.hash === location.hash)) return;
    try {
      pushState.call(history, null, "", url.pathname + url.search + url.hash);
    } catch {
      return;
    }
    window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
  });

  // The shell's own shortcuts while focus is in the app: { type: "appos:key",
  // key, code, meta, ctrl, alt, shift } for a keydown with ⌘ or Ctrl held that
  // the app didn't take (not defaultPrevented once its own handlers ran), so
  // a shell can act on it (back, forward, its own menus) or ignore it. Never
  // plain typing: no key without ⌘ or Ctrl (⌥ alone types characters on a
  // Mac), never AltGr (Ctrl+Alt types them elsewhere), never a modifier on its
  // own, a key repeat or a key during composition. Checked a task later, so a
  // handler the app put on window after this one has had its turn.
  window.addEventListener("keydown", (e) => {
    if (!e.isTrusted || e.repeat || e.isComposing || !(e.metaKey || e.ctrlKey)) return;
    if (e.getModifierState?.("AltGraph") || ["Meta", "Control", "Alt", "Shift", "AltGraph", "OS", "Process", "Dead", "Unidentified"].includes(e.key)) return;
    setTimeout(() => {
      if (e.defaultPrevented) return;
      post({ type: "appos:key", key: e.key, code: e.code, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey });
    }, 0);
  });

  // Pinch belongs to the appOS canvas when the app is a canvas window: the
  // shell says so (appos:pinch-mode, after each appos:location). A trackpad
  // pinch is a ctrl+wheel (Chrome) or a gesture (Safari); it is sent to the
  // shell with where it happened, and the app never sees it. In the tabs
  // layout the app keeps its own pinch.
  let pinch = false;
  window.addEventListener("message", (e) => {
    if (e.source !== window.parent || e.origin !== target) return;
    const d = e.data as { type?: unknown; forward?: unknown; x?: unknown; y?: unknown; deltaY?: unknown; deltaMode?: unknown } | null;
    if (d && d.type === "appos:pinch-mode") pinch = d.forward === true;
    // A pinch over this frame that the browser gave the shell instead (src/lib/frame-pinch.ts):
    // the app gets it as the ctrl+wheel it would have had, at the same point.
    if (d && d.type === "appos:pinch-in" && !pinch) {
      const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
      const x = n(d.x);
      const y = n(d.y);
      const at = document.elementFromPoint(x, y) ?? document.documentElement;
      at.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          composed: true,
          ctrlKey: true,
          clientX: x,
          clientY: y,
          deltaY: Math.max(-10_000, Math.min(10_000, n(d.deltaY))),
          deltaMode: d.deltaMode === 1 ? 1 : 0,
        }),
      );
    }
  });
  const opts = { capture: true, passive: false };
  window.addEventListener(
    "wheel",
    (e) => {
      if (!pinch || !e.ctrlKey || !e.isTrusted) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      post({ type: "appos:pinch", x: e.clientX, y: e.clientY, deltaY: e.deltaY, deltaMode: e.deltaMode });
    },
    opts,
  );
  let gestureScale = 1;
  type Gesture = Event & { scale: number; clientX: number; clientY: number };
  const onGesture = (e: Event) => {
    if (!pinch) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const g = e as Gesture;
    if (e.type === "gesturestart") gestureScale = 1;
    else if (e.type === "gesturechange" && g.scale > 0) {
      post({ type: "appos:pinch", x: g.clientX, y: g.clientY, scale: g.scale / gestureScale });
      gestureScale = g.scale;
    }
  };
  for (const t of ["gesturestart", "gesturechange", "gestureend"]) window.addEventListener(t, onGesture, opts);
}

export function agentScript(parents: string[], suffixes: string[] = APP_HOST_SUFFIXES): string {
  return `<script>(${apposAgent.toString()})(${JSON.stringify(parents)}, ${JSON.stringify(suffixes)}, ${frameParent.toString()}, ${JSON.stringify(RESERVED_PREFIX)});</script>`;
}

/** Puts `script` first in the document's head, or as early as it can. */
export function injectIntoHtml(html: string, script: string): string {
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (head) {
    const at = head.index + head[0].length;
    return html.slice(0, at) + script + html.slice(at);
  }
  const doc = /<html(\s[^>]*)?>/i.exec(html);
  if (doc) {
    const at = doc.index + doc[0].length;
    return html.slice(0, at) + script + html.slice(at);
  }
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) {
    const at = doctype[0].length;
    return html.slice(0, at) + script + html.slice(at);
  }
  return script + html;
}
