// IDE's page: a project's files in a sidebar, the open ones as tabs, and the one in front in an editor, live for
// everyone on the project. The state and the commands are the file's Statewire host's (backend/src/host.ts), over
// cloudTransport; an agent's change shows the moment it is made. What is typed is written 600ms after the last key, and
// kept here until the project has it. A file that changed meanwhile keeps both changes, merged line by line; where both
// changed the same lines, what is typed stays here and the person picks (useEdits). Which files are open is this page's alone. Drawn with the kit (alto-ui/kit,
// .claude/skills/alto-app/design.md).
import "./styles.css";
import { Add01Icon, Delete02Icon, Edit02Icon, MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { onPageAway } from "alto-ui/on-page-away";
import { AppName } from "alto-ui/app-name";
import { markOf } from "alto-ui/as-seen";
import { copyText } from "alto-ui/clipboard";
import { errorText, refusedAs } from "alto-ui/error-text";
import { Confirm, Dialog, Field, IconButton, Item, Menu, Notice, Sidebar, SidebarItem, SidebarSection, TabStrip, TextField, Toasts, Waiting, type Toast } from "alto-ui/kit";
import { Code } from "alto-ui/kit/code";
import { Panels, usePanels } from "alto-ui/kit/panels";
import { useCanWrite } from "alto-ui/live";
import { mergeLines } from "alto-ui/merge-lines";
import { Unsaved } from "alto-ui/unsaved";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { StatewireSendError, useStatewire, type Statewire } from "statewire";
import type { Commands, Stale, State } from "../backend/src/host";
import { Editor, MAX_COLORED } from "./editor";


type File = State["files"][number];
type Folder = { name: string; folders: Folder[]; files: File[] };

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** The files as folders, A to Z: a folder is the part of a path before a slash. */
function tree(files: File[]): Folder {
  const root: Folder = { name: "", folders: [], files: [] };
  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    let at = root;
    for (const name of file.path.split("/").slice(0, -1)) {
      let next = at.folders.find((f) => f.name === name);
      if (!next) at.folders.push((next = { name, folders: [], files: [] }));
      at = next;
    }
    at.files.push(file);
  }
  return root;
}

/**
 * A command as the page shows it before the project answers. Not a write: a file here is always the project's own text at
 * its version, which a merge starts from and "Their version" shows. What is typed shows from useEdits until it is written.
 */
function optimistic(draft: State, command: Statewire.Command<Commands>) {
  const file = draft.files.find((f) => f.id === command.params[0]);
  if (command.method === "create") {
    if (!file) draft.files.push({ id: command.params[0], path: command.params[1].trim(), text: command.params[2] ?? "", version: "" });
  } else if (command.method === "rename") {
    if (file) file.path = command.params[1].trim();
  } else if (command.method === "remove") draft.files = draft.files.filter((f) => f !== file);
}

/** A command's refusal: its code, and what came with it. */
const refusal = (e: unknown) => (e instanceof StatewireSendError ? (e.failure as { code?: string; payload?: unknown }) : {});

/** What is typed in a file: over `base`, its text at `version`. `clash`: someone else changed the same lines since. `refused`: why the project didn't take it, in its words, until it does. */
type Edit = { text: string; base: string; version: string; clash?: boolean; refused?: string };
interface Writes {
  write: (id: string, text: string, version: string) => Promise<{ version: string }>;
  /** Writes go unanswered again, while they keep being tried; or none does any longer. Said once each. */
  late: (yes: boolean) => void;
  /** Someone else removed a file with text typed in it that the project never had. */
  removed: (path: string, text: string) => void;
  /** A new file is gone that the project never made, whatever became of it, and it had text: this is all there is of it. */
  unmade: (id: string, path: string, text: string) => void;
}

/** The toast that says saves are still being tried. The others count up from 1. */
const LATE = 0;

