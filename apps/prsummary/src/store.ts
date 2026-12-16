// Where PR Summaries keeps the person's summaries and the GitHub token they pasted (the fallback while appOS has no
// GitHub): their file's LiveWorker on their host (backend/index.ts), the token sealed there. This origin's storage is
// only a cache (Safari wipes it at every quit), so appOS moves a file on this device to the person's host as soon as one
// takes it, and what this browser kept from before moves into it, then leaves here. Signed out, the
// summaries stay in this browser's localStorage and appOS's copy of it (appos.keep), which outlasts a Safari quit, and a
// token pasted then is kept in memory only: a secret is never kept in plain storage.
import { appos, CloudError, type LiveWorker } from "@assistant-ui/appos";
import { sameRef, type Saved } from "./saved";

export { sameRef, type Saved };

const TOKEN = "prsummary:github-token";
const SUMMARIES = "prsummary:summaries";
const MAX = 100;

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

const newer = (entry: Saved, replacing: Saved | undefined) => (p: Saved) =>
  sameRef(p.ref, entry.ref) && (p.read ?? p.at) > (entry.read ?? entry.at) && !(replacing && p.key === replacing.key && p.at === replacing.at);

/** Signed out: the summaries in this browser, the token in memory for this launch (an old one kept here is read). */
function browserStore(): Store {
  let token = localStorage.getItem(TOKEN) ?? "";
  const change = (fn: (list: Saved[]) => Saved[]) => {
    const next = fn(kept()).slice(0, MAX);
    const json = JSON.stringify(next);
    localStorage.setItem(SUMMARIES, json);
    appos.keep(SUMMARIES, json);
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

/**
 * What this browser kept from before the file moved to a host goes into it (oldest first), then leaves here, once the
 * file lists every one (or a newer summary of its PR). A put is the same however often it runs.
 */
async function moveIn(store: Store) {
  const list = kept();
  let inFile: Saved[] = [];
  for (const s of [...list].reverse()) inFile = await store.put(s);
  if (list.length && list.every((s) => inFile.some((f) => f.key === s.key || (sameRef(f.ref, s.ref) && (f.read ?? f.at) >= (s.read ?? s.at))))) {
    localStorage.removeItem(SUMMARIES);
    appos.keep(SUMMARIES, null);
  }
  const token = localStorage.getItem(TOKEN);
  if (token) {
    if (!(await store.token())) await store.setToken(token);
    localStorage.removeItem(TOKEN);
  }
}

/** Puts back the summaries appOS kept (appos.keep) when this browser lost them: Safari wipes its storage at every quit. */
async function restore() {
  if (localStorage.getItem(SUMMARIES) !== null) return;
  const copy = (await appos.kept([SUMMARIES]).catch(() => undefined))?.[SUMMARIES];
  if (copy !== undefined) localStorage.setItem(SUMMARIES, typeof copy === "string" ? copy : await copy.text());
}

/** The store of the file this frame runs: its LiveWorker once it's on a host, else this browser. */
export async function openStore(): Promise<Store> {
  let file;
  try {
    file = await appos.liveFile();
  } catch (e) {
    // Outside appOS (vite dev): this browser.
    if (e instanceof CloudError && e.code === "no-shell") return browserStore();
    throw e;
  }
  await restore();
  const actor = file?.actor;
  if (!actor) return browserStore();
  const worker = await appos.liveWorkers.open(actor);
  const store = fileStore(worker);
  // Only into the person's own file, never one shared with them. Each summary stays here until the file has it, so a
  // move cut short finishes on the next open; one done leaves nothing here to move again.
  if (worker.roles.includes("owner"))
    await moveIn(store).catch((e: unknown) => console.error("[prsummary] couldn't move this browser's summaries into the file; they stay here:", e));
  return store;
}
