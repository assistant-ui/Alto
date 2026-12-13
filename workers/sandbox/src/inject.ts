import { COMPANION_PATH, RESERVED_PREFIX } from "./config";
import { checkAppPath, type appPath } from "./app-path";

// A small script the service worker puts at the top of every HTML document
// it serves. It forwards the app's console output and errors to the appOS
// parent (for the log panel and get_app_logs) and the errors as reports for
// the shell to file (appos:error-report), reports the current path,
// so a dev reload can come back to the same page, moves the page to a
// route the shell names (appos:navigate), tells the shell of ⌘/Ctrl keys the
// app didn't take (appos:key), and says when the page first paints content
// (appos:painted). Light or dark isn't its: the frame's CSS
// color-scheme is the page's prefers-color-scheme (workers/dashboard/src/lib/color-scheme.ts).
// A second one hands the app's companion origin its bundle
// (companionResponder).

/**
 * Runs inside the app's page. Kept free of imports; it is stringified, with app-path.ts's appPath passed in as
 * `cleanPath` (its checkAppPath, as source, with the reserved prefix). The page runs in a frame only where appOS put it, before the app's own scripts:
 *   - a frame the boot page named (boot.ts markFrame) with this origin's token, kept in its sessionStorage, and the
 *     parent the boot page checked (frame-policy.ts), which must be the one this origin recorded (`parent`);
 *   - or a frame the page this origin was opened for (`parent`, the boot page's record, store.ts readOriginMeta) opened
 *     right at the app's page (a shell's quick open, without the boot page): the browser names that page as the
 *     frame's parent in location.ancestorOrigins (Chromium, WebKit). Never document.referrer, which the page's
 *     referrer policy empties (shells frame apps with no-referrer). Firefox has no ancestorOrigins: there a quick open
 *     says appos:empty, and the shell boots the long way.
 * Anything else (an app framing another app's page, on its own origin or on a copy made for another parent) stops,
 * and says only appos:empty, so a shell that meant it boots the app the long way. It never reads the ancestors.
 *
 * One more frame runs: one a page of this very origin made (a plain <iframe> of the app's own page; frame-policy.md,
 * "An app's own frames"). The browser says so: window.parent's origin is readable only from the same origin, and reads
 * as this one. That parent is this app's own running page, never a shell, so the agent does nothing there: no logs,
 * no path, no keys, nothing from above. Only the app's top page talks to appOS.
 */
