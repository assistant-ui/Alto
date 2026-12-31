import { Add01Icon, CenterFocusIcon, MinusSignIcon } from "@hugeicons/core-free-icons";
import { IconButton, PEOPLE_COLORS, PersonBox, Tip } from "alto-ui/kit";
import type { HerePerson } from "alto-ui/here";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { flushSync } from "react-dom";
import { fitRect, zoomAround, type Viewport } from "../../shared/viewport";
import type { State } from "../backend/src/host";
import { container, locate, lockedBy, maxDimension, moveTo, type Frame, type Layer, type Op } from "../shared/model";
import { resolveBoards } from "../shared/output";
import { Content } from "./render";

type Point = { x: number; y: number };
type Drag = Point & { view: Viewport; revision: number; id?: string; resize?: boolean; free?: { x: number; y: number; width: number; height: number }; frame?: Frame; distance?: number; before?: string[] };
type Drop = { op: Op; box: DOMRect };
type Props = {
  views: Map<string, Viewport>; state: State; selected?: Layer; people: HerePerson[]; canEdit: boolean; focus?: { id: string };
  select: (id?: string, multi?: boolean) => void; restore: (ids: string[]) => void; extra: string[]; hand: boolean; edit: (ops: Op[], revision?: number) => Promise<boolean>;
  inspect: () => void; left: number; right: number;
};

function bounds(boards: Layer[]): Frame {
  const frames = boards.map((b) => b.frame!);
  const x = Math.min(...frames.map((f) => f.x)), y = Math.min(...frames.map((f) => f.y));
  return { x, y, width: Math.max(...frames.map((f) => f.x + f.width)) - x, height: Math.max(...frames.map((f) => f.y + f.height)) - y };
}

