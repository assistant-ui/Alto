/** How near the top or bottom of a scroller, in pixels, a drag starts scrolling it. */
const EDGE_ZONE = 48;
/** The fastest a drag scrolls, in pixels per frame, reached at the edge itself and beyond it. */
const EDGE_MAX_SPEED = 24;

/**
 * How far to scroll a scroller spanning `top` to `bottom` on screen this frame, while a drag holds the pointer at `y`:
 * negative to scroll up, positive down, 0 when the pointer is clear of both edges. The closer to an edge, the faster;
 * past it, as fast as it goes. A scroller too short for two zones splits its height between them.
 */
export function edgeScrollSpeed(y: number, top: number, bottom: number, zone = EDGE_ZONE, max = EDGE_MAX_SPEED) {
  const room = Math.min(zone, (bottom - top) / 2);
  if (room <= 0) return 0;
  const speed = (depth: number) => Math.max(1, Math.round(max * Math.min(1, depth / room)));
  if (y < top + room) return -speed(top + room - y);
  if (y > bottom - room) return speed(y - (bottom - room));
  return 0;
}

