// Home's tips, while they are on (Help's Tips, from the account's menu: components/Help.tsx; lib/home-view.ts): a tour of how to get around
// Alto. Each tip is a card, and the cards are a pile laid as the kit's CardStack lays three
// (packages/ui/src/kit/motion.css .card-stack): the top one straight, one leaning out behind it at each side, the rest
// under them. The pile sits beside what its top tip is about, which has a ring around it, and the card has a small
// picture that acts the tip out once: a pointer opens an app, drags an icon into the dock, and so on. A press puts the
// next card on top, and the pile and the ring go on to its place; after the last tip the press is Done, which turns the
// tips off.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { pickedApp, useAssistant } from "../lib/assistant";
import { setHomeView } from "../lib/home-view";
import { AltoFace } from "./AltoFace";
import { Icon } from "./Icon";
import { useIsMobile } from "./Panels";

const homeTips = "home-tips fixed z-15 w-62 h-47 p-0 border-0 rounded-lg [background:none] text-ink [font-family:inherit] [font-weight:inherit] [font-style:inherit] text-ui leading-ui text-start cursor-pointer outline-none [-webkit-tap-highlight-color:transparent] opacity-0 invisible [translate:0_8px] [scale:0.96] [transition:opacity_80ms_ease-out,translate_80ms_ease-out,scale_80ms_ease-out,visibility_0s_80ms] data-on:opacity-100 data-on:visible data-on:[translate:none] data-on:[scale:none] data-on:[transition:opacity_150ms_var(--kit-ease),translate_150ms_var(--kit-ease),scale_150ms_var(--kit-ease)] motion-reduce:[transition:none]! motion-reduce:[animation:none]!";

const homeTipsRing = "home-tips-ring fixed z-15 [box-shadow:0_0_0_2px_var(--kit-blue)] pointer-events-none opacity-0 [transition:opacity_80ms_ease-out] [&[data-on]:not([data-none])]:opacity-100 [&[data-on]:not([data-none])]:[transition:opacity_150ms_var(--kit-ease)] motion-reduce:[transition:none]! motion-reduce:[animation:none]!";

const tipDrop = "tip-drop grid place-items-center w-6 h-6 rounded-[50%] bg-kit-surface shadow-kit-pill text-kit-ink-2 [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[--from-o:0] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[--from-t:-12px_0] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[--from-s:0.5] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[animation:tip-in_300ms_var(--kit-ease)_600ms_both] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&:nth-child(3)]:[animation-delay:700ms] [&.tip-drop]:[.home-tips[data-on]_.home-tip:not([aria-hidden])_&:nth-child(4)]:[animation-delay:800ms]";

const tipArt = "tip-art [.home-tip>&]:relative [.home-tip>&]:flex-none [.home-tip>&]:h-18 [.home-tip>&]:m-0 [.home-tip>&]:flex [.home-tip>&]:items-center [.home-tip>&]:justify-center [.home-tip>&]:overflow-hidden [.home-tip>&]:rounded-[calc(var(--radius-lg)_-_6px)] [.home-tip>&]:bg-kit-track [.home-tip>&]:text-ink [.home-tip>&]:text-[length:11px] [.home-tip>&]:leading-[16px]";

const tipTile = "tip-tile [--size:28px] relative flex-none w-[var(--size)] h-[var(--size)] rounded-[22%] bg-[oklch(0.62_0.11_var(--hue))] [.tip-open>&]:[--size:32px] [&&.tip-tile]:[.tip-tab>&]:[--size:14px] [&&.tip-tile.tip-tile]:[.tip-dock>&]:[--size:22px] [&&.tip-tile.tip-tile.tip-tile]:[.tip-more>&]:[--size:32px] [.tip-more>&]:mr-24 [.tip-select>&:not(:nth-child(3))]:[outline:2px_solid_var(--kit-blue)] [.tip-select>&:not(:nth-child(3))]:outline-offset-2 [.home-tips[data-on]_.home-tip:not([aria-hidden])_.tip-open>&]:[animation:tip-press_250ms_ease-in-out_900ms_both] [.home-tips[data-on]_.home-tip:not([aria-hidden])_.tip-select>&:nth-child(1)]:[animation:tip-picked_150ms_ease-out_600ms_both] [&.tip-tile]:[.home-tips[data-on]_.home-tip:not([aria-hidden])_.tip-select>&:nth-child(2)]:[animation:tip-picked_150ms_ease-out_800ms_both] [&.tip-tile]:[.home-tips[data-on]_.home-tip:not([aria-hidden])_.tip-pin>&]:[animation:tip-press_250ms_ease-in-out_600ms_both]";

