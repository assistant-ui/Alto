import { onPageBack } from "alto-ui/on-page-away";

// One pending read per caller. A phone may change networks without ever going offline.
// Spread both timer and wake-up attempts across windows, even at the ceiling.
export function reconnect(first = 1000, maximum = 30_000) {
  let delay = first;
  let pending: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let offBack: (() => void) | undefined;
  const cancel = () => {
    clearTimeout(timer);
    pending = undefined;
    globalThis.window?.removeEventListener("online", wake);
    offBack?.();
    offBack = undefined;
  };
  const now = () => {
    const run = pending;
    cancel();
    run?.();
  };
  const wake = () => {
    if (globalThis.document?.visibilityState === "hidden") return;
    clearTimeout(timer);
    timer = setTimeout(now, Math.random() * 200);
  };
  return {
    now,
    cancel,
    reset() {
      cancel();
      delay = first;
    },
    wait(run: () => void, immediate = false) {
      cancel();
      pending = run;
      globalThis.window?.addEventListener("online", wake);
      if (globalThis.document) offBack = onPageBack(wake);
      if (globalThis.document?.visibilityState === "hidden") return;
      if (immediate) return wake();
      timer = setTimeout(() => {
        if (globalThis.document?.visibilityState !== "hidden") now();
      }, delay * (1 - Math.random() * 0.1));
      delay = Math.min(delay * 2, maximum);
    },
  };
}
