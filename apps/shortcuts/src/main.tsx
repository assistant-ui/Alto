import "./styles.css";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { errorText as message } from "alto-ui/error-text";
import {
  Add01Icon,
  CheckListIcon,
  Copy01Icon,
  Delete02Icon,
  Edit02Icon,
  FileDownloadIcon,
  FileUploadIcon,
  FlashIcon,
  HelpCircleIcon,
  Link01Icon,
  MoreHorizontalIcon,
  ShoppingBasket01Icon,
} from "@hugeicons/core-free-icons";
import {
  Confirm,
  Dialog,
  Icon,
  IconButton,
  Item,
  keys,
  Line,
  Menu,
  Notice,
  Sidebar,
  SidebarItem,
  SidebarSection,
  Toasts,
  Waiting,
  type Connection,
  type Toast,
} from "alto-ui/kit";
import { usePanels } from "alto-ui/kit/panels";
import { useCanWrite } from "alto-ui/live";
import type { Moved } from "alto-ui/move-in";
import { MoveQuestion } from "alto-ui/move-question";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { change, edited, type Edit } from "../shared/edit";
import { download, openLibrary, useDevice, useHosted, watchRemoved } from "./library";
import { examples, MAX_BYTES, MAX_INPUT, MAX_SHORTCUTS, newShortcut, readShortcuts, type Library, type Shortcut } from "../shared/model";
import { Studio } from "./studio";

const icons = { basket: ShoppingBasket01Icon, tasks: CheckListIcon, links: Link01Icon, bolt: FlashIcon };

function exportShortcut(s: Shortcut) {
  download(s.name + ".shortcut.json", JSON.stringify(s), "application/json");
}

function LibraryNav({
  shortcuts,
  selected,
  select,
  help,
  upload,
}: {
  shortcuts: Shortcut[];
  selected?: string;
  select: (id: string) => void;
  help: () => void;
  upload?: () => void;
}) {
  const { closeSheet } = usePanels();
  return (
    <Sidebar
      label="My shortcuts"
      last={
        <>
          {upload && (
            <SidebarItem icon={FileUploadIcon} onClick={upload}>
              Import shortcut
            </SidebarItem>
          )}
          <SidebarItem icon={HelpCircleIcon} onClick={help}>
            How it works
          </SidebarItem>
        </>
      }
    >
      <SidebarSection label="My shortcuts">
        {shortcuts.map((s) => (
          <SidebarItem
            key={s.id}
            selected={s.id === selected}
            onClick={() => {
              select(s.id);
              closeSheet();
            }}
          >
            {s.name}
          </SidebarItem>
        ))}
      </SidebarSection>
    </Sidebar>
  );
}

type FileProps = {
  state: Library;
  worker?: LiveWorker;
  connection?: Connection;
  edit: (input: Edit, leaving?: boolean) => Promise<{ rev: number }>;
  problem: string;
  /** What this device kept for the file, on its way into it. */
  moved?: Moved;
};

type Values = Partial<Omit<Shortcut, "id">>;
/** Each unsaved field keeps the value it had when typing in it began. */
type Draft = { base: Shortcut; values: Values; problem?: string };

function originalValues(base: Shortcut, values: Values) {
  return Object.fromEntries(Object.keys(values).map((key) => [key, base[key as keyof Values]]));
}

