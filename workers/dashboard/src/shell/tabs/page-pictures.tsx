// The small pictures of the shell's own pages, on the card beside the sidebar's rows and under the new tab's
// (shell/sidebar/row-picture.tsx PagePicture). A page is never drawn for one under the pointer, which would stand still
// meanwhile: it is drawn out of sight while nobody does anything, once, and what of it is in the picture is kept,
// as elements nothing runs in. A page the person was on is kept as they left it.
import { startTransition, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { DOCS } from "../../name";
import { onPersonHere } from "../../lib/person-here";
import { APPS_PATH, NEW_TAB_ID, STORE_PATH } from "./tab-ids";
import { DrawnPage, leftPage, onLeft } from "./live-tab";

type View = { width: number; height: number };
/** `left`: the page it was made of, where that is one the person left. */
type Picture = { page: HTMLElement; view: View; left?: HTMLElement };

/** The rows' pages, drawn first. */
const FIRST = [`/apps/${NEW_TAB_ID}`, STORE_PATH, APPS_PATH, DOCS, "/trash"];
/** Alto has started by then. */
const START_MS = 4_000;
/** A page is in once it has loaded what it shows and nothing in it changed for this long. One that still loads after the most has no picture. */
const QUIET_MS = 500;
const MOST_MS = 5_000;

const pictures = new Map<string, Picture>();
/** What is to be drawn, the next first. */
let wanted: string[] = [];
const listeners = new Set<() => void>();
const tell = () => {
  for (const fn of listeners) fn();
};
const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
const want = (at: string, first = false) => {
  if (wanted[0] === at || (!first && wanted.includes(at))) return;
  // The one being drawn goes on.
  const [now, ...rest] = wanted.filter((w) => w !== at);
  wanted = first && now ? [now, at, ...rest] : [...(now ? [now, ...rest] : []), at];
  tell();
};
onPersonHere(() => {
  pictures.clear();
  tell();
});
// As it was left is newer than what is kept.
onLeft((at) => pictures.has(at) && want(at));

/** Nobody pressed, typed or moved the pointer for this long: a page drawn now stands in nobody's way. */
const CALM_MS = 1_200;
let touched = 0;
for (const type of ["pointermove", "pointerdown", "keydown", "wheel"] as const) document.addEventListener(type, () => (touched = performance.now()), { capture: true, passive: true });

/** Runs `fn` once it is calm, and where the browser says so once it has nothing to do. Answers what calls it off. */
const idle = (fn: () => void) => {
  let timer: ReturnType<typeof setTimeout>;
  let asked = 0;
  const look = () => {
    const left = touched + CALM_MS - performance.now();
    if (touched && left > 0) return void (timer = setTimeout(look, left));
    if (typeof requestIdleCallback !== "function") return fn();
    // It may be over again by the time the browser is free.
    asked = requestIdleCallback(() => (touched && performance.now() - touched < CALM_MS ? look() : fn()));
  };
  timer = setTimeout(look, 0);
  return () => {
    clearTimeout(timer);
    if (asked) cancelIdleCallback(asked);
  };
};

const busy = (page: Element) => !!page.querySelector("[aria-busy=true]");
/** The page at `at` as it was left; none that was left while it still loaded, which it would then do for good. */
const leftWhole = (at: string) => {
  const page = leftPage(at);
  return page && !busy(page) ? page : undefined;
};

const viewNow = (): View => {
  const main = document.querySelector<HTMLElement>(".shell > main")!;
  return { width: main.clientWidth, height: main.clientHeight - parseFloat(getComputedStyle(main).paddingTop) };
};

/** A copy of `page`, laid out from `top` in `height`, without what is under that, nor what would load or run. */
function still(page: HTMLElement, top: number, height: number): HTMLElement {
  const copy = page.cloneNode(false) as HTMLElement;
  for (const node of page.childNodes) {
    if (!(node instanceof HTMLElement)) {
      copy.append(node.cloneNode(true));
      continue;
    }
    if (node.matches("iframe, script, video, dialog")) continue;
    const box = node.getBoundingClientRect();
    if (box.height && (box.top >= top + height || box.bottom <= top)) {
      // What stays keeps its place.
      copy.style.minHeight = `${page.offsetHeight}px`;
      continue;
    }
    copy.append(still(node, top, height));
  }
  return copy;
}

/** Draws the next picture that is wanted, out of sight. One, in the shell. */
export function PagePictures() {
  const next = useSyncExternalStore(subscribe, () => wanted[0]);
  const [drawing, setDrawing] = useState<string>();
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Only a mouse has the card.
    if (!matchMedia("(hover: hover)").matches) return;
    let off = () => {};
    const timer = setTimeout(() => (off = idle(() => FIRST.forEach((at) => want(at)))), START_MS);
    return () => (clearTimeout(timer), off());
  }, []);
  useEffect(() => (next ? idle(() => startTransition(() => setDrawing(next))) : undefined), [next]);
  useEffect(() => {
    const it = place.current;
    if (!drawing || !it) return;
    let quiet: ReturnType<typeof setTimeout>;
    let off = () => {};
    const left = leftWhole(drawing);
    /** The page, once its code is here and it says of nothing in it that it is still loading (SkeletonReveal's aria-busy). */
    const loaded = () => {
      const page = it.querySelector<HTMLElement>("[data-page]");
      return page && !busy(page) ? page : undefined;
    };
    const take = () => {
      stop();
      off = idle(() => {
        const page = loaded();
        if (page) pictures.set(drawing, { page: still(page, page.getBoundingClientRect().top, view.height), view, left });
        wanted = wanted.filter((w) => w !== drawing);
        setDrawing(undefined);
        tell();
      });
    };
    const view = viewNow();
    const wait = () => (clearTimeout(quiet), (quiet = setTimeout(() => loaded() && take(), QUIET_MS)));
    const watch = new MutationObserver(wait);
    const most = setTimeout(take, MOST_MS);
    const stop = () => (watch.disconnect(), clearTimeout(quiet), clearTimeout(most));
    watch.observe(it, { childList: true, subtree: true, attributeFilter: ["aria-busy"] });
    wait();
    return () => (stop(), off());
  }, [drawing]);
  if (!drawing) return null;
  const { width, height } = viewNow();
  return (
    // Clear as well as hidden: a page that isn't in front has parts that make themselves visible for a picture.
    <div ref={place} inert aria-hidden data-drawing="" className="fixed top-0 left-0 opacity-0 invisible pointer-events-none [contain:strict]" style={{ width, height }}>
      <DrawnPage key={drawing} at={drawing} icon={null} page={leftWhole(drawing)} />
    </div>
  );
}

