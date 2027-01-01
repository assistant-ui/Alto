// A Free layer (position: absolute) counts its left and top from the box it is in. Where a person moves it into another
// one, by Group, Ungroup or in Layers, it stays where it is drawn: its numbers change with its box. Agents say where a
// layer goes themselves, and have no layout to read.
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { apply, drawnAs, drawnValue, layers, locate, styleOver, type Design, type Layer, type Op, type Style } from "../shared/model";
import { resolve } from "../shared/output";
import { Content } from "./render";

/** Where a layer is on its artboard, where its box starts there, and what its style comes to, all in the design's own pixels. */
type Place = { x: number; y: number; width: number; height: number; from: { x: number; y: number }; left: number; top: number };

const styleOf = (doc: Design, n: Layer): Style => (n.source ? styleOver(drawnAs(doc, n).style, n.style) : n.style);
export const isFree = (doc: Design, n: Layer) => {
  const { position } = styleOf(doc, n);
  return position !== undefined && drawnValue(doc.tokens, position) === "absolute";
};

/** Draws the artboards of these layers out of sight, each of them and what it is in shown, and reads where they are. */
async function measure(doc: Design, ids: string[]): Promise<Map<string, Place>> {
  const shown: Design = { ...structuredClone({ ...doc, assets: {} }), assets: doc.assets };
  const boards = new Map<string, Layer>();
  for (const id of ids) {
    const { board } = locate(shown, id);
    boards.set(board.id, board);
    for (let at: Layer | undefined = locate(shown, id).node; at; at = locate(shown, at.id).parent) delete at.hidden;
  }
  const host = document.createElement("div");
  host.style.cssText = "position: fixed; inset: 0 auto auto 0; visibility: hidden; pointer-events: none;";
  host.inert = true;
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render([...boards.values()].map((b) => (
      <div key={b.id} className="design-page" style={{ width: b.frame!.width, ...(b.autoHeight ? { height: "auto", minHeight: b.frame!.height } : { height: b.frame!.height }) }}>
        <Content view={resolve(shown, b)} />
      </div>
    ))));
    await Promise.all([...host.querySelectorAll("img")].map((img) => img.decode().catch(() => {})));
    return new Map(ids.flatMap((id) => {
      const el = host.querySelector<HTMLElement>(`[data-layer="${CSS.escape(id)}"]`);
      return el?.parentElement ? [[id, placeOf(el, host.querySelector(`[data-layer="${CSS.escape(locate(shown, id).board.id)}"]`)!)] as const] : [];
    }));
  } finally {
    root.unmount();
    host.remove();
  }
}

function placeOf(el: HTMLElement, board: Element): Place {
  // From box to box by their own numbers: what is turned is read as before its turn.
  const from = { x: 0, y: 0 };
  const around = (el.offsetParent ?? el.parentElement) as HTMLElement;
  for (let box: HTMLElement | null = around; box && box !== board; box = box.offsetParent as HTMLElement | null) {
    from.x += box.offsetLeft + box.clientLeft;
    from.y += box.offsetTop + box.clientTop;
  }
  const css = getComputedStyle(el);
  const px = (value: string, or: number) => (Number.isFinite(parseFloat(value)) ? parseFloat(value) : or);
  const free = css.position === "absolute";
  const rect = el.getBoundingClientRect(), box = around.getBoundingClientRect();
  const left = free ? px(css.left, 0) : (el.offsetLeft ?? rect.left - box.left - around.clientLeft) - px(css.marginLeft, 0);
  const top = free ? px(css.top, 0) : (el.offsetTop ?? rect.top - box.top - around.clientTop) - px(css.marginTop, 0);
  return { x: from.x + left, y: from.y + top, width: px(css.width, rect.width), height: px(css.height, rect.height), from, left, top };
}

const near = (a: number, b: number) => Math.abs(a - b) <= 0.5;
const within = (at: number, size: number, room: number) => Math.round(Math.max(0, Math.min(at, room - size)));

