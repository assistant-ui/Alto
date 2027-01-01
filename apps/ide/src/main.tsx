// IDE's page: a project's files in a sidebar, the open ones as tabs, and the one in front in an editor, live for
// everyone on the project. The state and the commands are the file's Statewire host's, over
// cloudTransport; an agent's change shows the moment it is made. What is typed is written 600ms after the last key, and
// kept here until the project has it. A file that changed meanwhile keeps both changes, merged line by line; where both
// changed the same lines, what is typed stays here and the person picks (useEdits). Which files are open is this page's alone. Drawn with the kit (alto-ui/kit,
// .claude/skills/alto-app/design.md).
import "./styles.css";
import { Add01Icon } from "@hugeicons/core-free-icons";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { onPageAway, onSaveKey } from "alto-ui/on-page-away";
import { AppName } from "alto-ui/app-name";
import { markOf } from "alto-ui/as-seen";
import { copyText } from "alto-ui/clipboard";
import { errorText, refusedAs } from "alto-ui/error-text";
import { Confirm, Dialog, Field, IconButton, Notice, Sidebar, SidebarItem, TabStrip, TextField, Toasts, Waiting, type Toast } from "alto-ui/kit";
import { Code } from "alto-ui/kit/code";
import { Panels } from "alto-ui/kit/panels";
import { useCanWrite } from "alto-ui/live";
import { Unsaved } from "alto-ui/unsaved";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useStatewire, type Statewire } from "statewire";
import { showApp } from "../../shared/show-app";
import type { Commands, State } from "../backend/src/host";
import { Editor, MAX_COLORED } from "./editor";
import { FileMenu, nameOf, Rows, tree, type File } from "./files-tree";
import { refusal, useEdits } from "./use-edits";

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

/** Words that no file has, by their id. `changed`: it has others now. */
class Loose extends Map<string, { text: string; toast?: number }> {
  constructor(readonly changed: () => void) {
    super();
  }
  override set(id: string, words: { text: string; toast?: number }) {
    super.set(id, words);
    this.changed();
    return this;
  }
  override delete(id: string) {
    const had = super.delete(id);
    this.changed();
    return had;
  }
}

/** The toast that says saves are still being tried. The others count up from 1. */
const LATE = 0;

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
  const [loose] = useState(() => new Loose(() => edits.keepWords()));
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
  const [page] = useState(() => crypto.randomUUID());
  const { edits, typed } = useEdits({
    file: worker.id,
    page,
    loose,
    write: (id, text, version, n, after) => commands.write(id, text, version, page, n, after),
    late: (yes) => (yes ? tell("It isn't clear yet whether your last changes are saved. Still trying.", { id: LATE }) : untell(LATE)),
    unmade: (id, path, text) => offer(id, text, `The new ${nameOf(path)} isn't in the project.`, "Name it", () => setNaming({ open: true, path, loose: id })),
    left: (id, text) => offer(id, text, "Words from before aren't in the project.", "Name it", () => setNaming({ open: true, path: "", loose: id })),
    removed: (path, text) => {
      const id = crypto.randomUUID();
      offer(id, text, `${nameOf(path)} was removed while you typed in it.`, "Bring back", () => void bringBack(path, id));
    },
  });
  useEffect(() => {
    if (files) edits.keep(files);
  }, [edits, files]);
  useEffect(() => {
    const offSave = onSaveKey(() => edits.waiting(), () => edits.flush());
    const offAway = onPageAway(() => (void edits.flush(), edits.keepWords("now")), () => edits.leave());
    const stop = alto.onRestart(async () => (await edits.flush()) && !edits.waiting() && !edits.coming() && !loose.size);
    return () => {
      offSave();
      offAway();
      stop();
    };
  }, [edits]);

  /** The open files, as the person left them: until they open or close one, the first file alone. */
  const [tabs, setTabs] = useState<string[]>();
  const [front, setFront] = useState<string>();
  /** The file shown until then. It stays while it is there: one added or renamed to sort ahead of it doesn't take its place. */
  const [alone, setAlone] = useState<string>();
  const root = useMemo(() => tree(files ?? []), [files]);
  /** The dialog that names a file, or a new one. `refused`: why the project didn't take `path`. `loose`: which words go into the new one. */
  const [naming, setNaming] = useState<{ open: boolean; file?: File; path: string; refused?: string; loose?: string }>({ open: false, path: "" });
  /** The file Remove asks about, and the texts it was seen with as it began to: what somebody else writes meanwhile doesn't go with it. */
  const [removing, setRemoving] = useState<{ open: boolean; file?: File; seen?: string[] }>({ open: false });
  /** The file whose other version is shown, where someone else changed the lines typed here. */
  const [comparing, setComparing] = useState<{ open: boolean; id?: string }>({ open: false });
  /** How often their version was taken for what was typed here, by file. */
  const [taken, setTaken] = useState<Record<string, number>>({});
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
  const there = files.some((f) => f.id === alone) ? alone : first.files[0]?.id;
  if (there !== alone) setAlone(there);
  const ids = tabs ?? (there ? [there] : []);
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
  const askRemove = (file: File) => setRemoving({ open: true, file, seen: edits.seen(fileNow(file)) });
  const remove = (file: File, seen: string[]) => edits.remove(file.id, fileNow(file).text, seen, (text) => commands.remove(file.id, markOf(text))).catch(say);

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
            <Rows folder={root} front={current?.id} show={show} menu={canEdit ? (file) => <FileMenu file={file} rename={() => setNaming({ open: true, file, path: file.path })} remove={() => askRemove(file)} /> : undefined} />
          </Sidebar>
        }
      >
        {refused && (
          <div className="over">
            <Unsaved key={refused.id} why={`${refused === current ? "" : `${nameOf(refused.path)}: `}${typed[refused.id]!.refused}`} text={() => textOf(refused)} name={nameOf(refused.path)} next={canEdit} kept />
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
          // The others stay out of sight, so after only a look at another file one has its place, its caret and its Undo.
          open.map((f) => <Editor key={f.id} hidden={f !== current} path={f.path} text={textOf(f)} readOnly={!canEdit} taken={taken[f.id]} onType={(text) => edits.type(f, text)} />)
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
        onAction={() => void remove(removing.file!, removing.seen!)}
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
            <button type="button" className="outline-btn" onClick={() => (edits.takeTheirs(compared!), setTaken((now) => ({ ...now, [compared!.id]: (now[compared!.id] ?? 0) + 1 })), setComparing({ open: false, id: compared!.id }))}>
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

showApp(
  "IDE",
  "Open an IDE file from Alto's Home.",
  (worker) => <Project worker={worker} />,
  (why) => <div className="alone" role="alert">{why}</div>,
);
