import { useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { cx } from "./cx";
import { Glass } from "./glass";
import { ScrollFade } from "./scroll-fade";
import "./glass-sheet.css";

/** How far its grip is dragged before it goes to its other height. */
const FAR = 48;

/** More about what is behind it, such as a map or a picture, which still works. Half open it is glass, with what is behind it around its edges. Its grip, dragged or pressed, takes it to full height, where it is solid. It goes in something `position: relative`. */
export function GlassSheet({ title, children }: { title: string; children: ReactNode }) {
  const [full, setFull] = useState(false);
  const [by, setBy] = useState<number>();
  const from = useRef<number>(undefined);
  const dragged = useRef(false);
  const end = () => {
    if (by !== undefined && Math.abs(by) > FAR) setFull(by < 0);
    from.current = undefined;
    setBy(undefined);
  };
  return (
    <Glass frosted className={cx("glass-sheet", full && "is-full", by !== undefined && "is-held")} style={{ "--by": `${by ?? 0}px` } as CSSProperties}>
      <section aria-label={title}>
        <button
          type="button"
          className="glass-sheet-grip"
          aria-label={full ? "Make it smaller" : "Make it larger"}
          onPointerDown={(e: PointerEvent<HTMLElement>) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            from.current = e.clientY;
            dragged.current = false;
          }}
          onPointerMove={(e) => {
            if (from.current === undefined) return;
            const to = e.clientY - from.current;
            if (!dragged.current && Math.abs(to) < 4) return;
            dragged.current = true;
            setBy(to);
          }}
          onPointerUp={end}
          onPointerCancel={end}
          onClick={() => !dragged.current && setFull(!full)}
        />
        <h2>{title}</h2>
        <ScrollFade className="glass-sheet-body">{children}</ScrollFade>
      </section>
    </Glass>
  );
}
