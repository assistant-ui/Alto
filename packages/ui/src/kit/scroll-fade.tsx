import { useLayoutEffect, useRef, type HTMLAttributes } from "react";
import { cx } from "./cx";

// An entry of its own, with scroll-fade.css, so Alto's shell loads it without the rest of the kit.
/** What scrolls fades out at an edge while there is more past it. `x`: it scrolls sideways. Its place gives it its size. */
export function ScrollFade({ x, className, children, ...props }: { x?: boolean } & HTMLAttributes<HTMLDivElement>) {
  const node = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const self = node.current!;
    const measure = () => {
      // From the right, a page's `scrollLeft` counts down from 0.
      const from = x ? Math.abs(self.scrollLeft) : self.scrollTop;
      const left = (x ? self.scrollWidth - self.clientWidth : self.scrollHeight - self.clientHeight) - from;
      self.style.setProperty("--before", `${Math.min(24, Math.max(0, from))}px`);
      self.style.setProperty("--after", `${Math.min(24, Math.max(0, left))}px`);
    };
    measure();
    self.addEventListener("scroll", measure, { passive: true });
    const sizes = new ResizeObserver(measure);
    sizes.observe(self);
    sizes.observe(self.firstElementChild!);
    return () => {
      self.removeEventListener("scroll", measure);
      sizes.disconnect();
    };
  }, [x]);
  return (
    <div ref={node} className={cx("scroll-fade", x && "is-x", className)} {...props}>
      <div>{children}</div>
    </div>
  );
}
