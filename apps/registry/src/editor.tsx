// Writing a component: its name, a note on when to use it, and its files, beside how it looks. Nothing changes for the
// others until Save. Until then this browser keeps what is written here, for the person alone (alto-ui/own-kept).
import { ArrowLeft02Icon, Delete02Icon, PlayIcon } from "@hugeicons/core-free-icons";
import { onRestart } from "alto-ui/restart";
import { errorText, refusedAs } from "alto-ui/error-text";
import { Bar, Confirm, Field, Icon, IconButton, TextField, Toasts, TooLong, type Toast } from "alto-ui/kit";
import { useDark } from "alto-ui/kit/theme";
import { mergeLines } from "alto-ui/merge-lines";
import type { useOnce } from "alto-ui/once";
import { ownKept } from "alto-ui/own-kept";
import { BOX, ownUndo, pageStep } from "alto-ui/own-undo";
import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent } from "react";
import { flushSync } from "react-dom";
import type { useStatewire } from "statewire";
import { SANDBOX } from "../../shared/sandbox/files";
import { FileEditor } from "../../shared/sandbox/file-editor";
import type { Commands, State } from "../backend/src/host";
import { draftOf, EXAMPLE, MAX, svgOf, type Component, type Draft, type SandboxFile } from "../shared/item";
import type { Desk } from "./assistant";
import { Svg } from "./svg";
import { View } from "./view";

