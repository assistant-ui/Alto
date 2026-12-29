import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { cx } from "./cx";
import { glassFilter } from "./glass-filter";
import "./glass.css";

export { glassFilter };

// Only Chromium bends what is behind an element. Safari takes the filter and draws nothing, so it isn't given it.
export const BENDS = "userAgentData" in (globalThis.navigator ?? {});

/** A piece of glass that floats over what scrolls: it blurs it, catches light at its edge, and in Chrome bends it there. For what steers an app, never for what is in it (but for a `QuoteCard`), and never on more glass. `live`: it is pressed, so light follows the pointer over it. `frosted`: it is large or has text to read, so less shows through. */
export function Glass({ live, frosted, className, style, children }: { live?: boolean; frosted?: boolean; className?: string; style?: CSSProperties; children: ReactNode }) {
  const id = `glass${useId().replace(/\W/g, "")}`;
  const node = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState<string>();
  useLayoutEffect(() => {
    if (!BENDS || frosted) return;
    const self = node.current!;
    const measure = () => setFilter((was) => glassFilter(id, self) ?? was);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(self);
    return () => observer.disconnect();
  }, [frosted, id]);
  const light = (e: PointerEvent<HTMLElement>) => {
    const self = e.currentTarget;
    const box = self.getBoundingClientRect();
    self.style.setProperty("--light-x", `${e.clientX - box.left}px`);
    self.style.setProperty("--light-y", `${e.clientY - box.top}px`);
  };
  return (
    <div ref={node} className={cx("glass", live && "is-live", frosted && "is-frosted", className)} style={style} onPointerMove={live ? light : undefined}>
      {filter && <svg className="glass-map" aria-hidden dangerouslySetInnerHTML={{ __html: filter }} />}
      <span className="glass-pane" style={filter ? { backdropFilter: `blur(2px) url(#${id}) blur(1px) saturate(1.6)` } : undefined} aria-hidden />
      {children}
    </div>
  );
}
