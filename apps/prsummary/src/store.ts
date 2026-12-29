// Where PR Summaries keeps the person's summaries and the GitHub token they pasted (the fallback while Alto has no
// GitHub): their file's LiveWorker on their host (backend/index.ts), the token sealed there. This origin's storage is
// only a cache (Safari wipes it at every quit), so Alto moves a file on this device to the person's host as soon as one
// takes it, and what this browser kept from before moves into it, then leaves here. Signed out, the
// summaries stay in this browser's localStorage, and a token pasted then is kept in memory only: a secret is never
// kept in plain storage.
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import type { MoveIn, MoveWords, Part } from "alto-ui/move-in";
import { MAX, newer, sameRef, type Saved } from "../shared/saved";

export { sameRef, type Saved };

const TOKEN = "prsummary:github-token";
const SUMMARIES = "prsummary:summaries";

export interface Store {
  /** The file's LiveWorker, once it's on a host: its roles say who may change it. None signed out, where anyone may. */
  worker?: LiveWorker;
  /** Every summary, newest first. */
  summaries(): Promise<Saved[]>;
  /** Keeps `entry` in place of its PR's, unless a later read's is there (not `replacing`). Answers the list. */
  put(entry: Saved, replacing?: Saved): Promise<Saved[]>;
  remove(key: string): Promise<Saved[]>;
  token(): Promise<string>;
  setToken(token: string): Promise<void>;
  /** Calls `onChange` with the list when another window changes it; answers the unsubscribe. */
  watch(onChange: (list: Saved[]) => void): () => void;
}

function kept(): Saved[] {
  try {
    const list = JSON.parse(localStorage.getItem(SUMMARIES) ?? "[]");
    return Array.isArray(list) ? list.filter((s): s is Saved => typeof s?.key === "string" && typeof s?.markdown === "string") : [];
  } catch {
    return [];
  }
}

/** Signed out: the summaries in this browser, the token in memory for this launch (an old one kept here is read). */
function browserStore(): Store {
  let token = localStorage.getItem(TOKEN) ?? "";
  const change = (fn: (list: Saved[]) => Saved[]) => {
    const next = fn(kept()).slice(0, MAX);
    localStorage.setItem(SUMMARIES, JSON.stringify(next));
    return next;
  };
  return {
    summaries: async () => kept(),
    put: async (entry, replacing) => change((list) => (list.some(newer(entry, replacing)) ? list : [entry, ...list.filter((p) => !sameRef(p.ref, entry.ref))])),
    remove: async (key) => change((list) => list.filter((p) => p.key !== key)),
    token: async () => token,
    setToken: async (t) => void (token = t),
    watch(onChange) {
      const listener = (e: StorageEvent) => e.key === SUMMARIES && onChange(kept());
      window.addEventListener("storage", listener);
      return () => window.removeEventListener("storage", listener);
    },
  };
}

/** Tells this app's other windows the file's summaries changed. */
const channel = new BroadcastChannel("prsummary");

/** The person's file on their host. */
function fileStore(worker: LiveWorker): Store {
  const said = (list: Saved[]) => (channel.postMessage("changed"), list);
  return {
    worker,
    summaries: () => worker.call<Saved[]>("list"),
    put: async (entry, replacing) => said(await worker.call<Saved[]>("put", entry, replacing && { key: replacing.key, at: replacing.at })),
    remove: async (key) => said(await worker.call<Saved[]>("remove", key)),
    token: () => worker.call<string>("token"),
    setToken: (t) => worker.call<void>("setToken", t),
    watch(onChange) {
      const changed = () => void worker.call<Saved[]>("list").then(onChange, () => {});
      channel.addEventListener("message", changed);
      // Changed on another device while this one looked away.
      const shown = () => document.visibilityState === "visible" && changed();
      document.addEventListener("visibilitychange", shown);
      return () => {
        channel.removeEventListener("message", changed);
        document.removeEventListener("visibilitychange", shown);
      };
    },
  };
}

/** When a summary read its PR. */
const newest = (s: Saved) => s.read ?? s.at;

/**
 * How the summaries this browser kept from before the file moved to a host go into it (alto-ui/move-in), oldest first.
 * A newer one of the same PR there stands for the one here. `heard`: the file's list, after each.
 */
export function moveOf(store: Store, worker: LiveWorker, list: Saved[], heard: (list: Saved[]) => void): MoveIn {
  let there = list;
  const add = async (parts: Part[], got?: (id: string) => void) => {
    for (const { id, what } of parts) {
      const s = what as Saved;
      if (!there.some((f) => f.key === s.key || (sameRef(f.ref, s.ref) && newest(f) >= newest(s)))) {
        if (there.length >= MAX && !there.some((f) => sameRef(f.ref, s.ref))) throw new Error(`A file keeps at most ${MAX} summaries. Remove some first.`);
        heard((there = await store.put(s)));
      }
      got?.(id);
    }
  };
  return {
    key: SUMMARIES,
    to: worker.id,
    read: () => (localStorage.getItem(SUMMARIES) === null ? undefined : { parts: kept().reverse().map((s) => ({ id: s.key, what: s })) }),
    empty: () => !there.length,
    there: (key) => there.find((f) => f.key === key),
    next: (left) => left.slice(0, 10),
    add,
    drop: () => localStorage.removeItem(SUMMARIES),
  };
}

export const MOVE_WORDS: MoveWords = {
  moving: "Moving your summaries from this device…",
  parts: (n) => `${n} ${n === 1 ? "summary" : "summaries"}`,
  file: "this file",
  elsewhere: { text: "Some summaries you made signed out may still be only on this device", detail: "To finish, open the file they were moving into in this browser." },
};

/** A token kept here goes into the file, sealed, which only its owner reads; then it leaves here. */
async function moveToken(store: Store) {
  const token = localStorage.getItem(TOKEN);
  if (!token) return;
  if (!(await store.token())) await store.setToken(token);
  localStorage.removeItem(TOKEN);
}

/** The store of the file this frame runs: its LiveWorker once it's on a host, else this browser. */
export async function openStore(): Promise<Store> {
  let file;
  try {
    file = await alto.liveFile();
  } catch (e) {
    // Outside Alto (vite dev): this browser.
    if (e instanceof CloudError && e.code === "no-shell") return browserStore();
    throw e;
  }
  const actor = file?.actor;
  if (!actor) return browserStore();
  const worker = await alto.liveWorkers.open(actor);
  const store = fileStore(worker);
  // Only the owner has the file's token. The summaries move once the page shows (main.tsx).
  if (worker.roles.includes("owner")) await moveToken(store).catch((e: unknown) => console.error("[prsummary] couldn't move this browser's GitHub token into the file; it stays here:", e));
  return store;
}
