// Panels: an app's layout. A main area with up to three panels around it (left, right, bottom), each with a 40px header and
// its own toggle. ⌘B, ⌘I and ⌘J toggle them; a drag past a panel's smallest size snaps it shut. On a narrow page the left and
// right ones are sheets. An entry of its own, so an app without it doesn't load the resizing.
import "./mark-space";
import { LayoutAlignBottomIcon, LayoutAlignLeftIcon, LayoutAlignRightIcon, SidebarBottomIcon, SidebarLeftIcon, SidebarRightIcon } from "@hugeicons/core-free-icons";
import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from "@ui-sdk/react/dialog";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode, type RefObject } from "react";
import { Group, Panel, Separator, usePanelRef, type Layout, type LayoutChangedMeta } from "react-resizable-panels";
import { shortcutKey } from "../input/keys";
import { keep, kept } from "../storage/kept";
import { cx } from "./cx";
import { IconButton } from "./icon-button";
import { useBack } from "./menu";
import { useNarrow } from "./panel";
import { usePeek, type Peek } from "./peek";

type Side = "left" | "right" | "bottom";
type Size = [start: string, min: string, max: string];
const SIDES = {
  left: { size: ["18rem", "12rem", "28rem"], key: "b", open: SidebarLeftIcon, closed: LayoutAlignLeftIcon },
  right: { size: ["24rem", "16rem", "42rem"], key: "i", open: SidebarRightIcon, closed: LayoutAlignRightIcon },
  bottom: { size: ["16rem", "8rem", "70%"], key: "j", open: SidebarBottomIcon, closed: LayoutAlignBottomIcon },
} as const;
const DURATION = 200;
const EASE = "cubic-bezier(0.4, 0, 0.2, 1)";

interface PanelsControl {
  /** The side panels are sheets: `isOpen` says of them whether that is up. */
  narrow: boolean;
  isOpen: (side: Side) => boolean;
  toggle: (side: Side) => void;
  /** Closes the sheet that a side panel is on a narrow page. Does nothing on a wide one. */
  closeSheet: () => void;
  /** The pointer came to the closed left panel's toggle, or left it. Undefined where the panel doesn't float (Panels `peek`). */
  onRest?: (on: boolean) => void;
}
const Control = createContext<PanelsControl | null>(null);
export function usePanels() {
  const control = useContext(Control);
  if (!control) throw new Error("usePanels is for what is inside Panels");
  return control;
}

/** Gray while the right or bottom panel is open. The left one is a sidebar: it being there says it. For an app's own bar, with `toggles` false for that panel. */
export function PanelToggle({ side, close = false }: { side: Side; close?: boolean }) {
  const { isOpen, toggle, onRest } = usePanels();
  const open = isOpen(side);
  const { key, open: shown, closed } = SIDES[side];
  // Its tip is beside it: under it is the panel.
  const rest = side === "left" && !open && onRest ? { side: "right" as const, "data-peeks": "", onPointerEnter: (e: PointerEvent) => e.pointerType === "mouse" && onRest(true), onPointerLeave: () => onRest(false) } : undefined;
  return <IconButton {...rest} swap={!close} icon={close ? "close" : open ? shown : closed} label={`${open ? "Hide" : "Show"} ${side} panel`} shortcut={`mod+${key}`} data-open={(open && !close && side !== "left") || undefined} onClick={() => toggle(side)} />;
}

/** `first`: it is at the window's start, where a shell's own mark may be (--mark-space). */
function Header({ title, start, end, border = false, glass, first }: { title?: ReactNode; start?: ReactNode; end?: ReactNode; border?: boolean; glass?: boolean; first?: boolean }) {
  return (
    <header className={cx("panels-head", border && "has-line", glass && "is-glass", first && "is-first")}>
      {start}
      <div className="panels-title">{typeof title === "string" ? <span>{title}</span> : title}</div>
      {end}
    </header>
  );
}

