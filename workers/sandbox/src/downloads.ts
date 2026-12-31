// A link with `download` to a file of the app's. Chromium and WebKit ask the network for one, never the service worker,
// and the sandbox's server has no app's files. So the page's script takes the click and the service worker (sw.ts)
// hands it the file, checked as every other; where no script runs ("Save link as…", a page without the agent), the
// server answers 404, never its own page under the file's name. Firefox asks the service worker, but a file that isn't
// there would be the app's page under its name, so it goes the same way.
//
// WebKit and Firefox also check a download of a blob: or data: link in a frame against frame-src of the pages above it, and
// refuse it in Alto and on any site whose policy names only the sandbox. So there every file a page saves, one the app made
// itself too, comes from an address of the app's own origin, which such a policy allows: the service worker's (give).
import { HANDED_PREFIX, NOT_SAVED_PATH, RESERVED_PREFIX } from "./config.ts";
import { atLinkClick } from "./link-click.ts";

/** What the service worker answers alto:save-file with: the file, and the name its own headers give it; or why not. */
export type SavedFile = { blob: Blob; name?: string } | { error: string };

/**
 * Runs inside every page of the app that the agent let run (inject.ts), the app's own frames too; kept free of imports,
 * as the agent is: it is stringified. A click on a link with `download` to this origin, the person's or a script's, on a
 * link in the page or one that never was, saves what the service worker gives. Asked by message, not by fetch, which
 * the app's own Content-Security-Policy may refuse while it lets a download be. A click the app prevents is its own
 * (link-click.ts). But in Chromium, an app's own blob: and data: links with `download` are taken too.
 */
