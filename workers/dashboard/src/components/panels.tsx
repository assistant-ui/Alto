// Panels: a main area with up to two collapsible panels (right, bottom) on react-resizable-panels, each with a 40px
// header and its own show/hide toggle. ⌘I and ⌘J toggle them (⌘B is Alto's sidebar's); dragging a panel
// past its minimum snaps it shut. On a phone the right panel is a sheet over the page. Opening and closing ease the panel's size over
// 200ms; reduced motion snaps. Split is one such panel beside the rest, for a split inside a panel. UnderPanel is the
// shell's own, under its header: Alto's sidebar, flat along the window's start, and the cards at its end.
import { createContext, useContext, useEffect, useInsertionEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type Ref, type RefObject } from "react";
import { Group, Panel, Separator, usePanelRef, type Layout, type LayoutChangedMeta } from "react-resizable-panels";
import { shortcutKey } from "alto-ui/keys";
import { IconButton } from "./button";
import { besideDialog, stayWhileComposing } from "./beside-dialog";
import { useKept } from "../platform/storage/use-kept";
import { IconSwap, type IconName } from "./icon";
import { glass, panelHandle, panelTitle } from "./looks";

const panelLook = "panel flex flex-col relative h-full bg-background";

type Side = "right" | "bottom";
/** A panel's size when it opens, its smallest and its largest. */
type Size = readonly [open: string, min: string, max: string];

const PANELS: Record<Side, { size: Size; key: string; openIcon: IconName; closedIcon: IconName }> = {
  right: { size: ["24rem", "16rem", "42rem"], key: "i", openIcon: "sidebar-right", closedIcon: "layout-align-right" },
  bottom: { size: ["16rem", "8rem", "70%"], key: "j", openIcon: "sidebar-bottom", closedIcon: "layout-align-bottom" },
};
const SIDES = Object.keys(PANELS) as Side[];

// Expand and collapse take this long (its utilities have the same 200ms and curve).
const DURATION = 200;
const EASE_MOVE = "cubic-bezier(0.4, 0, 0.2, 1)";

