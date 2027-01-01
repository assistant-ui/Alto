// Artifact frame, picture preview, and HTML fetching.
import { File02Icon } from "@hugeicons/core-free-icons";
import type { LiveWorker } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { Icon } from "alto-ui/kit";
import { useEffect, useRef, useState } from "react";
import { unconnected } from "../../shared/sandbox/still";
import type { Page as Html } from "../backend/src/host";
import { kindOf } from "./create";
import type { Listed } from "./start-page";

/** An artifact's HTML, asked of its file when `wanted`, and again when it is written (`version`). While a newer one comes, the one before stays. `retry` says in `failed` that it is reading, so what showed why stays up. `failedAt`: the version asked for when `failed`. */
export function useHtml(worker: LiveWorker | undefined, version: string | undefined, wanted = true): { html?: string; version?: string; failed?: string; failedAt?: string; retry: () => void } {
  const [got, setGot] = useState<{ html?: string; version?: string; failed?: string; failedAt?: string }>();
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!worker || !wanted) return;
    let current = true;
    worker.call<Html | null>("page").then(
      (page) => current && setGot({ html: page?.html, version: page?.version }),
      (e: unknown) => current && setGot((now) => ({ ...now, failed: errorText(e), failedAt: version })),
    );
    return () => void (current = false);
  }, [worker, version, wanted, again]);
  return { ...got, retry: () => (setGot((now) => ({ ...now, failed: "Trying again…" })), setAgain((n) => n + 1)) };
}

/** What a page shows by itself: each of these, though no text is in it. A canvas is drawn by a script, so it isn't one. */
const SHOWS = "img, svg :not(defs, defs *, title), video, input, textarea, select, button, progress, meter, hr";

/** Whether anything shows of a page whose scripts don't run, where its picture is of. A <noscript>'s words are only about that. */
function showsAnything(page: Document): boolean {
  const { innerHeight = 0, innerWidth = 0 } = page.defaultView ?? {};
  for (const el of [...page.querySelectorAll<HTMLElement>("body *")].slice(0, 5000)) {
    if (el.closest("noscript, script, style, template") || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const { top, left, right, bottom, width, height } = el.getBoundingClientRect();
    if (!width || !height || bottom <= 0 || right <= 0 || top >= innerHeight || left >= innerWidth) continue;
    if (el.matches(SHOWS) || [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.nodeValue!.trim())) return true;
    const { backgroundImage, backgroundColor } = page.defaultView!.getComputedStyle(el);
    if (backgroundImage !== "none" || !/^(transparent|rgba\(.*, 0\))$/.test(backgroundColor)) return true;
  }
  return false;
}

/**
 * An artifact, running. It is code this app doesn't trust, so it runs in the sandboxed frame inside /frame.html
 * (public/frame.html says why there are two), and this page only writes it in there. A frame has an origin of its own but
 * not a thread: a script that never ends holds this page up too. So scripts run only in the artifact a person opened.
 * `still`: a picture of it, with no script and nothing from elsewhere (public/still.html), which takes no press and no key, and loads once it is near the screen:
 * `onNear` says that it is, and `onBlank` that nothing shows without its scripts. `onStart`, `onLoaded`: it is about to
 * run, and it has loaded.
 */
function Frame({ html, title, still, onNear, onBlank, onStart, onLoaded }: { html: string | undefined; title: string; still?: boolean; onNear?: () => void; onBlank?: () => void; onStart?: () => void; onLoaded?: () => void }) {
  const outer = useRef<HTMLIFrameElement>(null);
  // Counted: a frame moved to another place on the page loads again, empty.
  const [loads, setLoads] = useState(0);
  useEffect(() => {
    const inner = loads && html !== undefined ? outer.current?.contentDocument?.querySelector("iframe") : undefined;
    if (!inner) return;
    // A picture is on this page's origin, so that it can be looked at. Never with allow-scripts: together they are no sandbox.
    inner.setAttribute("sandbox", still ? "allow-same-origin" : "allow-scripts allow-forms");
    inner.onload = still ? () => inner.contentDocument && !showsAnything(inner.contentDocument) && onBlank?.() : () => onLoaded?.();
    onStart?.();
    inner.srcdoc = still ? unconnected(html!) : html!;
  }, [loads, html]);
  return <iframe ref={outer} className="frame" title={title} src={still ? "/still.html" : "/frame.html"} {...(still && { loading: "lazy", tabIndex: -1 })} onLoad={() => (setLoads((n) => n + 1), onNear?.())} />;
}

/** Which text of an artifact (its version) was started in this window and hasn't let the page go on yet: known after a reload of it, and to no other window, which starts it too. */
const STARTED = "artifact-started:";
const started = {
  has(version: string) {
    try {
      return sessionStorage.getItem(STARTED + version) !== null;
    } catch {
      return false;
    }
  },
  set(version: string, on: boolean) {
    try {
      if (on) sessionStorage.setItem(STARTED + version, "1");
      else sessionStorage.removeItem(STARTED + version);
    } catch {
      // No storage here: then it runs each time.
    }
  },
};
/** How long the page has to go on after an artifact loaded before it counts as running. */
const RUNS_MS = 1000;

/**
 * The open artifact. One that held the page up when it last ran here waits for a press, so that a reload doesn't bring the
 * same stop back: its code, its agent and Alto around it are in reach. Written again, it runs as any other.
 */
export function Running({ html, version, title }: { html: string | undefined; version: string; title: string }) {
  const [pressed, setPressed] = useState<string>();
  // Asked once a version: this page's own start of it is no stop.
  const [stopped, setStopped] = useState(() => ({ version, was: started.has(version) }));
  if (stopped.version !== version) setStopped({ version, was: started.has(version) });
  const run = html !== undefined && (!stopped.was || pressed === version);
  useEffect(() => {
    if (!run) return;
    const runs = () => started.set(version, false);
    addEventListener("pagehide", runs);
    return () => (removeEventListener("pagehide", runs), runs());
  }, [run, version]);
  if (html !== undefined && !run)
    return (
      <div className="alone">
        <p>This artifact stopped the page when it last ran.</p>
        <button type="button" className="outline-btn" onClick={() => setPressed(version)}>
          Run it anyway
        </button>
      </div>
    );
  return <Frame html={html} title={title} onStart={() => started.set(version, true)} onLoaded={() => setTimeout(() => started.set(version, false), RUNS_MS)} />;
}

/** An artifact's picture: the artifact itself, small and still, as a page standing in its tile. One that is empty without its scripts has its kind's icon there. */
export function Picture({ artifact }: { artifact: Listed }) {
  const [near, setNear] = useState(false);
  const { html } = useHtml(artifact.worker, artifact.about?.version, near);
  /** The HTML that showed nothing. */
  const [blank, setBlank] = useState<string>();
  return (
    <div className="art-tile" aria-hidden inert>
      <div className="art-page">
        {html !== undefined && html === blank ? (
          <span className="art-blank">
            <Icon name={artifact.about ? kindOf(artifact.about).icon : File02Icon} size={24} />
          </span>
        ) : (
          <Frame still html={html} title="" onNear={() => setNear(true)} onBlank={() => setBlank(html)} />
        )}
      </div>
    </div>
  );
}
