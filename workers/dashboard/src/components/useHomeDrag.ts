import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { HomePositions } from "../lib/apps";
import { dropPoint, positionIcons } from "./home-grid";
import { pressDrag, type Press } from "./press-drag";

/** Time for the other icons to slide to their new places, and for a dropped one to settle into its own. */
const SLIDE_MS = 200;
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
/** How far outside the dock an icon's centre still counts as over it. */
const DOCK_REACH = 12;

/** Where Home's icons are: their ids in the grid's order, and in the dock's. */
export interface HomeLayout {
  grid: string[];
  dock: string[];
  positions: HomePositions;
}
type Zone = "grid" | "dock";

interface Options {
  layout: HomeLayout;
  /** The most the dock holds: an icon dragged over a full dock stays in the grid. */
  dockMax: number;
  /** A touch held still long enough: the icon is up, show its menu. */
  onLift: (id: string, x: number, y: number) => void;
  /** The icon started moving; hide anything the lift showed. */
  onDragStart: () => void;
  /** Mid-drag, the icon is over a new place. Called inside flushSync, so render `layout` from it. */
  onMove: (layout: HomeLayout) => void;
  /** Let go. `changed`: somewhere other than where it was picked up. */
  onDrop: (layout: HomeLayout, changed: boolean) => void;
}

interface Gesture extends Press {
  /** The pointer relative to the tile centre, which stays put even when the dock and grid size it differently. */
  grabX: number;
  grabY: number;
  /** The layout when the drag began. */
  from: HomeLayout;
  slots: ReturnType<typeof resting>[];
  ground: boolean;
}

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Where an element is laid out: its box without the transform a slide or a drag has on it now. */
function resting(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
  return { left: r.left - m.m41, top: r.top - m.m42, width: r.width, height: r.height };
}

const sameOrder = (a: HomeLayout, b: HomeLayout) => a.grid.join() === b.grid.join() && a.dock.join() === b.dock.join();

