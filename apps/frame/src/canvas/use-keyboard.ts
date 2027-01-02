import { useEffect } from "react";
import { shortcutKey } from "alto-ui/keys";
import { childrenOf } from "../../shared/model/tree";
import type { TextNode } from "../../shared/model/types";
import { ZOOM_STEP } from "../../../shared/viewport";
import {
  COPIED,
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
import { TOOL_KEYS, type Editor } from "../state/editor";
import { pasteWords, finishPen, selectTool, startTextEdit } from "./tools";

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const CONTROL_KEYS = new Set([" ", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

/** Typing in a field keeps its keys (and clipboard) to itself, as a select with its list open does. A color picker and a checkbox are pressed, not typed in, but for a picker whose color is still being tried. */
function isTyping(target: EventTarget | null, previewing: boolean): boolean {
  const el = target as HTMLElement | null;
  // An open list has the focus on an option, or on the select itself after a press on the list's edge.
  const select = el?.closest?.("select");
  if (select) return el !== select || (CSS.supports("selector(:open)") && select.matches(":open"));
  const type = (el as HTMLInputElement | null)?.type;
  return !!el && ((el.tagName === "INPUT" && type !== "checkbox" && (type !== "color" || previewing)) || el.tagName === "TEXTAREA" || el.isContentEditable);
}

/** Editor shortcuts on the whole window, plus copy/cut/paste through the system clipboard events. */
export function useKeyboard(editor: Editor) {
  useEffect(() => {
    const typing = (e: Event) => isTyping(e.target, !!editor.getState().preview);

    function onKeyDown(e: KeyboardEvent) {
      if (typing(e)) return;
      const mod = e.metaKey || e.ctrlKey;
      // Closed, a select keeps every key without ⌘ but Escape: Delete among the letters it finds by would take the layer.
      if (!mod && e.key !== "Escape" && (e.target as HTMLElement).closest?.("select")) return;
      // A color picker and a checkbox are the only inputs left here. Space and Enter press them, and Delete may be meant for the words that were being written before.
      if ([" ", "Enter", "Backspace", "Delete"].includes(e.key) && (e.target as HTMLElement).tagName === "INPUT") return;
      // Focused controls keep the keys they use (Space and Enter on buttons).
      const control = CONTROL_KEYS.has(e.key) && (e.target as HTMLElement).closest?.("button, a, [role=radio], [role=menuitem]");
      if (control) {
        // Held on a button that is not in a menu, Space also pans a drag on the canvas. Let go without one, it presses the button.
        if (e.key === " " && !mod && control.matches("button:not([role=menuitem])")) editor.set({ spacePan: true });
        return;
      }
      const key = shortcutKey(e);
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
        // Once for a key that is held.
        if (key === "d") return handled(), e.repeat || duplicateSelection(editor);
        if (key === "g") return handled(), e.repeat || (e.shiftKey ? ungroupSelection(editor) : groupSelection(editor));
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
      // The other keys without ⌘ are an open menu's, not the canvas's behind it.
      if ((e.target as HTMLElement).closest?.("[role=menu]")) return;
      const arrow = ARROWS[e.key];
      if (arrow && state.selection.length) {
        const step = e.shiftKey ? NUDGE_SHIFT : NUDGE;
        return handled(), nudgeSelection(editor, arrow[0] * step, arrow[1] * step);
      }
      if (e.key === "Backspace" || e.key === "Delete") return handled(), state.pen?.points.length ? editor.undo() : deleteSelection(editor);
      if (e.key === "Escape") {
        handled();
        if (state.pen) return finishPen(editor, false);
        if (state.tool !== "move") return selectTool(editor, "move");
        const parentId = state.doc.nodes[state.selection[0] ?? ""]?.parentId;
        return editor.select(parentId && state.doc.nodes[parentId]?.type === "group" ? [parentId] : []);
      }
      if (e.key === "Enter") {
        handled();
        if (state.pen?.points.length) return finishPen(editor, true);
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
      if (typing(e)) return;
      const copy = copySelection(editor);
      if (!copy || !e.clipboardData) return;
      e.clipboardData.setData("text/plain", copy.words.trim() ? copy.words : copy.layers);
      e.clipboardData.setData(COPIED, copy.layers);
      e.preventDefault();
    }

    function onCut(e: ClipboardEvent) {
      onCopy(e);
      if (e.defaultPrevented) deleteSelection(editor);
    }

    function onPaste(e: ClipboardEvent) {
      if (typing(e)) return;
      const text = e.clipboardData?.getData("text/plain");
      if (!text?.trim()) return;
      e.preventDefault();
      if (!pasteText(editor, e.clipboardData!.getData(COPIED) || text)) pasteWords(editor, text);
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
