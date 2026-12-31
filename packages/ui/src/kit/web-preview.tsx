// A small browser: tabs, a bar and the page under them. After Base's WebPreview.
import { Add01Icon, ArrowLeft02Icon, ArrowRight02Icon, Copy01Icon, CursorRectangleSelection01Icon, Globe02Icon, ReloadIcon } from "@hugeicons/core-free-icons";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { composing } from "../input/keys";
import { cx } from "./cx";
import { IconButton } from "./icon-button";
import { selectAll } from "./fields";
import { Icon } from "./icons";
import { TabStrip, type StripTab } from "./tabs";

/**
 * It draws the browser, and the app has the pages: `children` is the one that is open, an iframe or the app's own, and each
 * `on` is asked for by its button. Without `onBack` or `onForward` there is nowhere to go, and that button is gray. `address`:
 * where it is, which can be typed over. An empty one is a new tab's: it takes the keyboard as that tab opens. A tab's `icon` is the mark of a
 * brand's site, or its `media` the site's own icon in an `img`; with neither it has a globe. `onPick`: Annotate is there, and hears the part of the page that was pressed while it
 * is on. That is for a page drawn here: what is in an iframe is its own. `actions`: what else is in the bar, each an `IconButton` in a `.pill`.
 * Without an `address` there is no bar, as for a tab that isn't a page. `add`: a plus of the app's own after the tabs, such as
 * one with a menu, for `onNewTab`. `end`: what is across from the tabs, each an `IconButton`. `picture`: a tab's page, drawn
 * again. With it there is All tabs after the `actions`, where the page zooms out to a card among a card for each tab.
 */
export function WebPreview({ tabs, tab, address, onTab, onCloseTab, onNewTab, onGo, onBack, onForward, onReload, onPick, actions, picture, add, end, className, children }: {
  tabs: StripTab[];
  tab: string;
  address?: string;
  onTab: (id: string) => void;
  onCloseTab?: (id: string) => void;
  onNewTab?: () => void;
  onGo: (address: string) => void;
  onBack?: () => void;
  onForward?: () => void;
  onReload: () => void;
  onPick?: (element: Element) => void;
  actions?: ReactNode;
  picture?: (id: string) => ReactNode;
  add?: ReactNode;
  end?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const [picking, setPicking] = useState(false);
  const [all, setAll] = useState<"open" | "leaving">();
  const leave = () => setAll((was) => was && "leaving");
  const allButton = useRef<HTMLDivElement>(null);
  // Another tab in front, a new one too, is zoomed into. When the one that was in front is closed, all tabs stay.
  const [front, setFront] = useState(tab);
  const [turned, setTurned] = useState(false);
  if (front !== tab) {
    setFront(tab);
    setTurned(true);
    if (tabs.some((t) => t.id === front)) leave();
  }
  const shown = tabs.map((t) => (t.icon || t.media || t.waiting ? t : { ...t, icon: Globe02Icon }));
  return (
    <div
      className={cx("web", className)}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || !(picking || all)) return;
        e.stopPropagation();
        setPicking(false);
        leave();
      }}
    >
      <div className="web-tabs">
        <TabStrip label="Tabs" tabs={shown} value={tab} onChange={onTab} onClose={onCloseTab} add={add ?? (onNewTab && <IconButton icon={Add01Icon} label="New tab" onClick={onNewTab} />)} />
        {end}
      </div>
      {address !== undefined && <div className="web-bar">
        <div className="pill">
          <IconButton icon={ArrowLeft02Icon} label="Go back" disabled={!onBack} onClick={onBack} />
          <IconButton icon={ArrowRight02Icon} label="Go forward" disabled={!onForward} onClick={onForward} />
          <span className="pill-line" />
          <IconButton icon={ReloadIcon} label="Reload" onClick={onReload} />
        </div>
        {onPick && (
          <button type="button" className="pill is-words web-pick" aria-label="Annotate" aria-pressed={picking} onClick={() => (setPicking(!picking), leave())}>
            <Icon name={CursorRectangleSelection01Icon} size={16} />
            <span>Annotate</span>
          </button>
        )}
        <Address key={`${tab} ${address}`} address={address} focus={turned && !address} onGo={(to) => (onGo(to), leave())} />
        {actions}
        {picture && (
          <div ref={allButton} className="pill">
            <IconButton icon={Copy01Icon} label="All tabs" on={all === "open"} onClick={() => (setPicking(false), all === "open" ? leave() : setAll("open"))} />
          </div>
        )}
      </div>}
      <div className="web-page" role={all ? undefined : "tabpanel"} aria-label={all ? undefined : tabs.find((t) => t.id === tab)?.label}>
        {picking && onPick ? <Picking onPick={onPick}>{children}</Picking> : <div className="web-view" inert={!!all}>{children}</div>}
        {all && picture && (
          <AllTabs
            tabs={shown}
            tab={tab}
            leaving={all === "leaving"}
            picture={picture}
            onPick={(id) => (id === tab ? leave() : onTab(id))}
            onCloseTab={onCloseTab}
            onGone={(focused) => {
              setAll(undefined);
              if (focused) allButton.current?.querySelector("button")?.focus();
            }}
          />
        )}
      </div>
    </div>
  );
}