/**
 * Closes to nothing rather than going: one that goes hands its room to a neighbour, which can throw the other side out to
 * its largest. Its handle is disabled rather than gone, or the gap could be dragged. Closed, what is in it can still float
 * over the page (`peek`), out of the panel it is in, so it keeps its state.
 */
function Collapsible({ side, size, open, peek, children }: { side: Side; size: Size; open: boolean; peek?: Peek; children: ReactNode }) {
  const panel = usePanelRef();
  const node = useRef<HTMLDivElement>(null);
  const [start, min, max] = size;
  // Only a change of `open` moves it, so a drag that closes it doesn't come back as an opening.
  const synced = useRef<boolean>(undefined);
  useEffect(() => {
    if (!panel.current || synced.current === open) return;
    synced.current = open;
    if (open) panel.current.resize(start);
    else panel.current.collapse();
  }, [open, panel, start]);
  // Tab passes a closed one by.
  useEffect(() => void node.current?.toggleAttribute("inert", !open && peek !== "in"), [open, peek]);
  const handle = <Separator key="handle" className="panels-handle" disabled={!open} />;
  // `defaultSize` and `minSize` are read once, so they go by how it is drawn first.
  const body = (
    <Panel key="panel" id={`panel-${side}`} panelRef={panel} elementRef={node} className="panels-side" style={{ overflow: "hidden" }} collapsible collapsedSize={0} defaultSize={open ? start : 0} minSize={open ? min : 0} maxSize={max} groupResizeBehavior="preserve-pixel-size">
      <div data-peek={peek} style={side === "bottom" ? { minHeight: min } : ({ minWidth: min, "--panel": start } as CSSProperties)}>{children}</div>
    </Panel>
  );
  return side === "left" ? [body, handle] : [handle, body];
}

