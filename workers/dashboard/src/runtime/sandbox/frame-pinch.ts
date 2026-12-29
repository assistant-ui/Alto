// A trackpad pinch over an app frame that lands on the embedding page, on
// the frame element: Chrome sends a touchpad pinch over a cross-site frame
// that isn't at the page's top left to the embedding page instead (seen in
// Chrome 158). The app gets it as a ctrl+wheel inside (alto:pinch-in,
// workers/sandbox/src/inject.ts) and the page doesn't zoom. The listener also makes
// the pinch cancelable here: without a blocking wheel listener, Chrome zooms
// the whole page. Used by createSandboxFrame (src/runtime/sandbox/sandbox-frame.ts), so by
// Alto's app frames and @alto-os/shell's embeds.

/**
 * Hands ctrl+wheel on `iframe` to the app at `origin`, at the same point in
 * the frame's own pixels. Returns the cleanup.
 */
export function forwardFramePinch(iframe: HTMLIFrameElement, origin: string): () => void {
  const onWheel = (e: WheelEvent) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const r = iframe.getBoundingClientRect();
    const k = iframe.offsetWidth ? r.width / iframe.offsetWidth : 1;
    iframe.contentWindow?.postMessage(
      { type: "alto:pinch-in", x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k, deltaY: e.deltaY, deltaMode: e.deltaMode },
      origin,
    );
  };
  iframe.addEventListener("wheel", onWheel, { passive: false });
  return () => iframe.removeEventListener("wheel", onWheel);
}