/**
 * What is typed in each file and isn't in the project yet: written 600ms after the last key. Text the project refused
 * stays, so nothing typed is lost, and goes again with the next key or ⌘S. A write whose answer was lost goes again by
 * itself. When the file has changed since the typing began, the two changes are merged and written; where they clash, it
 * waits for the person (keepMine, takeTheirs).
 */
function useEdits(project: Writes) {
  // What the page draws from. `edits` stays the same object, so what it answers isn't asked for again by itself.
  const [shown, show] = useState<Record<string, Edit>>({});
  const latest = useRef(project);
  latest.current = project;
  const [edits] = useState(() => {
    let typed: Record<string, Edit> = {};
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    /** Each file's writes, one after another: the next is over the text the last one left. */
    const sending = new Map<string, Promise<boolean>>();
    /** The files with a write on its way, and the text it brings. */
    const writing = new Map<string, string>();
    /** The texts of each file's writes whose answers were lost: the project may have one of them. */
    const unsure = new Map<string, Set<string>>();
    /** The files whose writes went unanswered more than once in a row. */
    const late = new Set<string>();
    const paths = new Map<string, string>();
    /** The new files the project hasn't made yet (optimistic, with no version), and what is in each. */
    const coming = new Map<string, { path: string; text: string }>();
    /** The files this person removes, whose typing goes with them. */
    const removing = new Set<string>();
    const set = (next: Record<string, Edit>) => {
      typed = next;
      show(next);
    };
    const put = (id: string, edit: Edit) => set({ ...typed, [id]: edit });
    const drop = (id: string) => {
      clearTimeout(timers.get(id));
      timers.delete(id);
      unsure.delete(id);
      set(Object.fromEntries(Object.entries(typed).filter(([other]) => other !== id)));
    };
    async function write(id: string): Promise<boolean> {
      let lost = 0;
      const answered = () => {
        lost = 0;
        if (late.delete(id) && !late.size) latest.current.late(false);
      };
      for (;;) {
        const edit = typed[id];
        if (!edit) {
          answered();
          return true;
        }
        let version: string;
        writing.set(id, edit.text);
        try {
          ({ version } = await latest.current.write(id, edit.text, edit.version));
        } catch (e) {
          writing.delete(id);
          if (!(e instanceof StatewireSendError && e.failure.fate === "rejected")) {
            // The page is going.
            if (e instanceof StatewireSendError && "cause" in e.failure && e.failure.cause === "unmount") return false;
            if (typed[id]) unsure.set(id, new Set(unsure.get(id)).add(edit.text));
            if (++lost === 2 && late.add(id).size === 1) latest.current.late(true);
            await new Promise((done) => setTimeout(done, Math.min(1000 * 2 ** (lost - 1), 15_000)));
            continue;
          }
          answered();
          const { code, payload } = refusal(e);
          // A file that is gone is keep's to tell.
          if (code !== "stale") {
            if (code !== "not-found" && typed[id]) put(id, { ...typed[id], refused: errorText(e) });
            return false;
          }
          const theirs = payload as Stale;
          const now = typed[id];
          if (!now) return true;
          // Their text may be this page's own, by the write whose answer was lost.
          const own = unsure.get(id)?.has(theirs.text);
          unsure.delete(id);
          const both = own ? { text: now.text, clash: false } : mergeLines(now.base, now.text, theirs.text);
          if (both.clash) {
            put(id, { ...now, clash: true });
            return false;
          }
          put(id, { text: both.text, base: theirs.text, version: theirs.version });
          continue;
        }
        writing.delete(id);
        unsure.delete(id);
        answered();
        const now = typed[id];
        // Unless more was typed meanwhile: that goes when its own time comes.
        if (now?.text === edit.text) drop(id);
        else if (now) put(id, { text: now.text, base: edit.text, version });
        return true;
      }
    }
    function send(id: string): Promise<boolean> {
      clearTimeout(timers.get(id));
      timers.delete(id);
      const sent = (sending.get(id) ?? Promise.resolve(true)).then(() => write(id));
      sending.set(id, sent);
      return sent;
    }
    return {
      type(file: File, text: string) {
        const { id } = file;
        put(id, { ...(typed[id] ?? { base: file.text, version: file.version }), text });
        clearTimeout(timers.get(id));
        timers.set(id, setTimeout(() => void send(id), 600));
      },
      /** Writes everything typed now. Whether the project took it all. */
      flush: async () => (await Promise.all(Object.keys(typed).map(send))).every(Boolean),
      waiting: () => Object.keys(typed).length > 0,
      /** Whether a new file with something in it isn't in the project yet. */
      coming: () => [...coming.values()].some(({ text }) => text.trim()),
      /** Ends a clash with what is typed here on the lines both changed. The rest of their change is kept. */
      keepMine(file: File) {
        const edit = typed[file.id];
        if (!edit) return;
        put(file.id, { text: mergeLines(edit.base, edit.text, file.text).text, base: file.text, version: file.version });
        void send(file.id);
      },
      /** Ends a clash with the file as the project has it. */
      takeTheirs: (file: File) => drop(file.id),
      /** What is in the new file `id`, which wasn't made: whoever takes it here has it from now on, and `unmade` isn't told. */
      take(id: string): string | undefined {
        const text = typed[id]?.text ?? coming.get(id)?.text;
        drop(id);
        coming.delete(id);
        return text;
      },
      /** Removes a file by `remove`, and what is typed in it. `text`: what the project has; with a write of this page's on its way, it will have that. */
      async remove(id: string, text: string, remove: (text: string) => Promise<unknown>) {
        removing.add(id);
        try {
          await remove(writing.get(id) ?? text);
        } finally {
          removing.delete(id);
        }
      },
      /**
       * When the project turns out to have a write whose answer was lost, the typing is over that text now. That a file
       * reads like the typing says nothing else: an undo does too, while the write before it is on its way. What is
       * typed in a file that is gone goes with it, but is handed over first when someone else removed it.
       */
      keep(files: File[]) {
        for (const file of files) {
          paths.set(file.id, file.path);
          if (file.version) coming.delete(file.id);
          else coming.set(file.id, { path: file.path, text: file.text });
        }
        for (const [id, { path }] of [...coming]) {
          if (files.some((f) => f.id === id)) continue;
          const text = this.take(id);
          if (text?.trim() && !removing.has(id)) latest.current.unmade(id, path, text);
        }
        for (const [id, edit] of Object.entries(typed)) {
          const file = files.find((f) => f.id === id);
          if (file && !writing.has(id) && unsure.get(id)?.has(file.text)) {
            unsure.delete(id);
            if (file.text === edit.text) drop(id);
            else put(id, { text: edit.text, base: file.text, version: file.version });
          }
          if (file) continue;
          drop(id);
          if (!removing.has(id)) latest.current.removed(paths.get(id)!, edit.text);
        }
      },
    };
  });
  return { edits, typed: shown };
}

