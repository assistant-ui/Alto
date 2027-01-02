import "./styles.css";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { Add01Icon } from "@hugeicons/core-free-icons";
import { errorText as message } from "alto-ui/error-text";
import { IconButton, Notice, Toasts, Waiting, type Connection, type Toast } from "alto-ui/kit";
import { useCanWrite } from "alto-ui/live";
import type { Kept } from "alto-ui/shared-kept";
import type { Moved } from "alto-ui/move-in";
import { MoveQuestion } from "alto-ui/move-question";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Edit } from "../shared/edit";
import { examples, MAX_SHORTCUTS, type Library, type Shortcut } from "../shared/model";
import { LibraryNav, ShortcutHeader } from "./chrome";
import { ShortcutDialogs, useShortcutDialogs } from "./dialogs";
import { download, openLibrary, useDevice, useHosted, watchRemoved } from "./library";
import { Studio } from "./studio";
import { useLibraryDrafts } from "./use-draft";

function exportShortcut(s: Shortcut) {
  download(s.name, ".shortcut.json", JSON.stringify(s), "application/json");
}

type FileProps = {
  state: Library;
  worker?: LiveWorker;
  connection?: Connection;
  edit: (input: Edit, leaving?: boolean) => Promise<{ rev: number }>;
  problem: string;
  /** A device file no longer in this browser: what changes here isn't kept. */
  gone?: boolean;
  /** What this device kept for the file, on its way into it. */
  moved?: Moved;
  /** What a page before this one made and the file refused. */
  unsent?: Pick<ReturnType<typeof useHosted>["unsent"], "toasts" | "close">;
};