const MAC = /Mac|iP(hone|ad|od)/.test(navigator.platform);

const all = (selector: string) => [...document.querySelectorAll(selector)];
/** Home's icons, as the grid or the library has them; with none (a list, a new Home), the dock's. */
const icons = () => {
  const cells = all(".home-grid > li");
  return cells.length ? cells : all(".dock > li");
};

/** An app's icon in a picture: a tile in one of the hues a monogram has (AppIcon.tsx). */
const Tile = ({ hue, className, children }: { hue: number; className?: string; children?: ReactNode }) => (
  <i className={className ? `${tipTile} ${className}` : tipTile} style={{ "--hue": hue } as CSSProperties}>
    {children}
  </i>
);

/**
 * `art`: its picture. `at`: what on screen it is about. `round`: that is a round button. `above`: the pile goes over
 * it, where there is room: what is under it stays in sight. `shows`: what Home puts up for it while it is the top tip
 * (Tips' onShows): "drop", its drop prompt, which by itself is there only on a Home with no icons.
 */
type Tip = { title: string; text: string; art: ReactNode; at: () => Element[]; round?: boolean; above?: boolean; shows?: "drop" };
export type TipShows = Tip["shows"];

/** What Home does, as Dashboard.tsx has it: a finger's words and a finger in the pictures on a phone, a mouse's elsewhere. Picking several needs a mouse. `narrow`: a phone's width, where the person and their menu are in the sidebar's sheet. */
function tips(touch: boolean, narrow: boolean): Tip[] {
  const pointer = <span className="tip-pointer absolute z-1 flex [&_svg]:fill-kit-surface [&_i]:w-4 [&_i]:h-4 [&_i]:-m-1.5 [&_i]:rounded-[50%] [&_i]:bg-[color-mix(in_srgb,var(--ink)_28%,transparent)] [&_i]:[box-shadow:0_0_0_1px_color-mix(in_srgb,var(--ink)_40%,transparent)] [.tip-open>&]:left-[calc(50%_-_46px)] [.tip-open>&]:top-9 [&&.tip-pointer]:[.tip-moved>&]:left-3 [&&.tip-pointer]:[.tip-moved>&]:top-3 [&&.tip-pointer.tip-pointer]:[.tip-more>&]:left-[calc(50%_-_60px)] [&&.tip-pointer.tip-pointer]:[.tip-more>&]:top-9.5 [&&.tip-pointer.tip-pointer.tip-pointer]:[.tip-band>&]:left-[calc(100%_-_3px)] [&&.tip-pointer.tip-pointer.tip-pointer]:[.tip-band>&]:top-[calc(100%_-_3px)] [&&.tip-pointer.tip-pointer.tip-pointer.tip-pointer]:[.tip-file>&]:left-[13px] [&&.tip-pointer.tip-pointer.tip-pointer.tip-pointer]:[.tip-file>&]:top-[15px] [.home-tips[data-on]_.home-tip:not([aria-hidden])_.tip-open>&]:[--from-t:44px_20px] [.home-tips[data-on]_.home-tip:not([aria-hidden])_.tip-open>&]:[animation:tip-in_500ms_var(--kit-ease)_400ms_both] [&.tip-pointer]:[.home-tips[data-on]_.home-tip:not([aria-hidden])_.tip-more>&]:[--from-t:40px_22px] [&.tip-pointer]:[.home-tips[data-on]_.home-tip:not([aria-hidden])_.tip-more>&]:[animation:tip-in_500ms_var(--kit-ease)_400ms_both]">{touch ? <i /> : <Icon name="cursor-02" />}</span>;
  return [
    {
      title: "Open an app",
      text: `${touch ? "Tap" : "Click"} an icon to open it. Every open app gets a tab in the bar at the top.`,
      // The pointer presses an icon, and its tab comes.
      art: (
        // Open an app: the pointer comes to an icon and presses it, and its tab comes in beside it.
        <span className={`${tipArt} tip-open gap-7`}>
          <Tile hue={255} />
          <span className="tip-tab flex items-center gap-1.5 h-6 py-0 pr-2.5 pl-[5px] rounded-full bg-kit-surface shadow-kit-pill [&>i:last-child]:w-8 [&>i:last-child]:h-1 [&>i:last-child]:rounded-[2px] [&>i:last-child]:bg-kit-press [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[--from-o:0] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[--from-t:-8px_0] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[animation:tip-in_300ms_var(--kit-ease)_1100ms_both]">
            <Tile hue={255} />
            <i />
          </span>
          {pointer}
        </span>
      ),
      at: () => icons().slice(0, 1),
    },
    {
      title: "Make Home yours",
      text: `${touch ? "Hold an icon, then drag it" : "Drag an icon"} to a new place, or into the Dock to keep it close.`,
      // An icon comes down into the dock, in hand.
      art: (
        // Make Home yours: an icon comes down into the dock, in hand.
        <span className={`${tipArt} tip-arrange items-end pb-2`}>
          <span className="tip-dock flex gap-[5px] p-[5px] rounded-[11px] bg-kit-surface shadow-kit-pill">
            <Tile hue={25} />
            <Tile hue={165} />
            <Tile hue={255} className="tip-moved [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[--from-t:-72px_-32px] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[--from-r:-8deg] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[animation:tip-in_800ms_var(--kit-ease)_500ms_both]">
              {pointer}
            </Tile>
          </span>
        </span>
      ),
      at: () => all(".dock"),
    },
    {
      title: touch ? "Touch and hold for more" : "Right-click for more",
      text: "On an app for its info or a fork. On the background to add an app.",
      // An app's menu opens from under the pointer.
      art: (
        <span className={`${tipArt} tip-more`}>
          <Tile hue={320} />
          {pointer}
          <span className="tip-menu absolute left-[calc(50%_-_24px)] top-2 flex flex-col w-22 p-[3px] rounded-[10px] bg-kit-surface shadow-kit-menu [transform-origin:0_50%] [&>span]:flex [&>span]:items-center [&>span]:gap-[5px] [&>span]:h-[17px] [&>span]:py-0 [&>span]:px-[5px] [&>span]:rounded-[7px] [&>span:first-child]:bg-kit-hover [&_svg]:text-kit-ink-2 [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[--from-o:0] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[--from-s:0.9] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[animation:tip-in_150ms_var(--kit-ease)_950ms_both]">
            <span>
              <Icon name="add-01" size={12} />
              New file
            </span>
            <span>
              <Icon name="information-circle" size={12} />
              App info
            </span>
            <span>
              <Icon name="git-fork" size={12} />
              Fork…
            </span>
          </span>
        </span>
      ),
      at: () => icons().slice(-1),
    },
    ...(touch
      ? []
      : [
          {
            title: "Select several",
            text: "Drag across the background, or Shift-click icons, to pick several.",
            // The band grows over two icons, which are picked.
            art: (
              // Select several: the band grows from its corner over two of three icons, and they are picked.
              <span className={`${tipArt} tip-select gap-3.5`}>
                <Tile hue={255} />
                <Tile hue={25} />
                <Tile hue={165} />
                <span className="tip-band absolute left-[calc(50%_-_66px)] top-3 w-22.5 h-12 rounded-[4px] bg-[color-mix(in_srgb,var(--kit-blue)_12%,transparent)] [box-shadow:inset_0_0_0_1px_color-mix(in_srgb,var(--kit-blue)_55%,transparent)] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[animation:tip-band_800ms_var(--kit-ease)_500ms_both]">{pointer}</span>
              </span>
            ),
            at: icons,
          },
        ]),
    {
      title: "Keep files on Home",
      text: `In Browse, a file's menu has Add to Home. ${touch ? "Touch and hold" : "Right-click"} it here for a widget.`,
      // A file's icon is pressed, and its widget opens out beside it.
      art: (
        // Keep files on Home: a file's icon, and the widget it opens out into beside it.
        <span className={`${tipArt} tip-pin gap-2.5`}>
          <Tile hue={205} />
          <span className="tip-widget flex flex-col justify-center gap-[5px] w-19 h-11 py-0 px-2.5 rounded-[10px] bg-kit-surface shadow-kit-pill [transform-origin:0_50%] [&>i]:h-1 [&>i]:rounded-full [&>i]:bg-kit-press [&>i:first-child]:w-[55%] [&&.tip-widget]:[&>i:last-child]:w-[80%] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[--from-o:0] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[--from-s:0.9] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[animation:tip-in_200ms_var(--kit-ease)_800ms_both]">
            <i />
            <i />
            <i />
          </span>
        </span>
      ),
      // A file or a folder that is on Home (lib/apps.ts PIN); with none, the dock, where Browse is.
      at: () => {
        const pins = all('.home-grid > li[data-id^="pin:"]');
        return pins.length ? pins.slice(0, 1) : all(".dock");
      },
    },
    {
      title: "Drop an app file",
      text: "Drag an app file onto Alto from your computer to add and open the app.",
      // A file comes in, in hand, and the window says what a drop does (DropToInstall.tsx).
      art: (
        <span className={`${tipArt} ${tipDrop}`}>
          {/* Drop an app file: a file comes in, in hand, and the dashed line of a drop (.drop-overlay) shows with its
             words. */}
          <span className="tip-drop-zone absolute inset-1.5 flex items-end justify-center pb-1 [border:1.5px_dashed_var(--kit-ink-2)] rounded-[6px] text-kit-ink-2 [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[--from-o:0] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[animation:tip-in_200ms_var(--kit-ease)_800ms_both]">Drop to open</span>
          <span className="tip-file relative grid place-items-center w-6 h-7 mb-4 rounded-[6px] bg-kit-surface shadow-kit-pill [&>svg]:text-kit-ink-2 [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[--from-t:-72px_-30px] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[--from-r:-8deg] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[animation:tip-in_800ms_var(--kit-ease)_500ms_both]">
            <Icon name="file-01" size={14} />
            {pointer}
          </span>
        </span>
      ),
      // Home says so, in its middle, over Create and Library: with no icons, and for this tip (`shows`).
      at: () => all(".home-empty > p"),
      above: true,
      shows: "drop",
    },
    {
      title: "Find anything",
      text: touch ? "The magnifier finds apps, files and settings by name." : `Press ${MAC ? "⌘K" : "Ctrl+K"} to find apps, files and settings by name.`,
      // A name is typed into the search field.
      art: (
        <span className={`${tipArt} tip-find`}>
          {/* Find anything: a name is typed into the search field. */}
          <span className="tip-field flex items-center gap-1.5 w-42 h-7.5 py-0 pr-1.5 pl-2.5 rounded-full bg-kit-surface shadow-kit-pill text-caption [&_svg]:flex-none [&_svg]:text-kit-ink-2 [&>span]:max-w-[4ch] [&>span]:overflow-hidden [&>span]:whitespace-nowrap [&>kbd]:ml-auto [&>kbd]:h-4.5 [&>kbd]:py-0 [&>kbd]:px-[7px] [&>kbd]:rounded-full [&>kbd]:bg-kit-track [&&.tip-field]:[&>kbd]:text-kit-ink-2 [&>kbd]:[font-family:inherit] [&>kbd]:[font-weight:inherit] [&>kbd]:[font-style:inherit] [&>kbd]:text-[length:11px] [&>kbd]:leading-[18px] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&>span]:[animation:tip-type_600ms_steps(4)_600ms_both]">
            <Icon name="search-01" size={14} />
            <span>draw</span>
            {!touch && <kbd>{MAC ? "⌘K" : "Ctrl K"}</kbd>}
          </span>
        </span>
      ),
      // The header's, or the sidebar's while that is open (NavSidebar.tsx).
      at: () => all(':is(.header, .nav-sidebar) [aria-label="Search"]'),
      round: true,
    },
    {
      title: "Ask Alto",
      text: "Alto's face, in the Dock, opens a chat with the assistant.",
      // Alto asks what the Chat page asks (pages/DevChat.tsx).
      art: (
        // Ask Alto: its face, and what it asks.
        <span className={`${tipArt} tip-alto gap-2`}>
          <AltoFace size={32} />
          <span className="tip-bubble h-7 py-0 px-3 rounded-full bg-kit-surface shadow-kit-pill text-caption leading-[28px] [transform-origin:0_50%] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[--from-o:0] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[--from-s:0.9] [.home-tips[data-on]_.home-tip:not([aria-hidden])_&]:[animation:tip-in_200ms_var(--kit-ease)_600ms_both]">What do you want to make?</span>
        </span>
      ),
      at: () => all(".home .dock .dock-chat"),
      round: true,
    },
    {
      title: "Help is in your menu",
      text: narrow ? "Open the sidebar: your menu, at its foot, has these tips, Alto's docs and a video." : "Your menu has Help: these tips, Alto's docs and a video.",
      // Help's actions come out from the account, one after another (components/Help.tsx).
      art: (
        // Help is in your menu: the account's face, and Help's actions out beside it.
        <span className={`${tipArt} tip-help gap-1.5`}>
          <span className="tip-face w-6 h-6 rounded-[50%] bg-ink" />
          <span className={tipDrop}>
            <Icon name="bulb" size={12} />
          </span>
          <span className={tipDrop}>
            <Icon name="book-open-01" size={12} />
          </span>
          <span className={tipDrop}>
            <Icon name="play-circle" size={12} />
          </span>
        </span>
      ),
      at: () => all(narrow ? ".header .nav-toggle" : ".header .account-bar, .nav-sidebar .sidebar-account"),
      round: true,
    },
  ];
}