/** A new one. It installs into a folder of its name, so its file keeps this one: other files may import it. */
const START: Draft = {
  title: "",
  about: "",
  files: [{ path: "component.tsx", text: `// Paste a component or an SVG here, or write one.\nexport function Hello() {\n  return <button type="button">Hello</button>;\n}\n` }],
};
/** What a new icon starts with: another SVG is pasted over it. */
const ICON: SandboxFile[] = [{ path: "icon.svg", text: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">\n  <circle cx="12" cy="12" r="9" fill="currentColor" />\n</svg>\n` }];
const plain = ({ title, about, files }: Draft): Draft => ({ title, about, files });
const same = (a: Draft, b: Draft) => JSON.stringify(plain(a)) === JSON.stringify(plain(b));

/** For the onFocus of a line of the editor: what is typed in it is undone in turn with the files deleted, not before them (alto-ui/own-undo). */
function useUndoLine() {
  const undo = useRef<ReturnType<typeof ownUndo<HTMLInputElement>>>(undefined);
  useLayoutEffect(() => undo.current?.heard());
  return (e: FocusEvent<HTMLInputElement>) => void (undo.current = ownUndo<HTMLInputElement>(e.currentTarget, BOX));
}

/** Mine and theirs, each made from `base`, in one. `clash`: both changed the same thing, and mine stands. */
function merged(base: Draft, mine: Draft, theirs: Draft): { draft: Draft; clash: boolean } {
  let clash = false;
  const word = (key: "title" | "about") => {
    if (mine[key] === base[key]) return theirs[key];
    clash ||= theirs[key] !== base[key] && theirs[key] !== mine[key];
    return mine[key];
  };
  const text = (files: SandboxFile[], path: string) => files.find((f) => f.path === path)?.text;
  // Without example.tsx the first component is the preview. Keep a local rename in place unless they changed the paths or their order.
  const sameOrder =
    theirs.files.length === base.files.length &&
    theirs.files.every((f, i) => f.path === base.files[i]!.path);
  const order = sameOrder ? [...mine.files, ...theirs.files] : [...theirs.files, ...mine.files];
  const files = [...new Set(order.map((f) => f.path))].flatMap((path): SandboxFile[] => {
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

export function Editor({ component: opened, icon, components, commands, once, connection, runs, onTyped, onDraw, onClose: closed, file }: {
  /** The registry's LiveWorker. */
  file: string;
  /** The one to change, as it was when it was opened; none for a new one. */
  component?: Component;
  /** A new one is an icon. */
  icon?: boolean;
  /** The file's, as they are now. */
  components: Component[];
  commands: ReturnType<typeof useStatewire<State | undefined, Commands>>["commands"];
  /** The page's, which outlives this: what it takes back must not go once this is closed. */
  once: ReturnType<typeof useOnce>;
  connection: ReturnType<typeof useStatewire<State | undefined, Commands>>["connection"];
  /** The person's press on Run covers it as it was opened, as it does a new one. */
  runs: boolean;
  /** Told of a save that holds nothing but what this person typed in one that runs: it goes on running. */
  onTyped: (id: string, version: number) => void;
  /** Told what is written here each time it draws, for the assistant, which writes here too; nothing once it closes. */
  onDraw: (open: Desk["open"]) => void;
  /** `added`: the id of the new one it was closed with. */
  onClose: (added?: string) => void;
}) {
  const dark = useDark();
  const [undoName, undoAbout] = [useUndoLine(), useUndoLine()];
  const [component, setComponent] = useState(opened);
  const now = component && components.find((c) => c.id === component.id);
  const key = `registry:edit:${file}:${component?.id ?? "new"}`;
  const [kept] = useState(() => ownKept({ left() {}, known: () => bring.current() }));
  const [leftPage] = useState(() => kept.left);
  useLayoutEffect(() => {
    const close = () => closed();
    leftPage.addEventListener("abort", close);
    return () => leftPage.removeEventListener("abort", close);
  }, [leftPage]);
  type Kept = { base: Draft & { version: number }; draft: Draft };
  const [left] = useState(() => kept.kept<Kept>(key));
  const [base, setBase] = useState<Kept["base"]>(left?.base ?? component ?? { ...START, ...(icon && { files: ICON }), version: 0 });
  const [draft, setDraft] = useState<Draft>(() => left?.draft ?? plain(base));
  /** Which new one this is, for `once`. */
  const [dialog] = useState(() => crypto.randomUUID());
  const latest = useRef(draft);
  latest.current = draft;
  const dirty = !same(draft, base);
  /** Opened before it was known who it is, it has what they left here as soon as that is known. */
  const bring = useRef(() => {});
  bring.current = () => {
    const left = dirty ? undefined : kept.kept<Kept>(key);
    if (left) ((own.current = ""), (mine.current = true), setBase(left.base), setDraft(left.draft));
  };
  /** It goes along as the editor becomes another one's: a new one that was added, or one that somebody removed. */
  const under = useRef(key);
  /** Whether what is kept is this editor's: it kept it, or opened with it. One with nothing of its own leaves what another tab keeps there. */
  const mine = useRef(!!left);
  const drop = (at: string) => !leftPage.aborted && mine.current && kept.keep(at, undefined);
  useEffect(() => {
    if (leftPage.aborted) return;
    if (under.current !== key) drop(under.current);
    under.current = key;
    if (dirty) kept.keep(key, { base, draft });
    else drop(key);
    mine.current = dirty;
  }, [key, dirty, base, draft]);
  const onClose = (id?: string) => {
    drop(key);
    closed(id === opened?.id ? undefined : id);
  };
  /**
   * What the person last had here of their own alone, since something else wrote in it: an assistant, or somebody else's save taken in. Back at
   * that, by Undo or by hand, it is theirs as it is saved, and not with anything more. "" for never: it holds what no press covers, however they type on, or it is from a page before this one, which doesn't say who wrote it.
   */
  const own = useRef<string | undefined>(runs && !left ? undefined : "");
  const others = (made: Draft, never?: boolean) => {
    own.current = never ? "" : (own.current ?? JSON.stringify(plain(latest.current)));
    setDraft(made);
  };
  // What the assistant writes is drawn at once: its next write is made from it.
  useLayoutEffect(() => onDraw({ name: component?.name, draft: base.version || dirty ? draft : { ...draft, files: [] }, write: (made) => flushSync(() => (setProblem(undefined), others(plain(made)))) }));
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
  useEffect(() => onRestart(() => (unsaved.current ? false : undefined)), []);

  /** Takes in what somebody else saved since, with what is written here over it. */
  const takeIn = (theirs: Component) => {
    const both = merged(base, latest.current, theirs);
    setBase({ ...plain(theirs), version: theirs.version });
    others(both.draft, true);
    return both;
  };
  const [saving, setSaving] = useState<"save" | "remove">();
  /** A remove was refused for what somebody else saved: that is shown once it is here, so another press removes what was seen. */
  const [stays, setStays] = useState(false);
  // With nothing unsaved here, what somebody else saves shows as it comes. Not under the question to remove: they haven't seen it.
  useEffect(() => {
    if (!now || now.version <= base.version || (!stays && (dirty || saving || asking))) return;
    setStays(false);
    if (takeIn(now).clash) say({ text: "Somebody else changed the same lines, so it stays", detail: "Yours are kept here. Look it over before you save.", problem: true });
  }, [stays, now, base, dirty, saving, asking]);
  // Somebody removed it: what is here stays, and is a new one's from now on. Not while a save or a remove from here is out.
  const gone = !!component && !now && !saving;
  useEffect(() => {
    if (!gone) return;
    setComponent(undefined);
    setAsking((was) => (was === "remove" ? undefined : was));
    say({ text: "This component was removed", detail: "Your copy is still here. Add it to keep it as a new one.", problem: true });
  }, [gone]);
  const save = async () => {
    if (saving) return;
    if (!draft.title.trim()) return setProblem("Give it a name."), setTries((n) => n + 1);
    setSaving("save");
    try {
      let shown = draft;
      let version = base.version;
      if (component && now && now.version !== version) {
        const both = takeIn(now);
        shown = both.draft;
        version = now.version;
        if (both.clash) return say({ text: "Somebody else changed the same lines", detail: "Yours are kept here. Look it over, then save again.", problem: true });
      }
      const typed = own.current === undefined || own.current === JSON.stringify(plain(shown));
      const checked = draftOf(shown);
      const saved = component
        ? { ...component, ...checked, ...(await commands.save(component.id, version, checked)) }
        : await once(dialog, async (id, n) => ({ ...checked, id, ...(await commands.add(id, checked, n)) }));
      if (typed) onTyped(saved.id, saved.version);
      else own.current = "";
      if (same(latest.current, shown)) return onClose(saved.id);
      // They wrote on while it was sent: that stays here, to save next.
      setComponent(saved);
      setBase(saved);
      say({ text: component ? "Saved" : "Added", detail: "What you changed since isn't saved yet." });
    } catch (e) {
      say({ text: errorText(e), problem: true });
    } finally {
      setSaving(undefined);
    }
  };
  /** Whether this editor is still up: its Undo steps outlast it. */
  const up = useRef(false);
  useLayoutEffect(() => ((up.current = true), () => void (up.current = false)), []);
  /** The files as FileEditor made them. One it took out is a step for Undo. */
  const change = (files: SandboxFile[]) => {
    const at = draft.files.findIndex((f) => !files.some((g) => g.path === f.path));
    if (files.length < draft.files.length) {
      const file = draft.files[at]!;
      pageStep(function back() {
        const now = latest.current.files;
        if (!up.current || now.length >= SANDBOX.files || now.some((f) => f.path === file.path)) return;
        setDraft((d) => ({ ...d, files: d.files.toSpliced(at, 0, file) }));
        return () => {
          // Written in since (by the assistant, say), or the last one by now, it stays.
          if (!up.current || latest.current.files.length < 2 || !latest.current.files.some((f) => f.path === file.path && f.text === file.text)) return;
          setDraft((d) => ({ ...d, files: d.files.filter((f) => f.path !== file.path) }));
          return back;
        };
      });
    }
    setDraft((d) => ({ ...d, files }));
    return true;
  };
  const svg = svgOf(draft.files);
  const run = () => setRan((was) => ({ files: draft.files, runs: (was?.runs ?? 0) + 1 }));
  const remove = async () => {
    if (saving) return;
    setSaving("remove");
    try {
      await commands.remove(component!.id, base.version);
      onClose();
    } catch (e) {
      setStays(refusedAs(e) === "changed");
      say({ text: errorText(e), problem: true });
    } finally {
      setSaving(undefined);
    }
  };

  return (
    <>
      <main className="page editor">
        <h1 className="sr-only">{component ? `Edit ${component.title}` : svg ? "Add an icon" : "Add a component"}</h1>
        <div className="editor-words">
          <Field label="Name" error={problem} tries={tries}>
            <TextField onFocus={undoName} autoComplete="off" autoFocus={!component} maxLength={MAX.title} placeholder={svg ? "Star" : "Price card"} value={draft.title} onChange={(e) => (setProblem(undefined), setDraft({ ...draft, title: e.target.value }))} />
          </Field>
          <Field label="When to use it" optional>
            <TextField onFocus={undoAbout} autoComplete="off" value={draft.about} onChange={(e) => setDraft({ ...draft, about: e.target.value })} />
            {/* Counted as the host counts it (shared/item.ts). */}
            <TooLong length={draft.about.trim().replace(/\s+/g, " ").length} most={MAX.about} to="save it" />
          </Field>
        </div>
        <div className="editor-code">
          <FileEditor name="registry" files={draft.files} most={SANDBOX.files} canEdit dark={dark} onChange={change} onProblem={(text) => say({ text, problem: true })} />
        </div>
        <div className="editor-view">
          {svg ? (
            <Svg svg={svg} title="Preview" dark={dark} />
          ) : ran ? (
            <View files={ran.files} runs={ran.runs} dark={dark} title="Preview" />
          ) : (
            <button type="button" className="outline-btn" onClick={run}>
              <Icon name={PlayIcon} />
              Run
            </button>
          )}
        </div>
        <p className="about">
          {svg ? (
            "One SVG by itself is an icon: it shows as a picture, and everyone here can copy it."
          ) : (
            <>
              It can use React, UI SDK and Hugeicons here. To show it another way than by itself, add a file called <code>{EXAMPLE}</code>, such as <code>{"<Button>Save</Button>"}</code>. For an icon, paste its SVG alone.
            </>
          )}
        </p>
      </main>
      <Bar
        left={
          <div className="pill">
            <IconButton icon={ArrowLeft02Icon} label="Back" onClick={() => (dirty ? setAsking("leave") : onClose(component?.id))} />
          </div>
        }
        right={
          <>
            {(!svg || component) && (
              <div className="pill">
                {!svg && <IconButton icon={PlayIcon} label={ran ? "Run again" : "Run"} onClick={run} />}
                {component && <IconButton icon={Delete02Icon} label="Remove" disabled={!!saving} onClick={() => setAsking("remove")} />}
              </div>
            )}
            <button type="button" className="solid-btn" disabled={!!saving || (!!component && !dirty)} onClick={() => void save()}>
              {component ? "Save" : svg ? "Add icon" : "Add component"}
            </button>
          </>
        }
      />
      <Confirm open={asking === "leave"} onOpenChange={(open) => !open && setAsking(undefined)} title={saving === "save" ? `Leave before it's ${component ? "saved" : "added"}?` : "Leave without saving?"} action="Leave" onAction={() => onClose(component?.id)}>
        {/* A save that is out can't be called back. */}
        {saving === "save" ? "It's on its way, and leaving doesn't stop it. Changes since then aren't kept, nor is any of it if it's refused." : "What you wrote here isn't kept."}
      </Confirm>
      <Confirm open={asking === "remove"} onOpenChange={(open) => !open && setAsking(undefined)} title={`Remove ${component?.title}?`} action="Remove" onAction={() => void remove()}>
        It's gone from this registry for everyone. Projects that installed it keep their copy.
      </Confirm>
      <Toasts connection={connection} toasts={toasts} onClose={(gone) => setToasts((all) => all.filter((t) => t.id !== gone))} />
    </>
  );
}
