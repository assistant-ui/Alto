import { useEffect, useEffectEvent, useLayoutEffect } from "react";

// Icons can move on any render and when an inner scroller moves under the header.
export function usePlacement(place: () => void) {
  useLayoutEffect(place);
  const onMove = useEffectEvent(place);
  useEffect(() => {
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, { capture: true, passive: true });
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, []);
}