/** The picture of the page at `at`, filling what it is in; `icon` until there is one. `front`: the page's own element, where it is the one in front, to show as it is now. */
export function PageStill({ at, icon, front }: { at: string; icon: ReactNode; front?: HTMLElement }) {
  const kept = useSyncExternalStore(subscribe, () => pictures.get(at));
  const [now] = useState((): Picture | undefined => (front ? { page: still(front, front.getBoundingClientRect().top, viewNow().height), view: viewNow() } : undefined));
  const picture = now ?? kept;
  // What is kept shows at once, and is drawn anew for each look: what the page shows may have changed since. As it was left, it hasn't.
  useEffect(() => {
    const had = pictures.get(at);
    if (!front && (!had?.left || had.left !== leftWhole(at))) want(at, true);
  }, [at, front]);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!picture) return;
    const it = ref.current!;
    Object.assign(it.style, { width: `${picture.view.width}px`, height: `${picture.view.height}px`, scale: `${it.parentElement!.offsetWidth / picture.view.width}` });
    it.replaceChildren(picture.page.cloneNode(true));
  }, [picture]);
  if (!picture) return icon;
  // Nothing in it moves, also not in, as new elements on a page would.
  return <div ref={ref} inert aria-hidden className="absolute top-0 left-0 overflow-hidden text-foreground [transform-origin:0_0] [contain:strict] [--header-h:0px] [&_*]:[animation:none]! [&_*]:[transition:none]!" />;
}