function tileCentre(li: HTMLElement) {
  const r = li.querySelector(".icon-tile")!.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/**
 * Drag-to-move for Home's icons, `<li data-id>` in two lists: the grid and the dock. An icon moves among its list's
 * others, onto open ground, or into the other list.
 *
 * The press itself (a mouse's few pixels, a touch's hold) is pressDrag's, as the tab strip's. While an icon is dragged the page shows where it would land: each time it is over a new place the
 * layout changes (onMove), and the others slide there from where they were (FLIP). The tab strip's own drag is
 * useReorder.
 */
export function useHomeDrag(options: Options) {
  const opts = useRef(options);
  opts.current = options;
  const grid = useRef<HTMLUListElement>(null);
  const dock = useRef<HTMLUListElement>(null);

  useLayoutEffect(() => {
    if (grid.current) positionIcons(grid.current, options.layout.positions);
  }, [options.layout]);
  const positioned = options.layout.positions.size > 0;
  useLayoutEffect(() => {
    const ul = grid.current;
    if (!ul || !positioned) return;
    const watch = new ResizeObserver(() => positionIcons(ul, opts.current.layout.positions));
    watch.observe(ul);
    return () => watch.disconnect();
  }, [positioned]);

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
      if (!li || !grid.current) return false;
      const at = tileCentre(li);
      s.grabX = s.startX - at.x;
      s.grabY = s.startY - at.y;
      s.from = opts.current.layout;
      const origin = grid.current.getBoundingClientRect();
      s.slots = cells(grid.current).map((cell) => {
        const r = resting(cell);
        return { ...r, left: r.left - origin.left, top: r.top - origin.top };
      });
      for (const list of lists()) list.classList.add("reordering");
      document.documentElement.classList.add("app-reordering");
      opts.current.onDragStart();
      follow(s);
      return true;
    }

    /** Puts the dragged icon under the pointer, wherever the layout has it now. Answers its centre. */
    function follow(s: Gesture) {
      const li = find(s.id);
      if (!li) return undefined;
      li.classList.remove("is-lifted");
      li.classList.add("is-dragging");
      li.style.transition = "none";
      li.style.transform = "";
      const at = tileCentre(li);
      const x = s.x - s.grabX;
      const y = s.y - s.grabY;
      li.style.transform = `translate(${x - at.x}px, ${y - at.y}px)`;
      return { x, y };
    }

    /** Hit-test the grid as it was at pickup. Passing over a neighbour can't rearrange it on the way to open ground. */
    function place(s: Gesture, x: number, y: number): { zone: Zone; index: number } {
      const { layout, dockMax } = opts.current;
      const d = dock.current?.getBoundingClientRect();
      const overDock = d && x >= d.left - DOCK_REACH && x <= d.right + DOCK_REACH && y >= d.top - DOCK_REACH && y <= d.bottom + DOCK_REACH;
      const zone = overDock && (layout.dock.includes(s.id) || layout.dock.length < dockMax) ? "dock" : "grid";
      if (zone === "grid") {
        const origin = grid.current!.getBoundingClientRect();
        x -= origin.left;
        y -= origin.top;
      }
      const all = zone === "dock" ? cells(dock.current).map(resting) : s.slots;
      const was = zone === "dock" ? layout.dock.indexOf(s.id) : s.from.grid.indexOf(s.id);
      let near = -1;
      let best = Infinity;
      all.forEach((c, i) => {
        const dx = x - c.left - c.width / 2;
        const dy = y - c.top - c.height / 2;
        if (zone === "grid" && (i === was || Math.abs(dx) > c.width / 2 || Math.abs(dy) > c.height / 2)) return;
        const dist = dx ** 2 + dy ** 2;
        if (dist < best) {
          best = dist;
          near = i;
        }
      });
      s.ground = zone === "grid" && near < 0;
      if (near < 0) return { zone, index: was >= 0 ? was : all.length };
      if (was >= 0) return { zone, index: near };
      // From the dock onto a placed icon: before it, so it takes that place (move) and the icon moves aside.
      if (zone === "grid" && s.from.positions.has(s.from.grid[near])) return { zone, index: near };
      const c = all[near];
      const column = zone === "grid" && getComputedStyle(grid.current!).gridAutoFlow.startsWith("column");
      const after = column ? y > c.top + c.height / 2 : x > c.left + c.width / 2;
      return { zone, index: after ? near + 1 : near };
    }

    /** The layout changes under the drag: every other icon slides to its new place from where it shows now. */
    function move(s: Gesture, zone: Zone, index: number) {
      const { layout } = opts.current;
      const { grid, dock, positions } = s.from;
      const next: HomeLayout = { grid: grid.filter((id) => id !== s.id), dock: dock.filter((id) => id !== s.id), positions };
      next[zone].splice(index, 0, s.id);
      if (sameOrder(next, layout)) return;
      // On an occupied place, the icons change order and the places stay put.
      if (positions.size && zone === "grid" && !s.ground && !grid.includes(s.id)) {
        // From the dock: it takes the place of the icon it is on, which positionIcons moves to the nearest free one.
        // Every other icon keeps its own.
        next.positions = new Map(positions);
        const point = positions.get(grid[index]);
        if (point) next.positions.set(s.id, point);
        else next.positions.delete(s.id);
      } else if (positions.size && zone === "grid" && !s.ground) {
        next.positions = new Map(positions);
        next.grid.forEach((id, i) => {
          const point = positions.get(grid[i]);
          if (point) next.positions.set(id, point);
          else next.positions.delete(id);
        });
      }
      const before = new Map(lists().flatMap(cells).map((li) => [li.dataset.id!, li.getBoundingClientRect()]));
      flushSync(() => opts.current.onMove(next));
      const slide = !reducedMotion();
      const moved: HTMLElement[] = [];
      for (const li of lists().flatMap(cells)) {
        if (li.dataset.id === s.id) continue;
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
      follow(s);
      if (!moved.length) return;
      void moved[0].offsetWidth; // apply the old positions before the slide
      for (const li of moved) {
        li.style.transition = `transform ${SLIDE_MS}ms ${EASE}`;
        li.style.transform = "";
      }
    }

    function drag(s: Gesture) {
      const at = follow(s);
      if (!at) return;
      const to = place(s, at.x, at.y);
      move(s, to.zone, to.index);
    }

    /** The gesture is over. A dragged icon stays where the layout has it, and glides there from under the pointer. */
    function end(s: Gesture, drop: boolean) {
      const li = find(s.id);
      li?.classList.remove("is-lifted");
      if (s.phase !== "dragging") return;
      const shown = li?.getBoundingClientRect();
      const { layout } = opts.current;
      let next = layout;
      if (drop && s.ground && li && grid.current) {
        const point = dropPoint(grid.current, li);
        next = { ...layout, positions: new Map(layout.positions).set(s.id, point) };
        flushSync(() => opts.current.onMove(next));
      }
      for (const list of lists()) list.classList.remove("reordering");
      document.documentElement.classList.remove("app-reordering");
      if (li && shown) {
        li.classList.remove("is-dragging");
        li.style.transition = "none";
        li.style.transform = "";
        const home = li.getBoundingClientRect();
        if (!reducedMotion() && (Math.abs(shown.left - home.left) > 0.5 || Math.abs(shown.top - home.top) > 0.5)) {
          li.classList.add("is-settling");
          li.style.transform = `translate(${shown.left - home.left}px, ${shown.top - home.top}px)`;
          void li.offsetWidth;
          li.style.transition = `transform ${SLIDE_MS}ms ${EASE}`;
          li.style.transform = "";
          window.setTimeout(() => {
            li.classList.remove("is-settling");
            li.style.transition = "";
          }, SLIDE_MS + 40);
        }
      }
      // The slides are done: no icon keeps a style of the drag's.
      const slid = lists().flatMap(cells).filter((el) => el !== li);
      window.setTimeout(() => {
        if (press.current()?.phase === "dragging") return;
        for (const el of slid) el.style.transition = el.style.transform = "";
      }, SLIDE_MS + 40);
      opts.current.onDrop(next, drop && (s.ground || !sameOrder(next, s.from)));
    }

    const press = pressDrag<Gesture>({ lift, begin, drag, end }, (p) => ({ ...p, grabX: 0, grabY: 0, from: opts.current.layout, slots: [], ground: false }));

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