/** A phone, or a window as narrow: the right panel is a sheet, as Alto's sidebar is (the sheets' utilities have the same width). */
export const NARROW = "(max-width: 760px)";
const watchNarrow = (changed: () => void) => {
  const query = matchMedia(NARROW);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
export const useIsMobile = () => useSyncExternalStore(watchNarrow, () => matchMedia(NARROW).matches);

type PanelsContextValue = {
  isOpen: (side: Side) => boolean;
  toggle: (side: Side) => void;
  names: Record<Side, string>;
};

const PanelsContext = createContext<PanelsContextValue | null>(null);

export function usePanels() {
  const context = useContext(PanelsContext);
  if (!context) throw new Error("usePanels must be used within <Panels>.");
  return context;
}

function PanelToggle({ side, close = false }: { side: Side; close?: boolean }) {
  const { isOpen, toggle, names } = usePanels();
  const { key, openIcon, closedIcon } = PANELS[side];
  const open = isOpen(side);
  const label = `${open ? "Hide" : "Show"} ${names[side]}`;
  return (
    <IconButton
      label={label}
      tip={label}
      shortcut={`mod+${key}`}
      className="panel-toggle [button&.icon-button]:w-7 [button&.icon-button]:h-7 data-filled:bg-accent data-filled:text-foreground"
      aria-pressed={close ? undefined : open}
      data-filled={open && !close ? "" : undefined}
      onClick={() => toggle(side)}
    >
      <IconSwap name={close ? "cancel-01" : open ? openIcon : closedIcon} />
    </IconButton>
  );
}

function PanelHeader({ title, end }: { title: ReactNode; end?: ReactNode }) {
  return (
    // Over the panel's body; and what's in it can go by the header's own width.
    <header className="panel-header relative z-1 flex-none h-10 flex items-center gap-2 py-0 px-2 text-body leading-body text-foreground [container-type:inline-size]">
      <div className="panel-header-title flex-1 min-w-0 flex items-center gap-1">{typeof title === "string" ? title && <span className={panelTitle}>{title}</span> : title}</div>
      {end ? <div className="panel-header-end flex-none flex items-center gap-1">{end}</div> : null}
    </header>
  );
}

function PanelBody({ scroll = true, children }: { scroll?: boolean; children?: ReactNode }) {
  return (
    <div className="panel-body flex flex-col flex-1 min-h-0 overflow-hidden data-scroll:overflow-auto data-scroll:[scrollbar-width:thin]" data-scroll={scroll ? "" : undefined}>
      {children}
    </div>
  );
}

// Collapses rather than unmounting: an unmounted panel hands its space to a neighbour, which can throw the other side
// out to its largest size. The handle is disabled, not removed, or the library lets the gap be dragged.
function CollapsiblePanel({ id, side, size, open, children }: {
  /** Its own in the page: `panel-<side>` in Panels. */
  id: string;
  side: "left" | Side;
  size: Size;
  open: boolean;
  children: ReactNode;
}) {
  const panelRef = usePanelRef();
  const elementRef = useRef<HTMLDivElement>(null);
  const [defaultSize, minSize, maxSize] = size;

  // Only a change of `open` moves the panel, so a drag that closes it isn't echoed back as an expand. Its first value
  // moves nothing: its size on mount already has it.
  const synced = useRef(open);
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || synced.current === open) return;
    synced.current = open;
    if (open) panel.resize(defaultSize);
    else panel.collapse();
  }, [open, panelRef, defaultSize]);

  // A closed panel can't be reached by Tab.
  useEffect(() => {
    elementRef.current?.toggleAttribute("inert", !open);
  }, [open]);

  const handle = <Separator disabled={!open} className={open ? panelHandle : "panel-handle relative z-2 flex-none flex items-center justify-center bg-border outline-none after:content-[''] after:absolute after:inset-y-0 after:-inset-x-1 [&.panel-handle]:before:content-[''] before:flex-none before:w-1 before:h-6 before:rounded-sm before:bg-border before:opacity-0 before:[transition:opacity_100ms_ease-in-out] [&:is([data-separator='hover'],_[data-separator='active'],_[data-separator='focus'],_:focus-visible)::before]:opacity-100 aria-[orientation=horizontal]:w-full aria-[orientation=horizontal]:[&::after]:-inset-y-1 aria-[orientation=horizontal]:[&::after]:inset-x-0 aria-[orientation=horizontal]:[&::before]:w-6 aria-[orientation=horizontal]:[&::before]:h-1 panel-handle-off w-0 invisible pointer-events-none aria-[orientation=horizontal]:h-0"} />;

  // `defaultSize` and `minSize` are only read on mount, so they have to agree with the first render.
  const panel = (
    // Positioned, so a closed panel also clips what's absolute inside it.
    <Panel
      id={id}
      panelRef={panelRef}
      elementRef={elementRef}
      collapsible
      collapsedSize={0}
      defaultSize={open ? defaultSize : 0}
      minSize={open ? minSize : 0}
      maxSize={maxSize}
      groupResizeBehavior="preserve-pixel-size"
      className={panelLook}
      style={{ overflow: "hidden" }}
    >
      {/* No narrower than the panel's smallest, so what's in it holds its shape while the panel closes over it. */}
      <div className="panel-fill flex flex-col flex-1 min-h-0" style={side === "bottom" ? { minHeight: minSize } : { minWidth: minSize }}>
        {children}
      </div>
    </Panel>
  );

  return side === "left" ? (
    <>
      {panel}
      {handle}
    </>
  ) : (
    <>
      {handle}
      {panel}
    </>
  );
}

