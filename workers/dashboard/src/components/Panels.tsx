// Panels: a main area with up to three collapsible panels (left, right, bottom) on react-resizable-panels, each with a
// 40px header and its own show/hide toggle. ⌘B, ⌘I and ⌘J toggle them; dragging a panel past its minimum snaps it
// shut. On a phone the left and right panels are sheets over the page. Opening and closing ease the panel's size over
// 200ms; reduced motion snaps. Split is one such panel beside the rest, for a split inside a panel, or around the
// whole shell (Sidebar.tsx, which takes a panel's header, body and sheet from here too).
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { Group, Panel, Separator, usePanelRef, type Layout, type LayoutChangedMeta } from "react-resizable-panels";
import { IconButton } from "./Button";
import { useKept } from "../lib/use-kept";
import { IconSwap, type IconName } from "./Icon";
import { panelHandle, panelTitle } from "./looks";

const panelLook = "panel flex flex-col relative h-full bg-background";

export type Side = "left" | "right" | "bottom";
/** A panel's size when it opens, its smallest and its largest. */
type Size = readonly [open: string, min: string, max: string];

// `fill` is whether a panel's toggle takes a fill while the panel is open.
const PANELS: Record<Side, { size: Size; key: string; openIcon: IconName; closedIcon: IconName; fill: boolean }> = {
  left: { size: ["18rem", "12rem", "28rem"], key: "b", openIcon: "sidebar-left", closedIcon: "layout-align-left", fill: false },
  right: { size: ["24rem", "16rem", "42rem"], key: "i", openIcon: "sidebar-right", closedIcon: "layout-align-right", fill: true },
  bottom: { size: ["16rem", "8rem", "70%"], key: "j", openIcon: "sidebar-bottom", closedIcon: "layout-align-bottom", fill: true },
};
const SIDES = Object.keys(PANELS) as Side[];

// Expand and collapse take this long (its utilities have the same 200ms and curve).
const DURATION = 200;
const EASE_MOVE = "cubic-bezier(0.4, 0, 0.2, 1)";

