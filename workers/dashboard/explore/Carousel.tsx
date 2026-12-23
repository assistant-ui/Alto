// A carousel on the explore page: a heading with arrows, then a track of items that goes a view at a time, by a swipe,
// a mouse drag or the arrows. A category of the docs (Docs.tsx) and the demos (Demos.tsx) are each one; `className` lays the track out (explore.css .ex-carousel), in columns that are whole parts of its width.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { IconButton } from "./ds";
import type { Strings } from "./strings";

/**
 * `label`: its heading; without one, `name` says what it is. `drag`: a mouse drags it as a finger does; off where its
 * items hold text to select. `children`: its items, each an <li>.
 */
export function Carousel({ id, label, name, t, className, drag = true, children }: { id?: string; label?: string; name?: string; t: Strings; className: string; drag?: boolean; children: ReactNode }) {
  const track = useRef<HTMLUListElement>(null);
  const [edge, setEdge] = useState({ start: true, end: true });
  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const read = () => setEdge({ start: el.scrollLeft < 2, end: el.scrollLeft > el.scrollWidth - el.clientWidth - 2 });
    read();
    el.addEventListener("scroll", read, { passive: true });
    const sized = new ResizeObserver(read);
    sized.observe(el);
    const stop = () => {
      el.removeEventListener("scroll", read);
      sized.disconnect();
    };
    if (!drag) return stop;
    // A mouse drags it too, as a finger does: follow the pointer, then settle on a view.
    let from: { x: number; left: number } | undefined;
    let dragged = false;
    const down = (e: MouseEvent) => {
      if (e.button === 0) from = { x: e.clientX, left: el.scrollLeft };
      dragged = false;
    };
    const up = () => {
      if (from && dragged) {
        const moved = el.scrollLeft - from.left;
        const view = el.clientWidth + parseFloat(getComputedStyle(el).columnGap);
        delete el.dataset.dragging;
        el.scrollTo({ left: (Math.round(from.left / view) + (Math.abs(moved) > 40 ? Math.sign(moved) : 0)) * view, behavior: "smooth" });
      }
      from = undefined;
    };
    const move = (e: MouseEvent) => {
      if (from && e.buttons === 0) return up();
      if (!from || (!dragged && Math.abs(e.clientX - from.x) < 4)) return;
      dragged = true;
      el.dataset.dragging = "";
      el.scrollLeft = from.left - (e.clientX - from.x);
    };
    // A drag is not a press of the button it ended on.
    const click = (e: MouseEvent) => {
      if (dragged) e.stopPropagation();
      dragged = false;
    };
    // An icon would start the browser's own image drag, which ends without a mouseup.
    const still = (e: DragEvent) => e.preventDefault();
    el.addEventListener("dragstart", still);
    el.addEventListener("mousedown", down);
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    el.addEventListener("click", click, true);
    return () => {
      stop();
      el.removeEventListener("dragstart", still);
      el.removeEventListener("mousedown", down);
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      el.removeEventListener("click", click, true);
    };
  }, [drag]);
  // A view is the track's width plus the gap after it, so paging lands on a view's first column.
  function page(by: 1 | -1) {
    const el = track.current;
    if (!el) return;
    const view = el.clientWidth + parseFloat(getComputedStyle(el).columnGap);
    el.scrollTo({ left: (Math.round(el.scrollLeft / view) + by) * view, behavior: "smooth" });
  }
  return (
    <section className="ex-explore-section" aria-labelledby={label ? id : undefined} aria-label={label ? undefined : name}>
      <div className="ex-explore-sechead">
        {label ? <h2 id={id}>{label}</h2> : <span />}
        {edge.start && edge.end ? null : (
          <div className="ex-explore-arrows">
            <IconButton icon="arrow-left-02" label={t.previous} disabled={edge.start} onClick={() => page(-1)} />
            <IconButton icon="arrow-right-02" label={t.next} disabled={edge.end} onClick={() => page(1)} />
          </div>
        )}
      </div>
      <ul className={`ex-carousel ${className}`} ref={track}>
        {children}
      </ul>
    </section>
  );
}
