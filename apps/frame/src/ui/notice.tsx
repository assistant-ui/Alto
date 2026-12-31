import { useEditor, useEditorState } from "../state/editor";

/** How a notice over the canvas looks. */
const pill = "flex items-center gap-2 rounded-md border border-line bg-panel px-3 py-1.5 text-[12px] shadow-sm";

/** The editor's own notice, over the top of the canvas: a viewer's standing line, or why a change or a step wasn't made. */
export function Notice() {
  const editor = useEditor();
  const notice = useEditorState((s) => s.notice);
  const readOnly = useEditorState((s) => s.readOnly);
  return (
    <div data-canvas-ignore className="absolute left-1/2 top-3 flex max-w-[90%] -translate-x-1/2 flex-col items-center gap-1.5">
      {notice && (
        <div role="status" className={pill}>
          <span>{notice}</span>
          {!readOnly && (
            <button type="button" onClick={() => editor.set({ notice: null })} className="text-dim hover:text-fg" aria-label="Dismiss">
              ×
            </button>
          )}
        </div>
      )}
    </div>
  );
}
