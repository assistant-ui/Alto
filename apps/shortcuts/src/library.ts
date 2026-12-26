import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { useEffect, useRef, useState } from "react";
import { useStatewire, type Statewire } from "statewire";
import { applyEdit, edited, same, type Commands, type Edit } from "./edit";
import { examples, readShortcuts, type Library } from "./model";

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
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

/** Pending changes are drawn over the newest file until the host accepts or refuses them. */
function optimistic(draft: Library, command: Statewire.Command<Commands>) {
  const [edit] = command.params;
  applyEdit(draft, edit);
}

export function useHosted(id: string, worker: LiveWorker, moveIn: boolean) {
  const [transport] = useState(() => cloudTransport<Library, Commands>(worker));
  const { state, commands, connection } = useStatewire<Library | undefined, Commands>({ transport, optimistic });
  const [moving, setMoving] = useState(moveIn);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    if (!moving || !state) return;
    async function move(library: Library) {
      const local = cached(id);
      if (!local) return;
      if (!library.rev) await commands.edit({ kind: "moveIn", shortcuts: local.shortcuts });
      else if (!same(library.shortcuts, local.shortcuts)) throw new Error("This file already has edits. Its separate device copy is still on this device.");
      if (cached(id)?.rev === local.rev) localStorage.removeItem(key(id));
    }
    void move(state)
      .catch((e) => setProblem(message(e)))
      .finally(() => setMoving(false));
  }, [!!state, moving]);
  return { state: moving ? undefined : state, connection, edit: commands.edit, problem };
}

/** A file with no host yet. Serialize edits across tabs and always read the latest copy inside the lock. */
export function useDevice(id: string, local: Library) {
  const [state, setState] = useState(local);
  const [problem, setProblem] = useState("");
  const pending = useRef(0);
  function refresh() {
    if (pending.current) return;
    try {
      setState(cached(id) ?? initial);
      setProblem("");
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

  async function edit(input: Edit) {
    // Show each keystroke before the lock is granted. The last writer picks up other tabs' edits too.
    setState(edited(state, input));
    pending.current++;
    try {
      return await navigator.locks.request(key(id), () => {
        const next = edited(cached(id) ?? initial, input);
        localStorage.setItem(key(id), JSON.stringify(next));
        return { rev: next.rev };
      });
    } finally {
      pending.current--;
      refresh();
    }
  }
  return { state, edit, problem };
}

export function download(name: string, contents: string, type: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([contents], { type }));
  link.download = name.replace(/[\\/:*?"<>|]/g, "-");
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function watchRemoved() {
  return alto.onLiveFileRemoved(async (ids) => {
    for (const id of ids) localStorage.removeItem(key(id));
  });
}