/** A side panel on a phone: a modal sheet from its edge. What's in it is there only while the sheet is. */
function PanelSheet({ side, label, header, close, open, onClose, children }: {
  side: "left" | "right";
  /** What the sheet is called. */
  label: string;
  header: ReactNode;
  /** The button at its header's end that closes it. */
  close: ReactNode;
  open: boolean;
  onClose: () => void;
  children?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  // Kept until the sheet has slid away.
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open) {
      if (!el.open) el.showModal();
      return;
    }
    if (el.open) el.close();
    const gone = setTimeout(() => setShown(false), DURATION);
    return () => clearTimeout(gone);
  }, [open]);

  return (
    // A side panel on a phone: a sheet that slides in from its edge, over a scrim.
    <dialog
      ref={dialog}
      className={`panel-sheet fixed top-0 right-auto bottom-0 left-0 w-[min(18rem,100vw_-_48px)] h-full max-w-none max-h-none m-0 pt-[var(--safe-top)] px-0 pb-[var(--safe-bottom)] border-0 bg-background text-foreground flex-col [transform:translateX(-100%)] [transition:transform_200ms_cubic-bezier(0.4,0,0.2,1),overlay_200ms_allow-discrete,display_200ms_allow-discrete] open:flex open:[transform:none] backdrop:bg-scrim backdrop:opacity-0 backdrop:[transition:opacity_200ms_ease-in-out,overlay_200ms_allow-discrete,display_200ms_allow-discrete] open:backdrop:opacity-100 starting:open:[transform:translateX(-100%)] starting:open:backdrop:opacity-0 motion-reduce:[transition:none]! [&.panel-sheet]:motion-reduce:backdrop:[transition:none]! ${side === "right" ? "panel-sheet-right [&.panel-sheet-right]:top-0 [&.panel-sheet-right]:right-0 [&.panel-sheet-right]:bottom-0 [&.panel-sheet-right]:left-auto [&.panel-sheet-right]:w-[min(26rem,100vw_-_48px)] [&.panel-sheet-right]:[transform:translateX(100%)] [&.panel-sheet-right]:open:[transform:none] [&.panel-sheet-right]:starting:open:[transform:translateX(100%)]" : "panel-sheet-left"}`}
      aria-label={label}
      onKeyDown={stayWhileComposing}
      onClose={onClose}
      onClick={(e) => besideDialog(e) && onClose()}
    >
      {shown && (
        <>
          <PanelHeader title={header} end={close} />
          <PanelBody>{children}</PanelBody>
        </>
      )}
    </dialog>
  );
}

// A drag past a panel's minimum snaps it shut, or open again, in one step. A CSS transition can't be switched on in
// time for that step without also dragging behind the pointer, so the snap is played back from the sizes on either
// side of it.
function useSnapAnimation(skip: RefObject<boolean>) {
  const group = useRef<HTMLDivElement>(null);
  const last = useRef<Layout | null>(null);

  const onLayoutChange = (layout: Layout) => {
    const previous = last.current;
    last.current = layout;
    const el = group.current;
    if (!previous || !el || skip.current) return;

    const snapped = Object.keys(layout).some((id) => (previous[id] ?? 0) > 0 !== (layout[id] ?? 0) > 0);
    if (!snapped) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    for (const id of Object.keys(layout)) {
      const panel = el.querySelector<HTMLElement>(`:scope > [id="${id}"]`);
      if (!panel || previous[id] === undefined) continue;
      panel.getAnimations().forEach((animation) => animation.cancel());
      panel.animate([{ flexGrow: previous[id] / 100 }, { flexGrow: layout[id] / 100 }], { duration: DURATION, easing: EASE_MOVE });
    }
  };

  return { elementRef: group, onLayoutChange };
}

/**
 * Two panes with a panel's handle between them: `side`, which opens and closes as a panel does (a change of `open` is
 * eased, a drag past its smallest snaps it shut), and the rest beside it.
 */