/** `ops`, with the Free layers they move kept where they are drawn. Undefined where they move none into another box. */
export function keepPlaces(doc: Design, ops: Op[]): Promise<Op[]> | undefined {
  const free = new Set(ops.flatMap((op) => (op.type === "style" && op.style.position === "absolute" ? [op.id] : [])));
  const ids = ops.flatMap((op) => {
    if (op.type !== "move") return [];
    const { node, parent } = locate(doc, op.id);
    return parent && op.parent !== parent.id && (free.has(op.id) || isFree(doc, node)) ? [op.id] : [];
  });
  return ids.length ? keep(doc, ops, ids) : undefined;
}

async function keep(doc: Design, ops: Op[], ids: string[]): Promise<Op[]> {
  const was = await measure(doc, ids);
  const styles = new Map<string, Style & Record<string, string | number | null>>();
  const all = () => [...ops, ...[...styles].map(([id, style]) => ({ type: "style" as const, id, style }))];
  // A new left changes how wide a text may be, and its width how high it is: until all of it stands.
  for (let round = 0; round < 5; round++) {
    const next = apply(doc, all());
    const now = await measure(next, ids);
    let moved = false;
    for (const id of ids) {
      const a = was.get(id), b = now.get(id);
      if (!a || !b) continue;
      const [old, { board, node }] = [locate(doc, id).board, locate(next, id)];
      // Another artboard may be smaller: it comes to where it can be seen.
      const other = old.id !== board.id;
      const x = other ? within(a.x, a.width, board.frame!.width) : a.x, y = other ? within(a.y, a.height, board.frame!.height) : a.y;
      const to: Record<string, string | number | null> = {};
      const inset = "inset" in styleOf(next, node);
      if (inset || !near(x, b.x)) Object.assign(to, { left: Math.round(x - b.from.x), right: null });
      if (inset || !near(y, b.y)) Object.assign(to, { top: Math.round(y - b.from.y), bottom: null });
      if (inset) to.inset = null;
      // Its size only once it is where it goes: a text that has room there keeps its own.
      if (!Object.keys(to).length) {
        if (!near(a.width, b.width)) to.width = Math.ceil(a.width);
        else if (!near(a.height, b.height)) to.height = Math.ceil(a.height);
        else continue;
      }
      moved = true;
      styles.set(id, { ...styles.get(id), ...to } as never);
    }
    if (!moved) break;
  }
  return all();
}

/**
 * The box that Free layers of one container come into together: Free too, as big as they are. `ops` come first: a layer as
 * wide as the room it has would break its lines once it is dragged in a box with no room to spare, so its width becomes
 * that of what is in it, or the one it has. Undefined where one of them isn't Free.
 */
export async function boxAround(doc: Design, nodes: Layer[]): Promise<{ style: Style; ops: Op[] } | undefined> {
  if (!nodes.every((n) => isFree(doc, n))) return undefined;
  const ids = nodes.map((n) => n.id);
  const were = await measure(doc, ids);
  const places = [...were.values()];
  if (!places.length) return undefined;
  const wide = (width: (id: string) => string | number) => nodes.flatMap((n): Op[] => (styleOf(doc, n).width === undefined ? [{ type: "style", id: n.id, style: { width: width(n.id) } }] : []));
  const own = wide(() => "max-content");
  const fits = own.length ? await measure(apply(doc, own), ids) : were;
  const ops = wide((id) => (near(fits.get(id)?.width ?? NaN, were.get(id)?.width ?? NaN) ? "max-content" : Math.ceil(were.get(id)?.width ?? 0) || "max-content"));
  const left = Math.floor(Math.min(...places.map((p) => p.left))), top = Math.floor(Math.min(...places.map((p) => p.top)));
  const style = {
    position: "absolute", left, top,
    width: Math.ceil(Math.max(...places.map((p) => p.left + p.width))) - left,
    height: Math.ceil(Math.max(...places.map((p) => p.top + p.height))) - top,
  };
  return { style, ops };
}
