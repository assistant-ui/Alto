import { COMPANION_PATH, FRAME_TOKEN_KEY, RESERVED_PREFIX } from "./config.ts";
import { checkAppPath, type appPath } from "./app-path.ts";
import { watchSlowSpots } from "./slow-spots.ts";
import { watchPageReports } from "./page-reports.ts";
import { watchUse } from "./in-use.ts";
import { watchBlank } from "./blank.ts";
import { downloadsScript } from "./downloads.ts";
import { atLinkClick } from "./link-click.ts";
import { keepaliveScript } from "./keepalive.ts";
import { hideWorkerScript } from "./hide-worker.ts";
import { keepMargins } from "./observer-margins.ts";
import { paperHeight } from "./paper-height.ts";
import { watchFront } from "./behind.ts";
import { keepCaret } from "./kept-caret.ts";
import { eventSourceScript } from "./event-source.ts";
import { cookiesScript } from "./cookies.ts";
import type { EmptyMessage } from "../../../packages/protocol/src/empty-reason.ts";
import { postToShell } from "../../../packages/protocol/src/shell-requests.ts";

// A small script the service worker puts at the top of every HTML document
// it serves. It forwards the app's console output and errors to the Alto
// parent (for the log panel and get_app_logs) and the errors as reports for
// the shell to file (alto:error-report), reports the current path,
// so a dev reload can come back to the same page, moves the page to a
// route the shell names (alto:navigate), and says when the page first paints content
// (alto:painted) or, in a frame the shell keeps out of sight (alto:unseen), has some to show,
// and what the page still holds when the shell has a newer build for it (alto:use, in-use.ts). Light or dark isn't its: the frame's CSS
// color-scheme is the page's prefers-color-scheme (the shell's watchColorScheme).
// A second one hands the app's companion origin its bundle
// (companionResponder).

/**
 * Runs inside the app's page. Kept free of imports; it is stringified, with app-path.ts's appPath passed in as
 * `cleanPath` (its checkAppPath, as source, with the reserved prefix). The page runs in a frame only where Alto put it, before the app's own scripts:
 *   - a frame the boot page named (boot.ts markFrame) with this origin's token, kept in its sessionStorage, and the
 *     parent the boot page checked (frame-policy.ts), which must be the one this origin recorded (`parent`);
 *   - or a frame the page this origin was opened for (`parent`, the boot page's record, store.ts readOriginMeta) opened
 *     right at the app's page (a shell's quick open, without the boot page, or after its alto:go): the browser names that
 *     page as the frame's parent in location.ancestorOrigins (Chromium, WebKit). Never document.referrer, which the page's
 *     referrer policy empties (shells frame apps with no-referrer). For such a frame Firefox says "null" in
 *     ancestorOrigins: there a quick open says alto:empty, and the shell boots the long way.
 * Anything else (an app framing another app's page, on its own origin or on a copy made for another parent) stops,
 * and says only alto:empty, so a shell that meant it boots the app the long way. It never reads the ancestors.
 *
 * One more frame runs: one a page of this very origin made (a plain <iframe> of the app's own page; frame-policy.md,
 * "An app's own frames"). The browser says so: window.parent's origin is readable only from the same origin, and reads
 * as this one. That parent is this app's own running page, never a shell, so the agent does nothing there: no logs,
 * no path, no keys, nothing from above. Only the app's top page talks to Alto.
 */
