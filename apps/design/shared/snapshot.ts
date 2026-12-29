import { asDrawn, type Design, type Layer, type Style } from "./model";
import type { Shape } from "./vector";

type Row = Omit<Layer, "style" | "children"> & { style: number; children: Row[] };
export type Snapshot = Omit<Design, "boards"> & { boards: Row[]; styles: Style[]; paths: string[] };

// Intern geometry separately from paint so differently colored copies still share paths.
function geometry(shape: Shape, map: (path: string) => string): Shape {
  const attrs = { ...shape.attrs };
  if (attrs.d) attrs.d = map(attrs.d);
  if (attrs.points) attrs.points = map(attrs.points);
  return { tag: shape.tag, attrs, children: shape.children.map((part) => geometry(part, map)) };
}

export function pack(doc: Design): Snapshot {
  const styles: Style[] = [];
  const paths: string[] = [];
  const byStyle = new Map<string, number>(), byPath = new Map<string, number>();
  function path(value: string) {
    if (value.length < 64) return value;
    let index = byPath.get(value);
    if (index === undefined) {
      index = paths.push(value) - 1;
      byPath.set(value, index);
    }
    return "@" + index;
  }
  function row(n: Layer): Row {
    const key = JSON.stringify(n.style);
    let style = byStyle.get(key);
    if (style === undefined) {
      style = styles.push(n.style) - 1;
      byStyle.set(key, style);
    }
    const result: Row = { ...n, style, children: n.children.map(row) };
    if (n.vector) result.vector = geometry(n.vector, path);
    return result;
  }
  return { ...doc, boards: doc.boards.map(row), styles, paths };
}

export function unpack(page: Snapshot | Design): Design {
  if (!("styles" in page)) return asDrawn(page);
  const { styles, paths, ...doc } = page;
  function layer(n: Row): Layer {
    const result: Layer = { ...n, style: { ...styles[n.style] }, children: n.children.map(layer) };
    if (n.vector) result.vector = geometry(n.vector, (value) => value.startsWith("@") ? paths[Number(value.slice(1))]! : value);
    return result;
  }
  return asDrawn({ ...doc, tokens: { ...doc.tokens }, boards: doc.boards.map(layer) });
}
