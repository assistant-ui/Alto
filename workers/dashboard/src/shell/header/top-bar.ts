// The top bar put away (lib/theme.ts topBarHides, picked in Customize): the page then has the whole window, and the bar slides
// in over it while the pointer rests at the window's top (layout.tsx).
import { useSyncExternalStore } from "react";
import { useIsMobile } from "../../components/panels";
import { useTitleBar } from "../../lib/alto-desktop";

const HOVERS = "(hover: hover)";
const watchHover = (changed: () => void) => {
  const query = matchMedia(HOVERS);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};

/** Whether it can be put away here: not on a phone or a touch screen, where no pointer brings it back, nor where it is the window's own title bar, whose buttons would lie over the page. */
export function useTopBarCanHide(): boolean {
  const phone = useIsMobile();
  const titleBar = useTitleBar();
  const hovers = useSyncExternalStore(watchHover, () => matchMedia(HOVERS).matches);
  return !phone && !titleBar && hovers;
}
