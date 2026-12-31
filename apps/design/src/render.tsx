import { Calendar, DatePicker, Pop, Segments } from "alto-ui/kit";
import { createElement, memo, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react";
import { resolveShape, type Shape } from "../shared/vector";
import { resolve, type View } from "../shared/output";
import { drawnValue, roundedWidth, type Design, type Layer, type Style } from "../shared/model";

function Day({ view }: { view: View }) {
  const [value, onChange] = useState<string | null>(null);
  const Picker = view.kind === "calendar" ? Calendar : DatePicker;
  return <Picker label={view.text || "Date"} value={value} onChange={onChange} />;
}

function graphic(shape: Shape, index: number): React.ReactElement {
  return createElement(shape.tag, { key: index, ...shape.attrs }, shape.children.map(graphic));
}

export function VectorPreview({ shape, color, tokens }: { shape: Shape; color?: string | number; tokens: Style }) {
  const ink = (value: string | number) => String(drawnValue(tokens, value) ?? "none");
  const vector = resolveShape(shape, useId() + "-", ink);
  return <svg {...vector.attrs} aria-hidden="true" style={{ color: color && ink(color) || undefined }}>{vector.children.map(graphic)}</svg>;
}

/**
 * A layer's element, its styles all written again, in order, once one changes. React writes only what changed: a new
 * padding would take a paddingLeft that stayed with it, and a background that goes would take the backgroundColor.
 */
function useStyled(style: Style, fill?: string) {
  const el = useRef<never>(null);
  const fresh = useRef(true);
  useLayoutEffect(() => {
    if (fresh.current) return void (fresh.current = false);
    const css = (el.current as unknown as HTMLElement).style as unknown as Style;
    css.cssText = "";
    for (const [key, value] of Object.entries(style)) {
      // A number is in pixels where it can't stand alone.
      if (typeof value === "number") css[key] = value + "px";
      css[key] = value;
    }
    if (fill) css.backgroundImage = 'url("' + fill + '")';
  }, [JSON.stringify(style), fill]);
  return el;
}

export const Content = memo(function Content({ view, go, nested }: { view: View; go?: (id: string) => void; nested?: boolean }) {
  const { kind, text, id } = view;
  const style = view.style as CSSProperties;
  const ref = useStyled(view.style, view.fill);
  const activate = (event: MouseEvent | KeyboardEvent) => {
    if (!go || !view.to) return;
    event.stopPropagation();
    go(view.to);
  };
  const link = view.to && go && kind !== "button" ? { role: "link", tabIndex: 0, onClick: activate, onKeyDown: (e: KeyboardEvent) => { if (e.key === "Enter") activate(e); } } : {};
  const attrs = { ...link, ref, "data-design-wrap": style.width === roundedWidth || undefined, "data-layer": nested || go ? undefined : id, style: view.fill ? { ...style, backgroundImage: 'url("' + view.fill + '")' } : style };
  switch (kind) {
    case "vector":
      return <svg {...view.vector!.attrs} {...attrs}>{view.vector!.children.map(graphic)}</svg>;
    case "button":
      return <button {...attrs} className="solid-btn" type="button" tabIndex={go ? undefined : -1} onClick={activate}>{text}</button>;
    case "input":
      return <input {...attrs} aria-label={text} placeholder={text} type={view.input ?? "text"} readOnly={!go} tabIndex={go ? undefined : -1} autoComplete="off" />;
    case "text":
      return <span {...attrs}>{text}</span>;
    case "image":
      return <img {...attrs} src={view.src} alt={text} draggable={false} />;
    case "date":
    case "calendar":
      return <div {...attrs}><Day view={view} /></div>;
    case "popover":
      return <div {...attrs}><Pop label={text} trigger={<button type="button" className="outline-btn">{text}</button>}><p>{text}</p></Pop></div>;
    case "board":
    case "box":
      return <div {...attrs}>{view.children.map((child) => <Content key={child.id} view={child} go={go} nested={nested || view.instance} />)}</div>;
    default: {
      const _: never = kind;
      return _;
    }
  }
});

export function Preview({ doc, board }: { doc: Design; board: Layer }) {
  const [size, setSize] = useState("Original");
  const [screen, setScreen] = useState(board.id);
  const viewport = useRef<HTMLDivElement>(null);
  const [available, measure] = useState(0);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => measure(entry!.contentRect.width));
    observer.observe(viewport.current!);
    return () => observer.disconnect();
  }, []);
  const page = doc.boards.find((b) => b.id === screen) ?? board;
  const width = Number(size) || page.frame!.width;
  useLayoutEffect(() => { viewport.current!.scrollTop = 0; }, [page.id]);
  return (
    <div className="design-preview">
      <Segments label="Preview width" value={size} onChange={setSize} options={["Original", "375", "768", "1440"].map((value) => ({ value, label: value }))} />
      <div className="design-screen" ref={viewport}>
        <div className="design-page" style={{ width, minHeight: page.frame!.height, zoom: Math.min(1, (available || width) / width) }}>
          <Content key={page.id} view={resolve(doc, page)} go={setScreen} />
        </div>
      </div>
      {screen !== board.id && <button type="button" className="muted-btn" onClick={() => setScreen(board.id)}>Restart prototype</button>}
    </div>
  );
}
