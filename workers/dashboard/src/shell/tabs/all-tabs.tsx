// All tabs: the page zooms out to a card among a card for each open tab, over a plain gray that a white page and
// any of Home's wallpapers stand out from, and picking one zooms into it. What is open is shown as it is (live-tab.tsx): the page in front, and each tab whose app is awake
// (shell/tabs/tabs.ts), are moved over their cards. A tab that sleeps has its icon on its card. A card is dragged to
// another's place to reorder the tabs, by the rule the header's are (press-drag.ts). With no
// tab open, a card opens a new one.
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type Ref } from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "react-router";
import { TabName } from "../../components/file-name";
import { isPagePane } from "./tab-ids";
import { reorderTabs, useTabInfo } from "./tabs";
import { Icon } from "../../components/icon";
import { lay, moved, panesOf, release, sizePages, type Move } from "./live-tab";
import { pressDrag, type Press } from "../../components/press-drag";
import { TabIcon, tabHref, useCloseTab } from "./tab-parts";
import { Wallpaper } from "../home/wallpaper";

const MS = 350;
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)"; // --kit-ease
const RADIUS = 12;

const STILL: Move = { x: 0, y: 0, s: 1 };

/** Something open, over its card: where it is laid out, and how it is moved from there. */
type Live = { id: string; el: HTMLElement; base: DOMRect; at: Move };

/** How the other cards make room for the one that is dragged. */
const ROOM = `transform 200ms ${EASE}`;
/** How close to the top or bottom a dragged card scrolls the rest, and how fast at most. */
const EDGE_PX = 56;
const SCROLL_PX = 14;

/** A card's drag. The cards are all one size, so each place is a slot, and nothing is laid out again until the drop. */
interface Drag extends Press {
  lis: HTMLElement[];
  /** Where the cards were as it began, the scroll being `top`. */
  slots: DOMRect[];
  top: number;
  from: number;
  to: number;
  /** The dragged card, over everything (`over`). */
  ghost?: HTMLElement;
  raf?: number;
}

export type AllTabsHandle = {
  /** Zooms into tab `id`, or back to what is in front. */
  leave: (id?: string) => void;
};