export const elementOf = (id: string) => document.querySelector<HTMLElement>('.design-world [data-layer="' + CSS.escape(id) + '"]');
const hit = (target: EventTarget | null) => (target as Element | null)?.closest<HTMLElement>("[data-layer],[data-board]");
const where = (rect: DOMRect) => ({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
const pinch = ([a, b]: Point[]) => ({ x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2, distance: Math.hypot(a!.x - b!.x, a!.y - b!.y) || 1 });

export function Canvas({ views, state, selected, edit, select, restore, canEdit, people, inspect, focus, left, right, extra, hand }: Props) {
  const { doc, revision } = state;
  const canvas = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<Viewport>(() => views.get(state.page) ?? { x: 0, y: 0, zoom: 1 });
  const tracking = useRef<{ ids: string[]; zoom: number } | null>(views.has(state.page) ? null : { ids: [], zoom: 1 });
  useLayoutEffect(() => {
    if (tracking.current?.ids.length === 0) views.delete(state.page);
    else views.set(state.page, view);
  }, [state.page, view, views]);
  const [frame, setFrame] = useState<Frame>();
  const [preview, previewOp] = useState<Extract<Op, { type: "style" }>>();
  const [drop, setDrop] = useState<Drop>();
  const [boxes, setBoxes] = useState<Record<string, DOMRect>>({});
  const drag = useRef<Drag>(undefined);
  const pointers = useRef(new Map<number, Point>()).current;
  const [heights, setHeights] = useState<Record<string, number>>({});
  const automatic = doc.boards.filter((b) => b.autoHeight && !b.hidden).map((b) => b.id);
  useLayoutEffect(() => {
    if (!automatic.length) return;
    const observer = new ResizeObserver((entries) => {
      setHeights((last) => {
        const next = { ...last };
        for (const { target } of entries) {
          const el = target as HTMLElement;
          next[el.dataset.layer!] = el.offsetHeight;
        }
        return next;
      });
    });
    for (const id of automatic) {
      const el = elementOf(id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [automatic.join(",")]);
  const scenes = useMemo(() => resolveBoards(doc, preview), [doc, preview]);
  const pendingFit = useRef(false);
  function refit() {
    const target = tracking.current;
    pendingFit.current = !!drag.current && !!target;
    if (!target || drag.current) return;
    const visible = doc.boards.filter((b) => !b.hidden);
    if (!visible.length) return;
    const chosen = visible.filter((b) => target.ids.includes(b.id));
    const boards = chosen.length ? chosen : visible;
    const padding = innerWidth < 600 ? 24 : 48;
    const room = { width: innerWidth - left - right, height: innerHeight - 112 };
    const measured = boards.map((b) => b.autoHeight ? { ...b, frame: { ...b.frame!, height: elementOf(b.id)?.offsetHeight || b.frame!.height } } : b);
    const v = fitRect(bounds(measured), room, padding, target.zoom);
    setView({ ...v, x: v.x + left, y: v.y + 56 });
  }
  function fit(ids: string[], zoom = 1) {
    tracking.current = { ids, zoom };
    refit();
  }
  const generation = state.drawing;
  const last = useRef(generation?.request);
  useLayoutEffect(() => {
    if (generation?.request === last.current) return;
    last.current = generation?.request;
    if (drag.current || !generation?.added.length) return;
    const added = doc.boards.filter((b) => generation.added.includes(b.id));
    if (added.length) fit(added.map((b) => b.id));
  }, [generation?.request]);
  useLayoutEffect(() => {
    if (focus) fit(focus.id ? [focus.id] : []);
  }, [focus]);
  const visibleIds = doc.boards.filter((b) => !b.hidden).map((b) => b.id).join(",");
  useLayoutEffect(refit, [left, right, heights, visibleIds]);
  useEffect(() => {
    addEventListener("resize", refit);
    return () => removeEventListener("resize", refit);
  }, [doc, left, right]);
  useEffect(() => {
    const el = canvas.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      tracking.current = null;
      setView((v) => e.ctrlKey || e.metaKey
        ? zoomAround(v, { x: e.clientX, y: e.clientY }, v.zoom * Math.exp(-e.deltaY / 180))
        : { ...v, x: v.x - e.deltaX, y: v.y - e.deltaY });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  useLayoutEffect(() => {
    const ids = new Set([selected?.id, ...extra, ...state.here.map((p) => p.selected)]);
    const measure = () => {
      const rects: Record<string, DOMRect> = {};
      for (const id of ids) {
        if (!id) continue;
        const el = elementOf(id);
        if (el && el.getClientRects().length) rects[id] = el.getBoundingClientRect();
      }
      setBoxes(rects);
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const id of ids) {
      const el = id && elementOf(id);
      if (el) observer.observe(el);
    }
    document.fonts.addEventListener("loadingdone", measure);
    return () => { observer.disconnect(); document.fonts.removeEventListener("loadingdone", measure); };
  }, [selected?.id, extra.join(" "), state.here, doc, frame, view, preview]);

  const zoom = (factor: number) => {
    tracking.current = null;
    setView(zoomAround(view, { x: (innerWidth + left - right) / 2, y: innerHeight / 2 }, view.zoom * factor));
  };
  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button > 1) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const point = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, point);
    if (pointers.size > 1) {
      previewOp(undefined);
      // The first finger was half of a pinch: what it picked goes back.
      if (drag.current?.before) restore(drag.current.before);
      drag.current = { ...pinch([...pointers.values()]), view, revision };
      setFrame(undefined);
      setDrop(undefined);
      return;
    }
    const target = hit(e.target);
    const resize = (e.target as HTMLElement).hasAttribute("data-resize");
    const id = hand || e.button === 1 ? undefined : resize ? selected?.id : target?.dataset.layer ?? target?.dataset.board;
    const multi = e.shiftKey || e.metaKey || e.ctrlKey;
    if (id) select(id, multi);
    const layer = id && canEdit && !multi ? locate(doc, id) : undefined;
    const n = layer?.lock ? undefined : layer?.node;
    const el = n && !n.frame && (n.style.position === "absolute" || resize) ? elementOf(n.id) : null;
    const free = el ? {
      x: el.offsetLeft ?? (el.getBoundingClientRect().left - el.parentElement!.getBoundingClientRect().left) / view.zoom,
      y: el.offsetTop ?? (el.getBoundingClientRect().top - el.parentElement!.getBoundingClientRect().top) / view.zoom,
      width: el.offsetWidth ?? el.clientWidth, height: el.offsetHeight ?? el.clientHeight,
    } : undefined;
    drag.current = { ...point, id: n?.id, frame: n?.frame, free, view, revision, resize, before: id ? [...(selected ? [selected.id] : []), ...extra] : undefined };
  }

  const latest = useRef(down);
  latest.current = down;
  function press(e: PointerEvent<HTMLDivElement>) {
    // The press doesn't take the focus by itself. A field of the selected layer starts saving what is typed in it as it is left, and the press then goes by the design with that in it.
    if (e.button === 0 && e.isPrimary && !hand && document.activeElement?.matches(".settings-section :is(input, textarea)")) flushSync(() => e.currentTarget.focus({ preventScroll: true }));
    latest.current(e);
  }

  function destination(id: string, x: number, y: number): Drop | undefined {
    const el = hit(document.elementFromPoint(x, y));
    const target = el?.dataset.layer ?? el?.dataset.board;
    if (!target || !el || target === id || elementOf(id)?.contains(el)) return;
    const { node, parent } = locate(doc, target);
    const box = el.getBoundingClientRect();
    if (container(node)) {
      const op = moveTo(doc, id, target, "inside");
      return op && { op, box };
    }
    if (!parent) return;
    const row = parent.style.flexDirection === "row";
    const after = row ? x > box.left + box.width / 2 : y > box.top + box.height / 2;
    const op = moveTo(doc, id, target, after ? "after" : "before");
    const line = row ? new DOMRect(after ? box.right : box.left, box.top, 2, box.height) : new DOMRect(box.left, after ? box.bottom : box.top, box.width, 2);
    return op && { op, box: line };
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || !pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (start.distance && pointers.size >= 2) {
      const p = pinch([...pointers.values()]);
      tracking.current = null;
      const v = zoomAround(start.view, start, start.view.zoom * p.distance / start.distance);
      setView({ ...v, x: v.x + p.x - start.x, y: v.y + p.y - start.y });
      return;
    }
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (!start.id) {
      tracking.current = null;
      return setView({ ...start.view, x: start.view.x + dx, y: start.view.y + dy });
    }
    if (revision !== start.revision) return;
    if (start.free) {
      const f = start.free;
      const x = Math.round(dx / start.view.zoom), y = Math.round(dy / start.view.zoom);
      const style: Record<string, string | number | null> = start.resize
        ? { width: Math.min(10000, Math.max(1, f.width + x)), height: Math.min(10000, Math.max(1, f.height + y)), flex: null }
        : { left: f.x + x, top: f.y + y, right: null, bottom: null };
      previewOp({ type: "style", id: start.id, style });
    } else if (start.frame) {
      const f = start.frame;
      const w = Math.round(dx / start.view.zoom), h = Math.round(dy / start.view.zoom);
      const limit = (n: number) => Math.min(maxDimension, Math.max(64, n));
      setFrame(start.resize ? { ...f, width: limit(f.width + w), height: limit(f.height + h) } : { ...f, x: f.x + w, y: f.y + h });
    } else setDrop(Math.hypot(dx, dy) > 5 ? destination(start.id, e.clientX, e.clientY) : undefined);
  }

  function end(e: PointerEvent<HTMLDivElement>) {
    pointers.delete(e.pointerId);
    const start = drag.current;
    drag.current = undefined;
    if (pendingFit.current) refit();
    previewOp(undefined);
    if (start && e.type === "pointerup" && !start.distance) {
      const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y) > 3;
      if (!hand && !moved && !hit(e.target) && !start.id && !hit(document.elementFromPoint(e.clientX, e.clientY))) select();
      if (start.id && moved) {
        const op = frame ? { type: "set" as const, id: start.id, fields: { frame } } : preview ?? drop?.op;
        if (op) void edit([op], start.revision);
      }
    }
    setFrame(undefined);
    setDrop(undefined);
  }

  const rect = selected && boxes[selected.id];
  return (
    <>
      <div ref={canvas} className="design-canvas" data-pan={hand || undefined} data-refocus="" tabIndex={0} aria-label="Design canvas"
        style={{ backgroundPosition: view.x + "px " + view.y + "px", backgroundSize: Math.max(10, 24 * view.zoom) + "px " + Math.max(10, 24 * view.zoom) + "px" }}
        onPointerDownCapture={press} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
        onClickCapture={(e) => { e.preventDefault(); e.stopPropagation(); }} onDoubleClick={() => { if (!hand) inspect(); }}>
        <div className="design-world" style={{ transform: "translate(" + view.x + "px," + view.y + "px) scale(" + view.zoom + ")" }}>
          {doc.boards.map((board, i) => {
            const f = frame && drag.current?.id === board.id ? frame : board.frame!;
            return <div className="design-board" hidden={board.hidden} key={board.id} style={{ left: f.x, top: f.y, width: f.width, height: board.autoHeight ? "auto" : f.height }}>
              <div data-board={board.id} className="design-caption" style={{ scale: 1 / view.zoom, width: f.width * view.zoom }}>
                <span>{board.name}</span><span>{f.width} × {board.autoHeight ? heights[board.id] ?? f.height : f.height}</span>
              </div>
              <div className="design-page" style={board.autoHeight ? { height: "auto", minHeight: f.height } : undefined}><Content view={scenes[i]!} /></div>
            </div>;
          })}
        </div>
        {people.map((p, i) => {
          const id = state.here.find((h) => h.user === p.id)?.selected;
          return !p.me && id && boxes[id] && <PersonBox key={p.id} person={{ ...p, color: PEOPLE_COLORS[i % PEOPLE_COLORS.length]! }} className="design-peer" style={where(boxes[id]!)}>{null}</PersonBox>;
        })}
        {extra.map((id) => boxes[id] && <div className="design-outline" key={id} style={where(boxes[id]!)} />)}
        {rect && <div className="design-outline" style={where(rect)}>
          {canEdit && !lockedBy(doc, selected.id) && !extra.length && <div data-resize="" aria-label={selected.frame ? "Resize artboard" : "Resize layer"} />}
          <span>{Math.round(rect.width / view.zoom)} × {Math.round(rect.height / view.zoom)}</span>
        </div>}
        {drop && <div className="design-drop" style={where(drop.box)} />}
      </div>
      <div className="pill design-zoom">
        <IconButton icon={MinusSignIcon} label="Zoom out" onClick={() => zoom(0.8)} />
        <Tip label="Fit all artboards"><button type="button" className="tb" onClick={() => fit([])}>{Math.round(view.zoom * 100)}%</button></Tip>
        <IconButton icon={Add01Icon} label="Zoom in" onClick={() => zoom(1.25)} />
        <Tip label="Actual size"><button type="button" className="tb design-actual" onClick={() => zoom(1 / view.zoom)}>1:1</button></Tip>
        {selected && <IconButton icon={CenterFocusIcon} label="Fit selected artboard" onClick={() => fit([locate(doc, selected.id).board.id], 2)} />}
      </div>
    </>
  );
}
