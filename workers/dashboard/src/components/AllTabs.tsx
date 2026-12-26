// All tabs: the page zooms out to a card among a card for each open tab, over Home's wallpaper, and picking one zooms
// into it. What is open is shown as it is (LiveTab.tsx): the page in front, and each tab whose app is awake
// (lib/tabs.ts), are moved over their cards. A tab that sleeps has its icon on its card.
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import { useNavigate } from "react-router";
import { HOME_TAB_ID, isPageId, NEW_TAB_ID } from "../lib/tab-ids";
import { useTabInfo } from "../lib/tabs";
import { Icon } from "./Icon";
import { TabPage, lay, moved, panesOf, release, sizePages, type Move } from "./LiveTab";
import { TabIcon, tabHref, useCloseTab } from "./TabParts";
import { Wallpaper } from "./Wallpaper";

const MS = 350;
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)"; // --kit-ease
const RADIUS = 12;

const STILL: Move = { x: 0, y: 0, s: 1 };

/** Something open, over its card: where it is laid out, and how it is moved from there. */
type Live = { id: string; el: HTMLElement; base: DOMRect; at: Move };

export type AllTabsHandle = {
  /** Zooms into tab `id`, or back to what is in front. */
  leave: (id?: string) => void;
};

export function AllTabs({ ref, tabs, front, beside, onStay, onClose }: {
  ref: Ref<AllTabsHandle>;
  /** Home's tab, and the open ones after it. */
  tabs: string[];
  /** The tab in front; none on a page that is no tab. */
  front: string | undefined;
  /** The room the open panels take beside the page (Layout.tsx). */
  beside: { marginLeft: number; marginRight: number };
  /** The tab in front is closed from its card: the next one comes to the front, and all tabs stay. */
  onStay: () => void;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const close = useCloseTab();
  const root = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLUListElement>(null);
  const live = useRef<Live[]>([]);
  const running = useRef<Animation[]>([]);
  const cards = useRef(new Map<string, DOMRect>());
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
        const els = isPageId(id) ? (id === now.current ? page() : []) : panesOf(main(), id);
        for (const el of els) live.current.push({ id, el, base: el.getBoundingClientRect(), at: STILL });
      }
      // A page that is no tab has no card: it is out of sight.
      if (!now.current || !cards.current.has(now.current)) for (const el of page()) el.style.opacity = "0";
    }
    for (const l of live.current) {
      const card = cards.current.get(l.id)!;
      const { base, el } = l;
      // What of it the card shows. A page scrolls under the header, and a new tab's reaches up under it: from the header's end.
      const from = isPageId(l.id) ? view : { left: base.left, top: l.id === NEW_TAB_ID ? view.top : base.top, width: base.width };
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

  const leave = (id = now.current) => {
    if (leaving.current) return;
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
    const was = cards.current;
    stop();
    for (const el of page()) release(el);
    place(true);
    for (const [id, to] of cards.current) {
      const from = was.get(id);
      const dx = from ? from.left - to.left : 0;
      const dy = from ? from.top - to.top : 0;
      if (!dx && !dy) continue;
      run(picture(id)!.closest("li")!, { transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0px, 0px)" });
      for (const l of live.current) if (l.id === id) run(l.el, { transform: moved({ ...l.at, x: l.at.x + dx, y: l.at.y + dy }) }, { transform: moved(l.at) });
    }
  }, [tabs, front]);

  // The window or a panel is sized, or a page or an app comes or goes behind: each is laid over its card again.
  useEffect(() => {
    let started = false;
    const again = () => {
      if (leaving.current) return;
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
      leave();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  return (
    <section className="all-tabs absolute inset-0 bg-background" aria-label="All tabs">
      <Wallpaper />
      <div
        ref={root}
        tabIndex={-1}
        style={{ left: beside.marginLeft, right: beside.marginRight }}
        className="absolute top-[var(--header-h)] bottom-0 overflow-x-hidden overflow-y-auto [overscroll-behavior:contain] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden outline-none"
        onScroll={() => {
          // Not for the scroll that brought the card in front into view, which it is placed at already.
          if (leaving.current || root.current!.scrollTop === top.current) return;
          stop();
          place(false);
        }}
      >
        <ul ref={scene} className="list-none m-0 min-h-full box-border flex flex-wrap content-center justify-center gap-x-6 gap-y-5 max-desk:gap-x-4 py-8 max-desk:py-5 pr-[max(24px,var(--safe-right))] pb-[calc(32px_+_var(--safe-bottom))] pl-[max(24px,var(--safe-left))] max-desk:px-4 [transform-origin:0_0]">
          {tabs.map((id) => (
            <Card
              key={id}
              id={id}
              front={id === front}
              onPick={() => leave(id)}
              onClose={id === HOME_TAB_ID ? undefined : () => {
                if (id === front && tabs.length > 1) onStay();
                root.current?.focus({ preventScroll: true });
                close(id, id === front);
              }}
            />
          ))}
        </ul>
      </div>
    </section>
  );
}

/** A tab's card, in the page's own shape, and its name under it with Close at its end, which nothing that is over the card covers; Home's has none. */
function Card({ id, front, onPick, onClose }: { id: string; front: boolean; onPick: () => void; onClose?: () => void }) {
  const info = useTabInfo(id);
  const name = info?.name ?? "…";
  const icon = <TabIcon info={info} name={name} id={id} size={44} />;
  return (
    <li className={`group relative w-[min(300px,calc(50%_-_12px))] max-desk:w-[calc(50%_-_8px)] ${front ? "text-ink" : "text-ink-secondary has-[a:is(:hover,:focus-visible)]:text-ink"}`}>
      <div
        data-card={id}
        className="relative overflow-hidden flex items-center justify-center w-full rounded-[12px] bg-background text-(color:--kit-ink-3) shadow-kit-pill [--icon:44px] [&_.icon-tile]:rounded-[10px] group-has-[>a:is(:hover,:focus-visible)]:[box-shadow:0_0_0_3px_color-mix(in_srgb,var(--fg)_12%,transparent),var(--kit-shadow-pill)] motion-safe:[transition:box-shadow_150ms_var(--kit-ease)]"
        style={{ aspectRatio: "var(--page-shape)" }}
      >
        {/* Home in front is laid over its card without its wallpaper, which stays behind it (Layout.tsx). */}
        {front ? id === HOME_TAB_ID && <Wallpaper /> : isPageId(id) ? <TabPage id={id} icon={icon} /> : icon}
      </div>
      <div className="flex items-center gap-1.5 h-8 pl-1 pr-7 text-ui leading-ui [--icon:14px] [&_.icon-tile]:rounded-xs [&>svg]:flex-none" aria-hidden>
        <TabIcon info={info} name={name} id={id} size={14} />
        <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{name}</span>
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
          onPick();
        }}
        onAuxClick={(e) => {
          if (e.button !== 1 || !onClose) return;
          e.preventDefault();
          onClose();
        }}
      />
      {onClose && (
        <button
          type="button"
          className="absolute right-0 bottom-1.5 size-5 p-0 inline-flex items-center justify-center border-none rounded-full bg-transparent text-(color:--kit-ink-2) after:content-[''] after:absolute after:-inset-1.5 [&:is(:hover,:focus-visible)]:bg-hover [&:is(:hover,:focus-visible)]:text-ink outline-none"
          aria-label={`Close ${name}`}
          onClick={onClose}
        >
          <Icon name="cancel-01" size={12} />
        </button>
      )}
    </li>
  );
}
