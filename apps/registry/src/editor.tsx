// Writing a component: its name, a note on when to use it, and its files, beside how it looks. Nothing changes for the
// others until Save, so what is written here is this page's own until then.
import { ArrowLeft02Icon, Delete02Icon, PlayIcon } from "@hugeicons/core-free-icons";
import { alto } from "@alto-os/sdk";
import { errorText, refusedAs } from "alto-ui/error-text";
import { Confirm, Field, Icon, IconButton, TextField, Toasts, type Toast } from "alto-ui/kit";
import { useDark } from "alto-ui/kit/theme";
import { mergeLines } from "alto-ui/merge-lines";
import type { useOnce } from "alto-ui/once";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { useStatewire } from "statewire";
import { SANDBOX } from "../../shared/sandbox/files";
import { FileEditor } from "../../shared/sandbox/file-editor";
import type { Commands, State } from "../backend/src/host";
import { draftOf, EXAMPLE, MAX, type Component, type Draft, type SandboxFile } from "../shared/item";
import type { Desk } from "./assistant";
import { View } from "./view";

/** A new one. It installs into a folder of its name, so its file keeps this one: other files may import it. */
const START: Draft = {
  title: "",
  about: "",
  files: [{ path: "component.tsx", text: `// Paste a component here, or write one.\nexport function Hello() {\n  return <button type="button">Hello</button>;\n}\n` }],
};
const plain = ({ title, about, files }: Draft): Draft => ({ title, about, files });
const same = (a: Draft, b: Draft) => JSON.stringify(plain(a)) === JSON.stringify(plain(b));

/** Mine and theirs, each made from `base`, in one. `clash`: both changed the same thing, and mine stands. */
function merged(base: Draft, mine: Draft, theirs: Draft): { draft: Draft; clash: boolean } {
  let clash = false;
  const word = (key: "title" | "about") => {
    if (mine[key] === base[key]) return theirs[key];
    clash ||= theirs[key] !== base[key] && theirs[key] !== mine[key];
    return mine[key];
  };
  const text = (files: SandboxFile[], path: string) => files.find((f) => f.path === path)?.text;
  const files = [...new Set([...mine.files, ...theirs.files].map((f) => f.path))].flatMap((path): SandboxFile[] => {
    const [was, own, other] = [text(base.files, path), text(mine.files, path), text(theirs.files, path)];
    if (own === other) return own === undefined ? [] : [{ path, text: own }];
    if (own === was) return other === undefined ? [] : [{ path, text: other }];
    if (other === was) return own === undefined ? [] : [{ path, text: own }];
    if (own === undefined || other === undefined || was === undefined) {
      clash = true;
      return [{ path, text: own ?? other! }];
    }
    const both = mergeLines(was, own, other);
    clash ||= both.clash;
    return [{ path, text: both.text }];
  });
  const [title, about] = [word("title"), word("about")];
  return { draft: { title, about, files }, clash };
}

