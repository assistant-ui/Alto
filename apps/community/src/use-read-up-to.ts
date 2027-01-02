import { useEffect, useEffectEvent } from "react";

/**
 * Marks a stream read up to `newest` while the person is at this page. Behind another of Alto's tabs the page is still
 * "visible" to the browser, so it must have the focus too: Alto gives it to the tab the person chooses, as does a click.
 */
export function useReadUpTo<M extends { id: string; n: number }>(newest: M | undefined, onSeen: (m: M) => void) {
  const look = useEffectEvent(() => {
    if (newest && newest.n > 0 && document.visibilityState === "visible" && document.hasFocus()) onSeen(newest);
  });
  useEffect(() => {
    const again = () => look();
    again();
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    return () => {
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("focus", again);
    };
  }, [newest?.id]);
}