function Project({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, getState, commands, connection } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  const canEdit = useCanWrite(worker);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(LATE);
  /**
   * Every toast is added by this, beside the others: one may hold the only copy of what someone typed (Bring back).
   * Said again, the same words show once.
   */
  const tell = (text: string, more?: Partial<Toast>) => {
    const toast: Toast = { id: ++toastId.current, text, problem: true, ...more };
    setToasts((all) => [...all.filter((t) => t.action || t.text !== text), toast]);
    return toast.id;
  };
  const say = (e: unknown) => void tell(errorText(e));
  const untell = (id: number) => setToasts((all) => all.filter((t) => t.id !== id));
  /**
   * Words that no file has: typed in one that somebody removed, or that wasn't made. By its id, till they are sent in
   * another, or the person closes the notice (`toast`) that offers them. The naming window takes them from here, and
   * Alto restarting the page waits while there are any.
   */
  const [loose] = useState(() => new Map<string, { text: string; toast?: number }>());
  /** Offers those of `id` in a notice. Its button takes them on: `run`. */
  function offer(id: string, text: string, why: string, label: string, run: () => void, stays?: boolean) {
    const had = loose.get(id)?.toast;
    if (had !== undefined) untell(had);
    const go = () => {
      if (!stays) loose.set(id, { text });
      run();
    };
    loose.set(id, { text, toast: tell(why, { detail: "What you typed is still here.", action: { label, run: go, stays } }) });
  }
  /** Those of `id`, for who sends or offers them next; of a new file that has just gone, what is in it. */
  function takeLoose(id: string): string | undefined {
    const had = loose.get(id);
    if (!had) return edits.take(id);
    loose.delete(id);
    if (had.toast !== undefined) untell(had.toast);
    return had.text;
  }
  /** The person closes a notice, and with it what it offers. */
  function dismiss(toast: number) {
    for (const [id, words] of loose) if (words.toast === toast) loose.delete(id);
    untell(toast);
  }
  const files = state?.files;
  const { edits, typed } = useEdits({
    write: (id, text, version) => commands.write(id, text, version),
    late: (yes) => (yes ? tell("It isn't clear yet whether your last changes are saved. Still trying.", { id: LATE }) : untell(LATE)),
    unmade: (id, path, text) => offer(id, text, `The new ${nameOf(path)} isn't in the project.`, "Name it", () => setNaming({ open: true, path, loose: id })),
    removed: (path, text) => {
      const id = crypto.randomUUID();
      offer(id, text, `${nameOf(path)} was removed while you typed in it.`, "Bring back", () => void bringBack(path, id));
    },
  });
  useEffect(() => {
    if (files) edits.keep(files);
  }, [edits, files]);
  // ⌘S is Alto's, which saves a draft to a folder and says Saved. With text here still to write it waits for that, and
  // goes on to Alto only once the project has it. Alto restarting the page waits for it too.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key?.toLowerCase() !== "s" || !edits.waiting()) return;
      e.preventDefault();
      const { key, metaKey, ctrlKey } = e;
      void edits.flush().then((ok) => ok && document.dispatchEvent(new KeyboardEvent("keydown", { key, metaKey, ctrlKey, bubbles: true, cancelable: true })));
    };
    document.addEventListener("keydown", onKey);
    const offAway = onPageAway(() => void edits.flush());
    const stop = alto.onRestart(async () => (await edits.flush()) && !edits.waiting() && !edits.coming() && !loose.size);
    return () => {
      document.removeEventListener("keydown", onKey);
      offAway();
      stop();
    };
  }, [edits]);

  /** The open files, as the person left them: until they open or close one, the first file alone. */
  const [tabs, setTabs] = useState<string[]>();
  const [front, setFront] = useState<string>();
  const root = useMemo(() => tree(files ?? []), [files]);
  /** The dialog that names a file, or a new one. `refused`: why the project didn't take `path`. `loose`: which words go into the new one. */
  const [naming, setNaming] = useState<{ open: boolean; file?: File; path: string; refused?: string; loose?: string }>({ open: false, path: "" });
  const [removing, setRemoving] = useState<{ open: boolean; file?: File }>({ open: false });
  /** The file whose other version is shown, where someone else changed the lines typed here. */
  const [comparing, setComparing] = useState<{ open: boolean; id?: string }>({ open: false });
  /** The files this page is renaming: the path the project had last confirmed (`from`), the names asked for since, and how many are on their way. */
  const [renaming] = useState(() => new Map<string, { from: string; asked: string[]; going: number }>());
  /** Whether the person did anything here since they last named a file: a refusal then doesn't take their place. */
  const wentOn = useRef(false);
  useEffect(() => {
    const on = () => void (wentOn.current = true);
    const acts = ["keydown", "pointerdown", "input"];
    for (const act of acts) document.addEventListener(act, on, true);
    return () => acts.forEach((act) => document.removeEventListener(act, on, true));
  }, []);

  if (!files) return <Waiting connection={connection} worker={worker} what="project" />;

  let first = root;
  while (!first.files.length && first.folders.length) first = first.folders[0]!;
  const ids = tabs ?? first.files.slice(0, 1).map((f) => f.id);
  const open = ids.flatMap((id) => files.find((f) => f.id === id) ?? []);
  const current = open.find((f) => f.id === front) ?? open[0];

  function show(id: string) {
    if (!ids.includes(id)) setTabs([...ids, id]);
    setFront(id);
  }
  function close(id: string) {
    const at = open.findIndex((f) => f.id === id);
    setTabs(ids.filter((other) => other !== id));
    if (current?.id === id) setFront((open[at + 1] ?? open[at - 1])?.id);
  }
  // The one in front first; one whose tab was closed is told of too, as its text isn't in the project.
  const textOf = (file: File) => typed[file.id]?.text ?? file.text;
  const clash = [current, ...files].find((f) => f && typed[f.id]?.clash);
  const refused = [current, ...files].find((f) => f && typed[f.id]?.refused);
  const compared = files.find((f) => f.id === comparing.id);
  const newFile = () => setNaming({ open: true, path: "" });

  /** A file as it is now, with what was done to it here a moment ago. */
  const fileNow = (file: File) => getState()?.files.find((f) => f.id === file.id) ?? file;
  const remove = (file: File) => edits.remove(file.id, fileNow(file).text, (text) => commands.remove(file.id, markOf(text))).catch(say);

  /** The dialog is closed with nothing done. What was typed in the new file it was to name goes back to a notice. */
  function leaveNaming() {
    setNaming((now) => ({ ...now, open: false }));
    const { loose: id } = naming;
    const text = id && loose.get(id)?.text;
    if (naming.open && id && text) offer(id, text, "The new file isn't made yet.", "Name it", () => setNaming({ ...naming, open: true }));
  }

  /**
   * Gives `file` the name `path`, over the one the page showed. That one may be this page's own, still on its way, and be
   * refused: this one then goes again, over what the project had. Somebody else's name since is never written over, as
   * the project has another path by then than either.
   */
  async function rename(file: File, path: string) {
    const { id } = file;
    const now = renaming.get(id) ?? { from: file.path, asked: [], going: 0 };
    renaming.set(id, now);
    now.asked.push(path);
    now.going++;
    try {
      for (let saw = file.path; ; saw = now.from) {
        try {
          await commands.rename(id, path, saw);
          break;
        } catch (e) {
          // Over what the project had confirmed by then, and refused all the same: that is somebody else's.
          if (refusedAs(e) !== "changed" || saw === now.from || !now.asked.includes(file.path)) throw e;
        }
      }
      now.from = path;
    } finally {
      if (!--now.going) renaming.delete(id);
    }
  }

  /** The dialog closes as it is pressed: the page shows the name at once (optimistic), and the project's answer may be long in coming. */
  async function name(e: FormEvent) {
    e.preventDefault();
    const { file } = naming;
    const path = naming.path.trim();
    // Pressed twice, it goes once.
    if (!path || !naming.open) return;
    setNaming({ ...naming, open: false });
    wentOn.current = false;
    const id = file?.id ?? crypto.randomUUID();
    if (!file) show(id);
    let text = naming.loose && takeLoose(naming.loose);
    try {
      await (file ? rename(file, path) : commands.create(id, path, text));
    } catch (e) {
      const code = refusedAs(e);
      // Nobody refused it: it may be there, or still go. If it isn't, `unmade` offers what was in it.
      if (code === undefined) return say(e);
      if (!file) text = takeLoose(id) ?? text;
      if (!file) {
        setTabs((now) => now?.filter((other) => other !== id));
        setFront((now) => (now === id ? current?.id : now));
      }
      // Another name was given since, which counts: what becomes of that one is said.
      const last = renaming.get(id)?.asked.at(-1);
      if (last !== undefined && last !== path) return;
      const now = file && getState()?.files.find((f) => f.id === id);
      // Opened again meanwhile, over the name that was refused.
      if (now) setNaming((other) => (other.file?.id === id && other.file.path === path ? { ...other, file: now } : other));
      const words = text;
      if (code === "forbidden" && words) return offer(id, words, errorText(e), "Copy it", () => void copyText(words).catch(say), true);
      if (code === "forbidden" || (file && !now)) return say(e);
      const again = () => setNaming({ open: true, file: now, path, refused: errorText(e), ...(words && { loose: id }) });
      if (wentOn.current || !document.hasFocus()) {
        if (words) return offer(id, words, errorText(e), "Change the name", again);
        return void tell(errorText(e), { action: { label: "Change the name", run: again } });
      }
      if (words) loose.set(id, { text: words });
      // Another refusal doesn't take this one's place either.
      wentOn.current = true;
      again();
    }
  }

  /**
   * Makes a removed file again, beside one that took its path meanwhile. Whether one did is the host's to say: the toast
   * that calls this may be older than that file. One `id`, that of its words (`loose`), for every try, so a try whose answer was lost adds no second file.
   */
  async function bringBack(path: string, id: string) {
    let text = takeLoose(id) ?? "";
    try {
      for (let n = 0; ; n++) {
        try {
          await commands.create(id, n ? `${path}.yours${n > 1 ? n : ""}` : path, text);
          break;
        } catch (e) {
          // What was typed in it since goes along.
          text = takeLoose(id) ?? text;
          if (refusal(e).code !== "taken") throw e;
        }
      }
      setTabs((now) => [...(now ?? ids), id]);
      setFront(id);
    } catch (e) {
      // Nobody refused it: it may be there, or still go (name).
      if (refusedAs(e) === undefined) return say(e);
      offer(id, text, errorText(e), "Bring back", () => void bringBack(path, id));
    }
  }

  // Two open files of one name show their whole paths.
  const label = (file: File) => (open.some((other) => other !== file && nameOf(other.path) === nameOf(file.path)) ? file.path : nameOf(file.path));
  const add = canEdit && <IconButton icon={Add01Icon} label="New file" onClick={newFile} />;
  return (
    <>
      <Panels
        headers={{
          left: (
            <span>
              <AppName />
            </span>
          ),
          main: (
            <>
              {current ? <TabStrip label="Open files" tabs={open.map((f) => ({ id: f.id, label: label(f) }))} value={current.id} onChange={setFront} onClose={close} add={add} /> : <span className="grow" />}
              {!canEdit && <small className="view-only">View only</small>}
            </>
          ),
        }}
        sizes={{ left: ["15rem", "10rem", "24rem"] }}
        left={
          <Sidebar label="Files" nav={canEdit && <SidebarItem icon={Add01Icon} onClick={newFile}>New file</SidebarItem>}>
            <Rows folder={root} front={current?.id} show={show} menu={canEdit ? (file) => <FileMenu file={file} rename={() => setNaming({ open: true, file, path: file.path })} remove={() => setRemoving({ open: true, file })} /> : undefined} />
          </Sidebar>
        }
      >
        {refused && (
          <div className="over">
            <Unsaved key={refused.id} why={`${refused === current ? "" : `${nameOf(refused.path)}: `}${typed[refused.id]!.refused}`} text={() => textOf(refused)} name={nameOf(refused.path)} next={canEdit} />
          </div>
        )}
        {clash && (
          <div className="over">
            <Notice tone="warning" title={`Someone else, or an agent, changed the same lines of ${nameOf(clash.path)}`} action={{ label: "See their version", run: () => setComparing({ open: true, id: clash.id }) }}>
              What you typed is still here, and isn't saved yet.
            </Notice>
          </div>
        )}
        {current ? (
          <Editor key={current.id} path={current.path} text={textOf(current)} readOnly={!canEdit} onType={(text) => edits.type(current, text)} />
        ) : (
          <div className="alone">
            <p>{files.length ? "No file open." : "No files yet."}</p>
            {canEdit && !files.length && (
              <button type="button" className="solid-btn" onClick={newFile}>
                New file
              </button>
            )}
          </div>
        )}
      </Panels>
      <Dialog
        open={naming.open}
        onOpenChange={(open) => !open && leaveNaming()}
        title={naming.file ? `Rename ${nameOf(naming.file.path)}` : "New file"}
        about="A slash puts it in a folder: src/main.ts"
        foot={
          <>
            <button type="button" className="outline-btn" onClick={leaveNaming}>
              Cancel
            </button>
            <button type="submit" form="name-file" className="solid-btn" disabled={!naming.path.trim()}>
              {naming.file ? "Rename" : "Create"}
            </button>
          </>
        }
      >
        <form id="name-file" onSubmit={name}>
          <Field label="Path" error={naming.refused}>
            <TextField autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={naming.path} onChange={(e) => setNaming((now) => ({ ...now, path: e.target.value, refused: undefined }))} />
          </Field>
        </form>
      </Dialog>
      <Confirm
        open={removing.open}
        onOpenChange={(open) => setRemoving((now) => ({ ...now, open }))}
        title={`Remove ${removing.file ? nameOf(removing.file.path) : "this file"}?`}
        action="Remove"
        onAction={() => void remove(removing.file!)}
      >
        It's gone for everyone on the project.
      </Confirm>
      <Dialog
        open={comparing.open && !!compared}
        onOpenChange={(open) => setComparing((now) => ({ ...now, open }))}
        title={`Their version of ${compared ? nameOf(compared.path) : "this file"}`}
        about="Keep mine puts your text on the lines you both changed, and keeps the rest of theirs."
        width={720}
        foot={
          <>
            <button type="button" className="outline-btn" onClick={() => (edits.takeTheirs(compared!), setComparing({ open: false, id: compared!.id }))}>
              Use theirs
            </button>
            <button type="button" className="solid-btn" onClick={() => (edits.keepMine(compared!), setComparing({ open: false, id: compared!.id }))}>
              Keep mine
            </button>
          </>
        }
      >
        {compared && <Code title={compared.path} code={compared.text} language={compared.text.length <= MAX_COLORED ? compared.path.slice(compared.path.lastIndexOf(".") + 1) : ""} />}
      </Dialog>
      <Toasts connection={connection} canEdit={canEdit} toasts={toasts} onClose={dismiss} />
    </>
  );
}

