// A tab's content, small, wherever a tab is pictured: on its card in all tabs, and in the preview under
// it in the strip; and a page of the shell's, beside its row in the sidebar. A tab that is running is shown as it is: its pane stays mounted where it is
// (AppHost) and is only moved over its picture by a transform, so no app loads again. Home is shown
// as it was when it was left, and a page of the shell's is drawn for its picture (the pages' pictures).
import { Suspense, lazy, useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { Route, Routes, useParams } from "react-router";
import { Pictured } from "../../../explore/places";
import { HOME_ID, pageIdAt } from "./tab-ids";
import { onPersonHere } from "../../account/person-here";
import { ErrorBoundary } from "../../components/error-boundary";
import { Wallpaper } from "../home/wallpaper";

const Docs = lazy(() => import("../../pages/explore-page").then((m) => ({ default: m.ExplorePage })));
const Explore = lazy(() => import("../../pages/explore").then((m) => ({ default: m.Explore })));
const Trash = lazy(() => import("../../pages/trash").then((m) => ({ default: m.Trash })));
const NewTabPane = lazy(() => import("./new-tab-pane").then((m) => ({ default: m.NewTabPane })));
const StartPane = lazy(() => import("../../apps/start/start-pane").then((m) => ({ default: m.StartPane })));

/** Home as it was when the person last left it: its own element, which React has let go of. */
let leftHome: HTMLElement | undefined;
// It shows what was theirs who was signed in then.
onPersonHere(() => (leftHome = undefined));

/** Keeps Home as it goes from `main`, for its picture. */
export function useLeftHome(main: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const homes = new WeakSet<Node>();
    const came = (nodes: Iterable<Node>) => {
      if (pageIdAt(window.location.pathname) === HOME_ID) for (const n of nodes) homes.add(n);
    };
    came(main.current!.children);
    const watch = new MutationObserver((changes) => {
      for (const { removedNodes } of changes) for (const n of removedNodes) if (homes.has(n)) leftHome = n as HTMLElement;
      for (const { addedNodes } of changes) came(addedNodes);
    });
    watch.observe(main.current!, { childList: true });
    return () => watch.disconnect();
  }, [main]);
}

/** A page of the shell's laid out at the page's size and scaled to what it is in. */
function ScaledPage({ children, clear }: { children: ReactNode; /** It has no ground of its own. */ clear?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const main = document.querySelector<HTMLElement>(".shell > main")!;
    sizePages(ref.current!.parentElement!, { width: main.clientWidth, height: main.clientHeight - parseFloat(getComputedStyle(main).paddingTop) });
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

/** Home over its wallpaper, which holds still, filling what it is in: as it was left, and until it was opened its icon. `front`: its own element, where it is in front, to show as it is now. */
export function HomePicture({ icon, front }: { icon: ReactNode; front?: HTMLElement }) {
  const page = front ?? leftHome;
  return (
    <div className="absolute inset-0 grid place-items-center">
      <Wallpaper still />
      {page ? <ScaledPage clear><LeftPage page={page} /></ScaledPage> : <span className="relative">{icon}</span>}
    </div>
  );
}

/** An app's start page, by the address it is drawn at. Its pane is as the new tab's below. */
const Start = () => <div className="contents [&_.app-pane]:visible!"><StartPane id={useParams().id!} active={false} side drawn /></div>;

/** The pages that can be drawn for a picture, each by its route. */
const DRAWN = {
  // Explore itself, not its route's StoreOpen, which goes to the person's store.
  "/explore": <Pictured value><Explore /></Pictured>,
  "/docs/:slug?": <Pictured value><Docs /></Pictured>,
  "/trash": <Trash />,
  // Not in front, so its pane is out of sight but for this, and it takes no focus.
  "/apps/new-tab": <div className="contents [&_.app-pane]:visible!"><NewTabPane active={false} side /></div>,
  "/apps/:id": <Start />,
};
type AtRoute<R> = R extends `${infer Under}/:${string}?` ? Under | `${Under}/${string}` : R extends `${infer Under}/:${string}` ? `${Under}/${string}` : R;
/** The address of a page that can be drawn: what a picture takes, so that none is asked for that never comes (an app's own, such as Library's). */
export type DrawnAt = AtRoute<keyof typeof DRAWN>;

/** The shell's page at the address `at`, drawn for its picture, filling what it is in: nothing while its code is on its way, or where it fails. */
export const DrawnPage = ({ at }: { at: DrawnAt }) => (
  <ErrorBoundary fallback={() => null}>
    <Suspense fallback={null}>
      <Routes location={at}>
        {Object.entries(DRAWN).map(([path, page]) => (
          <Route key={path} path={path} element={<ScaledPage>{page}</ScaledPage>} />
        ))}
      </Routes>
    </Suspense>
  </ErrorBoundary>
);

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