function altoAgent(parent: string | null, cleanPath: typeof appPath, tokenKey: string, slowSpots: typeof watchSlowSpots, pageReports: typeof watchPageReports, use: typeof watchUse, blank: typeof watchBlank, linkClick: typeof atLinkClick, sendToShell: typeof postToShell, margins: typeof keepMargins, onPaper: typeof paperHeight, frontWatch: typeof watchFront, caretKept: typeof keepCaret) {
  if (window.parent === window) return;
  try {
    // Throws for a parent on any other origin. Checked before the frame's name, which the parent chooses.
    if (window.parent.location.origin === location.origin) return;
  } catch {
    // Another origin's frame: the checks below.
  }
  // Null already, as a page of another origin is above. But WebKit logs an error at each read, and a library in many
  // apps (@ui-sdk/core) reads it for every style it adds: said once here, nobody asks the browser.
  try {
    Object.defineProperty(window, "frameElement", { value: null, configurable: true });
  } catch {
    // It stays the browser's.
  }
  let target: string | undefined;
  try {
    const token = sessionStorage.getItem(tokenKey);
    const named = /^alto-frame:(\S+) (\S+)$/.exec(window.name);
    // The name says which parent the boot page checked; only the one this origin recorded counts. A page the frame was
    // sent to can read the name and frame this origin's page under it, so the name alone never names the parent.
    if (token && named && named[1] === token && parent && named[2] === parent) target = named[2];
  } catch {
    target = undefined;
  }
  /** Names the frame as the boot page would, so the app's own links and reloads run too. */
  const nameFrame = () => {
    try {
      let token = sessionStorage.getItem(tokenKey);
      if (!token) sessionStorage.setItem(tokenKey, (token = crypto.randomUUID()));
      window.name = `alto-frame:${token} ${target}`;
    } catch {
      // Storage blocked: this page still runs; the next one asks the shell to boot the long way.
    }
  };
  if (!target && parent) {
    try {
      const above = (location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins;
      if (above && above.length > 0 && above[0] === parent) target = parent;
    } catch {
      // No ancestors' list.
    }
    if (target) nameFrame();
  }
  function wrongParent(e: MessageEvent): boolean {
    return e.source !== window.parent || e.origin !== target;
  }
  if (!target) {
    window.parent.postMessage({ type: "alto:empty", reason: "parent" } satisfies EmptyMessage, "*");
    window.stop();
    document.documentElement.replaceChildren();
    throw new Error("Alto: this app's page runs only where Alto opened it.");
  }
  // The app may have cleared its storage, as many do when somebody signs out, or set window.name, and the checks above
  // would stop its next page in Firefox. So the frame is named again as the page goes, but only if another page of this
  // origin takes its place (`activation`), since one elsewhere could read the name. Firefox has the event since 162.
  window.addEventListener("pageswap", (e) => {
    if (e.activation) nameFrame();
  });

  // The parent checked here, for the app's SDK (@alto-os/sdk), which talks only to it.
  try {
    Object.defineProperty(window, "alto:parent", { value: target });
  } catch {
    // Defined already.
  }

  // Whether the app's pane is in front (behind.ts): before the hello below, which has the shell say so.
  const setFront = frontWatch();
  caretKept();
  window.addEventListener("message", (e) => {
    const d = e.data as { type?: unknown; front?: unknown } | null;
    if (!wrongParent(e) && d?.type === "alto:front" && typeof d.front === "boolean") setFront(d.front);
  });

  const post = (data: { type: string; [key: string]: unknown }) => {
    try {
      sendToShell(data, target);
    } catch {
      // Unclonable or detached; nothing to do.
    }
  };
  // DBAT: a shell that says which of its frames only show a file gives this frame a secret with each host's broker it
  // names (`dbat.secret`, in its hello or its alto:dbat-broker answer). The broker hands out no token for a window it
  // has no secret from, so each goes on to that broker here, before the app's own ask: to frames on the host's origin
  // only, and again when that host's broker says it is ready (one framed anew). Never logged or stored. The hello below
  // says that this page does so (`secrets`), so a shell can tell it from a page loaded before the script did.
  let passesSecrets = false;
  try {
    const secrets: Record<string, string> = Object.create(null);
    const give = (to: Window, host: string) => {
      try {
        to.postMessage({ type: "dbat:frame", secret: secrets[host] }, host);
      } catch {
        // Gone, or no origin to send to.
      }
    };
    window.addEventListener("message", (e: MessageEvent) => {
      const d = e.data as { type?: unknown; dbat?: { host?: unknown; secret?: unknown } } | null;
      if (!wrongParent(e)) {
        const host = d?.dbat?.host;
        const secret = d?.dbat?.secret;
        if (typeof host !== "string" || typeof secret !== "string") return;
        secrets[host] = secret;
        const beside = window.parent.frames;
        for (let i = 0; i < beside.length; i++) if (beside[i] !== window) give(beside[i]!, host);
      } else if (d?.type === "dbat:ready" && e.source && e.source !== window.parent && secrets[e.origin] !== undefined) give(e.source as Window, e.origin);
    });
    passesSecrets = true;
  } catch {
    // The app's page runs without it: a broker that wants a secret gives it no token.
  }
  // Preflight alto:hello while stylesheets and module scripts load, without draining removed files for older SDKs.
  try {
    const bootHelloId = "alto:boot";
    const bootHello = new Promise<unknown>((resolve) => {
      const timer = setTimeout(() => {
        window.removeEventListener("message", onHello);
        resolve(undefined);
      }, 5000);
      const onHello = (e: MessageEvent) => {
        if (wrongParent(e)) return;
        const d = e.data as { type?: unknown; id?: unknown; embedded?: { role?: string } } | null;
        if (d?.type !== "alto:hello:reply" || d.id !== bootHelloId) return;
        if (d.embedded?.role === "viewer") {
          // A previous press can still count for the browser. Don't let focus() take a key
          // from the host while the shell is restoring focus. Native presses still work.
          for (const target of [window, HTMLElement.prototype, SVGElement.prototype]) {
            const focus = target.focus;
            target.focus = function (this: Window | Element, options?: FocusOptions) {
              if (document.hasFocus()) focus.call(this, options);
            };
          }
          const focused = () => {
            keyTold = -Infinity;
            post({ type: "alto:focus" });
          };
          window.addEventListener("focus", focused);
          if (document.hasFocus()) focused();
        }
        clearTimeout(timer);
        window.removeEventListener("message", onHello);
        resolve(d);
      };
      window.addEventListener("message", onHello);
    });
    Object.defineProperty(window, "alto:hello", { value: bootHello, configurable: true });
    post({ type: "alto:hello", id: bootHelloId, preflight: true, ...(passesSecrets && { secrets: true }) });
  } catch {
    // Defined already.
  }
  const fmt = (a: unknown): string => {
    if (typeof a === "string") return a;
    try {
      if (a instanceof Error) {
        // WebKit's stack is only the frames: the error's own line goes first when the stack doesn't carry it.
        const head = String(a);
        return !a.stack ? head : a.stack.startsWith(head) ? a.stack : `${head}\n${a.stack}`;
      }
      const s = JSON.stringify(a);
      return s === undefined ? String(a) : s;
    } catch {
      try {
        return String(a);
      } catch {
        // No text at all (another origin's window, a revoked proxy). A throw here would leave through the app's own console call.
        return `[${typeof a}]`;
      }
    }
  };
  const send = (level: string, args: unknown[]) =>
    post({
      type: "alto:log",
      level,
      text: args.map(fmt).join(" ").slice(0, 4000),
      time: Date.now(),
      path: location.pathname,
    });
  // Each uncaught error, rejection, console.error, Content-Security-Policy violation and resource that
  // failed to load is also an alto:error-report for the shell to file (packages/protocol/src/error-reports.ts): a
  // code, the error's first line clipped, the page's path. Once per code and message per page, and 50 at most: a loop
  // can't flood. The shell names the app (the frame it came from), never this page. Another site's script's errors and
  // a browser extension's are noise: not reported.
  const reported = new Set<string>();
  const report = (code: string, message: string) => {
    message = message.split("\n", 1)[0].slice(0, 300);
    const key = `${code} ${message}`;
    if (reported.has(key) || reported.size >= 50) return;
    reported.add(key);
    post({ type: "alto:error-report", report: { code, message, route: location.pathname } });
  };
  // The console for the log panel and get_app_logs, every level.
  const c = console as unknown as Record<string, (...a: unknown[]) => void>;
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    const original = c[level];
    c[level] = function (this: unknown, ...args: unknown[]) {
      send(level, args);
      return original.apply(this, args);
    };
  }
  // The log panel's lines for what failed to load and what threw.
  window.addEventListener(
    "error",
    (e) => {
      const el = e.target as (Element & { src?: string; href?: string }) | null;
      if (el && el !== (window as unknown) && "tagName" in el) {
        const url = [el.src, el.href].find((u) => typeof u === "string" && u) ?? "";
        send("error", [`Failed to load ${url || el.tagName}`]);
        // The line went in the middle of the page's own script, say: nothing throws, and the page stays empty.
        if (el.tagName === "SCRIPT") threw({ message: `Failed to load ${url || "a script"}`, at: "" });
        return;
      }
      const ev = e as ErrorEvent;
      send("error", [ev.error ?? `${ev.message} (${ev.filename}:${ev.lineno}:${ev.colno})`]);
    },
    true,
  );
  window.addEventListener("unhandledrejection", (e) => send("error", ["Unhandled rejection:", e.reason]));
  // The reports, by the rule the shell's own follow too (page-reports.ts), but an app's console.warn: its own log
  // panel's line (above), never a case (a dev tool's warning in an app, ER-3799, is the app's business).
  // An app that threw and shows nothing (blank.ts): the shell says so over its frame (alto:blank).
  const threw = blank(
    (error) => post({ type: "alto:blank", error }),
    () => paintSent,
    async () => inUse().loading || (await filesLoading()),
  );
  /** Whether the service worker still reads a file for this page (sw.ts alto:loading): its scripts and what they import. */
  const filesLoading = () =>
    new Promise<boolean>((resolve) => {
      const worker = navigator.serviceWorker?.controller;
      if (!worker) return resolve(false);
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = (m) => (port1.close(), resolve(m.data !== false));
      worker.postMessage({ type: "alto:loading" }, [port2]);
    });
  pageReports((code, message, at) => {
    if (code !== "console-warn") report(code, message);
    if (code === "uncaught" || code === "rejection") threw({ message: message.split("\n", 1)[0].slice(0, 300), at: at ?? "" });
  });
  // An app this page embeds (@alto-os/shell's embedApp, <AltoApp>) that failed to load: its boot page, on an app origin
  // beside this one, says alto:error to this page. Filed as "embed-load-failed" with the boot page's own code (a fixed
  // word: "wrong-origin", "not-yours"...), never its message, which names URLs; each failure counts, 50 at most a page.
  // Here, not in @alto-os/shell, so a page built with any version of it reports. The page's onError still shows it.
  let embedFailures = 0;
  const appHost = location.hostname.slice(location.hostname.indexOf(".") + 1);
  window.addEventListener("message", (e) => {
    const d = e.data as { type?: unknown; code?: unknown } | null;
    if (!d || d.type !== "alto:error" || !e.source || e.source === window.parent || embedFailures >= 50) return;
    let host = "";
    try {
      host = new URL(e.origin).hostname;
    } catch {
      return;
    }
    if (host.slice(host.indexOf(".") + 1) !== appHost) return;
    embedFailures++;
    const code = typeof d.code === "string" && /^[a-z0-9-]{1,40}$/.test(d.code) ? d.code : "unknown";
    post({ type: "alto:error-report", report: { code: "embed-load-failed", message: `An embedded app failed to load (${code}).`, route: location.pathname } });
  });

  // Slow spots (slow-spots.ts), as alto:perf-report for the shell to file (packages/protocol/src/perf-reports.ts).
  slowSpots((report) => post({ type: "alto:perf-report", report }));
  // Each press of the person's in this page, for the shell (first-open.ts framePresses): sent with includeUserActivation,
  // so the browser itself says that it was here. A finger's press counts as it lifts. Not of every key while they type, nor
  // of Ctrl, Cmd or Escape going down: no browser counts that alone, and the key after it, which counts, wouldn't be told.
  let keyTold = -Infinity;
  // The person's caret was in the page before this one (alto:use's `keys`, for so many ms): their next letters are no
  // shortcuts, and go nowhere until this page has its own caret in a field, or they press in it.
  let wordsTill = 0;
  window.addEventListener(
    "keydown",
    (e) => {
      const at = e.isTrusted && putCaret() ? document.activeElement : e.composedPath()[0];
      if (performance.now() >= wordsTill || e.metaKey || e.ctrlKey || (at instanceof HTMLElement && (at.isContentEditable || at.matches("input, textarea")))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    { capture: true },
  );
  window.addEventListener("pointerdown", () => (wordsTill = 0), { capture: true, passive: true });
  const pressed = (e: Event) => {
    if (!e.isTrusted) return;
    if (e.type === "keydown") {
      if (/^(Control|Meta|Shift|Alt|AltGraph|Escape)$/.test((e as KeyboardEvent).key)) return;
      opened();
      if (e.timeStamp - keyTold < 1000) return;
      keyTold = e.timeStamp;
    } else opened();
    post({ type: "alto:pressed", key: e.type === "keydown" });
  };
  for (const type of ["pointerdown", "pointerup", "click", "keydown"]) window.addEventListener(type, pressed, { capture: true, passive: true });
  // ⌘S or Ctrl+S that the app does nothing with is the shell's (alto:save-key): it never opens the browser's own "Save
  // page", which would save the shell's page. So is ⌘. or Ctrl+. (alto:assistant-key), which opens the person's assistant,
  // and does what the browser does with it where the shell has none. The last word goes to a listener added while the key is on its way, after every one of the app's own: they see
  // the key as it came.
  // The S key with a letter of another script on it (ㄴ, ы) counts, as in alto-ui's shortcutKey, which can't be used here.
  const saveKey = (e: KeyboardEvent) =>
    (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key?.toLowerCase() === "s" || (e.code === "KeyS" && e.keyCode !== 229 && /^(?!\p{Script=Latin})\p{L}$/u.test(e.key)));
  // Shift may be down: some keyboards have the period there.
  const assistantKey = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && !e.altKey && e.key === ".";
  const shellKey = (e: KeyboardEvent) => saveKey(e) || assistantKey(e);
  // An app puts the caret in a field as it opens, before the shell gives this page the keyboard. Chrome refuses focus() till
  // then, and Firefox would take the keyboard from the shell. Safari refuses it longer, till the person pressed or typed in
  // the page. And no browser heeds `autofocus` in another site's frame. So the field that the app asked for last, of those
  // that can have it, or else the first with `autofocus`, gets the caret as soon as the browser lets it: as the keyboard
  // comes, or with the person's first key, whose letter goes there too. Once, and not where they pressed in the page first.
  // Nor in a page opened at a heading: there no field has the caret on the app's own site.
  /** What the app asked of focus(), the last first, a hundred at most. Undefined: it has the caret, or the person went on. */
  let wanted: [HTMLElement, FocusOptions?][] | undefined = [];
  /** The keyboard is this page's to keep. Not yet where the app took it itself, as select() does in Firefox. */
  let given = document.hasFocus();
  /** The field that got the caret here. */
  let caretIn: Element | null = null;
  const { focus } = HTMLElement.prototype;
  const noted = function (this: HTMLElement, how?: FocusOptions) {
    if (!wanted || document.hasFocus()) focus.call(this, how);
    if (given && document.activeElement !== document.body) opened();
    if (wanted) wanted = [[this, how], ...wanted.slice(0, 99)];
  };
  /** From here on focus() is the browser's own. */
  const opened = () => {
    wanted = undefined;
    if (HTMLElement.prototype.focus === noted) HTMLElement.prototype.focus = focus;
  };
  /** Whether a field got it. */
  const putCaret = (): boolean => {
    if (!wanted || !document.hasFocus() || document.activeElement !== document.body) return false;
    given = true;
    if (document.querySelector(":target")) return false;
    // A dialog library asks for its fields in turn till one has the focus. None does here, so it asks for the box around them
    // last. On the app's own site the first has it.
    const [box] = wanted[0] ?? [];
    const inBox = wanted.filter(([field]) => field !== box && box?.matches("[tabindex]") && box.contains(field)).reverse();
    for (const [field, how] of [...inBox, ...wanted, ...Array.from(document.querySelectorAll<HTMLElement>("[autofocus]"), (field): [HTMLElement] => [field])]) {
      // A page that is scrolled already, as after a reload, stays where it is.
      focus.call(field, scrollX || scrollY ? { ...how, preventScroll: true } : how);
      if (document.activeElement === document.body) continue;
      caretIn = document.activeElement;
      opened();
      return true;
    }
    return false;
  };
  HTMLElement.prototype.focus = noted;
  // A task later: by then the script of an app that took the keyboard itself is through, and its field has the caret, and
  // where the person came with Tab, the browser has gone to the first field.
  window.addEventListener("focus", () => setTimeout(putCaret));
  // The app's next page has the keyboard from its start.
  document.addEventListener("DOMContentLoaded", putCaret);
  // When Alto returns the keyboard to this page, put the caret back in the field the person just left.
  let caret: { field: HTMLElement; at: number } | undefined;
  window.addEventListener("focusout", (e) => {
    const field = e.composedPath()[0];
    caret = field instanceof HTMLElement && (field.isContentEditable || field.matches("input, textarea")) ? { field, at: performance.now() } : undefined;
  }, true);
  window.addEventListener("message", (e) => {
    if (wrongParent(e) || e.data?.type !== "alto:restore-caret" || !caret) return;
    const { field, at } = caret;
    caret = undefined;
    if (performance.now() - at < 500 && field.isConnected && document.hasFocus() && document.activeElement === document.body) field.focus({ preventScroll: true });
  });
  // The assistant's panel takes the focus, and the browser forgets the field that had it here. As the focus comes back to
  // this page, so does the field's, unless the person pressed somewhere themselves. The panel may load first, so it is
  // given a few seconds to take it.
  const comeBack = () => {
    const field = document.activeElement;
    if (!(field instanceof HTMLElement) || field === document.body) return;
    const left = () => {
      let pressed = false;
      const press = () => (pressed = true);
      window.addEventListener("pointerdown", press, true);
      window.addEventListener("focus", () => setTimeout(() => {
        window.removeEventListener("pointerdown", press, true);
        if (!pressed && field.isConnected && document.activeElement === document.body) field.focus({ preventScroll: true });
      }), { once: true });
    };
    window.addEventListener("blur", left, { once: true });
    setTimeout(() => window.removeEventListener("blur", left), 5000);
  };
  const toShell = (e: KeyboardEvent) => {
    if (!shellKey(e) || e.defaultPrevented) return;
    if (saveKey(e)) e.preventDefault();
    if (e.repeat) return;
    if (assistantKey(e)) comeBack();
    post({ type: saveKey(e) ? "alto:save-key" : "alto:assistant-key" });
  };
  window.addEventListener(
    "keydown",
    (e) => {
      if (!shellKey(e)) return;
      window.removeEventListener("keydown", toShell);
      window.addEventListener("keydown", toShell, { once: true });
    },
    true,
  );
  // A link to another site would take this frame there, which the shell's page refuses, and the app would be gone. The
  // person's click on one opens it as alto.openExternal(url) does instead, by the shell's rules, and the app stays. Never a
  // script's click. A link with a target of its own the browser opens in a tab itself, and so one clicked with ⌘, Ctrl,
  // Shift or the middle button, but in WebKit: it checks those against the shell's page too, and opens nothing.
  // A link to Alto itself, in Alto, goes to the shell whatever its target and however it is clicked: people write them for
  // each other, and only the shell knows which of its pages a link may open. Another site that shows the app keeps
  // its own links as they are. One with a name or password in it (https://alto-os.com@evil.example) reads like another
  // site's and opens nowhere. Alto's shell hears of it, refuses it and says so (external-link.ts externalUrl); another
  // site doesn't, as it may open what it is asked to (@alto-os/host up to 0.0.7 does).
  // A link to one of the app's own pages is the browser's, except two kinds in Alto. One that opens in a new tab goes to the
  // shell, which opens the file on that page at Alto's own address (sandbox.ts pageAddress): browsers keep what this origin
  // stores in Alto apart from what it stores in a tab, so a tab at this origin has no app. One to _top or _parent opens in
  // this frame. Another site has no address for an app's page, so there both stay the browser's.
  // The app has the last word, as with the keys above (link-click.ts). One that gets past it goes as a script's (`leaves`).
  const LINK = "alto:link";
  const inAlto = ["https://alto-os.com", "https://appos.assistant-ui.workers.dev", "http://localhost:10031"].includes(target);
  const isNamed = (url: URL) => /^https?:$/.test(url.protocol) && !!(url.username || url.password);
  const openAway = (url: URL) => {
    if (isNamed(url) && !inAlto) send("warn", ["A link wasn't opened: its address has a name or password in front of the host."]);
    else post({ type: "alto:open-external", id: LINK, url: url.href });
  };
  /** Whether to ask the browser to hand the address to another program. Alto for Mac passes on only mailto: and tel:
   * (forProgram in assistant-ui/harness-sdk's apps/alto-desktop/src/rules.ts). The iPhone app and the local Mac preview
   * use Origin.opensInAnotherApp (apps/ios/Alto/origin.swift). */
  const isProgram = (url: URL) => !/^(https?|blob|data|about|javascript|file|chrome|view-source):$/.test(url.protocol);
  /** In a new tab, by the browser's pop-up rules, which ask for a press. */
  const openTab = (url: URL) => void window.open(url.href, "_blank", "noopener,noreferrer");
  const hrefOf = (el: Element) => el.getAttribute("href") ?? el.getAttributeNS("http://www.w3.org/1999/xlink", "href");
  const targetOf = (own: string | null) => own ?? document.querySelector("base[target]")?.getAttribute("target") ?? "";
  /** Whether that is this frame: _top and _parent do nothing in it. */
  const isHere = (name: string) => /^(_self|_top|_parent)?$/i.test(name);
  const webkit = "GestureEvent" in window;
  const clicked = (e: MouseEvent) => {
    if (!e.isTrusted) return;
    // Ctrl isn't for a new tab in Safari: a Control-click there is a click too where the page prevents its menu.
    const wantsTab = e.button === 1 || e.metaKey || (e.ctrlKey && !webkit) || e.shiftKey;
    const tab = !webkit && (wantsTab || e.altKey);
    linkClick(e, (link) => {
      const name = targetOf(link.getAttribute("target"));
      const here = isHere(name);
      const url = URL.parse(hrefOf(link) ?? "", link.baseURI);
      if (inAlto && url?.origin === location.origin && /^https?:$/.test(url.protocol)) {
        // With Alt alone it is a download, as with `download` (downloads.ts). Another name may be a frame's in the app's page.
        if (link.hasAttribute("download") || (e.altKey && !wantsTab)) return;
        const away = wantsTab || (!here && ![...document.getElementsByName(name)].some((el) => "contentWindow" in el));
        if (!away && !/^_(top|parent)$/i.test(name)) return;
        e.preventDefault();
        if (away) post({ type: "alto:open-external", id: LINK, url: url.href });
        else location.assign(url.href);
        return;
      }
      if (!url || (!isNamed(url) && !(inAlto && url.origin === target) && (tab || !here))) return;
      // Another program's (vscode:, mailto:): a page whose policy names what its frames show, as Alto's does, refuses it here
      // as it does another site, and in Chromium the app would be gone. In a new tab the browser hands it to the person's own
      // program, by its own rules. Chrome leaves no empty tab behind, Firefox does where there is no such program; whether
      // Safari does isn't known. So on another site, which may refuse nothing, Firefox and Safari follow it in this frame,
      // all but mail and calls.
      const program = isProgram(url) && (inAlto || "userAgentData" in navigator || /^(mailto|tel):$/.test(url.protocol));
      if (!program && (!/^https?:$/.test(url.protocol) || url.origin === location.origin)) return;
      e.preventDefault();
      if (program) openTab(url);
      else openAway(url);
    });
  };
  for (const type of ["click", "auxclick"] as const) window.addEventListener(type, clicked, true);
  // A form to another site would take the frame there too. One the person sends opens in a new tab with its fields, and the
  // app stays: the browser does that itself for a form with target="_blank", so it has that while it is sent. One to a page
  // of the app's own, to _top or _parent, opens in this frame, as such a link does.
  // In Alto that holds too for one the app sends within seconds of the press, say once its server checked it. On another
  // site that one goes there in the frame as before: Safari's pop-up blocker would open no tab for it.
  let pressing = false;
  const sent = (e: SubmitEvent) => {
    if (!e.isTrusted || !(pressing || (inAlto && navigator.userActivation?.isActive))) return;
    linkClick(e, (form) => {
      // Never form.action: a field of that name takes its place.
      const said = (name: string) => e.submitter?.getAttribute(`form${name}`) ?? form.getAttribute(name);
      const url = URL.parse(said("action") || location.href, form.baseURI);
      if (!url || !/^https?:$/.test(url.protocol) || /^dialog$/i.test(said("method") ?? "")) return;
      const away = url.origin !== location.origin;
      if (away && isNamed(url)) {
        e.preventDefault();
        return openAway(url);
      }
      const name = targetOf(said("target"));
      if (away ? !isHere(name) : !inAlto || !/^_(top|parent)$/i.test(name)) return;
      const [at, attribute] = e.submitter ? [e.submitter, "formtarget"] : [form, "target"];
      const was = at.getAttribute(attribute);
      at.setAttribute(attribute, away ? "_blank" : "_self");
      // The browser reads it as this event ends.
      setTimeout(() => (was === null ? at.removeAttribute(attribute) : at.setAttribute(attribute, was)));
    });
  };
  window.addEventListener("submit", sent, true);
  // So would a script (location.href, form.submit()). In Alto the page stays, and the shell opens the address by its rules,
  // which ask for a press. Another program's opens as a link to it does, and so does a file's blob: address, which the
  // browser saves or shows there. Firefox tells of no step to another program: nothing opens, and the page stays.
  // On another site the frame may really go there, say to a sign-in page of the app's own.
  const navigation = inAlto ? (window as { navigation?: Navigation }).navigation : undefined;
  const leaves = (e: NavigateEvent) => {
    const url = URL.parse(e.destination.url);
    if (e.defaultPrevented || !url) return;
    // A link with `download` takes the frame nowhere.
    const tab = isProgram(url) || (url.protocol === "blob:" && e.downloadRequest === null);
    if (!tab && (!/^https?:$/.test(url.protocol) || url.origin === location.origin)) return;
    e.preventDefault();
    if (tab) openTab(url);
    // The address alone would open without what the form holds.
    else if (e.formData) send("warn", [`A form wasn't sent: a script's POST to another site needs target="_blank" and the person's press.`]);
    else openAway(url);
  };
  navigation?.addEventListener("navigate", leaves);
  // At each press. The app has the last word on a script's too, so that listener goes after all of its own. And a form in
  // an open shadow root is heard there, as no submit event leaves one.
  const atPress = (e: Event) => {
    pressing ||= e.isTrusted;
    setTimeout(() => (pressing = false));
    navigation?.removeEventListener("navigate", leaves);
    navigation?.addEventListener("navigate", leaves);
    for (const at of e.composedPath()) if (at instanceof ShadowRoot) at.addEventListener("submit", sent as EventListener, true);
  };
  for (const type of ["click", "keypress"]) window.addEventListener(type, atPress, { capture: true, passive: true });
  // One the shell didn't open says why in the app's log.
  window.addEventListener("message", (e) => {
    if (wrongParent(e)) return;
    const d = e.data as { type?: unknown; id?: unknown; error?: unknown; message?: unknown } | null;
    if (d?.type === "alto:open-external:reply" && d.id === LINK && d.error) send("warn", [`A link wasn't opened: ${d.message}`]);
  });
  // A shell that shows this page in a tab or beside it owns the page's history (alto:own-history): each step of the app's
  // (pushState, a # link, location.hash, a link to another of its pages) is a step of the shell's (alto:location with
  // push and the state), and the frame keeps one entry. Back and Forward then reach the app's pages after the shell
  // removes the frame (a hibernated tab, a reload, another site): the shell opens it again on the step's page. An entry
  // of the frame's own would be lost with it: Back then does nothing, or in WebKit empties the new frame. `owned` in
  // each report lets the shell say so to a page that just loaded (`loaded`: its first report). `from`: how far the page
  // left was scrolled. `replaced`: the app put this page or state in place of the last (replaceState, location.replace()).
  // Behind another tab the history is the frame's again, and only this tells it from an entry the app adds there.
  let shellHistory = false;
  let shellPages = false;
  /** Where the page goes for a step of the shell's: its first report from there is that step. */
  let stepping: string | undefined;
  /** How this page was loaded: "reload", "back_forward", or anything else. */
  const loadType = (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type;
  let from: [number, number] | undefined;
  let before: [number, number] | undefined;
  /**
   * What a page leaves for the next one in its frame as it goes, whoever sends it on (Chromium takes the frame Back or
   * Forward by itself, and the page hears nothing): the step it goes to (`to`), if it is one, and `from`. What it tells
   * the shell then (off) may arrive once it is gone, and the shell takes no message without a sender.
   */
  const LEFT = "alto:left";
  try {
    const left = JSON.parse(sessionStorage.getItem(LEFT) ?? "null") as { to?: string; from?: [number, number] } | null;
    if (left) sessionStorage.removeItem(LEFT);
    if (left?.to === location.href) stepping = left.to;
    from = before = left?.from;
  } catch {
    // Storage off: the message alone says it.
  }
  /** Where the page was last seen: once the shell hides a frame it replaces, its page says 0. */
  let seen = [0, 0];
  window.addEventListener("scroll", () => (seen = [scrollX, scrollY]), { passive: true });
  window.addEventListener("pagehide", () => {
    // What a router saves now by currentEntry.index (Vue Router: the scroll), the next page looks for by the browser's own.
    entries.length = 0;
    if (!shellHistory) return;
    try {
      sessionStorage.setItem(LEFT, JSON.stringify({ to: stepping, from: seen }));
    } catch {
      // As above.
    }
  });
  const leave = () => (from = [scrollX, scrollY]);
  const nav = (window as { navigation?: Navigation }).navigation;
  /** A step's state: history.state, and with it window.navigation's own where the app gave it one. */
  const NAV = "alto:navigation";
  const stateNow = (): unknown => {
    const own = nav?.currentEntry?.getState();
    return own === undefined ? history.state : { [NAV]: own, state: history.state };
  };
  /** Off to another page of the app's, which says where it is as it loads. */
  const off = (to: URL) => post({ type: "alto:location", path: to.pathname + to.search + to.hash, owned: true, leaving: true, from });
  const where = (push = false, loaded = false, replaced = false) => {
    push ||= location.href === stepping;
    if (push) stepping = undefined;
    const left = from;
    from = undefined;
    post({
      type: "alto:location",
      path: location.pathname + location.search + location.hash,
      owned: shellHistory,
      loaded,
      ...(loaded && loadType === "back_forward" ? { returned: Date.now() - performance.now() } : {}),
      // A link, a form or location made this load: without window.navigation, `replaced` doesn't say.
      ...(loaded && loadType === "navigate" ? { navigated: true } : {}),
      // Also once it is told to stop, as its tab goes behind another: the step it comes back to is compared with it. And at
      // once after a page whose history the shell owned (it left `before`): one the app loaded again still has its step's
      // state, and the shell needn't give it that.
      ...(shellHistory || shellPages || (loaded && before) ? { state: stateNow() } : {}),
      ...(push ? { push: true } : replaced ? { replaced: true } : {}),
      ...(left ? { from: left } : {}),
    });
  };
  where(false, true, nav?.activation?.navigationType === "replace");
  const pushState = history.pushState;
  const replaceState = history.replaceState;
  /** What moves the page now tells the shell itself, or is no step. `push`: it adds a step of the app's. */
  let quiet: { push: boolean } | undefined;
  const quietly = <T>(move: () => T, push = false): T => {
    const was = quiet;
    quiet = { push };
    try {
      return move();
    } finally {
      quiet = was;
    }
  };
  for (const name of ["pushState", "replaceState"] as const) {
    const original = history[name];
    history[name] = function (this: History, ...args: Parameters<History["pushState"]>) {
      const push = name === "pushState" && shellHistory;
      const was = location.href;
      const at: [number, number] = [scrollX, scrollY];
      const result = quietly(() => (push ? replaceState : original).apply(this, args), push);
      if (push || location.href !== was) from = at;
      where(push, false, name === "replaceState");
      return result;
    } as History["pushState"];
  }
  window.addEventListener("popstate", () => where());
  window.addEventListener("hashchange", () => where());
  // Every other step goes in place of the page's entry too, and the app sees it as one that replaces. A form's post and
  // a download stay the browser's, as does every step in a browser without the Navigation API (Safari before 26.2).
  let steps: number[] = [];
  /**
   * Whether going to `to` is a step the shell takes: then it is told, and the page goes there in place. Any other is an
   * entry of the frame's own: Back over it moves the frame alone, and the shell's step doesn't change.
   */
  const taken = (to: string, sameDocument: boolean) => {
    const url = URL.parse(to, document.baseURI);
    if (!shellHistory || url?.origin !== location.origin || cleanPath(url.pathname + url.search + url.hash) === undefined) return false;
    const inPage = url.hash !== "" && url.href.split("#")[0] === location.href.split("#")[0];
    if (!inPage && (sameDocument || !shellPages)) return false;
    // WebKit drops a step taken in place, without a word, after 100 in 10 seconds: this many stay the browser's.
    const from = performance.now() - 10_000;
    steps = steps.filter((at) => at > from);
    if (steps.length >= 60) return false;
    steps.push(performance.now());
    leave();
    stepping = url.href;
    if (!inPage) off(url);
    return true;
  };
  /**
   * The step the shell moves the page to (alto:navigate), by replaceState: `asked` till the browser offers it to the app,
   * `moving` till the page is there. window.navigation says of it what it says of Back and Forward in a tab (`type`), as a
   * router takes any replace for its own. `by`: how far it lies from the last step. `state`: window.navigation's own.
   */
  let asked: { by: number; type: NavigationType; state: unknown; info: unknown; there: boolean } | undefined;
  let moving: typeof asked;
  /** The address of the page the shell loads here. */
  let loading: string | undefined;
  /** Who waits for navigation.back(), forward() or traverseTo(). */
  const waits: { id: string; by: number; info: unknown; end: (entry: Promise<NavigationHistoryEntry>) => void; reject: (error: DOMException) => void }[] = [];
  // A step nobody asked for has a null id. Only an older shell leaves it out, so match by distance there.
  const take = (id: unknown, by?: number) => {
    const at = waits.findIndex((one) => id === undefined ? one.by === by : one.id === id);
    return at < 0 ? undefined : waits.splice(at, 1)[0];
  };
  /**
   * The steps this page has seen, by their place in the shell's history: what window.navigation tells the app of as its
   * entries, for the frame has one. An entry that was replaced still tells its address and state.
   */
  const entries: NavigationHistoryEntry[] = [];
  /**
   * The page's own place among them, with room for the steps before it. Counted, not looked up: WebKit makes the page's
   * entry anew whenever the page around it takes a step.
   */
  let place = 100;
  if (nav) {
    const say = (of: object, as: Record<string, unknown>) => {
      for (const key in as) Object.defineProperty(of, key, { value: as[key], configurable: true });
    };
    const navigate = nav.navigate;
    nav.navigate = function (this: Navigation, url: string | URL, options?: NavigationNavigateOptions) {
      const step = options?.history !== "replace" && URL.parse(String(url), document.baseURI)?.href !== location.href && taken(String(url), false);
      const go = () => navigate.call(this, url, step ? { ...options, history: "replace" } : options);
      // React shows that a transition takes long by a navigation to where the page is, which every router is to pass over.
      // It takes history.state away: the step keeps its own.
      return options?.info === "react-transition" ? quietly(go) : go();
    };
    nav.addEventListener("navigate", (e) => {
      // The app loads its page again: the browser puts its scroll back.
      if (e.navigationType === "reload" && shellHistory) restores.set.call(history, restoration);
      // As in a tab, no router of this page's keeps out the one the shell loads.
      if (e.destination.url === loading && e.navigationType !== "push") return e.stopImmediatePropagation();
      // Each navigation ends the one before it.
      moving = asked;
      asked = undefined;
      if (moving) {
        const { by, type, state, info } = moving;
        const { url } = e.destination;
        const step = entries[place + by];
        say(e, { navigationType: type, hashChange: url !== location.href && url.split("#")[0] === location.href.split("#")[0], info });
        say(e.destination, { key: step?.key ?? "", id: step?.id ?? "", index: Object.values(entries.slice(0, place + by)).length, getState: () => structuredClone(state) });
        return;
      }
      if (e.navigationType !== "push" || !e.cancelable || e.formData || e.downloadRequest !== null || !taken(e.destination.url, e.destination.sameDocument)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // A # keeps the step's own state, which only Firefox says here.
      navigate.call(nav, e.destination.url, { history: "replace", state: (e.hashChange ? nav.currentEntry! : e.destination).getState(), info: e.info });
    });
    nav.addEventListener("currententrychange", (e) => {
      const type = e.navigationType;
      if (type === null) {
        // The step has a new state. The one the shell gives back with a step (below) is no word of the app's, and what the
        // app says of a page as the shell takes it to another step comes too late: the shell is past that page's.
        if (!moving) where(false, false, true);
        else if (moving.there) e.stopImmediatePropagation();
        return;
      }
      const now = nav.currentEntry!;
      const push = !moving && (quiet?.push || type === "push" || location.href === stepping);
      if (entries.length) {
        entries[place] = e.from;
        const at = type === "traverse" ? entries.indexOf(now) : place + (moving?.by ?? Number(push));
        if (at >= 0) place = at;
        if (push) {
          entries.length = place;
          // The browser keeps no more either.
          delete entries[place - 50];
        }
        const step = entries[place];
        // To the browser they are all one entry.
        say(now, { key: step?.key ?? now.id, id: (moving && step?.id) ?? now.id });
        entries[place] = now;
      }
      if (moving) {
        moving.there = true;
        say(e, { navigationType: moving.type });
        if (nav.transition) say(nav.transition, { navigationType: moving.type });
        if (moving.state !== undefined) nav.updateCurrentEntry({ state: moving.state });
        moving = undefined;
      } else if (!quiet && type !== "traverse") {
        // A step is there: a #, a page the app shows itself (intercept()), or one in place of its page's. The frame's own
        // Back comes with a popstate, which tells it.
        where(false, false, type === "replace");
      }
    });
    const inOrder = () => {
      entries[place] = nav.currentEntry!;
      return Object.values(entries);
    };
    const tell = <T extends object>(of: T, name: string, how: (it: T) => unknown) => {
      const { get } = Object.getOwnPropertyDescriptor(of, name)!;
      Object.defineProperty(of, name, { configurable: true, enumerable: true, get(this: T) { return entries.length ? how(this) : get!.call(this); } });
    };
    tell(NavigationHistoryEntry.prototype, "index", (entry) => inOrder().indexOf(entry));
    tell(Navigation.prototype, "canGoBack", () => inOrder()[0] !== nav.currentEntry);
    tell(Navigation.prototype, "canGoForward", () => inOrder().at(-1) !== nav.currentEntry);
    const { entries: all, back, forward, traverseTo } = nav;
    nav.entries = () => (entries.length ? inOrder() : all.call(nav));
    const goes = (n: number, options?: NavigationOptions): NavigationResult => {
      const committed = new Promise<NavigationHistoryEntry>((end, reject) => {
        if (!n) return end(nav.currentEntry!);
        const id = crypto.randomUUID();
        waits.push({ id, by: n, info: options?.info, end, reject });
        by(n, id);
      });
      const finished = committed.then((entry) => nav.transition?.finished.then(() => entry) ?? entry);
      finished.catch(() => {});
      return { committed, finished };
    };
    nav.back = (options) => (shellHistory && shellPages ? goes(-1, options) : back.call(nav, options));
    nav.forward = (options) => (shellHistory && shellPages ? goes(1, options) : forward.call(nav, options));
    nav.traverseTo = (key, options) => {
      const at = shellHistory && shellPages ? entries.indexOf(inOrder().find((entry) => entry.key === key)!) : -1;
      return at >= 0 ? goes(at - place, options) : traverseTo.call(nav, key, options);
    };
  }
  // The app's own Back: Chromium lets no sandboxed frame move the page around it, whose steps these are.
  const go = history.go;
  const by = (n: number, id?: string) => {
    if (!shellHistory || !shellPages || !n) return go.call(history, n);
    post({ type: "alto:location", path: location.pathname + location.search + location.hash, owned: true, by: n, ...(id && { id }) });
  };
  history.go = (n) => by(Math.trunc(Number(n)) || 0);
  history.back = () => by(-1);
  history.forward = () => by(1);
  // The browser's own scroll on Back is by the frame's entries, so it is off while the steps are the shell's
  // (scrollBack). The app reads and sets its own word for it.
  const restores = Object.getOwnPropertyDescriptor(History.prototype, "scrollRestoration") as { get(): ScrollRestoration; set(to: ScrollRestoration): void };
  let restoration: ScrollRestoration = "auto";
  Object.defineProperty(history, "scrollRestoration", {
    configurable: true,
    enumerable: true,
    get: () => restoration,
    set: (to: unknown) => {
      if (to !== "auto" && to !== "manual") return;
      restoration = to;
      if (!shellHistory) restores.set.call(history, to);
    },
  });
  const owns = (own: boolean) => {
    shellHistory = own;
    restores.set.call(history, own ? "manual" : restoration);
    // Chromium's own list has the pages before this one too, Alto's boot page among them.
    if (own && nav && !entries.length) entries[place] = nav.currentEntry!;
  };
  /** Scrolls where the page was when the person left it, as the browser's own Back does, unless the app does that itself, which it may say only as it starts. */
  const scrollBack = (to: unknown) => {
    if (!Array.isArray(to) || !to.every(Number.isFinite)) return;
    const [left, top] = to as [number, number];
    const put = () => restoration !== "manual" && window.scrollTo({ left, top, behavior: "instant" });
    put();
    if (document.readyState !== "complete") window.addEventListener("load", put, { once: true });
    else requestAnimationFrame(put);
  };
  // The app loaded its page again: WebKit doesn't put a frame's scroll back then.
  if (loadType === "reload") scrollBack(before);
  window.addEventListener("message", (e) => {
    if (wrongParent(e)) return;
    const d = e.data as { type?: unknown; own?: unknown; pages?: unknown; scroll?: unknown; ask?: unknown } | null;
    if (!d || d.type !== "alto:own-history" || typeof d.own !== "boolean") return;
    shellPages = d.pages === true;
    if (d.own === shellHistory && d.ask !== true) return;
    // Its tab goes behind another: where it was, should it sleep there.
    if (!d.own) leave();
    owns(d.own);
    where();
    scrollBack(d.scroll);
  });
  // The page's first contentful paint: the shell shows the frame then rather than waiting on slow subresources at
  // window.load. Sent only once DOMContentLoaded has run so startup module and deferred scripts calling
  // alto.delayShow() queue their alto:hold message first (workers/dashboard/src/runtime/sandbox/sandbox.ts launch), in
  // a frame in view a second after the paint at the latest. "interactive" isn't enough: they run in that state. Each
  // wait adds a listener of its own, which runs after those the page added before, so a hold taken in one of them
  // counts too; a promise would settle ahead of them. A page that stops its own loading never fires the event: it goes
  // straight to "complete".
  let started = false;
  const afterDomReady = (fn: () => void) => {
    if (started || document.readyState === "complete") fn();
    else window.addEventListener("DOMContentLoaded", fn, { once: true });
  };
  afterDomReady(() => (started = true));
  // Where the shell keeps the frame out of sight till then (alto:unseen), the word then goes `later` twice, a frame's
  // time each: for a hold taken in the first render those scripts ask for, or in its effects (React's come after
  // DOMContentLoaded).
  let unseen = false;
  const later = (then: () => void) => window.setTimeout(then, 16);
  const reportsPaint = globalThis.PerformanceObserver?.supportedEntryTypes?.includes("paint");
  let paintSent = false;
  const painted = () => {
    if (paintSent) return;
    paintSent = true;
    post({ type: "alto:painted" });
  };
  if (reportsPaint) {
    try {
      const paints = new PerformanceObserver((list) => {
        if (!list.getEntries().some((e) => e.name === "first-contentful-paint")) return;
        paints.disconnect();
        afterDomReady(unseen ? () => later(() => later(painted)) : painted);
        // The event waits for every such script, also one whose server hangs, and Firefox never fires it after
        // document.open(). A second is enough for 1.5 MB of the app's own: that has run 0.1 to 0.3 s after the paint on
        // a laptop, and within 0.5 s in Chrome slowed down six times, like a slow phone. A hold taken later is missed.
        if (!unseen) window.setTimeout(painted, 1000);
      });
      paints.observe({ type: "paint", buffered: true });
    } catch {
      // The shell has a timeout if observation fails.
    }
  } else lookForContent(requestAnimationFrame);
  // WebKit exposes paint timing on the top page but not in the app frame. Once DOMContentLoaded runs, let visible
  // text or a loaded image go through a rendering frame (`next`) without waiting on window.load. Empty pages still get
  // the shell's timeout and holds still apply.
  function lookForContent(next: (then: () => void) => number) {
    if (typeof Element.prototype.checkVisibility !== "function") return;
    afterDomReady(() => {
      let frame: number | undefined;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const schedule = () => { frame ??= next(check); };
      const changes = new MutationObserver(schedule);
      const onWindowLoad = () => {
        clearTimeout(timeout);
        timeout = setTimeout(stop, 1500);
      };
      const stop = () => {
        changes.disconnect();
        document.removeEventListener("load", schedule, true);
        window.removeEventListener("load", onWindowLoad);
        clearTimeout(timeout);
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
            next(painted);
            return;
          }
        }
      };
      timeout = setTimeout(stop, 5000);
      if (document.readyState === "complete") onWindowLoad();
      else window.addEventListener("load", onWindowLoad, { once: true });
      changes.observe(document, { subtree: true, childList: true, characterData: true, attributeFilter: ["class", "style", "hidden"] });
      document.addEventListener("load", schedule, true);
      schedule();
    });
  }
  // In a frame the shell hides, Chrome and Firefox report no paint and run few frames or none, so the page looks for its
  // content on timers. With `load` its load will do too, whatever the page shows: said without `painted`, as it may be
  // empty (watchBlank). WebKit's look goes on in a hidden frame, but finds nothing in one without a size (display: none).
  window.addEventListener("message", (e) => {
    const d = e.data as { type?: unknown; load?: unknown } | null;
    if (unseen || wrongParent(e) || d?.type !== "alto:unseen" || (!reportsPaint && innerWidth)) return;
    unseen = true;
    lookForContent(later);
    if (d.load !== true) return;
    const loaded = () => later(() => later(() => post({ type: "alto:painted" })));
    if (document.readyState === "complete") loaded();
    else window.addEventListener("load", loaded, { once: true });
  });
  // The page's height with what scrolls in it, in CSS pixels, for the shell's print styles. Said ahead: a browser can lay
  // the shell out for paper before a page asked at `beforeprint` has answered. Counted: the document, <main>, what holds
  // it, and a text box in <main> that scrolls and is more than half the window high; or <main> on paper
  // (paper-height.ts), where that is higher. At most what <main> says in data-paper-most, where an app draws less for
  // paper than it scrolls: no empty sheets come after that. Measured half a second after the last added or removed node,
  // input, size change or font.
  // Laying a long <main> out for paper holds up what the person types by a fifth of a second and more. So that waits
  // until three seconds after their last letter, or till they press ⌘P or the pointer leaves the page, as for the
  // browser's menu; meanwhile <main> is as much higher on paper as it last was.
  let measuring: ReturnType<typeof setTimeout> | undefined;
  /** When they last pressed a key, but for a shortcut. */
  let typed = -Infinity;
  /** How much higher <main> was on paper than what scrolls. */
  let more = 0;
  const measured = new WeakSet<Element>();
  const paper = onPaper();
  const sizes = new ResizeObserver(() => measure());
  const nodes = new MutationObserver(() => measure());
  const size = () => {
    const main = document.querySelector("main");
    const boxes: Element[] = [...(main?.querySelectorAll("textarea") ?? [])].filter((box) => box.clientHeight > innerHeight / 2 && box.scrollHeight > box.clientHeight);
    // With such a text box the page is an editor, and a copy would take long.
    const sheet = boxes.length ? null : main;
    for (let el: Element | null = main ?? document.documentElement; el; el = el.parentElement) boxes.push(el);
    const height = innerHeight + Math.max(...boxes.map((el) => el.scrollHeight - el.clientHeight));
    const wait = sheet ? typed + 3000 - performance.now() : 0;
    measuring = undefined;
    if (wait > 0) measuring = setTimeout(size, wait);
    else more = sheet ? Math.max(0, paper(sheet) - height) : 0;
    // The copy it measured is no change of the page's.
    nodes.takeRecords();
    const most = Number(main?.dataset.paperMost) || Infinity;
    post({ type: "alto:page-size", height: Math.min(most, height + more) });
    for (const el of [document.documentElement, document.body, main, ...(main?.children ?? [])])
      if (el && !measured.has(el)) sizes.observe((measured.add(el), el));
  };
  const measure = () => {
    clearTimeout(measuring);
    measuring = setTimeout(size, 500);
  };
  nodes.observe(document, { childList: true, subtree: true });
  for (const type of ["input", "resize"]) window.addEventListener(type, measure, { capture: true, passive: true });
  window.addEventListener(
    "keydown",
    (e) => {
      const shortcut = (e.metaKey || e.ctrlKey) && !e.altKey;
      typed = shortcut ? -Infinity : performance.now();
      if (!measuring || !shortcut || e.keyCode !== 80) return;
      clearTimeout(measuring);
      size();
    },
    { capture: true, passive: true },
  );
  window.addEventListener(
    "pointerout",
    (e) => {
      if (e.relatedTarget) return;
      typed = -Infinity;
      if (measuring) measure();
    },
    { capture: true, passive: true },
  );
  document.fonts?.addEventListener("loadingdone", measure);
  measure();
  // The margins of the app's IntersectionObservers, which browsers leave out in a frame (observer-margins.ts). Another
  // site may give this one any size and place, so there they stay out.
  if (inAlto) margins(wrongParent);
  // The service worker found this build gone from its host (tellingGone): the shell moves the app to its newest.
  // Whether this build's cold open streamed short (sw.ts keeps it till a page takes it): asked on load, and when the
  // worker says it just did. The page that takes it reports it, with a fixed code and words, so the count is how many
  // opens it happened in; the others get 0.
  const streamReport = () =>
    void navigator.serviceWorker?.ready.then((reg) => {
      if (!reg.active) return;
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = (m) => {
        port1.close();
        if (typeof m.data === "number" && m.data > 0)
          post({ type: "alto:error-report", report: { code: "bundle-stream-incomplete", message: "The app's bundle stopped streaming before its end; the rest is read file by file.", route: location.pathname } });
      };
      reg.active.postMessage({ type: "alto:stream-report" }, [port2]);
    });
  streamReport();
  navigator.serviceWorker?.addEventListener("message", (e) => {
    const type = (e.data as { type?: unknown } | null)?.type;
    if (type === "alto:gone") post({ type: "alto:gone" });
    if (type === "alto:stream-ended") streamReport();
    // While the worker reads or sends something (stayUp in sw/answers.ts), this page's word keeps Firefox from ending it.
    if (type === "alto:keep-alive") (e.source as ServiceWorker | null)?.postMessage({ type });
  });
  // The app's page may not hear its worker until DOMContentLoaded, which waits for scripts the worker may still be
  // reading. Until then the page sends the word unasked in Firefox.
  if (navigator.userAgent.includes("Firefox/")) {
    const unasked = setInterval(() => {
      if (document.readyState === "complete") clearInterval(unasked);
      else navigator.serviceWorker?.controller?.postMessage({ type: "alto:keep-alive" });
    }, 15_000);
    afterDomReady(() => clearInterval(unasked));
  }

  // The shell takes the app to a route after boot: { type: "alto:navigate",
  // path }, from any parent that may open the app (embedders too). A step in
  // history, then a popstate as back and forward give, so the app's router
  // follows. A shell that owns the history (above) took the step itself: the
  // page's one entry moves there, with the step's `state`, and window.navigation
  // says `traverse` (`moving`). `by`: how far the step lies from the last. The popstate is the
  // one location report. Only a path on this origin, "/a?b#c", as
  // app-path.ts checks it: never "//host" or "/\host", a URL, or the
  // sandbox's own /__alto/. Nothing when the page is already
  // there, so an app that handles the message itself with the same meaning
  // moves once. `load`: the step is on another page of the app's than this one, which is loaded.
  window.addEventListener("message", (e) => {
    if (wrongParent(e)) return;
    const d = e.data as { type?: unknown; id?: unknown; path?: unknown; state?: unknown; by?: unknown; load?: unknown; scroll?: unknown; own?: unknown } | null;
    if (d?.type === "alto:location:reply") return take(d.id)?.reject(new DOMException("Alto can't take this history step.", "InvalidStateError"));
    if (!d || d.type !== "alto:navigate") return;
    // A page the browser itself put back for the step may not have heard yet.
    if (d.own === true) owns(true);
    const path = cleanPath(d.path);
    if (path === undefined) return;
    const url = new URL(path, location.href);
    // The shell that owns the history sends a step only when it differs (its state too, or a dropped hash).
    if (!shellHistory && url.pathname + url.search === location.pathname + location.search && (!url.hash || url.hash === location.hash)) return;
    const given = shellHistory ? (d.state as { [NAV]?: unknown; state?: unknown } | null | undefined) : null;
    const own = given?.[NAV];
    const state = (own === undefined ? given : given!.state) ?? null;
    const was = location.href;
    if (shellHistory) leave();
    loading = d.load === true ? url.href : undefined;
    if (loading) {
      off(url);
      // To the same page but for its #, replace() would only scroll.
      if (url.href.split("#")[0] === was.split("#")[0]) {
        quietly(() => replaceState.call(history, state, "", url.href));
        location.reload();
      } else location.replace(url.href);
      return;
    }
    // 0: a page that just loaded gets its step's state. An older shell doesn't say: Back, as most are.
    const by = Number.isSafeInteger(d.by) ? (d.by as number) : -1;
    const waiting = take(d.id, by);
    const step: NonNullable<typeof asked> = { by, type: by || url.href !== was ? "traverse" : "replace", state: own, info: waiting?.info, there: false };
    const move = () => (shellHistory ? replaceState : pushState).call(history, state, "", url.pathname + url.search + url.hash);
    let committed: Promise<unknown> | undefined;
    try {
      if (shellHistory) {
        asked = step;
        move();
        // The app may hold the step back till it is ready for it (intercept()'s precommitHandler), or refuse it.
        if (nav && !step.there) committed = (moving === step && nav.transition?.committed) || Promise.reject(new DOMException("The app stays on its page.", "AbortError"));
      } else quietly(move);
    } catch (error) {
      asked = undefined;
      committed = Promise.reject(error as Error);
    }
    waiting?.end(Promise.resolve(committed).then(() => nav!.currentEntry!));
    const there = () => {
      const transition = nav?.transition;
      window.dispatchEvent(new PopStateEvent("popstate", { state }));
      // As the browser's own Back between two entries a hash apart.
      if (new URL(was).hash !== location.hash) window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: was, newURL: location.href }));
      if (!shellHistory) return;
      const scroll = () => {
        if (d.scroll) return scrollBack(d.scroll);
        // Not known (left before a reload): a step within one page goes to its #, or the top. A page the app loaded again
        // stays where it is: it only gets back a state the browser dropped (window.navigation's own, in WebKit).
        if (was.split("#")[0] !== location.href.split("#")[0] || (step.type === "replace" && loadType === "reload")) return;
        let to: Element | null = null;
        try {
          to = document.getElementById(decodeURIComponent(location.hash.slice(1)));
        } catch {
          // Not a name.
        }
        if (!to) return scrollBack(location.hash ? undefined : [0, 0]);
        if (restoration !== "manual") to.scrollIntoView({ behavior: "instant" });
      };
      // A page the app shows itself (intercept()) is there once its handler is done, and goes to its top then.
      if (transition) transition.finished.then(scroll, () => {});
      else scroll();
    };
    if (!committed) return there();
    committed.then(there, () => {
      if (moving !== step) return;
      // Refused: the page says where it still is.
      moving = undefined;
      where();
    });
  });

  // The shell has a newer build for this frame: what the page still holds (in-use.ts), and whether the app wants a say
  // (`asks`: alto.onRestart, which leaves its answer at "alto:on-restart"). Then, once nothing else waits, its word:
  // `saved` true or false, or none when it left it to Alto or threw (`threw`).
  const inUse = use(() => paintSent);
  const onRestart = () => (window as unknown as Record<string, unknown>)["alto:on-restart"];
  window.addEventListener("message", (e) => {
    if (wrongParent(e)) return;
    const d = e.data as { type?: unknown; id?: unknown; keys?: unknown; wait?: unknown } | null;
    const holds = d?.type === "alto:use" && typeof d.keys === "number";
    if (holds) wordsTill = performance.now() + Math.min(d.keys as number, 10_000);
    if (d && d.type === "alto:use" && typeof d.id === "string") {
      const now = inUse();
      // A caret that putCaret put there, in a page nobody touched, holds no update: the new page gets it the same way.
      const idle = now.untouched && caretIn === document.activeElement ? Infinity : now.idle;
      post({ type: "alto:use:reply", id: d.id, ...now, idle, ...(holds && { keys: true }), loading: undefined, asks: typeof onRestart() === "function" });
    }
    if (d && d.type === "alto:may-restart" && typeof d.id === "string") {
      const { id, wait } = d;
      const answer = (said: { saved?: boolean; threw?: true }) => post({ type: "alto:may-restart:reply", id, ...said });
      void Promise.resolve()
        .then(() => (onRestart() as (wait: unknown) => unknown)(wait))
        .then((saved) => answer(typeof saved === "boolean" ? { saved } : {}), () => answer({ threw: true }));
    }
  });

  // A pinch over this frame that the browser gave the shell instead (forwardFramePinch):
  // the app gets it as the ctrl+wheel it would have had, at the same point.
  window.addEventListener("message", (e) => {
    if (wrongParent(e)) return;
    const d = e.data as { type?: unknown; x?: unknown; y?: unknown; deltaY?: unknown; deltaMode?: unknown } | null;
    if (d && d.type === "alto:pinch-in") {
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
    if (e.origin !== companion || !e.source || !d || d.type !== "alto:companion-hello") return;
    const source = e.source as Window;
    // A direct child frame of this page: never a companion frame someone else placed elsewhere in the tab.
    if (source.parent !== window) return;
    try {
      const res = await fetch(`${path}?have=${encodeURIComponent(String(d.have ?? ""))}${d.record === true ? "&record=1" : ""}`, { cache: "no-store" });
      if (!res.ok) throw new Error(await res.text());
      const companionBundle = JSON.parse(decodeURIComponent(res.headers.get("x-alto-companion") ?? ""));
      const bundle = res.status === 204 ? undefined : await res.arrayBuffer();
      source.postMessage({ type: "alto:companion-bundle", companion: companionBundle, bundle }, companion, bundle ? [bundle] : []);
    } catch (error) {
      source.postMessage({ type: "alto:companion-bundle", error: error instanceof Error ? error.message : String(error) }, companion);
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
    const type = (e.data as { type?: unknown } | null)?.type;
    if (type === "alto:keep-alive") {
      (e.source as ServiceWorker | null)?.postMessage({ type });
      return;
    }
    const port = e.ports[0];
    if (type !== "alto:companion-pin" || !port) return;
    const onReply = (m: MessageEvent) => {
      if (m.source !== window.parent || m.origin !== app || m.data?.type !== "alto:companion-bundle") return;
      window.removeEventListener("message", onReply);
      const record = m.data.companion;
      port.postMessage(record?.kind === "range" ? record.meta?.hash : record?.meta?.bundleHash);
    };
    window.addEventListener("message", onReply);
    window.parent.postMessage({ type: "alto:companion-hello", record: true }, app);
  });
  navigator.serviceWorker.startMessages();
}

/**
 * The companion relay for the app at `app`, as a script. Before it, what hides the worker from the page (hide-worker.ts)
 * and what has the browser keep its cookies (cookies.ts).
 */
export const companionRelayScript = (app: string) => `${hideWorkerScript()}${cookiesScript()}(${companionRelay.toString()})(${JSON.stringify(app)});`;

/**
 * Runs inside every page of the app, its own frames too, before the agent. Chromium has its file dialogs on every `window`,
 * but refuses them unless the page at the top of the tab is on the same origin, whatever the frame is allowed. Where it
 * refuses them, the app doesn't find them, as in Firefox and Safari, and takes the other way it has: a link with
 * `download`, an <input type="file">. Kept free of imports: it is stringified.
 */
function hideFileDialogs() {
  try {
    // Throws for a page on any other origin.
    if (window.top!.location.origin === location.origin) return;
  } catch {
    // In Alto, or on a site that embeds the app.
  }
  for (const name of ["showOpenFilePicker", "showSaveFilePicker", "showDirectoryPicker"]) Reflect.deleteProperty(window, name);
}

/**
 * The agent, for an origin opened for `parent` (none recorded: null), and with `companion` (the app's companion origin)
 * the companionResponder, as one script's source. The links to the app's files (downloads.ts) come with it, and before it
 * what Firefox needs for a fetch with `keepalive` (keepalive.ts), what hides the worker (hide-worker.ts) and the file
 * dialogs from the app, what lets an EventSource connect again (event-source.ts), and what has the browser keep the app's
 * cookies (cookies.ts).
 */
export function agentSource(parent: string | null, companion?: string): string {
  const agent = `(${altoAgent.toString()})(${JSON.stringify(parent)}, (raw) => (${checkAppPath.toString()})(raw, ${JSON.stringify(RESERVED_PREFIX)}), ${JSON.stringify(FRAME_TOKEN_KEY)}, ${watchSlowSpots.toString()}, ${watchPageReports.toString()}, ${watchUse.toString()}, ${watchBlank.toString()}, ${atLinkClick.toString()}, ${postToShell.toString()}, ${keepMargins.toString()}, ${paperHeight.toString()}, ${watchFront.toString()}, ${keepCaret.toString()});`;
  // After the agent, which throws on a page it stops: that page answers nobody.
  const responder = companion ? `(${companionResponder.toString()})(${JSON.stringify(companion)}, ${JSON.stringify(COMPANION_PATH)});` : "";
  return keepaliveScript() + hideWorkerScript() + `(${hideFileDialogs.toString()})();` + eventSourceScript() + cookiesScript() + agent + downloadsScript() + responder;
}
