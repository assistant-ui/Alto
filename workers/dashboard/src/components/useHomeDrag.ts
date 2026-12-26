import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { pressDrag, type Press } from "./press-drag";

/** Time for the icons to slide to their new places, and for what was in hand to settle into its own. */
const SLIDE_MS = 200;
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
/** How far above the dock the pointer still counts as over it. */
const DOCK_REACH = 12;

/** Where Home's icons are: their ids in the grid's order, and in the dock's. */
export interface HomeLayout {
  grid: string[];
  dock: string[];
}
type Zone = keyof HomeLayout;

interface Options {
  layout: HomeLayout;
  /** The most the dock holds: icons dragged over a dock without room for them stay in the grid. */
  dockMax: number;
  /** The icons that are picked (alto-ui/marquee): a drag on one of them moves them all. */
  picked: string[];
  /** A touch held still long enough: the icon is up, show its menu. */
  onLift: (id: string, x: number, y: number) => void;
  /** The icons in hand (`ids`) started moving; hide anything the lift showed. */
  onDragStart: (ids: string[]) => void;
  /** Mid-drag, what is in hand is over a new place. Called inside flushSync, so render `layout` from it. */
  onMove: (layout: HomeLayout) => void;
  /** Let go, or called off. `changed`: somewhere other than where it was picked up. */
  onDrop: (layout: HomeLayout, changed: boolean) => void;
}

interface Gesture extends Press {
  /** All that are in hand, in the order they stand in: the pressed icon alone, or with it the others that are picked. */
  ids: string[];
  /** The layout when the drag began. */
  from: HomeLayout;
  /** What is under the pointer: the pressed icon, over the others that go with it. */
  ghost?: HTMLElement;
  /** Ends the drag's own listening. */
  off?: () => void;
}

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Where an element is laid out: its box without the transform a slide has on it now. */
function resting(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
  return { left: r.left - m.m41, top: r.top - m.m42, width: r.width, height: r.height };
}

const same = (a: HomeLayout, b: HomeLayout) => a.grid.join() === b.grid.join() && a.dock.join() === b.dock.join();

/**
 * Drag-to-move for Home's icons, `<li data-id>` in two lists: the grid and the dock. An icon moves among its list's
 * others, or into the other list, as on a phone's home screen; a drag on one of the picked icons moves them all, as
 * aiellie.apps' Apps does (apps/apps/src/drag.ts).
 *
 * The press itself (a mouse's few pixels, a touch's hold) is pressDrag's, as the tab strip's. While icons are in hand
 * the page shows where they would land: they stay there, faint, each time they are over a new place the layout changes
 * (onMove), and all slide there from where they were (FLIP). Under the pointer is the pressed icon, over the ones that
 * go with it and how many they are. Escape puts everything back. The tab strip's own drag is useReorder.
 */