export function Split({ id, side, at = "left", size, open, onOpenChange, children }: {
  /** Names its panes, apart from any other group's: `<id>-side` and `<id>-main`. */
  id: string;
  side: ReactNode;
  /** The edge `side` is along. */
  at?: "left" | "right";
  size: Size;
  open: boolean;
  /** A drag closed it, or opened it again. */
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  // On in the render that changes `open`, so the size it moves to in that commit is eased.
  const [animating, setAnimating] = useState(false);
  const [was, setWas] = useState(open);
  if (was !== open) {
    setWas(open);
    setAnimating(true);
  }
  const animatingRef = useRef(false);
  animatingRef.current = animating;
  useEffect(() => {
    if (!animating) return;
    const done = setTimeout(() => setAnimating(false), DURATION);
    return () => clearTimeout(done);
  }, [animating, open]);
  const snap = useSnapAnimation(animatingRef);
  const pane = (
    <CollapsiblePanel id={`${id}-side`} side={at} size={size} open={open}>
      {side}
    </CollapsiblePanel>
  );

  return (
    <Group
      {...snap}
      className="panels-split [&[data-animating]>*]:[transition:flex-grow_200ms_cubic-bezier(0.4,0,0.2,1)] [&:has([data-separator='active'])_iframe]:pointer-events-none motion-reduce:[&[data-animating]>*]:[transition:none]!"
      data-animating={animating || undefined}
      onLayoutChanged={(layout, { isUserInteraction }) => {
        if (isUserInteraction) onOpenChange((layout[`${id}-side`] ?? 0) > 0);
      }}
    >
      {at === "left" && pane}
      {/* While `side` is open the window's edge there is its own, and so is that edge's safe area. */}
      <Panel id={`${id}-main`} className={panelLook} style={{ overflow: "hidden", ...(open && { [`--safe-${at}`]: "0px" }) }}>
        {children}
      </Panel>
      {at === "right" && pane}
    </Group>
  );
}

/**
 * How a panel under the header comes and goes. One that the page makes room for moves by its place, as the page and the
 * header do: a transform would be the compositor's, ahead of them by a frame, or by many while the page is busy, with a
 * gap between. One over the page has nothing to keep up with.
 */
const comes = {
  left: "left-(--here) starting:left-(--away) inert:left-(--away) motion-safe:[transition:left_300ms_var(--kit-ease)]",
  right: "right-(--here) starting:right-(--away) inert:right-(--away) motion-safe:[transition:right_300ms_var(--kit-ease)]",
  leftOver: "left-(--here) [translate:0_0] starting:[translate:calc(-100%_-_8px)_0] inert:[translate:calc(-100%_-_8px)_0] motion-safe:[transition:translate_300ms_var(--kit-ease)]",
  rightOver: "right-(--here) [translate:0_0] starting:[translate:calc(100%_+_8px)_0] inert:[translate:calc(100%_+_8px)_0] motion-safe:[transition:translate_300ms_var(--kit-ease)]",
  sheet: "[translate:0_0] starting:[translate:0_calc(100%_+_8px)] inert:[translate:0_calc(100%_+_8px)] motion-safe:[transition:translate_300ms_var(--kit-ease)]",
};

/**
 * Has the shell say that an edge in it is dragged (`data-sizing` on `.shell`): what stands beside the panel keeps up with no easing, and no
 * frame takes the pointer. Not asked there with :has(), for which Chrome styles the whole shell again each time an element is put in it or
 * taken out. An insertion effect, so it is there before any layout effect of the same change measures the page.
 */
export function useSizing(how: "drag" | "snap" | undefined) {
  useInsertionEffect(() => {
    const shell = how && document.querySelector<HTMLElement>(".shell");
    if (!shell) return;
    shell.dataset.sizing = how;
    return () => void delete shell.dataset.sizing;
  }, [how]);
}

/** How long a panel under the header takes to come and go: as long as the page takes to make its room (the shell's `.main`). */
const SLIDE = 300;

/**
 * A panel under the shell's header, as an app has one under its bar (the kit's Panel, in Pages): a card along the
 * window's left or right side, 8px in, which comes in from that side as the kit's does, and leaves the same way. The page
 * keeps to the room that is left (the shell's `.main`), so the card covers none of it. Its inner edge is the kit's Panels'
 * handle: a grip under the pointer, a drag that sizes it, and one past half its least width that snaps it shut, or
 * open again before it is let go; the arrow keys size it too. Shut by a drag, it is next as wide as before that drag.
 * What is in it stays till it has left. `floating`: over the page for a moment, which keeps its room, under a menu's shadow. `flat`: no card but a column, from the header to the
 * window's foot, against its own side, with a line where the page begins. `clear`: of glass, as the header is but clearer, so what is behind it shows through, blurred, and the grounds in it are washes of the ink and the blue. `sheet`: on a phone, a card at the foot of the page, as wide as it is, over
 * what is there.
 */
export function UnderPanel({ at = "left", sheet, floating, flat = false, clear, label, open, onOpen, width, limits: [min, max], onWidth, className = "", ref, children }: {
  at?: "left" | "right";
  sheet?: boolean;
  floating?: boolean;
  flat?: boolean;
  clear?: boolean;
  label: string;
  open: boolean;
  /** A drag shut it, or opened it again. */
  onOpen: (open: boolean) => void;
  /** How wide it is, in px, and the least and most a drag makes it. */
  width: number;
  limits: readonly [min: number, max: number];
  onWidth: (width: number) => void;
  className?: string;
  ref?: Ref<HTMLElement>;
  children?: ReactNode;
}) {
  const [there, setThere] = useState(open);
  // On its way out it looks as it did while it was open.
  const [column, setColumn] = useState(flat);
  if (open && column !== flat) setColumn(flat);
  if (open && !there) setThere(true);
  // Open from the start, as the page came with it, it is in its place: only one that somebody opens comes in.
  const [still, setStill] = useState(open);
  if (!open && still) setStill(false);
  // The drag that is on: where the card's outer side is to the pointer, and how wide the card was.
  const drag = useRef<{ side: number; width: number }>(undefined);
  const [held, setHeld] = useState(false);
  // Just snapped: the page eases to its new room, where it otherwise keeps up with the pointer.
  const [snapped, setSnapped] = useState(false);
  useEffect(() => {
    if (!snapped) return;
    const timer = setTimeout(() => setSnapped(false), SLIDE);
    return () => clearTimeout(timer);
  }, [snapped, open]);
  const sizing = held ? (snapped || !open ? "snap" : "drag") : undefined;
  useSizing(sizing);
  const resize = useRef(onWidth);
  resize.current = onWidth;
  useEffect(() => {
    if (open || held) return;
    const timer = setTimeout(() => {
      setThere(false);
      if (drag.current) resize.current(drag.current.width);
      drag.current = undefined;
    }, SLIDE);
    return () => clearTimeout(timer);
  }, [open, held]);
  if (!there) return null;

  const edge = column ? `var(--safe-${at})` : `max(8px, var(--safe-${at}))`;
  const place: CSSProperties = sheet ? {} : column ? { width: `calc(${width}px + ${edge})`, [at === "left" ? "paddingLeft" : "paddingRight"]: edge } : { width };
  // Where it is along its side, and where it goes to and comes from.
  const [here, away] = column ? ["0px", `calc(-${width}px - ${edge})`] : [edge, `calc(${edge} - ${width + 8}px)`];
  const fit = (to: number) => Math.round(Math.min(max, Math.max(min, to)));
  const letGo = () => {
    setHeld(false);
    if (open) drag.current = undefined;
  };
  return (
    <>
      <aside
        ref={ref}
        className={`under-panel absolute z-5 ${column ? `top-[var(--header-h)] bottom-0 pb-[var(--safe-bottom)] ${at === "left" ? "[box-shadow:1px_0_color-mix(in_srgb,var(--fg)_8%,transparent)]" : "[box-shadow:-1px_0_color-mix(in_srgb,var(--fg)_8%,transparent)]"}` : `${sheet ? "inset-x-2 max-h-[60%] shadow-kit-menu" : `top-[calc(var(--header-h)_+_5px)] ${floating ? "shadow-kit-menu" : "shadow-kit-pill"}`} bottom-[max(8px,var(--safe-bottom))] rounded-[16px]`} flex flex-col overflow-hidden ${clear ? `${glass} [--glass:42%] [--kit-hover:color-mix(in_srgb,var(--fg)_7%,transparent)] [--kit-tint:color-mix(in_srgb,var(--kit-blue)_12%,transparent)]` : "bg-kit-surface"} ${comes[sheet ? "sheet" : floating ? (`${at}Over` as const) : at]} ${still ? "[transition:none]!" : ""} ${className}`}
        style={{ "--here": here, "--away": away, ...place } as CSSProperties}
        aria-label={label}
        data-flat={column || undefined}
        inert={!open}
      >
        {children}
      </aside>
      {/* Its inner edge: 8px to take hold of, and the kit's grip in its middle under the pointer. */}
      {!sheet && (
        <div
          className={`panel-edge absolute z-6 ${column ? "top-[var(--header-h)] bottom-0" : "top-[calc(var(--header-h)_+_21px)] bottom-6"} w-2 cursor-col-resize touch-none outline-none after:content-[''] after:absolute after:top-1/2 after:left-1/2 after:w-1 after:h-6 after:rounded-full after:[translate:-50%_-50%] after:bg-[color-mix(in_srgb,var(--kit-ink-3)_60%,var(--kit-surface))] after:opacity-0 after:[transition:opacity_150ms_ease-out] ${open ? "[&:is(:hover,:focus-visible,[data-sizing])]:after:opacity-100" : held ? "" : "pointer-events-none"}`}
          style={{ [at]: `calc(${edge} + ${width - 4}px)` }}
          role="separator"
          tabIndex={open ? 0 : -1}
          aria-orientation="vertical"
          aria-label={`Width of ${label}`}
          aria-valuenow={width}
          aria-valuemin={min}
          aria-valuemax={max}
          // A drag of it selects no words on its way.
          onMouseDown={(e) => e.preventDefault()}
          data-sizing={sizing}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { side: at === "left" ? e.clientX - width : e.clientX + width, width };
            setHeld(true);
          }}
          onPointerMove={(e) => {
            if (!held || !drag.current) return;
            const to = at === "left" ? e.clientX - drag.current.side : drag.current.side - e.clientX;
            const opens = to >= min / 2;
            if (opens !== open) {
              setSnapped(true);
              onOpen(opens);
            }
            if (opens) onWidth(fit(to));
          }}
          onPointerUp={letGo}
          onPointerCancel={letGo}
          onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            e.preventDefault();
            onWidth(fit(width + ((e.key === "ArrowRight") === (at === "left") ? 16 : -16)));
          }}
        />
      )}
    </>
  );
}

