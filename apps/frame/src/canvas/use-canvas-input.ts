import { useEffect, type RefObject } from "react";
import type { Vec } from "../../../shared/viewport";
import type { Editor } from "../state/editor";
import { endTyping } from "../ui/controls";
import { endDraw, endText, pointerDownPen, startDrawGesture, startTextGesture, updateDraw, updatePenHandle } from "./gestures/create";
import { endMove, endTransform, pointerDownMove, updateHover, updateLineEnd, updateMarquee, updateMove, updateResize, updateRotate } from "./gestures/transform";
import { distance, DOUBLE_CLICK_MS, toWorld, type Gesture, type GestureEvent } from "./gestures/types";
import { handleGestureChange, handleWheel, startPinch, updatePan, updatePinch } from "./gestures/viewport";
import { finishPen, startTextEdit } from "./tools";

/** Pointer, wheel and touch input on the canvas element: every tool's gestures. */
export function useCanvasInput(editor: Editor, ref: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const current = ref.current;
    if (!current) return;
    const el: HTMLDivElement = current;
    let gesture: Gesture | null = null;
    const touches = new Map<number, Vec>();
    let pen: number | undefined;
    // A palm beside a pen isn't a second finger, and the pen's gesture is not its to move or end.
    const palm = (e: PointerEvent) => e.pointerType === "touch" && pen !== undefined;
    let lastDown = { time: 0, at: { x: 0, y: 0 } };
    let gestureStartZoom = 1;

    const local = (e: { clientX: number; clientY: number }): Vec => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    /**
     * Drops the gesture and puts back what its pointer-down changed (a pen point, the selection): a second finger turns
     * a touch into a pinch, and the first finger's tool must leave no trace, and Escape takes back what is in hand.
     * Nothing is committed before pointer-up.
     */
    function cancelGesture() {
      const g = gesture;
      gesture = null;
      if (g?.kind === "marquee") editor.set({ marquee: null, selection: g.selectionBefore });
      if (g?.kind === "move" || g?.kind === "select") editor.select(g.selectionBefore);
      if (g?.kind === "pen-handle") editor.set({ pen: g.penBefore });
      editor.cancelPreview();
    }

    function onPointerDown(e: PointerEvent) {
      if ((e.target as Element).closest("[data-canvas-ignore]") || palm(e)) return;
      const screen = local(e);
      if (e.pointerType === "touch") {
        touches.set(e.pointerId, screen);
        if (touches.size === 2) {
          cancelGesture();
          gesture = startPinch(editor, touches);
        }
        if (touches.size >= 2) return;
      }
      const state = editor.getState();
      if (state.textEdit) {
        // Clicking away finishes the edit; the textarea's blur commits it.
        (document.activeElement as HTMLElement | null)?.blur();
        return;
      }
      el.setPointerCapture(e.pointerId);
      if (e.pointerType === "pen") {
        // Only with its capture, so its lift is heard wherever it is. What a palm began before it came is let go.
        pen = e.pointerId;
        if (touches.size) {
          cancelGesture();
          touches.clear();
        }
      }
      if (e.button === 1 || (e.button === 0 && (state.spacePan || state.tool === "hand"))) {
        e.preventDefault();
        // Or letting go of Space would press the button that has the focus. A row of Layers keeps it, with its keys.
        if (state.spacePan) document.querySelector<HTMLElement>("button:focus")?.blur();
        gesture = { kind: "pan", startScreen: screen, startViewport: state.viewport };
        return;
      }
      if (e.button !== 0) return;
      // What is typed in a field goes to the layers it shows, before this press picks others. A handle picks none, and
      // sits where the layer was before those words: its field commits as the focus moves, and the drag leaves that be.
      if (!(e.target as Element).closest("[data-handle]")) endTyping();
      const now = performance.now();
      const isDouble = now - lastDown.time < DOUBLE_CLICK_MS && distance(lastDown.at, screen) < 6;
      lastDown = { time: isDouble ? 0 : now, at: screen };
      const world = toWorld(editor, screen);
      switch (state.tool) {
        case "move":
          gesture = pointerDownMove(editor, e, screen, isDouble);
          return;
        case "pen":
          gesture = pointerDownPen(editor, e, screen);
          return;
        case "text":
          gesture = startTextGesture(editor, world);
          return;
        case "frame":
        case "rect":
        case "ellipse":
        case "line":
          gesture = startDrawGesture(editor, state.tool, screen, world);
          return;
        case "hand":
          return;
        default: {
          const _: never = state.tool;
          return _;
        }
      }
    }

    function onPointerMove(e: PointerEvent) {
      if (palm(e)) return;
      const screen = local(e);
      if (e.pointerType === "touch" && touches.has(e.pointerId)) touches.set(e.pointerId, screen);
      const g = gesture;
      if (!g) {
        if (e.pointerType !== "touch") updateHover(editor, screen);
        return;
      }
      const world = toWorld(editor, screen);
      switch (g.kind) {
        case "pan":
          return updatePan(editor, g, screen);
        case "pinch":
          return updatePinch(editor, g, touches);
        case "marquee":
          return updateMarquee(editor, g, world);
        case "move":
          return updateMove(editor, g, e, screen);
        case "resize":
          return updateResize(editor, g, e, world);
        case "line-end":
          return updateLineEnd(editor, g, e, world);
        case "rotate":
          return updateRotate(editor, g, e, world);
        case "draw":
          return updateDraw(editor, g, e, screen, world);
        case "pen-handle":
          return updatePenHandle(editor, g, screen, world);
        case "text":
        case "pen-close":
        case "select":
          return;
        default: {
          const _: never = g;
          return _;
        }
      }
    }

    function onPointerUp(e: PointerEvent) {
      if (palm(e)) return;
      if (e.pointerId === pen) pen = undefined;
      const screen = local(e);
      if (e.pointerType === "touch") {
        touches.delete(e.pointerId);
        if (gesture?.kind === "pinch") {
          if (touches.size < 2) gesture = null;
          return;
        }
      }
      const g = gesture;
      gesture = null;
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      if (!g) return;
      switch (g.kind) {
        case "marquee":
          editor.set({ marquee: null });
          return;
        case "move":
          return endMove(editor, g, e, screen);
        case "resize":
        case "line-end":
        case "rotate":
          return endTransform(editor, g);
        case "draw":
          return endDraw(editor, g, e, screen);
        case "text":
          return endText(editor, g);
        case "pen-close":
          return finishPen(editor, true);
        case "select": {
          const text = g.opens ? editor.getState().doc.nodes[g.opens] : undefined;
          if (text?.type === "text") startTextEdit(editor, text, false);
          return;
        }
        case "pen-handle":
        case "pan":
        case "pinch":
          return;
        default: {
          const _: never = g;
          return _;
        }
      }
    }

    function onPointerCancel(e: PointerEvent) {
      if (palm(e)) return;
      if (e.pointerId === pen) pen = undefined;
      touches.delete(e.pointerId);
      cancelGesture();
    }

    // Before useKeyboard, which has Escape when nothing is in hand.
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape" || !gesture || gesture.kind === "pan" || gesture.kind === "pinch") return;
      e.preventDefault();
      e.stopPropagation();
      cancelGesture();
    }

    function onPointerLeave() {
      if (!gesture && editor.getState().hoverId) editor.set({ hoverId: null });
    }

    function onWheel(e: WheelEvent) {
      handleWheel(editor, el, e, local(e));
    }

    // Safari reports trackpad pinches as gesture events instead of ctrl+wheel. On a touch screen it sends them too,
    // alongside the two touch pointers that already pinch, so those are left to the pointers.
    function onGestureStart(e: Event) {
      e.preventDefault();
      gestureStartZoom = editor.getState().viewport.zoom;
    }
    function onGestureChange(e: Event) {
      e.preventDefault();
      if (touches.size > 1) return;
      const ge = e as GestureEvent;
      handleGestureChange(editor, gestureStartZoom, ge, local(ge));
    }

    // Undo can take the point out of the drag before pointer-up, including from the toolbar.
    const unsubscribe = editor.subscribe(() => {
      if (gesture?.kind === "pen-handle" && editor.getState().pen?.points.length !== (gesture.penBefore?.points.length ?? 0) + 1) gesture = null;
    });
    window.addEventListener("keydown", onKeyDown, true);
    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("pointermove", onPointerMove);
    el.addEventListener("pointerup", onPointerUp);
    el.addEventListener("pointercancel", onPointerCancel);
    el.addEventListener("pointerleave", onPointerLeave);
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGestureChange);
    return () => {
      unsubscribe();
      window.removeEventListener("keydown", onKeyDown, true);
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("pointermove", onPointerMove);
      el.removeEventListener("pointerup", onPointerUp);
      el.removeEventListener("pointercancel", onPointerCancel);
      el.removeEventListener("pointerleave", onPointerLeave);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
    };
  }, [editor, ref]);
}
