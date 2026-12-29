// A tab's content, small, wherever a tab is pictured: on its card in all tabs (all-tabs.tsx), and in the preview under
// it in the strip (tab-preview.tsx); and a page of the shell's, beside its row in the sidebar (row-picture.tsx). A tab that is running is shown as it is: its pane stays mounted where it is
// (pages/app-view.tsx AppHost) and is only moved over its picture by a transform, so no app loads again. A page of the
// shell that isn't in front is shown as it was when it was left, or, not opened since Alto loaded, drawn for the picture.
import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Route, Routes, useParams } from "react-router";
import { Pictured } from "../../../explore/places";
import { HOME_ID, NEW_TAB_ID, PAGE_PATHS, pageIdAt } from "./tab-ids";
import { onPersonHere } from "../../lib/person-here";
import { ErrorBoundary } from "../../components/error-boundary";
import { PageSkeleton, SkeletonReveal } from "../../components/skeleton-reveal";
import { Wallpaper } from "../home/wallpaper";

const Apps = lazy(() => import("../../pages/apps").then((m) => ({ default: m.Apps })));
const Explore = lazy(() => import("../../pages/explore").then((m) => ({ default: m.Explore })));
const Trash = lazy(() => import("../../pages/trash").then((m) => ({ default: m.Trash })));
const NewTabPane = lazy(() => import("./new-tab-pane").then((m) => ({ default: m.NewTabPane })));
const StartPane = lazy(() => import("../../apps/start/start-pane").then((m) => ({ default: m.StartPane })));

/** The shell's pages as they were when the person last left each, by its id: the page's own elements, which React has let go of. */
const left = new Map<string, HTMLElement>();
// They show what was theirs who was signed in then.
onPersonHere(() => left.clear());
/** The page at the address `at` as it was left, if it was. */
export const leftPage = (at: string): HTMLElement | undefined => left.get(pageIdAt(at) ?? "");
const leaving = new Set<(at: string) => void>();
/** Calls `fn` with the address of each page the person leaves. */
export const onLeft = (fn: (at: string) => void): void => void leaving.add(fn);

/** Keeps each of the shell's pages (tab-ids.ts PAGE_PATHS) as it goes from `main`, for its picture. */
export function useLeftPages(main: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const of = new WeakMap<Node, string>();
    const came = (nodes: Iterable<Node>) => {
      const id = pageIdAt(window.location.pathname);
      if (id) for (const n of nodes) of.set(n, id);
    };
    came(main.current!.children);
    const watch = new MutationObserver((changes) => {
      for (const { removedNodes } of changes) for (const n of removedNodes) if (of.has(n)) {
        const id = of.get(n)!;
        left.set(id, n as HTMLElement);
        for (const fn of leaving) fn(PAGE_PATHS[id]!);
      }
      for (const { addedNodes } of changes) came(addedNodes);
    });
    watch.observe(main.current!, { childList: true });
    return () => watch.disconnect();
  }, [main]);
}

/** A page that is coming, at the size of a picture of one: filling it, where the page's own column would be a speck. */
const SmallSkeleton = () => <div className="[zoom:0.4]"><PageSkeleton /></div>;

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
 * The shell's page `id`, filling what it is in; a skeleton while its code is on its way. `icon` if
 * it can't be drawn. Home is over its wallpaper, and until it was opened is that and its icon. `front`: the page's own
 * element, where it is the one in front, to show as it is now.
 */
export function TabPage({ id, icon, front, still }: { id: string; icon: ReactNode; front?: HTMLElement; /** Home's wallpaper holds still. */ still?: boolean }) {
  const page = front ?? left.get(id);
  if (id === HOME_ID)
    return (
      <div className="absolute inset-0 grid place-items-center">
        <Wallpaper still={still} />
        {page ? <ScaledPage clear><LeftPage page={page} /></ScaledPage> : <span className="relative">{icon}</span>}
      </div>
    );
  return <DrawnPage at={PAGE_PATHS[id]!} icon={icon} page={page} />;
}

/** An app's start page, by the address it is drawn at. Its pane is as the new tab's below. */
const Start = () => <div className="contents [&_.app-pane]:visible!"><StartPane id={useParams().id!} active={false} side drawn /></div>;

/** The shell's page at the address `at`, filling what it is in: as it was left (`page`), or drawn for this; a skeleton while its code is on its way, and `icon` if it can't be. */
export function DrawnPage({ at, icon, page }: { at: string; icon: ReactNode; page?: HTMLElement }) {
  const [drawn, setDrawn] = useState(false);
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
                {/* Explore itself, not its route's StoreOpen, which goes to the person's store. */}
                <Route path="explore" element={draw(<Pictured value><Explore /></Pictured>)} />
                <Route path="apps" element={draw(<Apps />)} />
                <Route path="docs/:slug?" element={draw(<Pictured value><Explore /></Pictured>)} />
                <Route path="trash" element={draw(<Trash />)} />
                {/* Not in front, so its pane is out of sight but for this, and it takes no focus. */}
                <Route path={`apps/${NEW_TAB_ID}`} element={draw(<div className="contents [&_.app-pane]:visible!"><NewTabPane active={false} side /></div>)} />
                <Route path="apps/:id" element={draw(<Start />)} />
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