export function Editor({ component: opened, components, commands, once, connection, onDraw, onClose }: {
  /** The one to change, as it was when it was opened; none for a new one. */
  component?: Component;
  /** The file's, as they are now. */
  components: Component[];
  commands: ReturnType<typeof useStatewire<State | undefined, Commands>>["commands"];
  /** The page's, which outlives this: what it takes back must not go once this is closed. */
  once: ReturnType<typeof useOnce>;
  connection: ReturnType<typeof useStatewire<State | undefined, Commands>>["connection"];
  /** Told what is written here each time it draws, for the assistant, which writes here too; nothing once it closes. */
  onDraw: (open: Desk["open"]) => void;
  onClose: () => void;
}) {
  const dark = useDark();
  const [component, setComponent] = useState(opened);
  const now = component && components.find((c) => c.id === component.id);
  const [base, setBase] = useState<Draft & { version: number }>(component ?? { ...START, version: 0 });
  const [draft, setDraft] = useState<Draft>(() => plain(base));
  /** Which new one this is, for `once`. */
  const [dialog] = useState(() => crypto.randomUUID());
  const latest = useRef(draft);
  latest.current = draft;
  const dirty = !same(draft, base);
  useLayoutEffect(() => onDraw({ name: component?.name, draft: component || dirty ? draft : { ...draft, files: [] }, write: (made) => (setProblem(undefined), setDraft(plain(made))) }));
  useLayoutEffect(() => () => onDraw(undefined), []);
  const [ran, setRan] = useState<{ files: SandboxFile[]; runs: number }>();
  const [asking, setAsking] = useState<"leave" | "remove">();
  const [problem, setProblem] = useState<string>();
  const [tries, setTries] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const say = (toast: Omit<Toast, "id">) => setToasts([{ ...toast, id: Date.now() }]);
  // A new build waits while something here isn't saved.
  const unsaved = useRef(dirty);
  unsaved.current = dirty;
  useEffect(() => alto.onRestart(() => (unsaved.current ? false : undefined)), []);

  /** Takes in what somebody else saved since, with what is written here over it. */
  const takeIn = (theirs: Component) => {
    const both = merged(base, latest.current, theirs);
    setBase({ ...plain(theirs), version: theirs.version });
    setDraft(both.draft);
    return both;
  };
  /** A remove was refused for what somebody else saved: that is shown once it is here, so another press removes what was seen. */
  const [stays, setStays] = useState(false);
  useEffect(() => {
    if (!stays || !now || now.version === base.version) return;
    setStays(false);
    if (takeIn(now).clash) say({ text: "Somebody else changed the same lines, so it stays", detail: "Yours are kept here. Look it over before you save.", problem: true });
  }, [stays, now, base]);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (saving) return;
    if (!draft.title.trim()) return setProblem("Give it a name."), setTries((n) => n + 1);
    setSaving(true);
    try {
      let shown = draft;
      let version = base.version;
      if (component && now && now.version !== version) {
        const both = takeIn(now);
        shown = both.draft;
        version = now.version;
        if (both.clash) return say({ text: "Somebody else changed the same lines", detail: "Yours are kept here. Look it over, then save again.", problem: true });
      }
      const checked = draftOf(shown);
      const saved = component
        ? { ...component, ...checked, ...(await commands.save(component.id, version, checked)) }
        : await once(dialog, async (id, n) => ({ ...checked, id, ...(await commands.add(id, checked, n)) }));
      if (same(latest.current, shown)) return onClose();
      // They wrote on while it was sent: that stays here, to save next.
      setComponent(saved);
      setBase(saved);
      say({ text: component ? "Saved" : "Added", detail: "What you changed since isn't saved yet." });
    } catch (e) {
      say({ text: errorText(e), problem: true });
    } finally {
      setSaving(false);
    }
  };
  const run = () => setRan((was) => ({ files: draft.files, runs: (was?.runs ?? 0) + 1 }));
  const remove = async () => {
    try {
      await commands.remove(component!.id, base.version);
      onClose();
    } catch (e) {
      setStays(refusedAs(e) === "changed");
      say({ text: errorText(e), problem: true });
    }
  };

  return (
    <>
      <main className="page editor">
        <h1 className="sr-only">{component ? `Edit ${component.title}` : "Add a component"}</h1>
        <div className="editor-words">
          <Field label="Name" error={problem} tries={tries}>
            <TextField autoComplete="off" autoFocus={!component} maxLength={MAX.title} placeholder="Price card" value={draft.title} onChange={(e) => (setProblem(undefined), setDraft({ ...draft, title: e.target.value }))} />
          </Field>
          <Field label="When to use it" optional>
            <TextField autoComplete="off" maxLength={MAX.about} value={draft.about} onChange={(e) => setDraft({ ...draft, about: e.target.value })} />
          </Field>
        </div>
        <div className="editor-code">
          <FileEditor name="registry" files={draft.files} most={SANDBOX.files} canEdit dark={dark} onChange={(files) => (setDraft((d) => ({ ...d, files })), true)} onProblem={(text) => say({ text, problem: true })} />
        </div>
        <div className="editor-view">
          {ran ? (
            <View files={ran.files} runs={ran.runs} dark={dark} title="Preview" />
          ) : (
            <button type="button" className="outline-btn" onClick={run}>
              <Icon name={PlayIcon} />
              Run
            </button>
          )}
        </div>
        <p className="about">
          It can use React, UI SDK and Hugeicons here. To show it another way than by itself, add a file called <code>{EXAMPLE}</code>, such as <code>{"<Button>Save</Button>"}</code>.
        </p>
      </main>
      <header className="bar">
        <div className="bar-side">
          <div className="pill">
            <IconButton icon={ArrowLeft02Icon} label="Back" onClick={() => (dirty ? setAsking("leave") : onClose())} />
          </div>
        </div>
        <div className="bar-side">
          <div className="pill">
            <IconButton icon={PlayIcon} label={ran ? "Run again" : "Run"} onClick={run} />
            {component && <IconButton icon={Delete02Icon} label="Remove" onClick={() => setAsking("remove")} />}
          </div>
          <button type="button" className="solid-btn" disabled={saving || (!!component && !dirty)} onClick={() => void save()}>
            {component ? "Save" : "Add component"}
          </button>
        </div>
      </header>
      <Confirm open={asking === "leave"} onOpenChange={(open) => !open && setAsking(undefined)} title="Leave without saving?" action="Leave" onAction={onClose}>
        What you wrote here isn't kept.
      </Confirm>
      <Confirm open={asking === "remove"} onOpenChange={(open) => !open && setAsking(undefined)} title={`Remove ${component?.title}?`} action="Remove" onAction={() => void remove()}>
        It's gone from this registry for everyone. Projects that installed it keep their copy.
      </Confirm>
      <Toasts connection={connection} toasts={toasts} onClose={(gone) => setToasts((all) => all.filter((t) => t.id !== gone))} />
    </>
  );
}