export function useHomeDrag(options: Options) {
  const opts = useRef(options);
  opts.current = options;
  const grid = useRef<HTMLUListElement>(null);
  const dock = useRef<HTMLUListElement>(null);

  const [api] = useState(() => {
    const lists = () => [grid.current, dock.current].filter((el): el is HTMLUListElement => el !== null);
    const cells = (list: HTMLElement | null) => ([...(list?.children ?? [])] as HTMLElement[]).filter((li) => li.dataset.id);
    const find = (id: string) => lists().flatMap(cells).find((li) => li.dataset.id === id);

    function lift(s: Gesture) {
      find(s.id)?.classList.add("is-lifted");
      opts.current.onLift(s.id, s.x, s.y);
    }

    function begin(s: Gesture) {
      const li = find(s.id);
      if (!li) return false;
      const { layout, picked } = opts.current;
      s.ids = picked.includes(s.id) ? [...layout.grid, ...layout.dock].filter((id) => picked.includes(id)) : [s.id];
      s.from = layout;
      // Magnification belongs to the old order. A drop can leave the pointer still over a different icon.
      dock.current?.removeAttribute("data-magnified");
      for (const list of lists()) list.classList.add("reordering");
      document.documentElement.classList.add("app-reordering");
      opts.current.onDragStart(s.ids);
      li.classList.remove("is-lifted");
      s.ghost = pile(s);
      // Escape is the drag's alone while it lasts: Home's own would let go of the picked icons too.
      const onKey = (e: KeyboardEvent) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        press.finish(false);
      };
      window.addEventListener("keydown", onKey, true);
      s.off = () => window.removeEventListener("keydown", onKey, true);
      follow(s);
      return true;
    }

    /** What goes under the pointer: copies of the icons in hand, the pressed one over two of the others at most, and how many they are. */
    function pile(s: Gesture) {
      const ghost = document.createElement("div");
      ghost.className = "drag-ghost fixed z-60 top-0 left-0 w-[var(--icon,64px)] h-[var(--icon,64px)] mt-[calc(var(--icon,64px)_/_-2)] mr-0 mb-0 ml-[calc(var(--icon,64px)_/_-2)] pointer-events-none [&>.icon-tile]:absolute [&>.icon-tile]:inset-0 [&>.icon-tile]:[scale:1.06] [&>.icon-tile]:[transition:translate_200ms_cubic-bezier(0.2,0.8,0.2,1),rotate_200ms_cubic-bezier(0.2,0.8,0.2,1),scale_200ms_cubic-bezier(0.2,0.8,0.2,1)] [&>.icon-tile:nth-last-of-type(2)]:[translate:-12px_3px] [&>.icon-tile:nth-last-of-type(2)]:[rotate:-9deg] [&>.icon-tile:nth-last-of-type(2)]:opacity-90 [&&>.icon-tile:nth-last-of-type(3)]:[translate:12px_5px] [&&>.icon-tile:nth-last-of-type(3)]:[rotate:9deg] [&&>.icon-tile:nth-last-of-type(3)]:opacity-80 [&>b]:absolute [&>b]:-top-2 [&>b]:-right-3 [&>b]:min-w-5.5 [&>b]:py-0 [&>b]:px-1.5 [&>b]:rounded-full [&>b]:bg-badge [&>b]:text-white [&>b]:text-caption [&>b]:font-medium [&>b]:leading-[22px] [&>b]:text-center [&>b]:[transition:opacity_150ms_ease-out] [&&.is-settling>.icon-tile]:[translate:none] [&&.is-settling>.icon-tile]:[rotate:none] [&.is-settling>.icon-tile]:[scale:1] [&.is-settling>b]:opacity-0";
      ghost.setAttribute("aria-hidden", "true");
      const tile = (id: string) => find(id)?.querySelector<HTMLElement>(".icon-tile");
      const size = tile(s.id)?.offsetWidth;
      if (size) ghost.style.setProperty("--icon", `${size}px`);
      const under = s.ids.filter((id) => id !== s.id).slice(0, 2);
      for (const id of [...under, s.id]) {
        const copy = tile(id)?.cloneNode(true);
        if (copy) ghost.append(copy);
      }
      if (s.ids.length > 1) {
        const count = document.createElement("b");
        count.textContent = String(s.ids.length);
        ghost.append(count);
      }
      document.body.append(ghost);
      return ghost;
    }

    /** Keeps the pile under the pointer, and the icons in hand faint: a render or a move to the other list may have made them anew. */
    function follow(s: Gesture) {
      if (s.ghost) s.ghost.style.translate = `${s.x}px ${s.y}px`;
      for (const id of s.ids) find(id)?.classList.add("is-dragging");
    }

    /** Where what is in hand would land, with the pointer where it is: the list it is over, and its place among that list's other icons. None: as it is. */
    function place(s: Gesture): { zone: Zone; index: number } | undefined {
      const { layout, dockMax } = opts.current;
      const was: Zone = layout.dock.includes(s.id) ? "dock" : "grid";
      const d = dock.current?.getBoundingClientRect();
      let zone: Zone = d && s.y > d.top - DOCK_REACH ? "dock" : "grid";
      if (zone === "dock" && layout.dock.filter((id) => !s.ids.includes(id)).length + s.ids.length > dockMax) zone = "grid";
      const list = zone === "dock" ? dock.current : grid.current;
      const all = cells(list).map((li) => ({ id: li.dataset.id!, ...resting(li) }));
      const nearest = (among: typeof all) => {
        let near: (typeof all)[number] | undefined;
        let best = Infinity;
        for (const c of among) {
          const dist = (c.left + c.width / 2 - s.x) ** 2 + (c.top + c.height / 2 - s.y) ** 2;
          if (dist < best) [best, near] = [dist, c];
        }
        return near;
      };
      // Still over one of its own, in its own list: nothing moves.
      if (zone === was && s.ids.includes(nearest(all)?.id ?? "")) return undefined;
      const others = all.filter((c) => !s.ids.includes(c.id));
      const c = nearest(others);
      if (!c) return { zone, index: 0 };
      // In its own list it takes the place of the icon nearest it: after one that stood after it, before one that
      // stood before. From the other list it lands beside the nearest icon: before or after it, in the order the list
      // fills, a desktop's columns (top to bottom, from the right) or a phone's rows (left to right).
      let after: boolean;
      if (zone === was) {
        const ids = all.map((cell) => cell.id);
        after = ids.indexOf(c.id) > ids.indexOf(s.id);
      } else {
        const flow = getComputedStyle(list!);
        after = flow.gridAutoFlow.startsWith("column") ? s.y > c.top + c.height / 2 : s.x > c.left + c.width / 2 !== (flow.direction === "rtl");
      }
      return { zone, index: others.indexOf(c) + (after ? 1 : 0) };
    }

    /** The layout changes under the drag: every icon slides to its new place from where it shows now. */
    function move(s: Gesture, zone: Zone, index: number) {
      const { layout } = opts.current;
      const next: HomeLayout = { grid: layout.grid.filter((id) => !s.ids.includes(id)), dock: layout.dock.filter((id) => !s.ids.includes(id)) };
      next[zone].splice(index, 0, ...s.ids);
      if (same(next, layout)) return;
      const before = new Map(lists().flatMap(cells).map((li) => [li.dataset.id!, li.getBoundingClientRect()]));
      flushSync(() => opts.current.onMove(next));
      follow(s);
      const slide = !reducedMotion();
      const moved: HTMLElement[] = [];
      for (const li of lists().flatMap(cells)) {
        li.style.transition = "none";
        li.style.transform = "";
        const old = before.get(li.dataset.id!);
        if (!old || !slide) continue;
        const now = li.getBoundingClientRect();
        const dx = old.left - now.left;
        const dy = old.top - now.top;
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
        li.style.transform = `translate(${dx}px, ${dy}px)`;
        moved.push(li);
      }
      if (!moved.length) return;
      void moved[0].offsetWidth; // apply the old positions before the slide
      for (const li of moved) {
        li.style.transition = `transform ${SLIDE_MS}ms ${EASE}`;
        li.style.transform = "";
      }
    }

    function drag(s: Gesture) {
      follow(s);
      const to = place(s);
      if (to) move(s, to.zone, to.index);
      // The dock lights up while what is in hand would land in it (its data-over).
      dock.current?.toggleAttribute("data-over", opts.current.layout.dock.includes(s.id));
    }

    /** The gesture is over. What was in hand stays where the layout has it, and the pile glides there from under the pointer. Called off (`drop` false), all is as it was. */
    function end(s: Gesture, drop: boolean) {
      find(s.id)?.classList.remove("is-lifted");
      if (s.phase !== "dragging") return;
      s.off?.();
      for (const list of lists()) list.classList.remove("reordering");
      dock.current?.removeAttribute("data-over");
      document.documentElement.classList.remove("app-reordering");
      const ghost = s.ghost;
      const settle = () => {
        ghost?.remove();
        // Unless another drag has them in hand by now.
        const now = press.current();
        for (const id of s.ids) if (now?.phase !== "dragging" || !now.ids.includes(id)) find(id)?.classList.remove("is-dragging");
      };
      const { layout } = opts.current;
      opts.current.onDrop(drop ? layout : s.from, drop && !same(layout, s.from));
      // The pile goes to where the pressed icon stands, and only then is that icon itself again.
      const li = drop ? find(s.id) : undefined;
      const tile = li?.querySelector<HTMLElement>(".icon-tile");
      if (ghost && li && tile && !reducedMotion()) {
        const at = resting(li);
        const shown = li.getBoundingClientRect();
        const t = tile.getBoundingClientRect();
        ghost.classList.add("is-settling");
        ghost.style.transition = `translate ${SLIDE_MS}ms ${EASE}`;
        ghost.style.translate = `${at.left + (t.left - shown.left) + t.width / 2}px ${at.top + (t.top - shown.top) + t.height / 2}px`;
        window.setTimeout(settle, SLIDE_MS);
      } else settle();
      // The slides are done: no icon keeps a style of the drag's.
      const slid = lists().flatMap(cells);
      window.setTimeout(() => {
        if (press.current()?.phase === "dragging") return;
        for (const el of slid) el.style.transition = el.style.transform = "";
      }, SLIDE_MS + 40);
    }

    const press = pressDrag<Gesture>({ lift, begin, drag, end }, (p) => ({ ...p, ids: [p.id], from: opts.current.layout }));

    return {
      /** The grid's list and the dock's. */
      grid,
      dock,
      /** Attach to each icon's pointerdown. */
      onPointerDown: press.onPointerDown,
      consumeClick: press.consumeClick,
      dispose: () => press.finish(false),
    };
  });

  useEffect(() => () => api.dispose(), [api]);

  return api;
}

/** What AppGrid needs of the drag (components/HomeSheets.tsx). */
export type HomeDrag = Pick<ReturnType<typeof useHomeDrag>, "onPointerDown" | "consumeClick">;
