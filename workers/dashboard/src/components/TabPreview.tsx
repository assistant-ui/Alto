// What is on a tab, under it while the pointer rests on it in the strip: the tab's own content, small (LiveTab.tsx), and
// its whole name, which the strip may cut. It eases in from its tab, and is one card for all of them: on the next tab
// it slides there, and what is on it cross-fades. A tab whose app sleeps wakes for it, as a hover on any tab wakes its
// app (lib/opening.ts), and has a skeleton until the app has painted. None for what is on the page already, nor for a finger.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { keepOpening, useOpenings, useShowing } from "../lib/opening";
import { isBuiltinId, isPageId } from "../lib/tab-ids";
import { useTabInfo } from "../lib/tabs";
import { SmallSkeleton, TabPage, lay, panesOf, release } from "./LiveTab";
import { SkeletonReveal } from "./SkeletonReveal";
import { TabIcon } from "./TabParts";

const WIDTH = 280;
const PAD = 6;
const RADIUS = 9;
/** A picture is in the page's shape, but no higher than this: a tall page's end is cut. */
const TALLEST = 200;
/** How long one tab's content takes to give way to the next's. */
const FADE_MS = 200;

/** The tab whose preview shows; `out`: it is going. */
export type Peek = { id: string; tab: HTMLElement; out?: boolean };
/** How long a preview takes to go. */
export const PEEK_OUT_MS = 150;

const mainOf = (el: Element) => el.closest(".shell")!.querySelector<HTMLElement>(":scope > main")!;

export function TabPreview({ peek: { id, tab, out } }: { peek: Peek }) {
  const name = useTabInfo(id)?.name ?? "…";
  // The tab it is on, over the ones it came from while they fade.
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
  const height = Math.min(TALLEST, ((WIDTH - 2 * PAD) * (main.getBoundingClientRect().bottom - under)) / main.clientWidth);

  return createPortal(
    <div
      aria-hidden
      className={`tab-preview fixed left-0 z-30 rounded-[15px] bg-kit-surface shadow-kit-menu pointer-events-none select-none [transition:translate_300ms_var(--kit-ease),scale_250ms_var(--kit-ease),opacity_150ms_ease-out] motion-reduce:[transition:none] starting:opacity-0 starting:[scale:0.94] ${out ? "opacity-0 [scale:0.97]" : ""}`}
      style={{ width: WIDTH, padding: PAD, top: under + 6, translate: `${left}px 0`, transformOrigin: `${at.left + at.width / 2 - left}px 0` }}
    >
      <div className="relative overflow-hidden rounded-[9px] bg-background [box-shadow:0_0_0_1px_var(--tile-edge)]" style={{ height }}>
        {ids.map((of) => (
          <Content key={of} id={of} on={of === id} first={of === first} height={height} />
        ))}
      </div>
      <div className="pt-1.5 px-1 pb-0.5 overflow-hidden text-ellipsis whitespace-nowrap text-ink text-ui leading-ui">{name}</div>
    </div>,
    tab.closest(".shell")!,
  );
}

/** What is on tab `id`, filling the picture; fading out once it isn't `on`. `first`: the card came with it, so it needs no fade of its own. */
function Content({ id, on, first, height }: { id: string; on: boolean; first: boolean; height: number }) {
  const info = useTabInfo(id);
  return (
    <div className={`absolute inset-0 flex items-center justify-center text-(color:--kit-ink-3) [--icon:36px] [&_.icon-tile]:rounded-[8px] [transition:opacity_200ms_ease-in-out] motion-reduce:[transition:none] ${first ? "" : "starting:opacity-0"} ${on ? "" : "opacity-0"}`}>
      {isPageId(id) ? <TabPage id={id} icon={<TabIcon info={info} name={info?.name ?? "…"} id={id} size={36} />} /> : <Pane id={id} on={on} height={height} />}
    </div>
  );
}

/** A tab's pane, laid over its place here, which it follows as the card moves and fades. */
function Pane({ id, on, height }: { id: string; on: boolean; height: number }) {
  const place = useRef<HTMLDivElement>(null);
  const opening = useOpenings().includes(id);
  const painted = useShowing(id) || isBuiltinId(id);

  // An app that woke for this stays while it is looked at.
  useEffect(() => (opening && on ? keepOpening(id) : undefined), [id, opening, on]);

  useLayoutEffect(() => {
    const to = place.current!;
    const el = painted ? panesOf(mainOf(to), id)[0] : undefined;
    if (!el) return;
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
    };
  }, [id, painted]);

  return (
    <div className="absolute inset-0">
      <SkeletonReveal loading={!painted} skeleton={<SmallSkeleton />}>
        <div ref={place} style={{ height }} />
      </SkeletonReveal>
    </div>
  );
}
