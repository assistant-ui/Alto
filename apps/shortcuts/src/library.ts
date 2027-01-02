import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { carriedOut, errorText as message } from "alto-ui/error-text";
import { markOf } from "alto-ui/as-seen";
import { useUnkeptNote } from "alto-ui/shared-kept";
import { MOVING, useMoveIn, useMoveSend, type MoveIn, type MoveWords } from "alto-ui/move-in";
import { saveName } from "alto-ui/save-name";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { useEffect, useRef, useState } from "react";
import { useStatewire, type Statewire } from "statewire";
import { useKeepUnsent } from "../../shared/use-keep-unsent";
import { applyEdit, edited, same, type Commands, type Edit } from "../shared/edit";
import { examples, readShortcuts, type Library, type Shortcut } from "../shared/model";

const key = (id: string) => "shortcuts:" + id;
const initial = { shortcuts: examples, rev: 0 };

export async function openLibrary() {
  const file = await alto.liveFile().catch((e: unknown) => {
    if (e instanceof CloudError && e.code === "no-shell" && window.parent === window) return { id: "standalone", actor: undefined };
    throw e;
  });
  if (!file) throw new Error("Open Shortcuts from Home to choose a file.");
  if (!file.actor) return { id: file.id, local: cached(file.id) ?? initial };
  const worker = await alto.liveWorkers.open(file.actor);
  return { id: file.id, worker, moveIn: file.kind === "cloud" && worker.roles.includes("owner") };
}

function cached(id: string): Library | undefined {
  const text = localStorage.getItem(key(id));
  if (text === null) return;
  const { shortcuts, rev } = JSON.parse(text);
  if (!Number.isSafeInteger(rev) || rev < 0) throw new Error("This device’s shortcut cache is damaged.");
  return { shortcuts: readShortcuts(shortcuts), rev };
}

/** Pending changes are drawn over the newest file until the host accepts or refuses them. Not what a move sends (alto-ui/move-in MOVING), nor what stands for one of those in a page after this one: it has no edit (keep-unsent). */
function optimistic(draft: Library, command: Statewire.Command<Commands>, sent: { localMeta: unknown }) {
  const [edit] = command.params as [Edit?];
  if (edit && sent.localMeta !== MOVING) applyEdit(draft, edit);
}

const MOVE_WORDS: MoveWords = {
  moving: "Moving your shortcuts from this device…",
  parts: (n) => `${n} ${n === 1 ? "shortcut" : "shortcuts"}`,
  file: "this file",
  elsewhere: { text: "Some shortcuts you made signed out may still be only on this device", detail: "To finish, open the file they were moving into in this browser." },
};

/**
 * How the shortcuts this device kept for the file go into it (alto-ui/move-in): as its library while nobody has changed
 * that, else beside its own. An example nobody changed doesn't count as theirs. One they changed goes in under an id of
 * its own: every file has the examples under the same ids, so what a file has there says nothing of theirs.
 */
function moveOf(id: string, to: string, file: () => Library, edit: (change: Edit) => Promise<unknown>): MoveIn {
  const library = () => cached(id)?.shortcuts.map((s) => (examples.some((e) => e.id === s.id && !same(e, s)) ? { ...s, id: markOf(s) } : s));
  return {
    key: key(id),
    to,
    read() {
      const all = library();
      if (!all) return undefined;
      const mine = all.filter((s) => !examples.some((e) => same(e, s)));
      return { parts: (mine.length || file().rev ? mine : all).map((s) => ({ id: s.id, what: s })) };
    },
    empty: () => !file().rev,
    // The examples of a file nobody changed are no one's.
    there: (part) => (file().rev ? file().shortcuts.find((s) => s.id === part) : undefined),
    next: (left) => left,
    async add(parts, got) {
      const all = library();
      if (!file().rev && all) {
        await edit({ kind: "moveIn", shortcuts: all });
        for (const p of parts) got(p.id);
        return;
      }
      for (const p of parts) {
        await edit({ kind: "add", shortcut: p.what as Shortcut });
        got(p.id);
      }
    },
    copy: (part, id) => [{ of: part.id, part: { id, what: { ...(part.what as Shortcut), id } } }],
    drop: () => localStorage.removeItem(key(id)),
  };
}

