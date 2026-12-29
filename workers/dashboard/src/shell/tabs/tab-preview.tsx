// What is on a tab, under it while the pointer rests on it in the strip: the kit's PreviewCard, as beside a row of the
// sidebar, whose pictures here roll sideways from one tab to the next, over the tab's whole name, which the strip may
// cut. The new tab's page rolls as it is (shell/sidebar/row-picture.tsx); an app's tab as its icon, and once it is in
// front its own content is over that, live (shell/tabs/live-tab.tsx). A tab whose app sleeps wakes for it, as a hover on
// any tab wakes its app (lib/opening.ts), and has its icon until the app has painted. None for what is on the page
// already, nor for a finger.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { PreviewCard } from "alto-ui/kit/preview-card";
import { TabName } from "../../components/file-name";
import { lay, panesOf, release } from "./live-tab";
import { IconPicture, PagePicture } from "../sidebar/row-picture";
import { keepOpening, useOpenings, useShowing } from "../../lib/opening";
import { NEW_TAB_ID, isBuiltinId } from "./tab-ids";
import { useTabInfo, useTabs } from "./tabs";
import { TabIcon, tabHref } from "./tab-parts";

/** The card's width, that of the picture in front, and the room over and under it (alto-ui/kit/preview-card.css .is-across). */
const WIDTH = 280;
const PICTURE = 216;
const ROOM = 16;
const RADIUS = 8;
/** A picture is in the page's shape, but no higher than this: a tall page's end is cut. */
const TALLEST = 200;
/** How long the pictures take to roll, near enough: then what is live comes over the one in front. */
const ROLL_MS = 380;
/** How long what is live takes to go. */
const FADE_MS = 120;

/** The tab whose preview shows; `out`: it is going. */
export type Peek = { id: string; tab: HTMLElement; out?: boolean };
/** How long a preview takes to go. */
export const PEEK_OUT_MS = 150;

const mainOf = (el: Element) => el.closest(".shell")!.querySelector<HTMLElement>(":scope > main")!;
/** What rolls as it is: the new tab's page. */
const rolls = (id: string) => id === NEW_TAB_ID;

export function TabPreview({ peek: { id, tab, out } }: { peek: Peek }) {
  const info = useTabInfo(id);
  const tabs = useTabs();
  // The tab it is on, and the ones it came from while what was live of them goes.
  const [ids, setIds] = useState([id]);
  if (!ids.includes(id)) setIds([...ids, id]);
  useEffect(() => {
    const t = setTimeout(() => setIds([id]), FADE_MS);
    return () => clearTimeout(t);
  }, [id]);
  const first = useRef(id).current;

  const main = mainOf(tab);
  const at = tab.getBoundingClientRect();
  const under = tab.closest("header")!.getBoundingClientRect().bottom;
  const left = Math.max(8, Math.min(at.left, window.innerWidth - WIDTH - 8));
  const height = Math.min(TALLEST, (PICTURE * (main.getBoundingClientRect().bottom - under)) / main.clientWidth);

  return createPortal(
    <PreviewCard
      across
      className="tab-preview fixed left-0 z-30 select-none text-ui leading-ui"
      style={{ "--high": `${height + 2 * ROOM}px`, top: under + 6, transformOrigin: `${at.left + at.width / 2 - left}px 0` } as CSSProperties}
      at={tabs.indexOf(id)}
      to={`${left}px`}
      out={out}
      faces={tabs.map((of) => ({ key: of, face: (near) => near && <Face id={of} on={of === id} /> }))}
      front={ids.filter((of) => !rolls(of)).map((of) => <Live key={of} id={of} on={of === id} first={of === first} />)}
      foot={<TabName info={info} />}
    />,
    tab.closest(".shell")!,
  );
}

/** Tab `id`'s picture, which rolls. */
function Face({ id, on }: { id: string; on: boolean }) {
  const info = useTabInfo(id);
  const icon = <TabIcon info={info} name={info?.name ?? "…"} id={id} size={40} />;
  return rolls(id) ? <PagePicture at={tabHref(id)} icon={icon} on={on} /> : <IconPicture colors={info?.icon}>{icon}</IconPicture>;
}

/** What is on tab `id` itself, over its picture once that is in front and the app has painted: its pane, laid over its place here, which it follows as the card moves and fades. `first`: the card came with it, so nothing rolls. */
function Live({ id, on, first }: { id: string; on: boolean; first: boolean }) {
  const place = useRef<HTMLDivElement>(null);
  const opening = useOpenings().includes(id);
  const painted = useShowing(id) || isBuiltinId(id);
  const [still, setStill] = useState(first);
  useEffect(() => {
    const t = setTimeout(() => setStill(true), ROLL_MS);
    return () => clearTimeout(t);
  }, []);
  const [shown, setShown] = useState(false);

  // An app that woke for this stays while it is looked at.
  useEffect(() => (opening && on ? keepOpening(id) : undefined), [id, opening, on]);

  useLayoutEffect(() => {
    const to = place.current!;
    const el = painted && still ? panesOf(mainOf(to), id)[0] : undefined;
    if (!el) return;
    setShown(true);
    const base = el.getBoundingClientRect();
    // Fixed, where it already is: out of the page's bounds, which would cut it, and over the panels and the page.
    Object.assign(el.style, { position: "fixed", left: `${base.left}px`, top: `${base.top}px`, width: `${base.width}px`, height: `${base.height}px`, zIndex: "31", pointerEvents: "none" });
    let frame = 0;
    const follow = () => {
      frame = requestAnimationFrame(follow);
      lay(el, base, base, to.getBoundingClientRect(), RADIUS);
      let opacity = 1;
      for (let up: Element | null = to; up && !up.matches(".shell"); up = up.parentElement) opacity *= Number(getComputedStyle(up).opacity);
      el.style.opacity = `${opacity}`;
    };
    follow();
    return () => {
      cancelAnimationFrame(frame);
      release(el);
      setShown(false);
    };
  }, [id, painted, still]);

  // It has a ground, as a start page's pane is clear, and a fine edge around it, as an app may be as white as the card.
  return <div ref={place} className={`absolute inset-0 rounded-[8px] bg-background [box-shadow:0_0_0_1px_var(--tile-edge)] motion-safe:[transition:opacity_120ms_ease-out] ${shown && on ? "" : "opacity-0"}`} />;
}
