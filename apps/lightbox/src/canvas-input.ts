// Canvas input for Lightbox: drag and pinch pan/zoom, wheel and Safari gesture zoom, frame focus/activation, and
// keyboard shortcuts.
import { escapes, shortcutKey } from "alto-ui/keys";
import { framePoint, panBy, pinchBy, wheelPixels, wheelZoom, zoomAt, type Camera, type Placed, type Point } from "./model";

/** Keys on the canvas: arrows pan it a step, + and - zoom at its middle. */
const PAN_KEYS: Record<string, [number, number]> = { ArrowLeft: [120, 0], ArrowRight: [-120, 0], ArrowUp: [0, 120], ArrowDown: [0, -120] };
const ZOOM_KEYS: Record<string, number> = { "+": 1.25, "=": 1.25, "-": 0.8 };

export interface CanvasInput {
  viewport: HTMLElement;
  world: HTMLElement;
  getCamera: () => Camera;
  setCamera: (camera: Camera) => void;
  apply: () => void;
  getFrames: () => Placed[];
  isCommenting: () => boolean;
  isUsing: () => boolean;
  onUse: (hit: HTMLElement) => void;
  onLeaveUsing: () => void;
  onFocusFrame: (frame: Placed) => void;
  onOpenDraft: (frame: Placed, x: number, y: number, clientX: number, clientY: number) => void;
  onToggleCommenting: () => void;
  onEscape: () => void;
}

/** A point in the viewport's own pixels. */
function local(viewport: HTMLElement, e: { clientX: number; clientY: number }): Point {
  const r = viewport.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

export function listenCanvas(input: CanvasInput) {
  const { viewport, world } = input;
  // One pointer drags the canvas; two (fingers on a touch screen) pinch it.
  const pointers = new Map<number, Point>();
  viewport.addEventListener("pointerdown", (e) => {
    // A frame in use has the keys once its page is clicked, so Esc may never reach this page: a press outside it
    // leaves it too.
    if (input.isUsing() && !(e.target as HTMLElement).closest(".frame.using, [data-over-canvas]")) input.onLeaveUsing();
    // Only the main button comments or drags: a right or middle click keeps the comment being written.
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const hit = (e.target as HTMLElement).closest<HTMLElement>(".hit");
    if (input.isCommenting() && hit && !pointers.size) {
      const f = input.getFrames().find((x) => x.id === hit.dataset.hit);
      if (!f) return;
      const p = framePoint(hit.getBoundingClientRect(), f, e.clientX, e.clientY);
      input.onOpenDraft(f, p.x, p.y, e.clientX, e.clientY);
      return;
    }
    if ((e.target as HTMLElement).closest(".pin, [data-over-canvas], iframe")) return;
    pointers.set(e.pointerId, local(viewport, e));
    viewport.setPointerCapture(e.pointerId);
    viewport.classList.add("dragging");
  });
  viewport.addEventListener("pointermove", (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const next = local(viewport, e);
    const [a, b] = [...pointers.keys()];
    if (pointers.size === 1) input.setCamera(panBy(input.getCamera(), next.x - prev.x, next.y - prev.y));
    else if (e.pointerId === a || e.pointerId === b) {
      const from: [Point, Point] = [pointers.get(a!)!, pointers.get(b!)!];
      const to: [Point, Point] = e.pointerId === a ? [next, from[1]] : [from[0], next];
      input.setCamera(pinchBy(input.getCamera(), from, to));
    }
    pointers.set(e.pointerId, next);
    input.apply();
  });
  const endDrag = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (!pointers.size) viewport.classList.remove("dragging");
  };
  viewport.addEventListener("pointerup", endDrag);
  viewport.addEventListener("pointercancel", endDrag);

  // Scroll pans; a trackpad pinch (ctrl+wheel in Chrome and Firefox) and
  // ⌘/Ctrl-scroll zoom at the pointer. Not passive, so the page never zooms.
  viewport.addEventListener(
    "wheel",
    (e) => {
      if ((e.target as HTMLElement).closest("[data-over-canvas]")) return;
      e.preventDefault();
      const p = local(viewport, e);
      input.setCamera(
        e.ctrlKey || e.metaKey
          ? zoomAt(input.getCamera(), p.x, p.y, wheelZoom(e.deltaY, e.deltaMode))
          : panBy(input.getCamera(), -wheelPixels(e.deltaX, e.deltaMode), -wheelPixels(e.deltaY, e.deltaMode)),
      );
      input.apply();
    },
    { passive: false },
  );
  // Safari's trackpad pinch: gesture events, with the scale since the gesture began.
  // On a touch screen Safari sends them too, alongside the pointers that already pinch.
  let gestureScale = 1;
  type GestureEvent = UIEvent & { scale: number; clientX: number; clientY: number };
  viewport.addEventListener("gesturestart", (e) => {
    e.preventDefault();
    gestureScale = 1;
  });
  viewport.addEventListener("gesturechange", (e) => {
    e.preventDefault();
    const g = e as GestureEvent;
    if (!(g.scale > 0) || pointers.size > 1) return;
    const p = local(viewport, g);
    input.setCamera(zoomAt(input.getCamera(), p.x, p.y, g.scale / gestureScale));
    gestureScale = g.scale;
    input.apply();
  });
  viewport.addEventListener("gestureend", (e) => e.preventDefault());
  // Double-click a frame to use it; Esc or a press outside it leaves it.
  viewport.addEventListener("dblclick", (e) => {
    // Found under the pointer: a press captures the pointer for a drag, so the click lands on the viewport itself.
    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(".hit");
    if (hit && !input.isCommenting()) input.onUse(hit);
  });
  // Enter or Space on a frame (a click with no pointer): a pin at its middle in comment mode, else it's used.
  viewport.addEventListener("click", (e) => {
    const hit = (e.target as HTMLElement).closest<HTMLElement>(".hit");
    const f = hit && e.detail === 0 && input.getFrames().find((x) => x.id === hit.dataset.hit);
    if (!f) return;
    const r = hit.getBoundingClientRect();
    if (input.isCommenting()) input.onOpenDraft(f, f.width / 2, f.height / 2, r.left + r.width / 2, r.top + r.height / 2);
    else input.onUse(hit);
  });
  world.addEventListener("focusin", (e) => {
    const target = e.target as HTMLElement;
    if (input.isUsing() && !target.closest(".frame.using")) input.onLeaveUsing();
    // A frame reached with Tab comes into view, big enough to read.
    const f = target.matches(".hit:focus-visible") && input.getFrames().find((x) => x.id === target.dataset.hit);
    if (f) input.onFocusFrame(f);
  });

  addEventListener("keydown", (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (e.key === "Escape") {
      if (escapes(e)) input.onEscape();
      return;
    }
    if (target.closest("textarea, input") || e.metaKey || e.ctrlKey) return;
    if (shortcutKey(e) === "c") return e.repeat || input.onToggleCommenting();
    const pan = PAN_KEYS[e.key];
    const zoom = ZOOM_KEYS[e.key];
    if ((!pan && !zoom) || (target !== document.body && !target.closest(".viewport"))) return;
    e.preventDefault();
    input.setCamera(pan ? panBy(input.getCamera(), ...pan) : zoomAt(input.getCamera(), viewport.clientWidth / 2, viewport.clientHeight / 2, zoom!));
    input.apply();
  });
  addEventListener("resize", () => input.apply());
}