export function watchDownloads(reserved: string, notSaved: string, handed: string, linkClick: typeof atLinkClick) {
  if (!navigator.serviceWorker) return;
  const save = (href: string, name: string) => {
    const link = document.createElement("a");
    link.href = href;
    link.download = name;
    link.click();
  };
  const ask = async <T>(message: object): Promise<T | { error: string }> => {
    const worker = (await navigator.serviceWorker.ready).active;
    return new Promise((resolve) => {
      const { port1, port2 } = new MessageChannel();
      const done = (answer: T | { error: string }) => {
        clearTimeout(timer);
        port1.close();
        resolve(answer);
      };
      // Chrome allows the worker's message event five minutes, and Firefox one, or longer while this page answers the
      // worker (stayUp in sw/answers.ts). In every browser, Alto reports a failed download after five minutes without a
      // reply.
      const timer = setTimeout(() => done({ error: "it took too long" }), 300_000);
      port1.onmessage = (e) => done(e.data as T);
      worker?.postMessage(message, [port2]);
    });
  };
  // Chromium alone has userAgentData, and alone lets a frame save a blob: whatever the policy above it.
  const byBlob = "userAgentData" in navigator;
  // What the app's blob: URLs hold, for as long as they do: its own policy may keep fetch from reading them.
  const blobs = new Map<string, Blob>();
  if (!byBlob) {
    const { createObjectURL, revokeObjectURL } = URL;
    URL.createObjectURL = (of) => {
      const url = createObjectURL.call(URL, of);
      if (of instanceof Blob) blobs.set(url, of);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      blobs.delete(url);
      revokeObjectURL.call(URL, url);
    };
    // The app's own policy may let no frame of its origin be: its files then come to the page itself. The frame is Alto's, so
    // the app hears nothing of it, nor of the service worker's script, which Firefox reports along with it.
    window.addEventListener(
      "securitypolicyviolation",
      (e) => {
        if (e.effectiveDirective !== "frame-src" || !e.blockedURI.startsWith(location.origin + reserved)) return;
        e.stopImmediatePropagation();
        if (!framed || e.disposition === "report" || !e.blockedURI.startsWith(location.origin + handed)) return;
        framed = false;
        goTo(e.blockedURI);
      },
      true,
    );
    // The page's own way there leaves no page: the app doesn't hear that it is left, nor a router that takes its navigations of one.
    window.addEventListener("beforeunload", (e) => handing && e.stopImmediatePropagation());
    (window as unknown as { navigation?: EventTarget }).navigation?.addEventListener("navigate", (e) => {
      const to = URL.parse((e as Event & { destination: { url: string } }).destination.url);
      if (to?.origin === location.origin && to.pathname.startsWith(handed)) e.stopImmediatePropagation();
    });
  }
  const fromData = (href: string): Blob | undefined => {
    const m = /^data:([^,]*),([^#]*)/i.exec(href);
    try {
      if (!m) return undefined;
      const base64 = /;\s*base64\s*$/i.test(m[1]);
      // Percent-encoded bytes, one character each.
      const bytes = unescape(m[2]);
      return new Blob([Uint8Array.from(base64 ? atob(bytes) : bytes, (c) => c.charCodeAt(0))], { type: m[1].replace(/;\s*base64\s*$/i, "") });
    } catch {
      return undefined;
    }
  };
  const failed = (what: string, why: string, name: string) => {
    console.error(`[alto] A download failed: ${what}`, why);
    // The browser's own failed download, in its own place: that address never has a file.
    save(notSaved, name);
  };
  let before = Promise.resolve();
  let handing = false;
  /** Gives the person `blob`, as a file called `name`, or without one as the browser names it. */
  const give = (blob: Blob, name: string) => {
    if (byBlob) {
      const href = URL.createObjectURL(blob);
      save(href, name);
      // Late: a phone may ask the person first, and reads the file once they said yes.
      setTimeout(() => URL.revokeObjectURL(href), 300_000);
      return;
    }
    // One after another: a page's navigation ends the one before it that has no answer yet.
    before = before.then(() => handOver(blob, name)).catch((e: unknown) => failed("not handed over", String(e), name || "download"));
  };
  /** Whether files come to a frame of their own, as they do until the app's own policy refuses one. */
  let framed = true;
  /** Goes to a handed file's address, which answers with an attachment: what goes there stays as it is. */
  const goTo = (href: string) => {
    if (framed) {
      // Not the page itself: WebKit and Firefox end all it has under way as it starts to go somewhere, even to a download.
      const frame = document.createElement("iframe");
      frame.src = href;
      // In a closed shadow root: the app's styles can't show it, and the error Firefox fires at a refused one stays in there.
      const host = document.createElement("div");
      host.style.cssText = "display:none!important";
      host.attachShadow({ mode: "closed" }).append(frame);
      document.documentElement.append(host);
      // Late, as above: gone before the browser took the answer for a download, it takes the file with it, and no browser says
      // when that was.
      setTimeout(() => host.remove(), 300_000);
      return;
    }
    // Not a link with `download`, which would pass the service worker by.
    const link = document.createElement("a");
    link.href = href;
    link.target = "_self";
    handing = true;
    link.click();
  };
  const handOver = async (blob: Blob, name: string) => {
    const answer = await ask<{ id: string }>({ type: "alto:hand-over", blob, name });
    if ("error" in answer) throw answer.error;
    const given = ask({ type: "alto:handed", id: answer.id });
    goTo(location.origin + handed + answer.id);
    await given;
    handing = false;
    // The browser has yet to take the answer for a download.
    await new Promise((resolve) => setTimeout(resolve, 250));
  };
  const start = async (url: URL, wanted: string) => {
    let last = url.pathname.slice(url.pathname.lastIndexOf("/") + 1);
    try {
      last = decodeURIComponent(last);
    } catch {
      // Not UTF-8: as it is written.
    }
    const name = wanted || last || "download";
    const file = await ask<SavedFile>({ type: "alto:save-file", url: url.href }).catch((e: unknown): SavedFile => ({ error: String(e) }));
    if ("error" in file) return failed(url.pathname, file.error, name);
    // As browsers do: a name in the file's own headers comes before the link's.
    give(file.blob, file.name || name);
  };
  const watch = (e: Event) =>
    linkClick(e as MouseEvent, (at) => {
      // Of HTML's links only: SVG's have no `download`.
      if (!(at instanceof HTMLElement) || !at.hasAttribute("download")) return;
      const link = at as HTMLAnchorElement;
      const url = URL.parse(link.href);
      const made = byBlob || !url ? undefined : url.protocol === "blob:" ? blobs.get(url.href.split("#", 1)[0]) : fromData(url.href);
      // A blob: URL has this origin too.
      if (!url || (!made && (!/^https?:$/.test(url.protocol) || url.origin !== location.origin || url.pathname.startsWith(reserved)))) return;
      const { download } = link;
      if (e.cancelable) e.preventDefault();
      else {
        // A script's `new MouseEvent("click")` can't be prevented: the browser finds no link to follow instead.
        const href = link.getAttribute("href")!;
        link.removeAttribute("href");
        queueMicrotask(() => link.hasAttribute("href") || link.setAttribute("href", href));
      }
      if (made) give(made, download);
      else void start(url, download);
    });
  for (const type of ["click", "auxclick"]) window.addEventListener(type, watch, true);
  // A link that isn't in the page: its click never passes the window.
  const links = HTMLAnchorElement.prototype;
  for (const name of ["click", "dispatchEvent"] as const) {
    const original = links[name] as (this: HTMLAnchorElement, ...args: unknown[]) => unknown;
    (links as unknown as Record<string, unknown>)[name] = function (this: HTMLAnchorElement, ...args: unknown[]) {
      if (this.isConnected) return original.apply(this, args);
      this.addEventListener("click", watch, true);
      try {
        return original.apply(this, args);
      } finally {
        this.removeEventListener("click", watch, true);
      }
    };
  }
}

/** watchDownloads, as a script. */
export const downloadsScript = () => `(${watchDownloads.toString()})(${JSON.stringify(RESERVED_PREFIX)}, ${JSON.stringify(NOT_SAVED_PATH)}, ${JSON.stringify(HANDED_PREFIX)}, ${atLinkClick.toString()});`;

/** The file name a Content-Disposition header gives, if it does. */
export function dispositionName(header: string | null): string | undefined {
  const encoded = /;\s*filename\*\s*=\s*utf-8'[^']*'([^;\s]+)/i.exec(header ?? "")?.[1];
  try {
    if (encoded) return decodeURIComponent(encoded);
  } catch {
    // The plain one, then.
  }
  const plain = /;\s*filename\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^;\s]+))/i.exec(header ?? "");
  return (plain?.[1]?.replace(/\\(.)/g, "$1") ?? plain?.[2]) || undefined;
}