/** What a person wrote in a change, each by the field it is for. */
function wordsIn(change: Edit): Record<string, string> {
  if (change.kind !== "add" && change.kind !== "change") return {};
  const id = change.kind === "add" ? change.shortcut.id : change.id;
  const { steps, ...fields } = change.kind === "add" ? change.shortcut : change.after;
  const before = change.kind === "change" ? change.before.steps : undefined;
  const words: Record<string, string> = {};
  for (const [field, value] of Object.entries(fields)) {
    if (typeof value === "string" && value && !["id", "icon", "format"].includes(field)) words[`${id}/${field}`] = value;
  }
  const unmatched = before?.filter((old, i) => !same(old, steps?.[i])) ?? [];
  steps?.forEach((step, i) => {
    // Steps have no ids. Moving a step doesn't change its words.
    if (same(before?.[i], step)) return;
    const match = unmatched.findIndex((old) => same(old, step));
    if (match >= 0) {
      unmatched.splice(match, 1);
      return;
    }
    const old = before?.length === steps.length ? before[i] : undefined;
    for (const [field, value] of Object.entries(step)) {
      if (typeof value !== "string" || !value || ["kind", "by", "what", "from"].includes(field)) continue;
      if (old?.kind === step.kind && Reflect.get(old, field) === value) continue;
      words[`${id}/steps/${i}/${step.kind}/${field}`] = value;
    }
  });
  return words;
}

/** How often a change goes out in all while nobody says what became of it: one the backend breaks on would never end. */
const TRIES = 3;

export function useHosted(id: string, worker: LiveWorker, moveIn: boolean) {
  // What a page sent while disconnected is sent by the next one. A change says what it saw, so one that comes late is refused where somebody changed the same.
  const unsent = useKeepUnsent<Commands>(worker, ({ params: [change] }, answer) => (answer ? undefined : wordsIn(change)));
  const [transport] = useState(() => cloudTransport<Library, Commands>(worker));
  const { state, getState, commands, invoke, outbox, connection } = useStatewire<Library | undefined, Commands>({ transport, optimistic, ...unsent.keeps });
  const sendMove = useMoveSend({ invoke, outbox, connection });
  const moved = useMoveIn(!!state && moveIn, () => [moveOf(id, worker.id, getState as () => Library, (change) => sendMove("edit", change))], MOVE_WORDS);
  /** The last change this page sent of each field of a shortcut, by both names: what it makes of it, and `over`, once nothing more comes of it. */
  const last = useRef(new Map<string, { n: number; to: unknown; over?: Promise<void> }>()).current;
  /** The newest of them that the file has, by its number. */
  const had = useRef(new Map<string, number>()).current;
  const count = useRef(0);
  /**
   * A change nobody answered (the file restarted, the line broke) may be in the file. It goes again as it is: the file does
   * nothing where it has it already (edited), and takes a later one, made over this one, only after it.
   */
  function edit(change: Edit): Promise<{ rev: number }> {
    if (change.kind !== "change") return send(change);
    const n = ++count.current;
    const names = Object.keys(change.after).map((field) => `${change.id}/${field}`);
    const earlier = names.flatMap((name) => last.get(name)?.over ?? []);
    const sent = send(change, n, earlier);
    const over = sent.then(
      () => names.forEach((name) => had.set(name, Math.max(n, had.get(name) ?? 0))),
      () => {},
    );
    names.forEach((name, i) => last.set(name, { n, to: Object.values(change.after)[i], over }));
    void over.then(() => names.forEach((name) => last.get(name)!.n === n && delete last.get(name)!.over));
    return sent;
  }
  /** `n`: its number. `earlier`: those of the same fields that weren't over when it went out. */
  async function send(change: Edit, n = 0, earlier: Promise<void>[] = []): Promise<{ rev: number }> {
    for (let tries = 1; ; tries++) {
      try {
        return await commands.edit(change);
      } catch (e) {
        const did = carriedOut(e);
        if (did === "no" || (did && tries >= TRIES) || (!did && change.kind !== "change")) throw e;
        if (change.kind !== "change") continue;
        // Refused, maybe as an earlier one hadn't reached the file: that one has gone again by then, and so does this one.
        const final = !did && !earlier.length;
        if (!did) await Promise.all(earlier.splice(0));
        const { id, before } = change;
        // Not a field the file has a later one of, or a later one puts back as it was: this one would undo it. Refused for
        // good, not one a later one went out for at all: its answer tells of both.
        const done = (field: string) => {
          const [name, by] = [`${id}/${field}`, last.get(`${id}/${field}`)!];
          return (had.get(name) ?? 0) > n || (by.n > n && (final || same(by.to, before[field as keyof typeof before])));
        };
        const left = <T extends object>(values: T) => Object.fromEntries(Object.entries(values).filter(([field]) => !done(field))) as T;
        const after = left(change.after);
        if (final && Object.keys(after).length === Object.keys(change.after).length) throw e;
        if (!Object.keys(after).length) return { rev: getState()?.rev ?? 0 };
        change = { ...change, before: left(before), after };
      }
    }
  }
  // Shown once what is here went in or the person is asked: a change made before that would count as the file's own.
  const [shown, setShown] = useState(!moveIn);
  if (!shown && state && !moved.moving) setShown(true);
  return { state: shown ? state : undefined, connection, edit, problem: "", moved, unsent };
}