export function Panels({ right, bottom, headers = {}, names, sizes, keep, children }: {
  right?: ReactNode;
  bottom?: ReactNode;
  /** What each header shows. */
  headers?: Partial<Record<Side | "main", ReactNode>>;
  /** What each panel is called in its toggle: "Hide preview". */
  names?: Partial<Record<Side, string>>;
  sizes?: Partial<Record<Side, Size>>;
  /** Where the panels that are open are kept on this device (useKept's key), so a reload finds them as they were left. */
  keep?: string;
  children: ReactNode;
}) {
  const isMobile = useIsMobile();
  const hasRight = right != null;
  const hasBottom = bottom != null;
  const has = useMemo(() => ({ right: hasRight, bottom: hasBottom }), [hasRight, hasBottom]);
  const [open, setOpen] = useKept(keep, { right: false, bottom: false });
  // Whether the right panel's sheet is up, on a phone. It is separate from the panel so the sheet never pops open by
  // itself on the way down from a wide screen.
  const [sheet, setSheet] = useState(false);
  const [animating, setAnimating] = useState(false);
  // Read by the snap animation, which a toggle's own transition already covers.
  const animatingRef = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const rowSnap = useSnapAnimation(animatingRef);
  const columnSnap = useSnapAnimation(animatingRef);
  const { right: rightName = "right panel", bottom: bottomName = "bottom panel" } = names ?? {};

  const value = useMemo<PanelsContextValue>(
    () => ({
      isOpen: (side) => (isMobile && side === "right" ? sheet : open[side]),
      toggle: (side) => {
        if (isMobile && side === "right") {
          setSheet((up) => !up);
          return;
        }
        clearTimeout(timer.current);
        setAnimating(true);
        animatingRef.current = true;
        timer.current = setTimeout(() => {
          setAnimating(false);
          animatingRef.current = false;
        }, DURATION);
        setOpen((current) => ({ ...current, [side]: !current[side] }));
      },
      names: { right: rightName, bottom: bottomName },
    }),
    [isMobile, open, sheet, rightName, bottomName],
  );

  // Growing past a phone's width drops the sheet; forget it too, or shrinking back would bring it straight back.
  if (!isMobile && sheet) setSheet(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      const side = SIDES.find((side) => has[side] && PANELS[side].key === shortcutKey(event));
      if (!side) return;
      event.preventDefault();
      // Once for a key that is held.
      if (!event.repeat) value.toggle(side);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [value, has]);

  // A drag or a resize key can close a panel, or open a closed one, so the state follows the layout whenever the
  // person, not the code, changed it.
  const syncFrom =
    (sides: Side[]) =>
    (layout: Layout, { isUserInteraction }: LayoutChangedMeta) => {
      if (!isUserInteraction) return;
      setOpen((current) => {
        const next = { ...current };
        for (const side of sides) {
          if (has[side]) next[side] = (layout[`panel-${side}`] ?? 0) > 0;
        }
        return next;
      });
    };

  const rightOpen = has.right && open.right && !isMobile;
  const size = (side: Side) => sizes?.[side] ?? PANELS[side].size;
  const bottomToggle = has.bottom ? <PanelToggle side="bottom" /> : null;

  return (
    <PanelsContext.Provider value={value}>
      {/* Panels: a main area with up to two panels that open and close, split by hairlines. */}
      <Group
        {...rowSnap}
        className="panels flex-1 min-w-0 min-h-0 bg-background [&[data-animating]>*]:[transition:flex-grow_200ms_cubic-bezier(0.4,0,0.2,1)] [&:has([data-separator='active'])_iframe]:pointer-events-none motion-reduce:[&[data-animating]>*]:[transition:none]!"
        data-animating={animating || undefined}
        onLayoutChanged={syncFrom(isMobile ? [] : ["right"])}
      >
        {/* A panel with nothing to show stays in its group, closed: the library keeps a layout for each set of panels,
            so one that came and went would take the others' sizes with it. */}
        <Panel id="panel-content">
          <Group
            {...columnSnap}
            orientation="vertical"
            className="panels-column [&[data-animating]>*]:[transition:flex-grow_200ms_cubic-bezier(0.4,0,0.2,1)] motion-reduce:[&[data-animating]>*]:[transition:none]!"
            data-animating={animating || undefined}
            onLayoutChanged={syncFrom(["bottom"])}
          >
            <Panel id="panel-main" className={panelLook} style={{ overflow: "hidden" }}>
              <PanelHeader
                title={headers.main}
                end={
                  rightOpen ? null : (
                    <>
                      {bottomToggle}
                      {has.right ? <PanelToggle side="right" /> : null}
                    </>
                  )
                }
              />
              <PanelBody scroll={false}>{children}</PanelBody>
            </Panel>
            <CollapsiblePanel id="panel-bottom" side="bottom" size={size("bottom")} open={has.bottom && open.bottom}>
              <PanelHeader title={headers.bottom} end={<PanelToggle side="bottom" close />} />
              <PanelBody>{bottom}</PanelBody>
            </CollapsiblePanel>
          </Group>
        </Panel>
        <CollapsiblePanel id="panel-right" side="right" size={size("right")} open={rightOpen}>
          <PanelHeader
            title={headers.right}
            end={
              <>
                {bottomToggle}
                <PanelToggle side="right" />
              </>
            }
          />
          <PanelBody>{isMobile ? null : right}</PanelBody>
        </CollapsiblePanel>
      </Group>

      {isMobile && has.right ? (
        <PanelSheet side="right" label={rightName} header={headers.right} close={<PanelToggle side="right" close />} open={sheet} onClose={() => setSheet(false)}>
          {right}
        </PanelSheet>
      ) : null}
    </PanelsContext.Provider>
  );
}