/**
 * Whether the sandbox's server may answer a request for `pathname` with its "no app here" page: a navigation, also as
 * Firefox's service worker hands it on (fromFirefoxWorker), or the service worker keeping its own copy of that page
 * (keepCompanionPages). Never a download: Chromium's says it navigates but accepts no HTML, WebKit's carries no
 * Sec-Fetch-Mode. (Firefox's looks like a navigation; it goes through the service worker, and what that hands on gets
 * the page with a 404.) The sandbox's own paths answer for themselves.
 */
export function mayAnswerPage(request: Request, pathname: string): boolean {
  if (pathname === NOT_SAVED_PATH || pathname.startsWith(HANDED_PREFIX)) return false;
  if (pathname.startsWith(RESERVED_PREFIX)) return true;
  const mode = request.headers.get("sec-fetch-mode");
  if (mode === "navigate") return !!request.headers.get("accept")?.includes("text/html");
  return (mode !== null && pathname === "/index.html") || fromFirefoxWorker(request, pathname);
}

/**
 * Whether a request for `pathname`, where the server has no file, is a navigation that Firefox's service worker hands
 * on (`fetch(event.request)`): it says same-origin by then, where Chromium's and WebKit's still say navigate. A download
 * handed on looks the same, so the server gives its page with a 404: Firefox shows it in a frame, and saves nothing.
 */
export function fromFirefoxWorker(request: Request, pathname: string): boolean {
  if (pathname === "/index.html" || pathname.startsWith(RESERVED_PREFIX)) return false;
  return request.headers.get("sec-fetch-mode") === "same-origin" && !!request.headers.get("accept")?.includes("text/html");
}

/** The server's 404 for a file it doesn't have. WebKit saves a failed download's body: under a name of its own, never the file's. */
export function notSaved(request: Request): Response {
  return new Response("This file could not be saved.\n\nUse the link in the app itself, not the browser's Save Link As. If you did, the app could not give the file.\n", {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      ...(request.headers.has("sec-fetch-mode") ? {} : { "Content-Disposition": 'attachment; filename="File not saved.txt"' }),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