export function AllTabs({ ref, tabs, front, beside, onStay, onNew, onClose }: {
  ref: Ref<AllTabsHandle>;
  /** The open tabs. */
  tabs: string[];
  /** The tab in front; none on a page that is no tab. */
  front: string | undefined;
  /** The room the open panels take beside the page (layout.tsx). */
  beside: { marginLeft: number; marginRight: number };
  /** The tab in front is closed from its card: the next one comes to the front, and all tabs stay. */
  onStay: () => void;
  /** Opens a new tab. */
  onNew: () => void;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const close = useCloseTab();
  const root = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLUListElement>(null);
  const live = useRef<Live[]>([]);
  const running = useRef<Animation[]>([]);
  const cards = useRef(new Map<string, DOMRect>());
  /** Over the page and what is open, where the dragged card is drawn. */
  const over = useRef<HTMLDivElement>(null);
  const leaving = useRef(false);
  /** Where the cards were scrolled to when they were last placed. */
  const top = useRef(0);
  const now = useRef(front);
  now.current = front;

  const main = () => root.current!.closest(".shell")!.querySelector<HTMLElement>(":scope > main")!;
  /** The page in front, where it is the route's own and not an app's pane. */
  const page = () => [...main().children].filter((el): el is HTMLElement => el instanceof HTMLElement && !el.matches(".app-host"));
  const picture = (id: string) => scene.current!.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`);

  const stop = () => {
    for (const a of running.current) a.cancel();
    running.current = [];
  };
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const run = (el: Element, from: Keyframe, to: Keyframe) => {
    if (!still()) running.current.push(el.animate([from, to], { duration: MS, easing: EASE, fill: "forwards" }));
  };
  /** Lays each open thing over its card. Its own place is measured with it unmoved, so nothing may be animating. */
  const place = (measure: boolean) => {
    const view = root.current!.getBoundingClientRect();
    top.current = root.current!.scrollTop;
    root.current!.style.setProperty("--page-shape", `${view.width} / ${view.height}`);
    cards.current = new Map(tabs.flatMap((id) => (picture(id) ? [[id, picture(id)!.getBoundingClientRect()] as const] : [])));
    sizePages(scene.current!, view);
    if (measure) {
      for (const { el } of live.current) release(el);
      live.current = [];
      for (const id of tabs) {
        for (const el of panesOf(main(), id)) live.current.push({ id, el, base: el.getBoundingClientRect(), at: STILL });
      }
      // A page that is no tab has no card: it is out of sight.
      if (!now.current || !cards.current.has(now.current)) for (const el of page()) el.style.opacity = "0";
    }
    for (const l of live.current) {
      const card = cards.current.get(l.id)!;
      const { base, el } = l;
      // What of it the card shows. A pane that is a page reaches up under the header: from the header's end.
      const from = { left: base.left, top: el.matches(".page-pane") ? view.top : base.top, width: base.width };
      l.at = lay(el, base, from, card, RADIUS);
    }
  };

  /** The zoom at which tab `id`'s card fills the page; with no card, a little nearer than the cards are. */
  const zoom = (id: string | undefined): Move => {
    const view = root.current!.getBoundingClientRect();
    const o = scene.current!.getBoundingClientRect();
    const card = id === undefined ? undefined : cards.current.get(id);
    if (!card) return { s: 1.1, x: (view.left + view.width / 2 - o.left) * -0.1, y: (view.top + view.height / 2 - o.top) * -0.1 };
    const s = view.width / card.width;
    return { s, x: view.left - o.left - s * (card.left - o.left), y: view.top - o.top - s * (card.top - o.top) };
  };
  /** Runs the zoom from or to tab `id`. The cards and what is over them move as one: each is moved by the same zoom. */
  const zoomed = (id: string | undefined, way: "out" | "in") => {
    const z = zoom(id);
    const o = scene.current!.getBoundingClientRect();
    const has = id !== undefined && cards.current.has(id);
    const go = (el: Element, near: Keyframe, far: Keyframe) => (way === "out" ? run(el, near, far) : run(el, far, near));
    const fade = (opacity: number) => (has ? {} : { opacity });
    go(scene.current!, { transform: moved(z), ...fade(0) }, { transform: moved(STILL), ...fade(1) });
    for (const { id: of, el, base, at } of live.current) {
      // What is in front starts, and ends, just where it is.
      const near = of === id && of === now.current ? STILL : { s: z.s * at.s, x: o.left - base.left + z.x + z.s * (base.left + at.x - o.left), y: o.top - base.top + z.y + z.s * (base.top + at.y - o.top) };
      const clip = el.style.clipPath;
      go(el, { transform: moved(near), clipPath: of === id ? clip.replace(/round .*\)/, "round 0px)") : clip, ...fade(0) }, { transform: moved(at), clipPath: clip, ...fade(1) });
    }
    if (has) go(picture(id)!, { borderRadius: "0px" }, { borderRadius: `${RADIUS}px` });
    // The page with no card comes and goes in its place.
    if (!now.current || !cards.current.has(now.current)) if (way === "out" || !has) for (const el of page()) go(el, { opacity: 1 }, { opacity: 0 });
  };

  /** The cards, laid where they belong, come there from where they were (`was`), with what is over them. */
  const glide = (was: Map<string, DOMRect>) => {
    for (const [id, to] of cards.current) {
      const from = was.get(id);
      const dx = from ? from.left - to.left : 0;
      const dy = from ? from.top - to.top : 0;
      if (!dx && !dy) continue;
      run(picture(id)!.closest("li")!, { transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0px, 0px)" });
      for (const l of live.current) if (l.id === id) run(l.el, { transform: moved({ ...l.at, x: l.at.x + dx, y: l.at.y + dy }) }, { transform: moved(l.at) });
    }
  };

  const drag = {
    /** A touch held still: the card is up, with the edge it has under a pointer. */
    lift: (d: Drag) => void picture(d.id)?.closest("li")?.setAttribute("data-lifted", ""),
    begin: (d: Drag) => {
      if (leaving.current) return false;
      stop();
      place(false);
      d.lis = [...scene.current!.children] as HTMLElement[];
      d.from = d.to = tabs.indexOf(d.id);
      const li = d.lis[d.from];
      if (!li) return false;
      d.slots = d.lis.map((el) => el.getBoundingClientRect());
      d.top = root.current!.scrollTop;
      li.setAttribute("data-lifted", "");
      // The card itself is behind what is open, so a copy goes over it all. What is open of its own tab shows through the copy, above the others.
      const slot = d.slots[d.from]!;
      const box = over.current!.getBoundingClientRect();
      const ghost = li.cloneNode(true) as HTMLElement;
      Object.assign(ghost.style, { position: "absolute", left: `${slot.left - box.left}px`, top: `${slot.top - box.top}px`, width: `${slot.width}px` });
      const card = ghost.querySelector<HTMLElement>("[data-card]")!;
      card.style.aspectRatio = root.current!.style.getPropertyValue("--page-shape");
      const own = live.current.filter((l) => l.id === d.id);
      if (own.length) {
        const ground = card.querySelector<HTMLElement>(".wallpaper")?.style.background || "var(--bg)";
        card.replaceChildren();
        card.style.background = "transparent";
        for (const { el } of own) Object.assign(el.style, { zIndex: "1", background: ground });
      }
      over.current!.replaceChildren(ghost);
      d.ghost = ghost;
      li.style.opacity = "0";
      const room = still() ? "none" : ROOM;
      for (const el of d.lis) if (el !== li) el.style.transition = room;
      for (const l of live.current) if (l.id !== d.id) l.el.style.transition = room;
      // Its moves keep coming over a panel, and the click that ends it is not the link's.
      try {
        li.setPointerCapture(d.pointerId);
      } catch {
        // The pointer is already gone.
      }
      document.documentElement.classList.add("app-reordering");
      // Near the top or the bottom, the rest scrolls by.
      const step = () => {
        const view = root.current?.getBoundingClientRect();
        if (!view) return;
        const near = d.y < view.top + EDGE_PX ? d.y - view.top - EDGE_PX : d.y > view.bottom - EDGE_PX ? d.y - view.bottom + EDGE_PX : 0;
        if (near) root.current!.scrollTop += Math.max(-1, Math.min(1, near / EDGE_PX)) * SCROLL_PX;
        d.raf = requestAnimationFrame(step);
      };
      d.raf = requestAnimationFrame(step);
      return true;
    },
    /** `scrolled`: the cards moved under it, so what is over them keeps up at once. */
    drag: (d: Drag, scrolled = false) => {
      const by = root.current!.scrollTop - d.top;
      const [dx, dy] = [d.x - d.startX, d.y - d.startY];
      d.ghost!.style.transform = `translate(${dx}px, ${dy}px)`;
      // Its place: the nearest.
      const self = d.slots[d.from]!;
      let best = Infinity;
      d.slots.forEach((slot, i) => {
        const far = Math.hypot(slot.left - self.left - dx, slot.top - self.top - dy - by);
        if (far < best) [best, d.to] = [far, i];
      });
      d.lis.forEach((li, i) => {
        if (i === d.from) return;
        const slot = d.slots[i > d.from && i <= d.to ? i - 1 : i < d.from && i >= d.to ? i + 1 : i]!;
        li.style.transform = `translate(${slot.left - d.slots[i]!.left}px, ${slot.top - d.slots[i]!.top}px)`;
      });
      for (const { id, el, at } of live.current) {
        if (id === d.id) {
          el.style.transform = moved({ ...at, x: at.x + dx, y: at.y + dy });
          continue;
        }
        const i = tabs.indexOf(id);
        const slot = d.slots[i > d.from && i <= d.to ? i - 1 : i < d.from && i >= d.to ? i + 1 : i]!;
        el.style.transition = scrolled || still() ? "none" : ROOM;
        el.style.transform = moved({ ...at, x: at.x + slot.left - d.slots[i]!.left, y: at.y + slot.top - d.slots[i]!.top - by });
      }
    },
    end: (d: Drag, drop: boolean) => {
      if (d.raf) cancelAnimationFrame(d.raf);
      if (d.phase !== "dragging") return void scene.current?.querySelector("[data-lifted]")?.removeAttribute("data-lifted");
      // Where each is now, the dragged one under the pointer: they go on from there.
      const was = new Map(d.lis.map((li, i) => [tabs[i]!, (i === d.from ? d.ghost! : li).querySelector("[data-card]")!.getBoundingClientRect()]));
      d.ghost!.remove();
      document.documentElement.classList.remove("app-reordering");
      for (const li of d.lis) {
        li.removeAttribute("data-lifted");
        for (const p of ["transform", "transition", "opacity"]) li.style.removeProperty(p);
      }
      for (const { el } of live.current) for (const p of ["transition", "z-index", "background"]) el.style.removeProperty(p);
      if (!root.current) return;
      if (drop && d.to !== d.from) {
        const order = tabs.filter((id) => id !== d.id);
        order.splice(d.to, 0, d.id);
        cards.current = was;
        // The cards glide to their places as the tabs' new order is laid out.
        flushSync(() => reorderTabs(order));
      } else {
        place(false);
        glide(was);
      }
    },
  };
  const steps = useRef(drag);
  steps.current = drag;
  const [press] = useState(() =>
    pressDrag<Drag>(
      { lift: (d) => steps.current.lift(d), begin: (d) => steps.current.begin(d), drag: (d) => steps.current.drag(d), end: (d, drop) => steps.current.end(d, drop) },
      (p) => ({ ...p, lis: [], slots: [], top: 0, from: -1, to: -1 }),
    ),
  );
  const dragged = () => (press.current()?.phase === "dragging" ? press.current()! : undefined);
  // Once a card is up, a moving finger drags it and doesn't scroll. The browser decides that as the touch starts, so this is there before it.
  useEffect(() => {
    const list = scene.current!;
    list.addEventListener("touchmove", press.onTouchMove, { passive: false });
    return () => list.removeEventListener("touchmove", press.onTouchMove);
  }, [press]);

  const leave = (id = now.current) => {
    if (leaving.current) return;
    press.finish(false);
    leaving.current = true;
    stop();
    place(false);
    zoomed(id, "in");
    const done = () => {
      // The page it is of comes to the front, and Layout puts all tabs away with that.
      if (id !== undefined && id !== now.current) navigate(tabHref(id));
      else onClose();
    };
    if (running.current.length) running.current[0]!.finished.then(done, () => {});
    else done();
  };
  useImperativeHandle(ref, () => ({ leave }));

  // Opened: the card of what is in front is in view, and the zoom starts from it.
  useLayoutEffect(() => {
    const card = front && picture(front);
    const box = root.current!;
    box.style.setProperty("--page-shape", `${box.clientWidth} / ${box.clientHeight}`);
    if (card) box.scrollTop = card.getBoundingClientRect().top - box.getBoundingClientRect().top - (box.clientHeight - card.offsetHeight) / 2;
    place(true);
    zoomed(front, "out");
    (card ? card.parentElement!.querySelector<HTMLElement>(":scope > a") : box)?.focus({ preventScroll: true });
    return () => {
      press.finish(false);
      stop();
      for (const { el } of live.current) release(el);
      for (const el of page()) release(el);
      live.current = [];
    };
  }, []);

  // A tab closed, or another in front: the cards move up into the room, with what is over them.
  const shown = useRef({ tabs, front });
  useLayoutEffect(() => {
    if (shown.current.tabs === tabs && shown.current.front === front) return;
    shown.current = { tabs, front };
    if (leaving.current) return;
    press.finish(false);
    const was = cards.current;
    stop();
    for (const el of page()) release(el);
    place(true);
    glide(was);
  }, [tabs, front]);

  // The window or a panel is sized, or a page or an app comes or goes behind: each is laid over its card again.
  useEffect(() => {
    let started = false;
    const again = () => {
      // The drop lays them all out.
      if (leaving.current || dragged()) return;
      stop();
      place(true);
    };
    const size = new ResizeObserver(() => (started ? again() : (started = true)));
    size.observe(root.current!);
    // Its margins ease as a panel opens or closes.
    size.observe(main());
    const came = new MutationObserver(again);
    came.observe(main(), { childList: true });
    const host = main().querySelector(".app-host-inner");
    if (host) came.observe(host, { childList: true });
    return () => {
      size.disconnect();
      came.disconnect();
    };
  }, [tabs]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog:modal, [role=menu]")) return;
      e.preventDefault();
      // The first puts a dragged card back.
      if (dragged()) press.finish(false);
      else leave();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  return (
    <>
      {/* Settings' gray (settings.tsx). */}
      <section className="all-tabs absolute inset-0 bg-[light-dark(#e9e7e8,#2b2b2c)]" aria-label="All tabs">
        <div
          ref={root}
          tabIndex={-1}
          style={{ left: beside.marginLeft, right: beside.marginRight }}
          className="absolute top-[var(--header-h)] bottom-0 overflow-x-hidden overflow-y-auto [overscroll-behavior:contain] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden outline-none"
          onScroll={() => {
            // Not for the scroll that brought the card in front into view, which it is placed at already.
            if (leaving.current || root.current!.scrollTop === top.current) return;
            const d = dragged();
            if (d) return steps.current.drag(d, true);
            stop();
            place(false);
          }}
        >
          {/* Put away, the top bar is back over the cards, which start under it. */}
          <ul ref={scene} className="list-none m-0 min-h-full box-border flex flex-wrap content-center justify-center gap-x-6 gap-y-5 max-desk:gap-x-4 pt-[calc(32px_+_var(--bar-h)_-_var(--header-h))] max-desk:py-5 pr-[max(24px,var(--safe-right))] pb-[calc(32px_+_var(--safe-bottom))] pl-[max(24px,var(--safe-left))] max-desk:px-4 [transform-origin:0_0]">
            {tabs.map((id) => (
              <Card
                key={id}
                id={id}
                front={id === front}
                onPick={(detail) => press.consumeClick(detail) || leave(id)}
                onPress={(e) => press.onPointerDown(id, e)}
                // A touch held still picks the card up, and is not for the browser's menu of a link.
                onMenu={(e) => press.current()?.touch && e.preventDefault()}
                onClose={() => {
                  if (id === front) onStay();
                  root.current?.focus({ preventScroll: true });
                  close(id, id === front);
                }}
              />
            ))}
            {tabs.length === 0 && (
              <li className={cardBox}>
                <button type="button" aria-label="New tab" className="group block w-full p-0 border-0 bg-transparent text-ink-secondary [font-family:inherit] font-normal text-start outline-none [&:is(:hover,:focus-visible)]:text-ink" onClick={onNew}>
                  <span
                    className="flex items-center justify-center w-full rounded-[12px] bg-[color-mix(in_srgb,var(--fg)_4%,transparent)] group-[:is(:hover,:focus-visible)]:bg-[color-mix(in_srgb,var(--fg)_7%,transparent)] motion-safe:[transition:background-color_150ms_var(--kit-ease)]"
                    style={{ aspectRatio: "var(--page-shape)" }}
                  >
                    <Icon name="add-01" size={24} />
                  </span>
                  <span className="flex items-center h-8 pl-1 text-ui leading-ui">New tab</span>
                </button>
              </li>
            )}
          </ul>
        </div>
      </section>
      <div ref={over} className="absolute inset-0 z-4 overflow-hidden pointer-events-none list-none" aria-hidden inert />
    </>
  );
}

/** How wide a card is. */
const cardBox = "w-[min(300px,calc(50%_-_12px))] max-desk:w-[calc(50%_-_8px)]";

/** A tab's card, in the page's own shape, and its name under it with Close at its end, which nothing that is over the card covers. */
function Card({ id, front, onPick, onPress, onMenu, onClose }: { id: string; front: boolean; onPick: (detail: number) => void; onPress: (e: ReactPointerEvent) => void; onMenu: (e: MouseEvent) => void; onClose: () => void }) {
  const info = useTabInfo(id);
  const name = info?.name ?? "…";
  return (
    <li onPointerDown={onPress} onContextMenu={onMenu} className={`group relative select-none [-webkit-touch-callout:none] ${cardBox} ${front ? "text-ink" : "text-ink-secondary has-[a:is(:hover,:focus-visible)]:text-ink"}`}>
      <div
        data-card={id}
        className="relative overflow-hidden flex items-center justify-center w-full rounded-[12px] bg-background text-(color:--kit-ink-3) shadow-kit-pill [--icon:44px] [&_.icon-tile]:rounded-[10px] group-has-[>a:is(:hover,:focus-visible)]:[box-shadow:0_0_0_1px_color-mix(in_srgb,var(--fg)_28%,transparent),var(--kit-shadow-pill)] group-data-lifted:[box-shadow:0_0_0_1px_color-mix(in_srgb,var(--fg)_28%,transparent),var(--kit-shadow-pill)] motion-safe:[transition:box-shadow_150ms_var(--kit-ease)]"
        style={{ aspectRatio: "var(--page-shape)" }}
      >
        {/* A new tab's page or a start page is laid over its card without its wallpaper, which stays behind it (layout.tsx). */}
        {isPagePane(id) ? <Wallpaper /> : front ? null : <TabIcon info={info} name={name} id={id} size={44} />}
      </div>
      <div className="flex items-center gap-1.5 h-8 pl-1 pr-7 text-ui leading-ui [--icon:14px] [&_.icon-tile]:rounded-xs [&>svg]:flex-none" aria-hidden>
        <TabIcon info={info} name={name} id={id} size={14} />
        <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap"><TabName info={info} /></span>
      </div>
      {/* Over the card, not around it: a page drawn in it has links of its own. */}
      <a
        href={tabHref(id)}
        className="absolute inset-0 outline-none"
        aria-label={name}
        aria-current={front ? "page" : undefined}
        draggable={false}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          onPick(e.detail);
        }}
        onAuxClick={(e) => {
          if (e.button !== 1) return;
          e.preventDefault();
          onClose();
        }}
      />
      <button
        type="button"
        className="absolute right-0 bottom-1.5 size-5 p-0 inline-flex items-center justify-center border-none rounded-full bg-transparent text-(color:--kit-ink-2) after:content-[''] after:absolute after:-inset-1.5 [&:is(:hover,:focus-visible)]:bg-hover [&:is(:hover,:focus-visible)]:text-ink outline-none"
        aria-label={`Close ${name}`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={onClose}
      >
        <Icon name="cancel-01" size={12} />
      </button>
    </li>
  );
}