/** A phone, or a window as narrow: the side panels are sheets (the sheets' utilities have the same width). */
export const NARROW = "(max-width: 760px)";
const watchNarrow = (changed: () => void) => {
  const query = matchMedia(NARROW);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
export const useIsMobile = () => useSyncExternalStore(watchNarrow, () => matchMedia(NARROW).matches);

// How many Panels on the page have a left panel, and who is told as that changes.
let lefts = 0;
const leftsHeard = new Set<() => void>();
const countLeft = (by: 1 | -1) => {
  lefts += by;
  for (const tell of leftsHeard) tell();
};
/** Whether the page has a left panel of its own, which then has ⌘B, not Alto's sidebar (NavSidebar.tsx). */
export const useLeftPanelOnPage = () =>
  useSyncExternalStore(
    (tell) => (leftsHeard.add(tell), () => void leftsHeard.delete(tell)),
    () => lefts > 0,
  );

type PanelsContextValue = {
  isOpen: (side: Side) => boolean;
  toggle: (side: Side) => void;
  /** Closes a side panel's sheet on a phone. Does nothing on a wide screen. */
  closeSheet: () => void;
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
  const { key, openIcon, closedIcon, fill } = PANELS[side];
  const open = isOpen(side);
  const label = `${open ? "Hide" : "Show"} ${names[side]}`;
  return (
    <IconButton
      label={label}
      tip={label}
      shortcut={`mod+${key}`}
      className="panel-toggle [button&.icon-button]:w-7 [button&.icon-button]:h-7 data-filled:bg-accent data-filled:text-foreground"
      aria-pressed={close ? undefined : open}
      data-filled={open && !close && fill ? "" : undefined}
      onClick={() => toggle(side)}
    >
      <IconSwap name={close ? "cancel-01" : open ? openIcon : closedIcon} />
    </IconButton>
  );
}

export function PanelHeader({ title, start, end }: { title: ReactNode; start?: ReactNode; end?: ReactNode }) {
  return (
    // Over the panel's body; and what's in it can go by the header's own width.
    <header className="panel-header relative z-1 flex-none h-10 flex items-center gap-2 py-0 px-2 text-body leading-body text-foreground [container-type:inline-size]">
      {start}
      <div className="panel-header-title flex-1 min-w-0 flex items-center gap-1">{typeof title === "string" ? title && <span className={panelTitle}>{title}</span> : title}</div>
      {end ? <div className="panel-header-end flex-none flex items-center gap-1">{end}</div> : null}
    </header>
  );
}

export function PanelBody({ scroll = true, children }: { scroll?: boolean; children?: ReactNode }) {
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
  side: Side;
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
export function PanelSheet({ side, label, header, close, open, onClose, children }: {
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
      className={`panel-sheet fixed top-0 right-auto bottom-0 left-0 w-[min(18rem,100vw_-_48px)] h-full max-w-none max-h-none m-0 pt-[var(--safe-top)] px-0 pb-[var(--safe-bottom)] border-0 bg-background text-foreground flex-col [transform:translateX(-100%)] [transition:transform_200ms_cubic-bezier(0.4,0,0.2,1),overlay_200ms_allow-discrete,display_200ms_allow-discrete] open:flex open:[transform:none] backdrop:bg-scrim backdrop:opacity-0 backdrop:[transition:opacity_200ms_ease-in-out,overlay_200ms_allow-discrete,display_200ms_allow-discrete] open:backdrop:opacity-100 starting:open:[transform:translateX(-100%)] starting:open:backdrop:opacity-0 motion-reduce:[transition:none]! [&.panel-sheet]:motion-reduce:backdrop:[transition:none]! ${side === "right" ? "panel-sheet-right [&.panel-sheet-right]:top-0 [&.panel-sheet-right]:right-0 [&.panel-sheet-right]:bottom-0 [&.panel-sheet-right]:left-auto [&.panel-sheet-right]:w-[min(26rem,100vw_-_48px)] [&.panel-sheet-right]:[transform:translateX(100%)] [&.panel-sheet-right]:starting:open:[transform:translateX(100%)]" : "panel-sheet-left"}`}
      aria-label={label}
      onClose={onClose}
      onClick={(e) => {
        // The backdrop's presses target the dialog.
        if (e.target !== e.currentTarget) return;
        const { left, right } = e.currentTarget.getBoundingClientRect();
        if (e.clientX < left || e.clientX > right) onClose();
      }}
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
      panel.animate([{ flexGrow: previous[id] }, { flexGrow: layout[id] }], { duration: DURATION, easing: EASE_MOVE });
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
      className="panels-split [.shell>&]:flex-1 [.shell>&]:min-h-0 [&[data-animating]>*]:[transition:flex-grow_200ms_cubic-bezier(0.4,0,0.2,1)] [&:has([data-separator='active'])_iframe]:pointer-events-none motion-reduce:[&[data-animating]>*]:[transition:none]!"
      data-animating={animating || undefined}
      onLayoutChanged={(layout, { isUserInteraction }) => {
        if (isUserInteraction) onOpenChange((layout[`${id}-side`] ?? 0) > 0);
      }}
    >
      {at === "left" && pane}
      <Panel id={`${id}-main`} className={panelLook} style={{ overflow: "hidden" }}>
        {children}
      </Panel>
      {at === "right" && pane}
    </Group>
  );
}

export function Panels({ left, right, bottom, headers = {}, names, sizes, defaultOpen, keep, children }: {
  left?: ReactNode;
  right?: ReactNode;
  bottom?: ReactNode;
  /** What each header shows. */
  headers?: Partial<Record<Side | "main", ReactNode>>;
  /** What each panel is called in its toggle: "Hide preview". */
  names?: Partial<Record<Side, string>>;
  sizes?: Partial<Record<Side, Size>>;
  /** The left panel alone, by default. */
  defaultOpen?: Partial<Record<Side, boolean>>;
  /** Where the panels that are open are kept on this device (useKept's key), so a reload finds them as they were left. */
  keep?: string;
  children: ReactNode;
}) {
  const isMobile = useIsMobile();
  const hasLeft = left != null;
  const hasRight = right != null;
  const hasBottom = bottom != null;
  useEffect(() => {
    if (!hasLeft) return;
    countLeft(1);
    return () => countLeft(-1);
  }, [hasLeft]);
  const has = useMemo(() => ({ left: hasLeft, right: hasRight, bottom: hasBottom }), [hasLeft, hasRight, hasBottom]);
  const [open, setOpen] = useKept(keep, { left: true, right: false, bottom: false, ...defaultOpen });
  // The side sheet that is up, on a phone. It is separate from the rails so a sheet never pops open by itself on the
  // way down from a wide screen.
  const [sheet, setSheet] = useState<"left" | "right" | null>(null);
  const [animating, setAnimating] = useState(false);
  // Read by the snap animation, which a toggle's own transition already covers.
  const animatingRef = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const rowSnap = useSnapAnimation(animatingRef);
  const columnSnap = useSnapAnimation(animatingRef);
  const { left: leftName = "left panel", right: rightName = "right panel", bottom: bottomName = "bottom panel" } = names ?? {};

  const value = useMemo<PanelsContextValue>(
    () => ({
      isOpen: (side) => (isMobile && side !== "bottom" ? sheet === side : open[side]),
      toggle: (side) => {
        if (isMobile && side !== "bottom") {
          setSheet((current) => (current === side ? null : side));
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
      closeSheet: () => setSheet(null),
      names: { left: leftName, right: rightName, bottom: bottomName },
    }),
    [isMobile, open, sheet, leftName, rightName, bottomName],
  );

  // Growing past a phone's width drops the sheets; forget them too, or shrinking back would bring one straight back.
  if (!isMobile && sheet) setSheet(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      // Some keydowns carry no key, such as the ones autofill sends.
      const side = SIDES.find((side) => has[side] && PANELS[side].key === event.key?.toLowerCase());
      if (!side) return;
      event.preventDefault();
      value.toggle(side);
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

  const leftOpen = has.left && open.left && !isMobile;
  const rightOpen = has.right && open.right && !isMobile;
  const size = (side: Side) => sizes?.[side] ?? PANELS[side].size;
  const bottomToggle = has.bottom ? <PanelToggle side="bottom" /> : null;

  return (
    <PanelsContext.Provider value={value}>
      {/* Panels: a main area with up to three panels that open and close, split by hairlines. */}
      <Group
        {...rowSnap}
        className="panels flex-1 min-w-0 min-h-0 bg-background [&[data-animating]>*]:[transition:flex-grow_200ms_cubic-bezier(0.4,0,0.2,1)] [&:has([data-separator='active'])_iframe]:pointer-events-none motion-reduce:[&[data-animating]>*]:[transition:none]!"
        data-animating={animating || undefined}
        onLayoutChanged={syncFrom(isMobile ? [] : ["left", "right"])}
      >
        {/* A panel with nothing to show stays in its group, closed: the library keeps a layout for each set of panels,
            so one that came and went would take the others' sizes with it. */}
        <CollapsiblePanel id="panel-left" side="left" size={size("left")} open={leftOpen}>
          <PanelHeader title={headers.left} end={<PanelToggle side="left" />} />
          {/* On a phone `left` is in its sheet, so it isn't mounted twice. */}
          <PanelBody>{isMobile ? null : left}</PanelBody>
        </CollapsiblePanel>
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
                start={has.left && !leftOpen ? <PanelToggle side="left" /> : null}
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

      {isMobile && has.left ? (
        <PanelSheet side="left" label={leftName} header={headers.left} close={<PanelToggle side="left" close />} open={sheet === "left"} onClose={() => setSheet(null)}>
          {left}
        </PanelSheet>
      ) : null}
      {isMobile && has.right ? (
        <PanelSheet side="right" label={rightName} header={headers.right} close={<PanelToggle side="right" close />} open={sheet === "right"} onClose={() => setSheet(null)}>
          {right}
        </PanelSheet>
      ) : null}
    </PanelsContext.Provider>
  );
}
