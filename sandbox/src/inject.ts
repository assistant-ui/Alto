import { ALLOWED_PARENTS, RESERVED_PREFIX } from "./config";
import { checkAppPath, type appPath } from "./app-path";

// A small script the service worker puts at the top of every HTML document
// it serves. It forwards the app's console output and errors to the appOS
// parent (for the log panel and get_app_logs) and the errors as reports for
// the shell to file (appos:error-report), reports the current path,
// so a dev reload can come back to the same page, moves the page to a
// route the shell names (appos:navigate), tells the shell of ⌘/Ctrl keys the
// app didn't take (appos:key). Light or dark isn't its: the frame's CSS
// color-scheme is the page's prefers-color-scheme (src/lib/color-scheme.ts).

/**
 * Runs inside the app's page. Kept free of imports; it is stringified, with app-path.ts's appPath passed in as
 * `cleanPath` (its checkAppPath, as source, with the reserved prefix). The page runs in a frame only where appOS put it, before the app's own scripts:
 *   - a frame the boot page named (boot.ts markFrame) with this origin's token, kept in its sessionStorage, and the
 *     parent the boot page checked (frame-policy.ts);
 *   - or a frame an appOS shell, the top page, opened right at the app's page (the shell's quick open, without the
 *     boot page): it is the referrer, and only the top page makes its own frames.
 * Anything else (an app framing another app's page, on its own origin or on a copy made for another parent) stops,
 * and says only appos:empty, so a shell that meant it boots the app the long way. It never reads the ancestors.
 */
function apposAgent(shells: string[], cleanPath: typeof appPath) {
  if (window.parent === window) return;
  let target: string | undefined;
  try {
    const token = sessionStorage.getItem("appos:frame-token");
    const named = /^appos-frame:(\S+) (\S+)$/.exec(window.name);
    if (token && named && named[1] === token) target = named[2];
  } catch {
    target = undefined;
  }
  if (!target && window.parent === window.top) {
    try {
      const from = new URL(document.referrer).origin;
      if (shells.includes(from)) target = from;
    } catch {
      // No referrer.
    }
    // Name the frame as the boot page would, so the app's own links and reloads, whose referrer is the app, run too.
    if (target) {
      try {
        let token = sessionStorage.getItem("appos:frame-token");
        if (!token) sessionStorage.setItem("appos:frame-token", (token = crypto.randomUUID()));
        window.name = `appos-frame:${token} ${target}`;
      } catch {
        // Storage blocked: this page still runs; the next one asks the shell to boot the long way.
      }
    }
  }
  if (!target) {
    window.parent.postMessage({ type: "appos:empty" }, "*");
    window.stop();
    document.documentElement.replaceChildren();
    throw new Error("appOS: this app's page runs only where appOS opened it.");
  }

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
  // Each uncaught error, rejection and resource that failed to load is also an appos:error-report for the shell to
  // file (src/lib/error-reports.ts): a code, the error's first line clipped, the page's path. Once per code and
  // message per page, and 20 at most.
  const reported = new Set<string>();
  const report = (code: string, message: string) => {
    message = message.split("\n", 1)[0].slice(0, 300);
    const key = `${code} ${message}`;
    if (reported.has(key) || reported.size >= 20) return;
    reported.add(key);
    post({ type: "appos:error-report", report: { code, message, route: location.pathname } });
  };
  const errorText = (e: unknown) => {
    try {
      return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    } catch {
      return typeof e;
    }
  };
  window.addEventListener(
    "error",
    (e) => {
      const el = e.target as (Element & { src?: string; href?: string }) | null;
      if (el && el !== (window as unknown) && "tagName" in el) {
        // An SVG element's href is an object, not a string.
        const url = [el.src, el.href].find((u) => typeof u === "string" && u) ?? "";
        send("error", [`Failed to load ${url || el.tagName}`]);
        // A data: URL is its content: only its scheme.
        report("resource", `${el.tagName.toLowerCase()} ${url.startsWith("data:") ? "data:" : url.split(/[?#]/, 1)[0]}`.trim());
        return;
      }
      const ev = e as ErrorEvent;
      send("error", [
        ev.error ?? `${ev.message} (${ev.filename}:${ev.lineno}:${ev.colno})`,
      ]);
      report("uncaught", errorText(ev.error ?? ev.message));
    },
    true,
  );
  window.addEventListener("unhandledrejection", (e) => {
    send("error", ["Unhandled rejection:", e.reason]);
    report("rejection", errorText(e.reason));
  });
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
  // The service worker found this build gone from its host (sw.ts tellingGone): the shell moves the app to its newest.
  navigator.serviceWorker?.addEventListener("message", (e) => {
    if ((e.data as { type?: unknown } | null)?.type === "appos:gone") post({ type: "appos:gone" });
  });

  // The shell takes the app to a route after boot: { type: "appos:navigate",
  // path }, from any parent that may open the app (embedders too). A step in
  // history, then a popstate as back and forward give, so the app's router
  // follows. The popstate is the one location report (the unwrapped
  // pushState says nothing). Only a path on this origin, "/a?b#c", as
  // app-path.ts checks it: never "//host" or "/\host", a URL, or the
  // sandbox's own /__appos/. Nothing when the page is already
  // there, so an app that handles the message itself with the same meaning
  // moves once.
  window.addEventListener("message", (e) => {
    if (e.source !== window.parent || e.origin !== target) return;
    const d = e.data as { type?: unknown; path?: unknown } | null;
    if (!d || d.type !== "appos:navigate") return;
    const path = cleanPath(d.path);
    if (path === undefined) return;
    const url = new URL(path, location.href);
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

export function agentScript(shells: string[] = ALLOWED_PARENTS): string {
  return `<script>(${apposAgent.toString()})(${JSON.stringify(shells)}, (raw) => (${checkAppPath.toString()})(raw, ${JSON.stringify(RESERVED_PREFIX)}));</script>`;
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