function apposAgent(parent: string | null, cleanPath: typeof appPath) {
  if (window.parent === window) return;
  try {
    // Throws for a parent on any other origin. Checked before the frame's name, which the parent chooses.
    if (window.parent.location.origin === location.origin) return;
  } catch {
    // Another origin's frame: the checks below.
  }
  let target: string | undefined;
  try {
    const token = sessionStorage.getItem("appos:frame-token");
    const named = /^appos-frame:(\S+) (\S+)$/.exec(window.name);
    // The name says which parent the boot page checked; only the one this origin recorded counts. A page the frame was
    // sent to can read the name and frame this origin's page under it, so the name alone never names the parent.
    if (token && named && named[1] === token && parent && named[2] === parent) target = named[2];
  } catch {
    target = undefined;
  }
  if (!target && parent) {
    try {
      const above = (location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins;
      if (above && above.length > 0 && above[0] === parent) target = parent;
    } catch {
      // No ancestors' list.
    }
    // Name the frame as the boot page would, so the app's own links and reloads run too.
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

  // The parent checked here, for the app's SDK (@assistant-ui/appos), which talks only to it.
  try {
    Object.defineProperty(window, "appos:parent", { value: target });
  } catch {
    // Defined already.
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
  // file (workers/dashboard/src/lib/error-reports.ts): a code, the error's first line clipped, the page's path. Once per code and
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
  // The page's first contentful paint: the shell shows the frame then rather than at its load, when a page that builds
  // itself in script is still blank (workers/dashboard/src/lib/sandbox.ts launch).
  const painted = () => post({ type: "appos:painted" });
  if (globalThis.PerformanceObserver?.supportedEntryTypes?.includes("paint")) {
    try {
      const paints = new PerformanceObserver((list) => {
        if (!list.getEntries().some((e) => e.name === "first-contentful-paint")) return;
        paints.disconnect();
        painted();
      });
      paints.observe({ type: "paint", buffered: true });
    } catch {
      // The shell has a timeout if observation fails.
    }
  } else if (typeof Element.prototype.checkVisibility === "function") {
    // WebKit exposes paint timing on the top page but not in the app frame. After load, let visible text or a
    // loaded image go through a rendering frame. Empty pages still get the shell's timeout and holds still apply.
    window.addEventListener("load", () => {
      let frame: number | undefined;
      const schedule = () => { frame ??= requestAnimationFrame(check); };
      const changes = new MutationObserver(schedule);
      const stop = () => {
        changes.disconnect();
        document.removeEventListener("load", schedule, true);
        clearTimeout(timeout);
        if (frame !== undefined) cancelAnimationFrame(frame);
      };
      const check = () => {
        frame = undefined;
        if (!document.body) return;
        const nodes = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
        for (let n = nodes.nextNode(); n; n = nodes.nextNode()) {
          const el = n instanceof Text && /\S/.test(n.data) ? n.parentElement
            : n instanceof HTMLImageElement && n.naturalWidth ? n : null;
          if (!el?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
          const r = el.getBoundingClientRect();
          if (r.width && r.height && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth) {
            stop();
            requestAnimationFrame(painted);
            return;
          }
        }
      };
      const timeout = setTimeout(stop, 1500);
      changes.observe(document, { subtree: true, childList: true, characterData: true, attributeFilter: ["class", "style", "hidden"] });
      document.addEventListener("load", schedule, true);
      schedule();
    }, { once: true });
  }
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
    // A pinch over this frame that the browser gave the shell instead (workers/dashboard/src/lib/frame-pinch.ts):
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

/**
 * Runs inside every page of the app that the agent let run, and kept free of imports like the agent: hands a frame on
 * the app's companion origin (config.ts) that asks (companion.ts) the app's verified bundle, from the service worker
 * (COMPANION_PATH as `path`), with the app's record of it, or only the record when the frame has that bundle already
 * or asks for no more (`record`). Only a frame this page's own document holds is answered, and only on the companion
 * origin, both as the browser says. The worker refuses an app whose manifest names no companion page. The frame checks
 * the bundle again before storing it.
 */
function companionResponder(companion: string, path: string) {
  window.addEventListener("message", async (e) => {
    const d = e.data as { type?: unknown; have?: unknown; record?: unknown } | null;
    if (e.origin !== companion || !e.source || !d || d.type !== "appos:companion-hello") return;
    const source = e.source as Window;
    // A direct child frame of this page: never a companion frame someone else placed elsewhere in the tab.
    if (source.parent !== window) return;
    try {
      const res = await fetch(`${path}?have=${encodeURIComponent(String(d.have ?? ""))}${d.record === true ? "&record=1" : ""}`, { cache: "no-store" });
      if (!res.ok) throw new Error(await res.text());
      const companionBundle = JSON.parse(decodeURIComponent(res.headers.get("x-appos-companion") ?? ""));
      const bundle = res.status === 204 ? undefined : await res.arrayBuffer();
      source.postMessage({ type: "appos:companion-bundle", companion: companionBundle, bundle }, companion, bundle ? [bundle] : []);
    } catch (error) {
      source.postMessage({ type: "appos:companion-bundle", error: error instanceof Error ? error.message : String(error) }, companion);
    }
  });
}

/**
 * Runs in a companion origin's pages, from a script the service worker serves (sw.ts): when the worker restarted and
 * lost the bundle hash the app vouched for, it asks the app's page for it (companionResponder) and hands it back. Kept
 * free of imports: it is stringified.
 */
function companionRelay(app: string) {
  navigator.serviceWorker.addEventListener("message", (e) => {
    const port = e.ports[0];
    if ((e.data as { type?: unknown } | null)?.type !== "appos:companion-pin" || !port) return;
    const onReply = (m: MessageEvent) => {
      if (m.source !== window.parent || m.origin !== app || m.data?.type !== "appos:companion-bundle") return;
      window.removeEventListener("message", onReply);
      const record = m.data.companion;
      port.postMessage(record?.kind === "range" ? record.meta?.hash : record?.meta?.bundleHash);
    };
    window.addEventListener("message", onReply);
    window.parent.postMessage({ type: "appos:companion-hello", record: true }, app);
  });
  navigator.serviceWorker.startMessages();
}

/** The companion relay for the app at `app`, as a script. */
export const companionRelayScript = (app: string) => `(${companionRelay.toString()})(${JSON.stringify(app)});`;

/**
 * The agent, for an origin opened for `parent` (none recorded: null), and with `companion` (the app's companion origin)
 * the companionResponder, as one inline script.
 */
export function agentScript(parent: string | null, companion?: string): string {
  const agent = `(${apposAgent.toString()})(${JSON.stringify(parent)}, (raw) => (${checkAppPath.toString()})(raw, ${JSON.stringify(RESERVED_PREFIX)}));`;
  // After the agent, which throws on a page it stops: that page answers nobody.
  const responder = companion ? `(${companionResponder.toString()})(${JSON.stringify(companion)}, ${JSON.stringify(COMPANION_PATH)});` : "";
  return `<script>${agent}${responder}</script>`;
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