const ZOOM = { duration: 350, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }; // --kit-ease
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Every tab by its page, small, over the page: it zooms out from the open one, and as it is `leaving` into the one that is
 * open then. `onGone`: it is there, and whether the keyboard's focus was in here.
 */
function AllTabs({ tabs, tab, leaving, picture, onPick, onCloseTab, onGone }: {
  tabs: StripTab[];
  tab: string;
  leaving: boolean;
  picture: (id: string) => ReactNode;
  onPick: (id: string) => void;
  onCloseTab?: (id: string) => void;
  onGone: (focused: boolean) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLUListElement>(null);
  /** The page's size, which each picture is drawn at. */
  const [size, setSize] = useState<{ w: number; h: number }>();
  useLayoutEffect(() => {
    const el = root.current!;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(el);
    return () => sizes.disconnect();
  }, []);
  const columns = size && size.w > 760 ? 3 : 2;
  const wide = size ? Math.min(300, (size.w - 40 - (columns - 1) * 20) / columns) : 0;
  const scale = size?.w ? wide / size.w : 0;

  useLayoutEffect(() => {
    if (!scale) return;
    const box = root.current!;
    // Out of reach as it leaves, it loses the focus.
    const focused = box.contains(document.activeElement);
    const gone = () => onGone(focused && (document.activeElement === document.body || box.contains(document.activeElement)));
    const at = tabs.findIndex((t) => t.id === tab);
    const li = scene.current!.children[at] as HTMLElement | undefined;
    if (!li) return leaving ? gone() : undefined;
    const card = li.querySelector<HTMLElement>(".web-card")!;
    // The picture is of the part of the page that is in sight.
    card.firstElementChild!.scrollTop = box.parentElement!.querySelector(":scope > .web-view")!.scrollTop;
    if (!leaving) {
      box.scrollTop = li.offsetTop - (box.clientHeight - li.offsetHeight) / 2;
      li.querySelector<HTMLElement>(".web-open")!.focus({ preventScroll: true });
    }
    if (still()) return leaving ? gone() : undefined;
    const near = 1 / scale;
    const zoomed = { transform: `translate(${-near * li.offsetLeft}px, ${box.scrollTop - near * li.offsetTop}px) scale(${near})` };
    const go = (el: Element, from: Keyframe, to: Keyframe) => el.animate(leaving ? [to, from] : [from, to], { ...ZOOM, fill: leaving ? "forwards" : "none" });
    const running = [go(scene.current!, zoomed, { transform: "translate(0px, 0px) scale(1)" }), go(card, { borderRadius: "0px" }, { borderRadius: "12px" })];
    // Cancelled, it goes on to somewhere else.
    if (leaving) running[0]!.finished.then(gone, () => {});
    return () => running.forEach((a) => a.cancel());
  }, [scale > 0, leaving, leaving && tab]);

  // One is closed: the others glide into its room.
  const was = useRef({ ids: "", places: new Map<string, [number, number]>() });
  useLayoutEffect(() => {
    if (!scale) return;
    const cards = [...scene.current!.children] as HTMLElement[];
    const now = { ids: tabs.map((t) => t.id).join(" "), places: new Map(cards.map((li, i) => [tabs[i]!.id, [li.offsetLeft, li.offsetTop] as [number, number]])) };
    const { ids, places } = was.current;
    was.current = now;
    if (!ids || ids === now.ids || leaving || still()) return;
    cards.forEach((li, i) => {
      const from = places.get(tabs[i]!.id);
      if (from) li.animate([{ transform: `translate(${from[0] - li.offsetLeft}px, ${from[1] - li.offsetTop}px)` }, { transform: "none" }], ZOOM);
    });
  });

  return (
    <div ref={root} className="web-all" tabIndex={-1} role="group" aria-label="All tabs" inert={leaving}>
      {size && (
        <ul ref={scene}>
          {tabs.map((t) => (
            <li key={t.id} style={{ width: wide }} data-front={t.id === tab || undefined}>
              <div className="web-card" style={{ height: size.h * scale }} aria-hidden inert>
                <div className="web-shot" style={{ width: size.w, height: size.h, scale }}>
                  {picture(t.id)}
                </div>
              </div>
              <div className="web-name" aria-hidden>
                {t.icon ? <Icon name={t.icon} size={14} /> : t.media}
                <span>{t.label}</span>
              </div>
              <button type="button" className="web-open" aria-label={t.label} aria-current={t.id === tab || undefined} onClick={() => onPick(t.id)} />
              {onCloseTab && !t.fixed && (
                <IconButton
                  icon="close"
                  size={12}
                  data-many
                  label={`Close ${t.label}`}
                  onClick={() => {
                    root.current!.focus({ preventScroll: true });
                    onCloseTab(t.id);
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Address({ address, focus, onGo }: { address: string; focus: boolean; onGo: (address: string) => void }) {
  const [text, setText] = useState(address);
  return (
    <form
      className="pill web-address"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) onGo(text.trim());
      }}
    >
      <input
        aria-label="Address"
        placeholder="Type an address"
        autoFocus={focus}
        inputMode="url"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onMouseDown={selectAll}
        onFocus={(e) => e.target.select()}
        onBlur={() => setText(address)}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || composing(e) || text === address) return;
          e.stopPropagation();
          setText(address);
        }}
      />
    </form>
  );
}

/** The page while a part of it is being picked: what is under the pointer, or has the focus, has a frame, and a press takes it and does nothing else. */
function Picking({ onPick, children }: { onPick: (element: Element) => void; children: ReactNode }) {
  const view = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState<Element>();
  const [box, setBox] = useState<CSSProperties>();
  useEffect(() => {
    if (!on) return setBox(undefined);
    const self = view.current!;
    const measure = () => {
      const [from, at] = [self.getBoundingClientRect(), on.getBoundingClientRect()];
      setBox({ left: at.left - from.left + self.scrollLeft, top: at.top - from.top + self.scrollTop, width: at.width, height: at.height });
    };
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(on);
    return () => sizes.disconnect();
  }, [on]);
  const over = (target: EventTarget) => setOn(target === view.current ? undefined : (target as Element));
  const stop = (e: MouseEvent) => (e.preventDefault(), e.stopPropagation());
  return (
    <div
      ref={view}
      className="web-view is-picking"
      onPointerOver={(e) => over(e.target)}
      onPointerLeave={() => setOn(undefined)}
      onFocus={(e) => over(e.target)}
      onMouseDownCapture={stop}
      onClickCapture={(e) => {
        stop(e);
        if (e.target !== view.current) onPick(e.target as Element);
      }}
    >
      {children}
      {box && <span className="web-frame" style={box} aria-hidden />}
    </div>
  );
}
