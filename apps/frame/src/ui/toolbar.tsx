import { AppName } from "alto-ui/app-name";
import { useEffect, useRef, useState } from "react";
import { selectTool, step } from "../canvas/tools";
import { ZOOM_STEP } from "../model";
import { zoomBy, zoomTo, zoomToFit } from "../state/actions";
import { useEditor, useEditorState, type Tool } from "../state/editor";
import { IconButton } from "./controls";
import { Icon, type IconName } from "./icons";

const TOOLS: { tool: Tool; icon: IconName; label: string }[] = [
  { tool: "move", icon: "move", label: "Move (V)" },
  { tool: "frame", icon: "frame", label: "Frame (F)" },
  { tool: "rect", icon: "rect", label: "Rectangle (R)" },
  { tool: "ellipse", icon: "ellipse", label: "Ellipse (O)" },
  { tool: "line", icon: "line", label: "Line (L)" },
  { tool: "pen", icon: "pen", label: "Pen (P)" },
  { tool: "text", icon: "text", label: "Text (T)" },
  { tool: "hand", icon: "hand", label: "Hand (H)" },
];

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.userAgent);
/** The modifier keys in shortcut hints: Mac glyphs on a Mac, names elsewhere. */
const MOD = IS_MAC ? "⌘" : "Ctrl+";
const SHIFT = IS_MAC ? "⇧" : "Shift+";

export type Sheet = "layers" | "properties" | null;

function ZoomMenu() {
  const editor = useEditor();
  const zoom = useEditorState((s) => s.viewport.zoom);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);
  const items: [string, string, () => void][] = [
    ["Zoom in", IS_MAC ? "⌘+" : "Ctrl+=", () => zoomBy(editor, ZOOM_STEP)],
    ["Zoom out", IS_MAC ? "⌘−" : "Ctrl+-", () => zoomBy(editor, 1 / ZOOM_STEP)],
    ["Zoom to fit", `${SHIFT}1`, () => zoomToFit(editor, false)],
    ["Zoom to selection", `${SHIFT}2`, () => zoomToFit(editor, true)],
    ["Zoom to 100%", `${MOD}0`, () => zoomTo(editor, 1)],
  ];
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={`Zoom ${Math.round(zoom * 100)}%`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex h-7 min-w-11 items-center justify-center gap-0.5 rounded-md px-1 text-[11px] tabular-nums hover:bg-hover"
      >
        {Math.round(zoom * 100)}%
        <Icon name="chevron" className="size-3 rotate-90 text-dim" />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Zoom"
          className="absolute top-8 right-0 z-30 w-48 rounded-lg border border-line bg-panel p-1 shadow-lg"
          onKeyDown={(e) => {
            if (e.key === "Escape") setOpen(false);
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            const buttons = [...e.currentTarget.querySelectorAll("button")];
            const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
            buttons[(i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
          }}
        >
          {items.map(([label, keys, run], i) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              autoFocus={i === 0}
              onClick={() => {
                run();
                setOpen(false);
              }}
              className="flex h-7 w-full items-center justify-between rounded-md px-2 text-left text-[12px] hover:bg-hover"
            >
              {label}
              <span className="text-[11px] text-dim">{keys}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Undo and redo: in the toolbar on desktop, floating over the canvas on phones. */
export function HistoryButtons() {
  const editor = useEditor();
  const canUndo = useEditorState((s) => s.history.undo.length > 0);
  const canRedo = useEditorState((s) => s.history.redo.length > 0);
  return (
    <>
      <IconButton icon="undo" label={`Undo (${MOD}Z)`} disabled={!canUndo} onClick={() => step(editor, "undo")} />
      <IconButton icon="redo" label={`Redo (${IS_MAC ? "⇧⌘Z" : "Ctrl+Shift+Z"})`} disabled={!canRedo} onClick={() => step(editor, "redo")} />
    </>
  );
}

/** `saveError`: the last change isn't saved on this device; the next one tries again. */
export function Toolbar({ sheet, onSheet, isPhone, saveError }: { sheet: Sheet; onSheet: (sheet: Sheet) => void; isPhone: boolean; saveError: boolean }) {
  const editor = useEditor();
  const tool = useEditorState((s) => s.tool);
  return (
    <header className="relative z-20 flex h-10 shrink-0 items-center gap-1 border-b border-line bg-panel px-1.5">
      <h1 className="flex items-center gap-1.5 pr-2 pl-1 text-[12px] font-semibold max-sm:sr-only">
        <Icon name="logo" className="text-mark" />
        <AppName />
      </h1>
      <nav aria-label="Tools" className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto [scrollbar-width:none]">
        {TOOLS.map((t) => (
          <IconButton key={t.tool} icon={t.icon} label={t.label} pressed={tool === t.tool} onClick={() => selectTool(editor, t.tool)} />
        ))}
      </nav>
      {saveError && (
        <span role="alert" className="shrink-0 px-1 text-[11px] text-destructive">
          Couldn't save
        </span>
      )}
      {!isPhone && <HistoryButtons />}
      <ZoomMenu />
      {isPhone && (
        <>
          <IconButton icon="layers" label="Layers" pressed={sheet === "layers"} onClick={() => onSheet(sheet === "layers" ? null : "layers")} />
          <IconButton icon="sliders" label="Properties" pressed={sheet === "properties"} onClick={() => onSheet(sheet === "properties" ? null : "properties")} />
        </>
      )}
    </header>
  );
}