/** A file with no host yet. Edits across tabs take turns by a lock, and each reads the latest copy; one saved as the page is left can't wait for it. */
export function useDevice(id: string, local: Library) {
  const [state, setState] = useState(local);
  const [problem, setProblem] = useState("");
  const pending = useRef(0);
  /** Whether this browser had the library. Gone after that, it moved into a file or was deleted there. */
  const had = useRef(false);
  const [gone, setGone] = useState(false);
  const { note, close, refused } = useUnkeptNote("file", gone ? "gone" : undefined);
  function refresh() {
    if (pending.current) return;
    try {
      const now = cached(id);
      setProblem("");
      // What is on screen stays: the examples in its place would read as the person's own being lost.
      if (!now && had.current) return;
      had.current = !!now;
      setState(now ?? initial);
    } catch (e) {
      setProblem(message(e));
    }
  }
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === key(id) || e.key === null) refresh();
    };
    window.addEventListener("storage", onStorage);
    refresh();
    return () => window.removeEventListener("storage", onStorage);
  }, [id]);

  /** `leaving`: the page is hidden or going and may never come back, so its save can't wait for the lock. */
  async function edit(input: Edit, leaving = false) {
    // Show each keystroke before the lock is granted. The last writer picks up other tabs' edits too.
    const shown = edited(state, input);
    setState(shown);
    pending.current++;
    try {
      const save = () => {
        const now = cached(id);
        // Not put back: it would be offered to the account again, with what was deleted there (alto-ui/shared-kept).
        if (!now && had.current) {
          setGone(true);
          refused();
          return { rev: shown.rev };
        }
        const next = edited(now ?? initial, input);
        localStorage.setItem(key(id), JSON.stringify(next));
        had.current = true;
        return { rev: next.rev };
      };
      return leaving ? save() : await navigator.locks.request(key(id), save);
    } finally {
      pending.current--;
      refresh();
    }
  }
  return { state, edit, problem, gone, unsent: { toasts: note ? [note] : [], close } };
}

/** Hands the person a file: `name` with `ending` (".txt"). */
export function download(name: string, ending: string, contents: string, type: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([contents], { type }));
  link.download = saveName(name, ending, "Shortcut");
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function watchRemoved() {
  return alto.onLiveFileRemoved(async (ids) => {
    for (const id of ids) localStorage.removeItem(key(id));
  });
}