function Sheet({ side, title, border, toggleAt = "end", open, onClose, children }: { side: "left" | "right"; title?: ReactNode; border?: boolean; toggleAt?: "start" | "end"; open: boolean; onClose: () => void; children: ReactNode }) {
  const { onOpenChange, refocus } = useBack();
  return (
    <Dialog open={open} onOpenChange={(next) => (onOpenChange(next), next || onClose())}>
      <DialogBackdrop className="confirm-scrim" />
      <DialogContent className="panels-sheet" data-at={side} finalFocus={refocus}>
        <DialogTitle className="sr-only">{typeof title === "string" ? title : side === "left" ? "Left panel" : "Right panel"}</DialogTitle>
        <Header title={title} border={border} first={side === "left"} {...{ [toggleAt]: <PanelToggle side={side} close /> }} />
        <div className="panels-body">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A drag past a panel's smallest size snaps it shut, or open again, in one step. A CSS transition can't be on in time for
 * that without also dragging behind the pointer, so the snap is played back from the sizes on either side of it.
 */
function useSnap(skip: RefObject<boolean>) {
  const elementRef = useRef<HTMLDivElement>(null);
  const before = useRef<Layout>(undefined);
  function onLayoutChange(layout: Layout) {
    const was = before.current;
    before.current = layout;
    if (!was || !elementRef.current || skip.current) return;
    if (!Object.keys(layout).some((id) => (was[id] ?? 0) > 0 !== (layout[id] ?? 0) > 0)) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const id of Object.keys(layout)) {
      const panel = elementRef.current.querySelector(`:scope > [id="${id}"]`);
      if (!panel || was[id] === undefined) continue;
      panel.getAnimations().forEach((animation) => animation.cancel());
      panel.animate([{ flexGrow: was[id] / 100 }, { flexGrow: layout[id]! / 100 }], { duration: DURATION, easing: EASE });
    }
  }
  return { elementRef, onLayoutChange };
}

export function Panels({ left, right, bottom, headers = {}, headerBorder = {}, glassHeader = false, toggleAt = {}, toggles = {}, sizes = {}, defaultOpen, keepAs, peek = false, className, children }: {
  left?: ReactNode;
  right?: ReactNode;
  bottom?: ReactNode;
  /** What is in each header: words, or anything else. */
  headers?: Partial<Record<Side | "main", ReactNode>>;
  /** Which headers have a line under them. */
  headerBorder?: Partial<Record<Side | "main", boolean>>;
  /** The main content scrolls under its header, so it leaves 40px free at its top. */
  glassHeader?: boolean;
  /** Where a panel's own toggle is: "end", unless it says "start". */
  toggleAt?: Partial<Record<Side, "start" | "end">>;
  /** `false` for a panel whose toggle the main header leaves out. Its shortcut still opens it. */
  toggles?: Partial<Record<Side, boolean>>;
  /** How wide or high a panel is: at first, at least and at most. */
  sizes?: Partial<Record<Side, Size>>;
  /** The left one, unless it says otherwise. */
  defaultOpen?: Partial<Record<Side, boolean>>;
  /** A name to keep the panels under in the page's own storage: which are open, and the sizes the person drags them to. */
  keepAs?: string;
  /** The closed left panel floats over the page while the pointer rests on its toggle, as Alto's own sidebar does, without its header. For an app's outer Panels, whose main header has what is in the left one's. */
  peek?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const narrow = useNarrow();
  /** Inside another Panels, whose keys are the same: they are for the one the focus is in, else the outer one. */
  const inner = useContext(Control) !== null;
  const [was] = useState(() => (keepAs === undefined ? undefined : kept<{ open: Record<Side, boolean>; dragged: Partial<Record<Side, number>> }>(`panels:${keepAs}`)));
  const [open, setOpen] = useState({ left: true, right: false, bottom: false, ...defaultOpen, ...was?.open });
  /** The sizes in px that the person dragged them to, where they are kept. */
  const [dragged, setDragged] = useState(was?.dragged ?? {});
  useEffect(() => void (keepAs !== undefined && keep(`panels:${keepAs}`, { open, dragged })), [keepAs, open, dragged]);
  // Apart from `open`, so a sheet never comes up by itself as the window gets narrow.
  const [sheet, setSheet] = useState<"left" | "right">();
  const [animating, setAnimating] = useState(false);
  const moving = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const row = useSnap(moving);
  const column = useSnap(moving);
  // Wide again, a sheet is forgotten, or it would be back with the next narrow window.
  if (!narrow && sheet) setSheet(undefined);

  const content = { left, right, bottom };
  const has = (side: Side) => content[side] != null;
  const size = (side: Side): Size => {
    const [start, min, max] = sizes[side] ?? SIDES[side].size;
    return [dragged[side] ? `${dragged[side]}px` : start, min, max];
  };
  function toggle(side: Side) {
    if (narrow && side !== "bottom") return setSheet(sheet === side ? undefined : side);
    clearTimeout(timer.current);
    moving.current = true;
    setAnimating(true);
    timer.current = setTimeout(() => {
      moving.current = false;
      setAnimating(false);
    }, DURATION);
    setOpen((now) => ({ ...now, [side]: !now[side] }));
  }
  const floating = usePeek(peek && !narrow && !open.left, "#panel-left, [data-peek], [data-peeks]");
  const onRest = peek && !narrow ? floating.onRest : undefined;
  // The same until something in it changes: for a new one React looks through all that is in the panels for who reads it, each time the app is drawn.
  const control = useMemo((): PanelsControl => ({ narrow, isOpen: (side) => (narrow && side !== "bottom" ? sheet === side : open[side]), toggle, closeSheet: () => setSheet(undefined), onRest }), [narrow, sheet, open, onRest]);

  const onKey = useRef<(e: KeyboardEvent) => void>(undefined);
  useEffect(() => {
    onKey.current = (e) => {
      const mine = row.elementRef.current;
      const focused = document.activeElement?.closest("[data-panels]");
      if (e.defaultPrevented || (focused !== mine && (inner || (focused && mine?.contains(focused))))) return;
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const side = (Object.keys(SIDES) as Side[]).find((one) => has(one) && SIDES[one].key === shortcutKey(e));
      if (!side) return;
      e.preventDefault();
      // Once for a key that is held.
      if (!e.repeat) toggle(side);
    };
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey.current!(e);
    addEventListener("keydown", listen);
    return () => removeEventListener("keydown", listen);
  }, []);

  // A drag, or a key on a handle, closes and opens one too.
  const follow = (sides: Side[]) => (layout: Layout, { isUserInteraction }: LayoutChangedMeta) => {
    if (!isUserInteraction) return;
    setOpen((now) => ({ ...now, ...Object.fromEntries(sides.filter(has).map((side) => [side, (layout[`panel-${side}`] ?? 0) > 0])) }));
    if (keepAs === undefined) return;
    const room = sides.includes("bottom") ? column.elementRef.current!.offsetHeight : row.elementRef.current!.offsetWidth;
    const now = sides.flatMap((side) => (layout[`panel-${side}`] ? [[side, Math.round((layout[`panel-${side}`]! / 100) * room)]] : []));
    setDragged((had) => ({ ...had, ...Object.fromEntries(now) }));
  };

  const leftOpen = open.left && !narrow;
  const rightOpen = has("right") && open.right && !narrow;
  const shows = (side: Side) => has(side) && toggles[side] !== false;
  const bottomToggle = shows("bottom") && <PanelToggle side="bottom" />;
  const sheetOf = (side: "left" | "right") =>
    has(side) && (
      <Sheet side={side} title={headers[side]} border={headerBorder[side]} toggleAt={toggleAt[side]} open={sheet === side} onClose={() => setSheet(undefined)}>
        {content[side]}
      </Sheet>
    );
  return (
    <Control value={control}>
      <Group className={cx("panels", className)} data-panels data-animating={animating || undefined} {...row} onLayoutChanged={follow(narrow ? [] : ["left", "right"])}>
        {has("left") && (
          <Collapsible side="left" size={size("left")} open={leftOpen} peek={floating.peek}>
            <Header title={headers.left} border={headerBorder.left} first {...{ [toggleAt.left ?? "end"]: <PanelToggle side="left" /> }} />
            {/* On a narrow page it is in its sheet, and not here too. */}
            <div className="panels-body">{!narrow && left}</div>
          </Collapsible>
        )}
        <Panel id="panel-content">
          <Group className="panels" orientation="vertical" data-animating={animating || undefined} {...column} onLayoutChanged={follow(["bottom"])}>
            <Panel id="panel-main" className="panels-main" style={{ overflow: "hidden" }}>
              <Header
                title={headers.main}
                border={headerBorder.main}
                glass={glassHeader}
                first={!has("left") || !leftOpen}
                start={shows("left") && !leftOpen && <PanelToggle side="left" />}
                end={
                  !rightOpen && (
                    <>
                      {bottomToggle}
                      {shows("right") && <PanelToggle side="right" />}
                    </>
                  )
                }
              />
              <div className="panels-content">{children}</div>
            </Panel>
            {has("bottom") && (
              <Collapsible side="bottom" size={size("bottom")} open={open.bottom}>
                <Header title={headers.bottom} border={headerBorder.bottom} {...{ [toggleAt.bottom ?? "end"]: <PanelToggle side="bottom" close /> }} />
                <div className="panels-body">{bottom}</div>
              </Collapsible>
            )}
          </Group>
        </Panel>
        {has("right") && (
          <Collapsible side="right" size={size("right")} open={rightOpen}>
            <Header
              title={headers.right}
              border={headerBorder.right}
              start={toggleAt.right === "start" && <PanelToggle side="right" />}
              end={
                <>
                  {bottomToggle}
                  {toggleAt.right !== "start" && <PanelToggle side="right" />}
                </>
              }
            />
            <div className="panels-body">{!narrow && right}</div>
          </Collapsible>
        )}
      </Group>
      {narrow && sheetOf("left")}
      {narrow && sheetOf("right")}
    </Control>
  );
}
