import { useEffect, useState, type ReactNode } from "react";
import { Canvas } from "./canvas/Canvas";
import { download } from "./canvas/export";
import { useKeyboard } from "./canvas/useKeyboard";
import { emptyDoc, parseDoc, serialize } from "./model";
import { deleteSelection } from "./state/actions";
import { Editor, EditorContext, useEditor, useEditorState } from "./state/editor";
import { IconButton } from "./ui/controls";
import type { Storage } from "./storage";
import { Icon } from "./ui/icons";
import { LayersPanel } from "./ui/LayersPanel";
import { PropertiesPanel } from "./ui/PropertiesPanel";
import { HistoryButtons, Toolbar, type Sheet } from "./ui/Toolbar";
import { useMediaQuery } from "./ui/useMediaQuery";

/** Quiet time after the last change before saving. */
export const SAVE_DEBOUNCE_MS = 500;

type Status = { kind: "loading" } | { kind: "ready"; editor: Editor } | { kind: "error"; raw: string };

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
      <h1 className="text-[12px] font-semibold">Frame</h1>
    </header>
  );
}

function useAutosave(editor: Editor, storage: Storage) {
  useEffect(() => {
    let saved = { doc: editor.getState().doc, viewport: editor.getState().viewport };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      clearTimeout(timer);
      timer = undefined;
      const { doc, viewport } = editor.getState();
      if (doc === saved.doc && viewport === saved.viewport) return;
      saved = { doc, viewport };
      storage.save(serialize({ ...doc, viewport })).catch((error: unknown) => console.error("[frame] save failed", error));
    };
    const unsubscribe = editor.subscribe(() => {
      const { doc, viewport } = editor.getState();
      if (doc === saved.doc && viewport === saved.viewport) return;
      clearTimeout(timer);
      timer = setTimeout(flush, SAVE_DEBOUNCE_MS);
    });
    const onHide = () => document.visibilityState === "hidden" && flush();
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      flush();
      unsubscribe();
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [editor, storage]);
}

function EditorShell({ storage, isPhone }: { storage: Storage; isPhone: boolean }) {
  const editor = useEditor();
  const [sheet, setSheet] = useState<Sheet>(null);
  const hasSelection = useEditorState((s) => s.selection.length > 0);
  useKeyboard(editor);
  useAutosave(editor, storage);
  return (
    <Layout
      isPhone={isPhone}
      toolbar={<Toolbar sheet={sheet} onSheet={setSheet} isPhone={isPhone} />}
      left={<LayersPanel />}
      right={<PropertiesPanel />}
      sheet={
        isPhone &&
        sheet && (
          <BottomSheet label={sheet === "layers" ? "Layers" : "Properties"} onClose={() => setSheet(null)}>
            {sheet === "layers" ? <LayersPanel /> : <PropertiesPanel />}
          </BottomSheet>
        )
      }
    >
      <Canvas />
      {isPhone && !sheet && (
        <div className="absolute bottom-3 left-3 flex gap-0.5 rounded-lg border border-line bg-panel p-0.5 shadow-sm">
          <HistoryButtons />
          {hasSelection && <IconButton icon="trash" label="Delete" onClick={() => deleteSelection(editor)} />}
        </div>
      )}
    </Layout>
  );
}

/**
 * Loads the document from `storage` and runs the editor. A document that can't
 * be read is never overwritten silently: starting fresh first copies it to `backup`.
 */
export function App({ storage, backup }: { storage: Storage; backup: (json: string) => Promise<void> }) {
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const isPhone = useMediaQuery("(max-width: 767px)");

  useEffect(() => {
    let cancelled = false;
    storage
      .load()
      .then((raw) => {
        if (cancelled) return;
        if (raw === undefined) return setStatus({ kind: "ready", editor: new Editor(emptyDoc()) });
        const result = parseDoc(raw);
        if (result.ok) setStatus({ kind: "ready", editor: new Editor(result.value) });
        else {
          console.error("[frame] saved document is unreadable:", result.error);
          setStatus({ kind: "error", raw });
        }
      })
      .catch((error: unknown) => {
        console.error("[frame] couldn't read the saved document:", error);
        if (!cancelled) setStatus({ kind: "error", raw: "" });
      });
    return () => {
      cancelled = true;
    };
  }, [storage]);

  if (status.kind === "ready") {
    return (
      <EditorContext.Provider value={status.editor}>
        <EditorShell storage={storage} isPhone={isPhone} />
      </EditorContext.Provider>
    );
  }

  const empty = <div className="h-full" />;
  if (status.kind === "loading") {
    return (
      <Layout isPhone={isPhone} toolbar={<StaticToolbar />} left={empty} right={empty}>
        <div className="h-full bg-canvas" role="status" aria-label="Opening the design" />
      </Layout>
    );
  }

  const startFresh = async () => {
    if (status.raw) await backup(status.raw);
    const doc = emptyDoc();
    await storage.save(serialize(doc));
    setStatus({ kind: "ready", editor: new Editor(doc) });
  };

  return (
    <Layout isPhone={isPhone} toolbar={<StaticToolbar />} left={empty} right={empty}>
      <div className="flex h-full items-center justify-center bg-canvas p-6">
        <div role="alert" className="w-full max-w-sm rounded-xl border border-line bg-panel p-5 shadow-sm">
          <h2 className="text-[13px] font-semibold">This document can't be opened</h2>
          {/* No raw: the read itself failed, so the saved copy may be fine and starting fresh would overwrite it. */}
          <p className="mt-1.5 text-[12px] text-dim">{status.raw ? "Its saved copy can't be read. Starting fresh keeps that copy aside." : "Its saved copy couldn't be loaded. Reload to try again."}</p>
          <div className="mt-4 flex gap-2">
            <button type="button" onClick={() => (status.raw ? void startFresh() : location.reload())} className="h-7 rounded-md bg-mark px-3 text-[12px] font-medium text-mark-foreground hover:brightness-110">
              {status.raw ? "Start fresh" : "Reload"}
            </button>
            {status.raw && (
              <button type="button" onClick={() => download(new Blob([status.raw], { type: "application/json" }), "frame-damaged.json")} className="h-7 rounded-md border border-line px-3 text-[12px] hover:bg-hover">
                Download it
              </button>
            )}
          </div>
        </div>
      </div>
    </Layout>
  );
}
