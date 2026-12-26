// A tab's content, small, wherever a tab is pictured: on its card in all tabs (AllTabs.tsx), and in the preview under
// it in the strip (TabPreview.tsx). A tab that is running is shown as it is: its pane stays mounted where it is
// (pages/AppView.tsx AppHost) and is only moved over its picture by a transform, so no app loads again. A page of the
// shell that isn't in front is shown as it was when it was left, or, not opened since Alto loaded, drawn for the picture.
import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Route, Routes } from "react-router";
import { altoDesktop } from "../lib/alto-desktop";
import { HOME_TAB_ID, pageTabAt } from "../lib/tab-ids";
import { getTabs } from "../lib/tabs";
import { ErrorBoundary } from "./ErrorBoundary";
import { PageSkeleton, SkeletonReveal } from "./SkeletonReveal";
import { tabHref } from "./TabParts";
import { Wallpaper } from "./Wallpaper";

const Agents = lazy(() => import("../pages/Agents").then((m) => ({ default: m.Agents })));
const Explore = lazy(() => import("../pages/Explore").then((m) => ({ default: m.Explore })));
const Library = lazy(() => import("../pages/Library").then((m) => ({ default: m.Library })));

/** The shell's pages as they were when the person last left each, by its tab: the page's own elements, which React has let go of. */
const left = new Map<string, HTMLElement>();

/** Keeps Home, and each page that opens as a tab, as it goes from `main`, for its picture. */
export function useLeftPages(main: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const of = new WeakMap<Node, string>();
    const came = (nodes: Iterable<Node>) => {
      const id = window.location.pathname === "/" ? HOME_TAB_ID : pageTabAt(window.location.pathname);
      if (id) for (const n of nodes) of.set(n, id);
    };
    came(main.current!.children);
    const watch = new MutationObserver((changes) => {
      for (const { removedNodes } of changes) for (const n of removedNodes) if (of.has(n)) left.set(of.get(n)!, n as HTMLElement);
      for (const { addedNodes } of changes) came(addedNodes);
      for (const id of left.keys()) if (id !== HOME_TAB_ID && !getTabs().includes(id)) left.delete(id);
    });
    watch.observe(main.current!, { childList: true });
    return () => watch.disconnect();
  }, [main]);
}

/** A page that is coming, at the size of a picture of one: filling it, where the page's own column would be a speck. */
export const SmallSkeleton = () => <div className="[zoom:0.4]"><PageSkeleton /></div>;

/** A page of the shell's laid out at the page's size and scaled to what it is in. */
function ScaledPage({ children, clear, onDrawn }: { children: ReactNode; /** It has no ground of its own. */ clear?: boolean; onDrawn?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const main = document.querySelector<HTMLElement>(".shell > main")!;
    sizePages(ref.current!.parentElement!, { width: main.clientWidth, height: main.clientHeight - parseFloat(getComputedStyle(main).paddingTop) });
    onDrawn?.();
  }, []);
  return <div ref={ref} data-page="" inert aria-hidden className={`absolute top-0 left-0 flex overflow-hidden text-foreground [transform-origin:0_0] [--header-h:0px] ${clear ? "" : "bg-background"}`}>{children}</div>;
}

/** A copy of a page that was left, without the apps' frames in it (Home's widgets), which would load again. */
function LeftPage({ page }: { page: HTMLElement }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const copy = page.cloneNode(true) as HTMLElement;
    for (const frame of copy.querySelectorAll("iframe")) frame.remove();
    ref.current!.replaceChildren(copy);
  }, [page]);
  return <div ref={ref} className="contents" />;
}

/**
 * The shell's page of tab `id`, filling what it is in; a skeleton while its code is on its way. `icon` for one that
 * isn't only drawn, until it was opened: an agent's session, and Agents in Alto Desktop, where the app draws a part of
 * its own over the page. Home is over its wallpaper, and until it was opened is that and its icon.
 */
export function TabPage({ id, icon }: { id: string; icon: ReactNode }) {
  const page = left.get(id);
  const [drawn, setDrawn] = useState(false);
  const at = tabHref(id);
  if (id === HOME_TAB_ID)
    return (
      <div className="absolute inset-0 grid place-items-center">
        <Wallpaper />
        {page ? <ScaledPage clear><LeftPage page={page} /></ScaledPage> : <span className="relative">{icon}</span>}
      </div>
    );
  if (!page && at.startsWith("/agents") && (at !== "/agents" || altoDesktop())) return icon;
  const draw = (of: ReactNode) => <ScaledPage onDrawn={() => setDrawn(true)}>{of}</ScaledPage>;
  return (
    <ErrorBoundary fallback={() => icon}>
      <div className="absolute inset-0">
        {page ? (
          <ScaledPage><LeftPage page={page} /></ScaledPage>
        ) : (
          <SkeletonReveal loading={!drawn} skeleton={<SmallSkeleton />}>
            <Suspense fallback={null}>
              <Routes location={at}>
                {["library/at/:host/:folder?", "library/:tab?"].map((path) => <Route key={path} path={path} element={draw(<Library />)} />)}
                {/* Explore itself, not its route's StoreOpen, which goes to the person's store. */}
                <Route path="explore" element={draw(<Explore />)} />
                <Route path="agents" element={draw(<Agents />)} />
              </Routes>
            </Suspense>
          </SkeletonReveal>
        )}
      </div>
    </ErrorBoundary>
  );
}

/** Lays the pages in `within` out at the size of `view`, and scales each to what it is in. */
export function sizePages(within: Element, view: { width: number; height: number }) {
  for (const el of within.querySelectorAll<HTMLElement>("[data-page]")) {
    Object.assign(el.style, { width: `${view.width}px`, height: `${view.height}px`, scale: `${el.parentElement!.offsetWidth / view.width}` });
  }
}

/** Moves a point p to (x, y) + s * p. */
export type Move = { x: number; y: number; s: number };
export const moved = ({ x, y, s }: Move) => `translate(${x}px, ${y}px) scale(${s})`;

/** Tab `id`'s panes under `main`: one, or none while its app sleeps or it is a page. */
export const panesOf = (main: Element, id: string) => [...main.querySelectorAll<HTMLElement>(`.app-host .app-pane[data-app-id="${CSS.escape(id)}"]`)];

/** Lays `el`, laid out at `base`, over `picture`: what of it is shown starts at `from`, as wide as that, and as much of its height as fits. */
export function lay(el: HTMLElement, base: DOMRect, from: { left: number; top: number; width: number }, picture: DOMRect, radius: number): Move {
  const s = picture.width / from.width;
  const at = { s, x: picture.left - base.left - s * (from.left - base.left), y: picture.top - base.top - s * (from.top - base.top) };
  const cut = [
    from.top - base.top,
    base.right - from.left - from.width,
    base.bottom - from.top - picture.height / s,
    from.left - base.left,
  ].map((px) => `${Math.max(0, px)}px`);
  el.dataset.live = "";
  el.style.transformOrigin = "0 0";
  el.style.transform = moved(at);
  el.style.clipPath = `inset(${cut.join(" ")} round ${radius / s}px)`;
  return at;
}

const LAID = ["transform", "transform-origin", "clip-path", "opacity", "position", "left", "top", "width", "height", "z-index", "pointer-events"];
/** Puts `el` back where it is laid out. */
export function release(el: HTMLElement) {
  el.removeAttribute("data-live");
  for (const p of LAID) el.style.removeProperty(p);
}
