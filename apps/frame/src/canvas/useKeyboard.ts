import { useEffect } from "react";
import { childrenOf, type TextNode } from "../model";
import {
  copySelection,
  deleteSelection,
  duplicateSelection,
  groupSelection,
  NUDGE,
  NUDGE_SHIFT,
  nudgeSelection,
  pasteText,
  reorderSelection,
  selectAll,
  ungroupSelection,
  zoomBy,
  zoomTo,
  zoomToFit,
} from "../state/actions";
import { ZOOM_STEP } from "../model";
import type { Editor, Tool } from "../state/editor";
import { finishPen, selectTool, startTextEdit } from "./tools";

export const TOOL_KEYS: Record<string, Tool> = { v: "move", f: "frame", r: "rect", o: "ellipse", l: "line", p: "pen", t: "text", h: "hand" };

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const CONTROL_KEYS = new Set([" ", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

/** Typing in a field keeps its keys (and clipboard) to itself. */
function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
}

/** Editor shortcuts on the whole window, plus copy/cut/paste through the system clipboard events. */
export function useKeyboard(editor: Editor) {
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (isTyping(e.target)) return;
      // Focused controls keep the keys they use (Space and Enter on buttons, arrows in a select).
      if (CONTROL_KEYS.has(e.key) && (e.target as HTMLElement).closest?.("button, select, a, [role=radio], [role=menuitem]")) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const state = editor.getState();
      const handled = () => e.preventDefault();

      if (e.code === "Space" && !mod) {
        handled();
        if (!state.spacePan) editor.set({ spacePan: true });
        return;
      }
      if (mod) {
        if (key === "z") return handled(), e.shiftKey ? editor.redo() : editor.undo();
        if (key === "y") return handled(), editor.redo();
        if (key === "d") return handled(), duplicateSelection(editor);
        if (key === "g") return handled(), e.shiftKey ? ungroupSelection(editor) : groupSelection(editor);
        if (key === "a") return handled(), selectAll(editor);
        if (e.code === "BracketRight") return handled(), reorderSelection(editor, "forward");
        if (e.code === "BracketLeft") return handled(), reorderSelection(editor, "backward");
        if (key === "0") return handled(), zoomTo(editor, 1);
        if (key === "=" || key === "+") return handled(), zoomBy(editor, ZOOM_STEP);
        if (key === "-") return handled(), zoomBy(editor, 1 / ZOOM_STEP);
        return;
      }
      if (e.altKey) return;
      if (e.shiftKey && e.code === "Digit1") return handled(), zoomToFit(editor, false);
      if (e.shiftKey && e.code === "Digit2") return handled(), zoomToFit(editor, true);
      const arrow = ARROWS[e.key];
      if (arrow && state.selection.length) {
        const step = e.shiftKey ? NUDGE_SHIFT : NUDGE;
        return handled(), nudgeSelection(editor, arrow[0] * step, arrow[1] * step);
      }
      if (e.key === "Backspace" || e.key === "Delete") return handled(), deleteSelection(editor);
      if (e.key === "Escape") {
        handled();
        if (state.pen) return finishPen(editor, false);
        if (state.tool !== "move") return selectTool(editor, "move");
        const parentId = state.doc.nodes[state.selection[0] ?? ""]?.parentId;
        return editor.select(parentId && state.doc.nodes[parentId]?.type === "group" ? [parentId] : []);
      }
      if (e.key === "Enter") {
        handled();
        if (state.pen) return finishPen(editor, true);
        const only = state.selection.length === 1 ? state.doc.nodes[state.selection[0] as string] : undefined;
        if (only?.type === "text") return startTextEdit(editor, only as TextNode, false);
        if (only?.type === "group" || only?.type === "frame") return editor.select(childrenOf(state.doc, only.id).map((n) => n.id));
        return;
      }
      const tool = !e.shiftKey ? TOOL_KEYS[key] : undefined;
      if (tool) return handled(), selectTool(editor, tool);
    }

    function onKeyUp(e: KeyboardEvent) {
      if (e.code === "Space" && editor.getState().spacePan) editor.set({ spacePan: false });
    }

    function onBlur() {
      if (editor.getState().spacePan) editor.set({ spacePan: false });
    }

    function onCopy(e: ClipboardEvent) {
      if (isTyping(e.target)) return;
      const text = copySelection(editor);
      if (!text || !e.clipboardData) return;
      e.clipboardData.setData("text/plain", text);
      e.preventDefault();
    }

    function onCut(e: ClipboardEvent) {
      onCopy(e);
      if (e.defaultPrevented) deleteSelection(editor);
    }

    function onPaste(e: ClipboardEvent) {
      if (isTyping(e.target)) return;
      const text = e.clipboardData?.getData("text/plain");
      if (text && pasteText(editor, text)) e.preventDefault();
    }

    // A mouse click on a button shouldn't keep focus there, or Space would press it again instead of panning.
    // Keyboard users still Tab to buttons as usual.
    function onMouseDown(e: MouseEvent) {
      if ((e.target as HTMLElement).closest?.("button")) e.preventDefault();
    }

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCut);
      document.removeEventListener("paste", onPaste);
    };
  }, [editor]);
}