/** Where a card lies by how far down the pile it is: the top one straight, the next two leaning out, left then right. */
const LEAN = [0, -1, 1];
/** How far the ring is from what it is around, the pile from the ring, and the pile from the pane's edges. */
const RING = 4;
const GAP = 14;
const EDGE = 20;
/** How long the pile and the ring take from one tip's place to the next (is-going). */
const GO_MS = 400;

/** How many tips are left, the top one too: what the badge on the header's lit bulb counts down (components/Help.tsx). */
let left = 0;
const leftListeners = new Set<() => void>();
export const useTipsLeft = () =>
  useSyncExternalStore(
    (tell) => (leftListeners.add(tell), () => void leftListeners.delete(tell)),
    () => left,
  );

/**
 * `onShows`: told what the top tip has Home put up (a tip's `shows`), and nothing once it is no more the top one or the tips are off.
 */
export function Tips({ on, onShows }: { on: boolean; onShows?: (what: TipShows) => void }) {
  // A phone that turns, or a window made narrow, has the person elsewhere.
  const narrow = useIsMobile();
  // Ask Alto's is about its face, which an assistant of the person's own replaces.
  const own = !!pickedApp(useAssistant());
  const list = useMemo(() => tips(matchMedia("(pointer: coarse)").matches, narrow).filter((t) => !own || t.title !== "Ask Alto"), [narrow, own]);
  const [gone, setTop] = useState(0);
  const pile = useRef<HTMLButtonElement>(null);
  const ring = useRef<HTMLSpanElement>(null);
  const n = list.length;
  // The last, where the list got shorter meanwhile.
  const top = Math.min(gone, n - 1);
  const tip = list[top]!;
  // Before paint, and before the pile is placed again: what Home puts up is there to point at from the first frame.
  const shows = on ? tip.shows : undefined;
  useLayoutEffect(() => onShows?.(shows), [shows]);
  useLayoutEffect(() => {
    left = n - top;
    for (const tell of leftListeners) tell();
  }, [n, top]);

  /** Puts the ring around what the top tip is about, and the pile beside it: under it, or over it where there is no room under (or the tip is `above`). With nothing to point at, the pile is in Home's bottom left corner. */
  const place = () => {
    const card = pile.current!;
    const spot = ring.current!;
    const home = (document.querySelector(".home") ?? document.body).getBoundingClientRect();
    const [w, h] = [card.offsetWidth, card.offsetHeight];
    const rects = tip
      .at()
      .filter((el) => getComputedStyle(el).visibility !== "hidden")
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0);
    if (!rects.length) {
      spot.dataset.none = "";
      card.style.left = `${home.left + EDGE}px`;
      card.style.top = `${home.bottom - h - EDGE}px`;
      return;
    }
    const left = Math.min(...rects.map((r) => r.left));
    const right = Math.max(...rects.map((r) => r.right));
    const up = Math.min(...rects.map((r) => r.top));
    const down = Math.max(...rects.map((r) => r.bottom));
    delete spot.dataset.none;
    Object.assign(spot.style, { left: `${left - RING}px`, top: `${up - RING}px`, width: `${right - left + 2 * RING}px`, height: `${down - up + 2 * RING}px` });
    const radius = parseFloat(getComputedStyle(tip.at()[0]!).borderTopLeftRadius) || 12;
    spot.style.borderRadius = tip.round ? "999px" : `${radius + RING}px`;
    const over = up - RING - GAP - h;
    const under = down + RING + GAP;
    const header = document.querySelector(".header")?.getBoundingClientRect().bottom ?? 0;
    const goesUnder = tip.above && over >= header ? false : under + h <= innerHeight - EDGE;
    card.style.top = `${Math.round(goesUnder ? under : Math.max(header, over))}px`;
    card.style.left = `${Math.round(Math.max(home.left + EDGE, Math.min((left + right) / 2 - w / 2, home.right - EDGE - w)))}px`;
  };
  // With every render of Home: its icons may have moved.
  useLayoutEffect(place);
  const placed = useRef(place);
  placed.current = place;
  // And on a resize or a scroll, at once.
  useEffect(() => {
    const onMove = () => placed.current();
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, { capture: true, passive: true });
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, { capture: true });
    };
  }, []);
  // From one tip to the next they glide; the first tip is where it is as they show.
  const [going, setGoing] = useState(false);
  useEffect(() => {
    if (!going) return;
    const done = setTimeout(() => setGoing(false), GO_MS);
    return () => clearTimeout(done);
  }, [going, top]);
  // Done turned them off: the next time, the tour starts over. Once the pile is gone.
  useEffect(() => {
    if (on || top === 0) return;
    const gone = setTimeout(() => setTop(0), 100);
    return () => clearTimeout(gone);
  }, [on, top]);

  return createPortal(
    <>
      {/* The ring around what the tip is about, in the blue of what is picked. */}
      <span ref={ring} className={going ? `${homeTipsRing} is-going [&&.is-going]:[&.home-tips-ring[data-on]]:[transition:opacity_150ms_var(--kit-ease),left_400ms_var(--kit-ease),top_400ms_var(--kit-ease),width_400ms_var(--kit-ease),height_400ms_var(--kit-ease),border-radius_400ms_var(--kit-ease)]` : homeTipsRing} data-on={on || undefined} aria-hidden />
      {/* Home's tips, while the light bulb in the bottom left corner is lit: a tour, a card a tip, in a pile beside
         what its top tip is about, which has a ring around it (Tips.tsx places both, over the header too: they are the
         page's own, not Home's). The pile is the kit's CardStack of three (packages/ui/src/kit/motion.css
         .card-stack): the top card straight, one leaning out behind it at each side, the rest under them. The whole
         pile is one button: a press puts the next card on top, and the pile and the ring glide to its place
         (.is-going), and only then does the card's picture act its tip out, once. They come in 150ms and leave in 80. */}
      <button
        ref={pile}
        type="button"
        className={going ? `${homeTips} is-going [&.home-tips[data-on]]:[transition:left_400ms_var(--kit-ease),top_400ms_var(--kit-ease)]` : homeTips}
        data-on={on || undefined}
        inert={!on}
        onClick={() => {
          if (top === n - 1) return setHomeView({ tips: false });
          setGoing(true);
          setTop(top + 1);
        }}
      >
        {list.map((t, i) => {
          const depth = (i - top + n) % n;
          const lean = LEAN[depth] ?? 0;
          return (
            // Under the three that show.
            <span
              key={t.title}
              className="home-tip absolute inset-0 flex flex-col pt-1.5 px-1.5 pb-2.5 rounded-[inherit] bg-kit-surface shadow-kit-menu [transform:translate(calc(var(--k)_*_5px),calc(var(--a)_*_3px))_rotate(calc(var(--k)_*_3deg))] [transform-origin:50%_120%] [transition:transform_400ms_cubic-bezier(0.34,1.36,0.64,1),opacity_150ms_ease-out] data-under:opacity-0 [&>*]:my-0 [&>*]:mx-2.5 [&.home-tip]:[&>*]:[transition:opacity_150ms_ease-out] [&.home-tip]:[&[aria-hidden]>*]:opacity-0 [.home-tips:is(:hover,_:focus-visible)_&]:[transform:translate(calc(var(--k)_*_9px),calc(var(--a)_*_2px))_rotate(calc(var(--k)_*_5deg))] [.home-tips:is(:hover,_:focus-visible)_&]:[transition:transform_250ms_var(--kit-ease),opacity_150ms_ease-out] [&_strong]:mt-2.5 [&_strong]:mb-0.5 [&_strong]:font-medium [&>span]:text-kit-ink-2 motion-reduce:[transition:none]! motion-reduce:[animation:none]! [&.home-tip]:motion-reduce:[&_*]:[transition:none]! [&.home-tip]:motion-reduce:[&_*]:[animation:none]! [&.home-tip.home-tip]:motion-reduce:[&>*]:[transition:none]! [&.home-tip.home-tip]:motion-reduce:[&>*]:[animation:none]!"
              data-under={depth >= LEAN.length || undefined}
              aria-hidden={depth > 0 || undefined}
              style={{ "--k": lean, "--a": Math.abs(lean), zIndex: n - depth } as CSSProperties}
            >
              {t.art}
              <strong>{t.title}</strong>
              <span>{t.text}</span>
              <span className="home-tip-foot [.home-tip>&]:mt-auto [.home-tip>&]:flex [.home-tip>&]:items-center justify-between text-caption leading-caption tabular-nums [&>span]:inline-flex [&>span]:items-center [&>span]:gap-0.5 [&>span]:[transition:color_80ms_ease-out] [.home-tips:is(:hover,_:focus-visible)_&>span]:text-ink">
                {i + 1} of {n}
                {i === n - 1 ? (
                  <span>Done</span>
                ) : (
                  <span>
                    Next
                    <Icon name="arrow-right-01" size={14} />
                  </span>
                )}
              </span>
            </span>
          );
        })}
      </button>
    </>,
    document.body,
  );
}