/** A folder's rows: its folders, each folding, then its files. */
function Rows({ folder, front, show, menu }: { folder: Folder; front?: string; show: (id: string) => void; menu?: (file: File) => React.ReactNode }) {
  const { closeSheet } = usePanels();
  return (
    <>
      {folder.folders.map((inside) => (
        <SidebarSection key={inside.name} label={inside.name}>
          <div className="folder">
            <Rows folder={inside} front={front} show={show} menu={menu} />
          </div>
        </SidebarSection>
      ))}
      {folder.files.map((file) => (
        // On a phone the sidebar is a sheet: the file takes its place.
        <SidebarItem key={file.id} selected={file.id === front} onClick={() => (show(file.id), closeSheet())} end={menu?.(file)}>
          {nameOf(file.path)}
        </SidebarItem>
      ))}
    </>
  );
}

function FileMenu({ file, rename, remove }: { file: File; rename: () => void; remove: () => void }) {
  return (
    <Menu label={nameOf(file.path)} align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="More" />}>
      <Item icon={Edit02Icon} onSelect={rename}>
        Rename
      </Item>
      <Item icon={Delete02Icon} onSelect={remove}>
        Remove
      </Item>
    </Menu>
  );
}

function Page({ worker, problem }: { worker?: LiveWorker; problem?: string }) {
  if (worker) return <Project worker={worker} />;
  return (
    <div className="alone" role="alert">
      <p>{problem}</p>
    </div>
  );
}

/** The file Alto opened the app on, or one the person picks. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind: "IDE" }))?.ids[0];
  } catch (e) {
    return { problem: `Open IDE from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open an IDE file from Alto's Home." };
  try {
    return { worker: await alto.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
