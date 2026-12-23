import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { useEffect, useRef, useState } from "react";
import { examples, readShortcuts, type Library, type Shortcut } from "./model";

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Store = {
  initial: Library;
  worker?: LiveWorker;
  save: (shortcuts: Shortcut[], rev: number) => Promise<number>;
};

const key = (id: string) => "shortcuts:" + id;
alto.onLiveFileRemoved(async (ids) => {
  for (const id of ids) localStorage.removeItem(key(id));
});

function cached(id: string): Library | undefined {
  const text = localStorage.getItem(key(id));
  if (text === null) return;
  const { shortcuts, rev } = JSON.parse(text);
  if (!Number.isSafeInteger(rev) || rev < 0) throw new Error("This device’s shortcut cache is damaged.");
  return { shortcuts: readShortcuts(shortcuts), rev };
}

export async function openLibrary(): Promise<Store> {
  const file = await alto.liveFile().catch((e: unknown) => {
    if (e instanceof CloudError && e.code === "no-shell" && window.parent === window) return { id: "standalone", actor: undefined };
    throw e;
  });
  if (!file) throw new Error("Open Shortcuts from Home to choose a file.");
  const { id, actor } = file;
  if (!actor) {
    return {
      initial: cached(id) ?? { shortcuts: examples, rev: 0 },
      async save(shortcuts, rev) {
        if ((cached(id)?.rev ?? 0) !== rev) throw new Error("Another tab changed these shortcuts. Export your edits before reloading.");
        localStorage.setItem(key(id), JSON.stringify({ shortcuts, rev: rev + 1 }));
        return rev + 1;
      },
    };
  }
  const worker = await alto.liveWorkers.open(actor);
  const save = (shortcuts: Shortcut[], rev: number) => worker.call<number>("save", shortcuts, rev);
  let initial = await worker.call<Library>("read");
  // A device file moving to its host keeps its id. Never move a cache over an edited file.
  if (file.kind === "cloud" && worker.roles.includes("owner")) {
    const local = cached(id);
    if (local && initial.rev === 0) initial = { shortcuts: local.shortcuts, rev: await save(local.shortcuts, 0) };
    if (local && JSON.stringify(local.shortcuts) === JSON.stringify(initial.shortcuts)) localStorage.removeItem(key(id));
  }
  return { initial, worker, save };
}

/** Only one save in flight. Typing meanwhile replaces the pending snapshot, never the acknowledged revision. */
export function useLibrary(store: Store) {
  const [shortcuts, setShortcuts] = useState(store.initial.shortcuts);
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const current = useRef({ rev: store.initial.rev, saved: store.initial.shortcuts, latest: store.initial.shortcuts, busy: false });

  async function flush() {
    const state = current.current;
    if (state.busy) return;
    state.busy = true;
    setSaving(true);
    setProblem("");
    try {
      while (state.latest !== state.saved) {
        const sent = state.latest;
        state.rev = await store.save(readShortcuts(sent), state.rev);
        state.saved = sent;
      }
    } catch (e) {
      setProblem(message(e));
    } finally {
      state.busy = false;
      setSaving(false);
    }
  }

  function change(update: Shortcut[] | ((previous: Shortcut[]) => Shortcut[])) {
    const next = typeof update === "function" ? update(current.current.latest) : update;
    setShortcuts(next);
    current.current.latest = next;
    void flush();
  }

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (current.current.latest !== current.current.saved) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  return { shortcuts, change, saving, problem, retry: flush };
}

export function download(name: string, contents: string, type: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([contents], { type }));
  link.download = name.replace(/[\\/:*?"<>|]/g, "-");
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
