import { AppName } from "alto-ui/app-name";
import { useState, type ReactNode } from "react";
import { Canvas } from "./canvas/canvas";
import { useKeyboard } from "./canvas/use-keyboard";
import { deleteSelection } from "./state/actions";
import { type Editor, EditorContext, useEditor, useEditorState } from "./state/editor";
import { endTyping, IconButton } from "./ui/controls";
import { Icon } from "./ui/icons";
import { LayersPanel } from "./ui/layers-panel";
import { Notice } from "./ui/notice";
import { PropertiesPanel } from "./ui/properties-panel";
import { HistoryButtons, Toolbar, type Sheet } from "./ui/toolbar";
import { useMediaQuery } from "./ui/use-media-query";

/** Panels left and right of the canvas on desktop; one bottom sheet at a time on phones. */
function Layout({ toolbar, left, right, children, sheet, isPhone }: { toolbar: ReactNode; left: ReactNode; right: ReactNode; children: ReactNode; sheet?: ReactNode; isPhone: boolean }) {
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-panel text-[12px] text-fg">
      {toolbar}
      <div className="relative flex min-h-0 flex-1">
        {!isPhone && <aside aria-label="Layers" className="w-60 shrink-0 border-r border-line bg-panel">{left}</aside>}
        <main className="relative min-w-0 flex-1">{children}</main>
        {!isPhone && <aside aria-label="Properties" className="w-60 shrink-0 border-l border-line bg-panel">{right}</aside>}
        {sheet}
      </div>
    </div>
  );
}

function BottomSheet({ children, onClose, label }: { children: ReactNode; onClose: () => void; label: string }) {
  return (
    <div role="dialog" aria-label={label} className="absolute inset-x-0 bottom-0 z-20 flex h-[55%] flex-col rounded-t-xl border-t border-line bg-panel shadow-[0_-8px_24px_rgb(0_0_0/0.12)]">
      <button type="button" aria-label={`Close ${label.toLowerCase()}`} onClick={onClose} className="flex h-4 shrink-0 items-center justify-center">
        <span className="h-1 w-9 rounded-full bg-line" />
      </button>
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}

function StaticToolbar() {
  return (
    <header className="flex h-10 shrink-0 items-center gap-1.5 border-b border-line bg-panel px-2.5">
      <Icon name="logo" className="text-mark" />
      <h1 className="text-[12px] font-semibold"><AppName /></h1>
    </header>
  );
}

/** A panel that goes fires no blur, and its buttons don't take the focus (useKeyboard): what is typed there is taken first. Words on the canvas stay open. */
const leavePanel = () => {
  if (document.activeElement?.closest("aside, [role=dialog]")) endTyping();
};

/** Whether a field has the caret: what is typed there, a color's code, say, is no change yet, so Alto looks for itself (alto.onRestart). */
export const typing = () => document.activeElement instanceof HTMLElement && document.activeElement.matches("input, textarea, [contenteditable]");

function EditorShell({ isPhone, layer }: { isPhone: boolean; layer?: ReactNode }) {
  const editor = useEditor();
  const [sheet, setSheet] = useState<Sheet>(null);
  const canDelete = useEditorState((s) => !s.readOnly && s.selection.length > 0);
  const show = (next: Sheet) => (leavePanel(), setSheet(next));
  useKeyboard(editor);
  return (
    <Layout
      isPhone={isPhone}
      toolbar={<Toolbar sheet={sheet} onSheet={show} isPhone={isPhone} />}
      left={<LayersPanel />}
      right={<PropertiesPanel />}
      sheet={
        isPhone &&
        sheet && (
          <BottomSheet label={sheet === "layers" ? "Layers" : "Properties"} onClose={() => show(null)}>
            {sheet === "layers" ? <LayersPanel /> : <PropertiesPanel />}
          </BottomSheet>
        )
      }
    >
      <Canvas>
        {layer}
        <Notice />
      </Canvas>
      {isPhone && !sheet && (
        <div className="absolute bottom-3 left-3 flex gap-0.5 rounded-lg border border-line bg-panel p-0.5 shadow-sm">
          <HistoryButtons />
          {canDelete && <IconButton icon="trash" label="Delete" onClick={() => deleteSelection(editor)} />}
        </div>
      )}
    </Layout>
  );
}

/** The editor at work on a design. `layer` draws over the canvas. */
export function Workspace({ editor, layer }: { editor: Editor; layer?: ReactNode }) {
  // A phone turned on its side swaps the sheet for side panels.
  const isPhone = useMediaQuery("(max-width: 767px)", leavePanel);
  return (
    <EditorContext.Provider value={editor}>
      <EditorShell isPhone={isPhone} layer={layer} />
    </EditorContext.Provider>
  );
}

/** The page while a file opens: the frame of the editor, nothing to touch yet. `children` say how the opening goes. */
export function Opening({ children }: { children: ReactNode }) {
  const isPhone = useMediaQuery("(max-width: 767px)");
  const empty = <div className="h-full" />;
  return (
    <Layout isPhone={isPhone} toolbar={<StaticToolbar />} left={empty} right={empty}>
      <div className="on-canvas stays-light flex h-full items-center justify-center bg-canvas p-6">{children}</div>
    </Layout>
  );
}

/** A file that can't be opened: why, and what can be done about it (`children`, its buttons). */
export function Problem({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  const isPhone = useMediaQuery("(max-width: 767px)");
  const empty = <div className="h-full" />;
  return (
    <Layout isPhone={isPhone} toolbar={<StaticToolbar />} left={empty} right={empty}>
      <div className="flex h-full items-center justify-center bg-canvas p-6">
        <div role="alert" className="w-full max-w-sm rounded-xl border border-line bg-panel p-5 shadow-sm">
          <h2 className="text-[13px] font-semibold">{title}</h2>
          <p className="mt-1.5 text-[12px] text-dim">{text}</p>
          {children && <div className="mt-4 flex gap-2">{children}</div>}
        </div>
      </div>
    </Layout>
  );
}