function App({ state, worker, connection, edit, problem, moved }: FileProps) {
  const { shortcuts } = state;
  const editable = useCanWrite(worker);
  const [selected, select] = useState<string>();
  const saved = shortcuts.find((s) => s.id === selected) ?? shortcuts[0];
  const [dialog, setDialog] = useState<"help" | "new" | "rename">();
  const [target, setTarget] = useState<Shortcut>();
  const [removing, setRemoving] = useState<Shortcut>();
  const [name, setName] = useState("");
  const [pending, setPending] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [unsaved, setUnsaved] = useState<{ shortcut: Shortcut; reason: string }>();
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const draft = drafts.find(({ base }) => base.id === saved?.id);
  // Someone turned on Ask each run while the note was typed: it is kept apart from the shortcut (below).
  const { input: note, ...rest } = draft?.values ?? {};
  const typed: Values = note === undefined || saved?.ask ? rest : { ...rest, input: note };
  const oversize = (typed.input?.length ?? 0) > MAX_INPUT;
  const base = draft ? { ...saved, ...originalValues(draft.base, draft.values) } : saved;
  const current = saved && draft ? { ...saved, ...typed } : saved;
  const picker = useRef<HTMLInputElement>(null);
  const full = shortcuts.length >= MAX_SHORTCUTS;
  const report = (toast?: Toast) => setToasts(toast ? [toast] : []);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (pending || unsaved || drafts.length) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    const off = alto.onRestart(() => (pending || unsaved || drafts.length || dialog ? false : undefined));
    return () => {
      off();
      window.removeEventListener("beforeunload", warn);
    };
  }, [pending, unsaved, drafts.length, dialog]);

  async function send(input: Edit, recover?: Shortcut | ((reason: string) => void), leaving = false) {
    setPending((n) => n + 1);
    try {
      edited(state, input);
      await edit(input, leaving);
      return true;
    } catch (e) {
      if (typeof recover === "function") recover(message(e));
      else if (recover) setUnsaved({ shortcut: recover, reason: message(e) });
      else report({ id: Date.now(), text: message(e), problem: true });
      return false;
    } finally {
      setPending((n) => n - 1);
    }
  }

  /** The drafts with `draft` in place of its shortcut's last one, or without it once it holds nothing. */
  const put = (all: Draft[], draft: Draft) => [...all.filter((d) => d.base.id !== draft.base.id), ...(Object.keys(draft.values).length ? [draft] : [])];
  function discardDraft(id: string) {
    setDrafts((all) => all.filter(({ base }) => base.id !== id));
  }
  /** Takes what is being sent out of the draft. */
  function take(sent: Values) {
    if (draft) setDrafts((all) => put(all, { ...draft, values: Object.fromEntries(Object.entries(draft.values).filter(([key]) => !(key in sent))) }));
  }

  function type(values: Values) {
    if (!editable || !saved) return;
    setDrafts((all) => put(all, { base, values: { ...draft?.values, ...values } }));
  }

  async function saveTyped(leaving = false) {
    if (!draft || !editable || draft.problem) return false;
    const { input, ...others } = typed;
    const values: Values = input === undefined || oversize ? others : typed;
    if (!Object.keys(values).length) return false;
    // Once queued, App owns the pending edit and restores refusals. Let the kit schedule the next
    // draft immediately, even when only whitespace differs while this save is in flight.
    take(values);
    void send(change(base, values), (problem) => {
      setDrafts((all) => {
        const newer = all.find((d) => d.base.id === base.id);
        // On a slow connection two saves can be refused in turn. The later one has the newer words.
        const kept = newer && !newer.problem ? { ...values, ...newer.values } : { ...newer?.values, ...values };
        return put(all, { base: { ...(newer?.base ?? base), ...originalValues(base, values) }, values: kept, problem });
      });
    }, leaving);
    return true;
  }

  function update(values: Values) {
    if (!editable || !saved) return;
    take(values);
    void send(change(base, values), { ...saved, ...typed, ...values });
  }

  async function append(shortcut: Shortcut) {
    if (await send({ kind: "add", shortcut }, shortcut)) select(shortcut.id);
  }
  function openName(s?: Shortcut) {
    setTarget(s);
    setName(s?.name ?? "");
    setDialog(s ? "rename" : "new");
  }
  async function importShortcut(file: File) {
    try {
      if (file.size > MAX_BYTES) throw new Error("Choose a shortcut under 100 KB.");
      const [imported] = readShortcuts([JSON.parse(await file.text())]);
      await append({ ...imported!, id: crypto.randomUUID() });
    } catch (e) {
      report({ id: Date.now(), text: e instanceof SyntaxError ? "Choose a .shortcut.json file exported by Shortcuts." : message(e), problem: true });
    }
  }

  const sidebar = (
    <LibraryNav
      shortcuts={shortcuts}
      selected={current?.id}
      select={select}
      help={() => setDialog("help")}
      upload={editable && !full ? () => picker.current?.click() : undefined}
    />
  );
  const addShortcut = editable && <IconButton icon={Add01Icon} label="New shortcut" disabled={full} onClick={() => openName()} />;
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
                : { label: "Download note", run: () => download(base.name + ".txt", values.input!, "text/plain") }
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
          onClose={() => setUnsaved(undefined)}
        >
          {unsaved.reason}
        </Notice>
      )}
    </>
  );
  const header = current && (
    <>
      <Icon name={icons[current.icon]} />
      <span>{current.name}</span>
      <Menu align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="Shortcut options" />}>
        {editable && (
          <Item icon={Edit02Icon} onSelect={() => openName(current)}>
            Rename
          </Item>
        )}
        {editable && (
          <Item
            icon={Copy01Icon}
            disabled={full || !!oversize}
            onSelect={() => void append({ ...current, id: crypto.randomUUID(), name: current.name.slice(0, 75) + " copy" })}
          >
            Duplicate
          </Item>
        )}
        {oversize ? (
          <Item icon={FileDownloadIcon} onSelect={() => download(current.name + ".txt", current.input, "text/plain")}>
            Download note
          </Item>
        ) : (
          <Item icon={FileDownloadIcon} onSelect={() => exportShortcut(current)}>
            Export shortcut
          </Item>
        )}
        {editable && (
          <>
            <Line />
            <Item icon={Delete02Icon} danger onSelect={() => setRemoving(saved)}>
              Delete shortcut
            </Item>
          </>
        )}
      </Menu>
      <div className="save" role="status">
        {!editable ? (
          <span className="view-only">View only</span>
        ) : (
          <span>{unsaved || oversize || draft?.problem ? "Not saved" : pending || draft ? "Saving…" : worker ? "Saved" : "On this device"}</span>
        )}
      </div>
    </>
  );

  return (
    <>
      <a className="skip" href="#content">
        Skip to shortcut
      </a>
      <input
        hidden
        type="file"
        accept=".json"
        aria-label="Import shortcut file"
        ref={picker}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void importShortcut(file);
        }}
      />
      {current ? (
        <Studio
          key={current.id}
          shortcut={current}
          typing={{ type, save: saveTyped }}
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
              <button className="solid-btn" onClick={() => openName()}>
                New shortcut
              </button>
              <button className="tb" onClick={() => picker.current?.click()}>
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
      <Dialog
        open={dialog === "new" || dialog === "rename"}
        onOpenChange={(open) => !open && setDialog(undefined)}
        title={target ? "Rename shortcut" : "New shortcut"}
        foot={
          <>
            <button type="button" className="muted-btn" onClick={() => setDialog(undefined)}>
              Cancel
            </button>
            <button type="submit" className="solid-btn" form="name" disabled={!editable || !name.trim()}>
              {target ? "Rename" : "Create"}
            </button>
          </>
        }
      >
        <form
          id="name"
          onSubmit={(e) => {
            e.preventDefault();
            if (!editable || !name.trim()) return;
            if (target) void send(change(target, { name: name.trim() }), { ...target, name: name.trim() });
            else void append(newShortcut(name.trim()));
            setDialog(undefined);
          }}
        >
          <div className="field">
            <input
              aria-label="Shortcut name"
              placeholder="Shortcut name"
              value={name}
              maxLength={80}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
        </form>
      </Dialog>
      <Confirm
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(undefined)}
        title={"Delete “" + removing?.name + "”?"}
        action="Delete"
        onAction={() => removing && send({ kind: "remove", before: removing })}
      >
        This removes the shortcut and its saved note for everyone on the file.
      </Confirm>
      <Dialog open={dialog === "help"} onOpenChange={(open) => !open && setDialog(undefined)} title="How Shortcuts works">
        <ol className="instructions">
          <li>Type, paste or import a note. Anyone on this file can read it. Turn on Ask each run to use a note without saving it.</li>
          <li>
            Add actions in order. Each one uses the previous result. Only Ask AI sends items to an AI model: the one set up in Alto Settings, at your cost.
          </li>
          <li>Press Run or {keys("mod+enter")}, review the list, then copy or download it. Running never changes another file.</li>
        </ol>
      </Dialog>
      <Toasts connection={connection} canEdit={editable} toasts={moved?.toast ? [...toasts, moved.toast] : toasts} onClose={(id) => (moved?.close(id), setToasts((all) => all.filter((t) => t.id !== id)))} />
      <MoveQuestion question={moved?.question} />
    </>
  );
}

function Hosted({ id, worker, moveIn }: { id: string; worker: LiveWorker; moveIn: boolean }) {
  const { state, ...file } = useHosted(id, worker, moveIn);
  return state ? <App worker={worker} state={state} {...file} /> : <Waiting worker={worker} connection={file.connection} what="shortcuts" />;
}
function Device({ id, local }: { id: string; local: Library }) {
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
