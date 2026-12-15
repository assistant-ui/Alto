// Clickjacking (DBCR and DBAT's Section 7), for a page another site frames: a button counts clicks only once its row has
// been in full view, uncovered where the browser can tell (IntersectionObserver v2), for ARM_MS since it appeared,
// resized or moved. The row is watched, not the button: a dimmed (disabled) target never counts as visible.
// One script for the relay's claim frame (workers/relay) and the host's DBAT broker (workers/dashboard/dbat.ts), put at
// the top of each page's own script.

/**
 * Defines `armClicks(button, row, ready)`, which returns `{ arm, watch, unwatch }`: `watch()` starts watching the row
 * (again from zero), `unwatch()` stops (the button goes off), `arm()` sets the button now; it is on only while `ready()` and the row has been in view long enough.
 */
export const CLICK_ARMING_SCRIPT = `
function armClicks(button, row, ready) {
  const ARM_MS = 500;
  let since = 0, timer, io;
  const arm = () => {
    clearTimeout(timer);
    const live = !!ready() && since > 0;
    const ok = live && performance.now() - since >= ARM_MS;
    button.disabled = !ok;
    if (live && !ok) timer = setTimeout(arm, ARM_MS - (performance.now() - since) + 10);
  };
  const seen = (entries) => {
    for (const en of entries) since = en.isIntersecting && en.intersectionRatio >= 0.99 && en.isVisible !== false ? performance.now() : 0;
    arm();
  };
  const thresholds = [0, 0.5, 0.99, 1];
  try { io = new IntersectionObserver(seen, { threshold: thresholds, trackVisibility: true, delay: 100 }); } catch { io = new IntersectionObserver(seen, { threshold: thresholds }); }
  addEventListener("resize", () => { since = since ? performance.now() : 0; arm(); });
  return { arm, watch() { since = 0; arm(); io.unobserve(row); io.observe(row); }, unwatch() { io.unobserve(row); since = 0; arm(); } };
}
`;
