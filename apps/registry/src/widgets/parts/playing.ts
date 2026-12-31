import { useEffect, useState, type RefObject } from "react";

/** Whether enough of it is in view for it to go on. `first`: what it says until that is known. */
export function useInView(root: RefObject<Element | null>, enough = 0.35, first = false) {
  const [seen, setSeen] = useState(first);
  useEffect(() => {
    const watch = new IntersectionObserver((told) => setSeen(told.at(-1)!.isIntersecting), { threshold: enough });
    watch.observe(root.current!);
    return () => watch.disconnect();
  }, [enough]);
  return seen;
}

/** Only in an effect or a press: a server has no matchMedia. */
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
