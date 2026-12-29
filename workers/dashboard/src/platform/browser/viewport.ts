/**
 * Keeps the shell pinned to what's on screen. The document itself never
 * scrolls (tailwind.css's html and body hide overflow; the shell is fixed); this covers
 * what CSS can't on iOS Safari:
 *
 * - The keyboard shrinks the visual viewport and Safari pans the layout
 *   viewport to the focused field, even inside an iframe. The shell follows
 *   the visual viewport (--vv-height, --vv-top), so the app frame ends above
 *   the keyboard and the header stays visible.
 * - Focus or scrollIntoView can still scroll the document; it's put back.
 * - The shell doesn't pinch-zoom. Safari ignores user-scalable=no, but stops
 *   at a canceled gesturestart. An app's pinch fires in its frame's own
 *   document, so each app still decides for itself.
 */
export function pinViewport() {
  const root = document.documentElement;
  const vv = window.visualViewport;
  const sync = () => {
    if (vv) {
      root.style.setProperty("--vv-height", `${Math.round(vv.height)}px`);
      root.style.setProperty("--vv-top", `${Math.round(vv.offsetTop)}px`);
    }
    const el = document.scrollingElement;
    if (el && (el.scrollTop !== 0 || el.scrollLeft !== 0)) el.scrollTo(0, 0);
  };
  sync();
  vv?.addEventListener("resize", sync);
  vv?.addEventListener("scroll", sync);
  window.addEventListener("scroll", sync, { passive: true });
  window.addEventListener("resize", sync);
  for (const type of ["gesturestart", "gesturechange"]) document.addEventListener(type, (e) => e.preventDefault());
}