function App({ state, worker, connection, edit, problem, gone, moved, unsent }: FileProps) {
  const { shortcuts } = state;
  const editable = useCanWrite(worker);
  const [selected, select] = useState<string>();
  const saved = shortcuts.find((s) => s.id === selected) ?? shortcuts[0];
  const [toasts, setToasts] = useState<Toast[]>([]);
  const full = shortcuts.length >= MAX_SHORTCUTS;
  const report = (toast?: Toast) => setToasts(toast ? [toast] : []);
  const dialogs = useShortcutDialogs();
  const { pending, unsaved, clearUnsaved, drafts, draft, taken, oversize, current, send, discardDraft, type, saveTyped, update } = useLibraryDrafts({
    state,
    saved,
    editable,
    edit,
    report,
  });

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (gone || pending || unsaved || drafts.length) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    // Help holds nothing the person wrote.
    const naming = dialogs.dialog && dialogs.dialog !== "help";
    const off = alto.onRestart(() => (pending || unsaved || drafts.length || naming ? false : undefined));
    return () => {
      off();
      window.removeEventListener("beforeunload", warn);
    };
  }, [gone, pending, unsaved, drafts.length, dialogs.dialog]);

  async function append(shortcut: Shortcut) {
    const from = current?.id;
    // Shown at once: offline the file answers much later, and would take the page from what the person is doing by then.
    select(shortcut.id);
    if (!(await send({ kind: "add", shortcut }, shortcut))) select((now) => (now === shortcut.id ? from : now));
  }

  const sidebar = (
    <LibraryNav
      shortcuts={shortcuts}
      selected={current?.id}
      select={select}
      help={dialogs.openHelp}
      upload={editable && !full ? dialogs.openImport : undefined}
    />
  );
  const addShortcut = editable && <IconButton icon={Add01Icon} label="New shortcut" disabled={full} onClick={() => dialogs.openName()} />;
  const notice = (
    <>
      {problem && <Notice tone="warning" title={problem} />}
      {!worker && <Notice title="This device keeps a temporary copy.">Export your shortcuts or open this file while signed in to keep them.</Notice>}
      {full && editable && <Notice title="This file holds 50 shortcuts. Remove one to add another." />}
      {drafts
        .filter(({ base, values }) => !shortcuts.some((s) => s.id === base.id && !(s.ask && values.input !== undefined)))
        .map(({ base, values }) => (
          <Notice
            key={base.id}
            tone="warning"
            title={"Your unsaved edit to “" + base.name + "” is still here."}
            action={
              values.input === undefined
                ? { label: "Export my copy", run: () => exportShortcut({ ...base, ...values }) }
                : { label: "Download note", run: () => download(base.name, ".txt", values.input!, "text/plain") }
            }
            onClose={() => discardDraft(base.id)}
          >
            The shortcut changed or was deleted. Keep a copy before closing this message.
          </Notice>
        ))}
      {draft?.problem && (
        <Notice tone="problem" title="Your edit hasn’t been saved." action={{ label: "Use saved version", run: () => discardDraft(draft.base.id) }}>
          {draft.problem} You can still run or export your draft.
        </Notice>
      )}
      {unsaved && (
        <Notice
          tone="problem"
          title={"Couldn’t save “" + unsaved.shortcut.name + "”."}
          action={{ label: "Export my copy", run: () => exportShortcut(unsaved.shortcut) }}
          onClose={clearUnsaved}
        >
          {unsaved.reason}
        </Notice>
      )}
    </>
  );
  const saveStatus = unsaved || oversize || draft?.problem || gone ? "Not saved" : pending || draft ? "Saving…" : worker ? "Saved" : "On this device";
  const header = current && (
    <ShortcutHeader
      shortcut={current}
      editable={editable}
      full={full}
      oversize={oversize}
      saveStatus={saveStatus}
      onRename={() => dialogs.openName(current)}
      onDuplicate={() => void append({ ...current, id: crypto.randomUUID(), name: current.name.slice(0, 75) + " copy" })}
      onDownloadNote={() => download(current.name, ".txt", current.input, "text/plain")}
      onExport={() => exportShortcut(current)}
      onDelete={() => dialogs.openRemove(saved)}
    />
  );

  return (
    <>
      <a className="skip" href="#content">
        Skip to shortcut
      </a>
      {current ? (
        <Studio
          key={current.id}
          shortcut={current}
          typing={{ type, save: saveTyped, taken }}
          editable={editable}
          change={update}
          {...{ sidebar, addShortcut, header, notice, report }}
        />
      ) : (
        <main className="alone" id="content" tabIndex={-1}>
          {notice}
          <p>{editable ? "Save the steps you repeat on a note." : "View only. This file has no shortcuts yet."}</p>
          {editable && (
            <>
              <button className="solid-btn" onClick={() => dialogs.openName()}>
                New shortcut
              </button>
              <button className="tb" onClick={dialogs.openImport}>
                Import shortcut
              </button>
              <button
                className="tb"
                onClick={() => {
                  for (const shortcut of examples) void send({ kind: "add", shortcut });
                }}
              >
                Restore examples
              </button>
            </>
          )}
        </main>
      )}
      <ShortcutDialogs state={dialogs} editable={editable} send={send} append={append} report={report} />
      <Toasts connection={connection} canEdit={editable} toasts={[...(unsent?.toasts ?? []), ...toasts, ...(moved?.toast ? [moved.toast] : [])]} onClose={(id) => (unsent?.close(id), moved?.close(id), setToasts((all) => all.filter((t) => t.id !== id)))} />
      <MoveQuestion question={moved?.question} />
    </>
  );
}

function Hosted({ id, worker, moveIn }: { id: string; worker: LiveWorker; moveIn: boolean }) {
  const { state, ...file } = useHosted(id, worker, moveIn);
  return state ? <App worker={worker} state={state} {...file} /> : <Waiting worker={worker} connection={file.connection} what="shortcuts" />;
}
function Device({ id, local }: { id: string; local: Kept<Library> }) {
  const file = useDevice(id, local);
  return <App {...file} />;
}

const root = createRoot(document.getElementById("root")!);
watchRemoved();
function open() {
  root.render(
    <div className="alone" role="status">
      <span className="spin" />
      <span className="sr-only">Opening shortcuts</span>
    </div>,
  );
  void openLibrary().then(
    (file) => root.render(file.worker ? <Hosted {...file} /> : <Device {...file} />),
    (e) =>
      root.render(
        <div className="alone" role="alert">
          <p>Couldn’t open shortcuts. {message(e)}</p>
          <button className="outline-btn" onClick={open}>
            Try again
          </button>
        </div>,
      ),
  );
}
open();
