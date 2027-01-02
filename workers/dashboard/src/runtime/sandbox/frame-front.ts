// Whether the pane a frame stands in is in front of Alto's other tabs, and that said to an app's page (alto:front), which the
// browser calls visible all the same: the page answers `document.visibilityState` by it (workers/sandbox/src/behind.ts).

/** Off until every app of ours was tried behind a tab. */
const TELLS_FRONT = import.meta.env.VITE_APP_FRONT === "1";

/** Calls `look` as the pane `el` is in comes in front or goes behind. Answers what ends that. */
export function onPaneChange(el: Element, look: () => void): () => void {
  const classes = new MutationObserver(look);
  for (const at of [el.closest(".app-host"), el.closest(".app-pane")]) if (at) classes.observe(at, { attributes: true, attributeFilter: ["class"] });
  return () => classes.disconnect();
}

/** Says to the page in `frame` whether its pane is in front: as it says hello (`hello`), and at each change. `signal` ends it. */
export function tellFront(frame: HTMLIFrameElement, post: (message: { type: "alto:front"; front: boolean }) => void, signal: AbortSignal): { hello(): void } {
  // A widget, the assistant's panel and an app by itself stand in no pane.
  const pane = TELLS_FRONT && frame.closest(".app-host .app-pane");
  if (!pane) return { hello() {} };
  // One that loads behind what shows (`behind`) is the next to come in front, and its page is waited for to draw.
  const front = () => pane.matches(".behind, .app-host.active .active");
  let was = true;
  const look = () => {
    const now = front();
    if (now !== was) post({ type: "alto:front", front: (was = now) });
  };
  const off = onPaneChange(pane, look);
  signal.addEventListener("abort", off);
  return {
    hello() {
      // A new page takes itself for one in front.
      was = true;
      look();
    },
  };
}
