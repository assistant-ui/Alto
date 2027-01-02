// The shell's own agents for a file: the person's live agent sessions that have a tab's file open, and adding or
// removing one from Alto's UI (the tab's menu, layout.tsx, and the agents pinned to the top bar, pinned-agents.tsx).
// The same calls an app's alto.agents makes (agent-start.ts), without its sheets: the person picks here, in Alto's own
// menu. A session started or joined here has the file open as editor and its agent hears it (its channel), as
// alto.agents.start and attach do.
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { getApp, onAppsChanged } from "../../apps/records/store";
import type { InstalledApp } from "../../apps/records/model";
import { guestOf, useAccount } from "../../account/session";
import { getLiveFile, onLiveFilesChanged } from "../../files/livefile/records";
import { liveFileTitle } from "../../files/livefile/names";
import { parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { isBuiltinId } from "../../shell/tabs/tab-ids";
import { attachPicked, listSessions, onSessionsChanged, readHosts, setPinned, startOnHost, type AgentbaseHostView, type PlacedSession } from "./session-client";
import { closeFile, tellLeft } from "./session-pair";
import { isFile, lastPick, seen, type AgentsFile, type AppAgentSession } from "./agent-start";

/** A tab's file that runs as a LiveWorker (on any host): its app and its LiveWorker. Sessions open only the cloud's (inCloud). */
export interface TabFile {
  app: InstalledApp;
  lw: string;
  /** As its tab shows it. */
  name: string;
}
/** Whether they are the same file, name and build. Every read of an app makes a new object, so the objects say nothing. */
const sameTabFile = (a: TabFile | undefined, b: TabFile | undefined): boolean =>
  a === b || (!!a && !!b && a.lw === b.lw && a.name === b.name && a.app.id === b.app.id && a.app.hash === b.app.hash && a.app.runsOn === b.app.runsOn && a.app.fromLink === b.app.fromLink);

/** The file tab `id` runs, as a TabFile; undefined for a built-in tab, a file on this device only or a workspace. */
async function tabFile(id: string): Promise<TabFile | undefined> {
  if (isBuiltinId(id)) return undefined;
  const g = await getLiveFile(id);
  if (g?.kind !== "cloud" || !g.actor || g.actors) return undefined;
  const app = await getApp(g.app);
  return app ? { app, lw: g.actor, name: liveFileTitle(g, app) } : undefined;
}

/** Each tab's file as last read, so a component that reads it next (the tab's menu) has it from its first paint. */
const lastFile = new Map<string, TabFile>();
const fileWatches = new Map<string, (fn: () => void) => () => void>();

/** The tab, its menu and the pinned agents share one read so they can't overwrite each other's results. */
function watchFile(id: string, fn: () => void) {
  const existing = fileWatches.get(id);
  if (existing) return existing(fn);

  const readers = new Set<() => void>();
  let turn = 0;
  const sync = () => {
    const mine = ++turn;
    void tabFile(id).then(
      (next) => {
        if (mine !== turn || !readers.size) return;
        if (sameTabFile(lastFile.get(id), next)) return;
        if (next) lastFile.set(id, next);
        else lastFile.delete(id);
        for (const tell of readers) tell();
      },
      () => {},
    );
  };
  sync();
  const offApps = onAppsChanged(sync);
  const offFiles = onLiveFilesChanged(sync);
  const subscribe = (tell: () => void) => {
    readers.add(tell);
    return () => {
      readers.delete(tell);
      if (readers.size) return;
      offApps();
      offFiles();
      fileWatches.delete(id);
    };
  };
  fileWatches.set(id, subscribe);
  return subscribe(fn);
}

/** The file tab `id` runs (tabFile), read again as apps and files change; null while there is none. */
export function useTabFile(id: string): TabFile | null {
  const subscribe = useCallback((tell: () => void) => watchFile(id, tell), [id]);
  const get = () => lastFile.get(id) ?? null;
  return useSyncExternalStore(subscribe, get, get);
}

/** Only a file in the Alto cloud opens in a session (workers/cloud/agents/sessions/routes.ts). */
export const inCloud = (file: TabFile | null): file is TabFile => !!file && parseLiveWorkerId(file.lw)?.host === "cloud";

/** The person's sessions and hosts, as last read: one read for every tab, again as a host says they changed. */
interface Known {
  sessions: PlacedSession[];
  hosts: AgentbaseHostView[];
  mayAdd?: boolean;
}
let known: Known = { sessions: [], hosts: [] };
/** Whether they were read since the page loaded: the pinned agents read them once at the start. */
let read = false;
/** The last read of them didn't end well. */
let unread = false;
const listeners = new Set<() => void>();
let stopWatch: (() => void) | undefined;
/** What watches the sessions now: each tab with a file in the Alto cloud shown, and the pinned agents while any are. */
let watching = 0;
let reading: Promise<void> | undefined;
let again = false;

/** Reads the sessions and hosts again (one read at a time; a change during it reads once more). */
export function refresh(): Promise<void> {
  if (reading) {
    again = true;
    return reading;
  }
  reading = (async () => {
    try {
      const [{ sessions }, { hosts, mayAdd }] = await Promise.all([listSessions(), readHosts()]);
      known = { sessions, hosts, mayAdd };
      read = true;
      unread = false;
      for (const l of listeners) l();
    } catch {
      // Unread now (signed out, offline): the next change or the slow read tells it.
      unread = true;
      known = { ...known };
      for (const l of listeners) l();
    } finally {
      reading = undefined;
      if (again) {
        again = false;
        void refresh();
      }
    }
  })();
  return reading;
}

/** One more (or one fewer) of what watches the sessions: the first starts the watch and reads them, the last stops it. */
function watch(on: boolean) {
  watching += on ? 1 : -1;
  if (watching > 0 && !stopWatch) {
    stopWatch = onSessionsChanged(() => void refresh());
    void refresh();
  } else if (watching === 0 && stopWatch) {
    stopWatch();
    stopWatch = undefined;
  }
}

function listen(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

function subscribe(fn: () => void) {
  const off = listen(fn);
  watch(true);
  return () => {
    off();
    watch(false);
  };
}
const none = () => known;
const noop = () => () => {};

/** The person's sessions and hosts, watched while a tab with a file in the Alto cloud shows them. */
function useKnown(file: TabFile | null): Known {
  // Without an account there are none.
  const guest = !!guestOf(useAccount());
  return useSyncExternalStore(inCloud(file) && !guest ? subscribe : noop, none, none);
}

const asFile = (f: TabFile): AgentsFile => ({ lw: f.lw });

/** What a tab's menu and mark show of its file's agents: the sessions with it open, the others, and the person's hosts, online and offline. */
export interface FileAgents {
  attached: AppAgentSession[];
  others: AppAgentSession[];
  hosts: AgentbaseHostView[];
  offline: AgentbaseHostView[];
  /** The person may connect a computer; undefined while unread. */
  mayAdd: boolean | undefined;
}

export function useFileAgents(file: TabFile | null): FileAgents | null {
  const { sessions, hosts, mayAdd } = useKnown(file);
  if (!inCloud(file)) return null;
  const f = asFile(file);
  const has = (s: PlacedSession) => s.files.some((x) => isFile(x, f));
  return {
    attached: sessions.filter(has).map((s) => seen(s, hosts, f)),
    others: sessions.filter((s) => !has(s)).map((s) => seen(s, hosts, f)),
    hosts: hosts.filter((h) => h.online),
    offline: hosts.filter((h) => !h.online),
    mayAdd,
  };
}

/** The file open in session `id` (as editor at most), its agent hearing it too, as alto.agents.attach does. `told`: as attachPicked takes it. */
export async function addToSession(file: TabFile, id: string, told: string | undefined): Promise<void> {
  const find = () => known.sessions.find((x) => x.id === id);
  const s = find() ?? (await refresh(), find());
  // Not known: nobody could say whether this file started it.
  if (!s) throw new Error("It ended, or Alto can't read it right now.");
  // Of this file, whichever file the caller saw the session for.
  await attachPicked(seen(s, known.hosts, asFile(file)), { app: file.app.bundleId, lw: file.lw, name: file.name, role: "editor" }, told);
  await refresh();
}

/**
 * A new session on `host` with the file open, as alto.agents.start makes one, named `name`: in the folder last picked
 * there (the start sheet's), else a new one in the host's folder. Its agent gets no first words; it hears the file.
 */
export async function startWithFile(file: TabFile, host: string, name: string, asksThere = false): Promise<string> {
  const last = lastPick();
  const made = await startOnHost({ host, asksThere, known: known.hosts.find((h) => h.id === host), prompt: "", name, ...(last.host === host && last.folder ? { folder: last.folder } : {}), open: { app: file.app.bundleId, lw: file.lw, name: file.name, role: "editor" } });
  await refresh();
  return made.id;
}

/** A session pinned to the top bar: how it shows (AppAgentSession), and whether `file` is open in it. */
export interface PinnedAgent {
  session: AppAgentSession;
  here: boolean;
}

/**
 * The person's live sessions in the Alto cloud pinned to the top bar, in the order they were pinned, and for each
 * whether `file` (the tab shown) is open in it. Read once as the page starts (`signedIn`), and watched while any is
 * pinned, so their agents' states stay live.
 */
export function usePinnedAgents(signedIn: boolean, file: TabFile | null): PinnedAgent[] {
  const { sessions, hosts } = useSyncExternalStore(signedIn ? listen : noop, none, none);
  useEffect(() => {
    if (signedIn && !read) void refresh();
  }, [signedIn]);
  const pinned = signedIn ? sessions.filter((s) => s.pinned !== undefined && s.ended === undefined && s.where === undefined).sort((a, b) => a.pinned! - b.pinned!) : [];
  const any = pinned.length > 0;
  useEffect(() => {
    if (!any) return;
    watch(true);
    return () => watch(false);
  }, [any]);
  const f = inCloud(file) ? asFile(file) : undefined;
  return pinned.map((s) => ({ session: seen(s, hosts, f ?? { lw: "" }), here: !!f && s.files.some((x) => isFile(x, f)) }));
}

/** The person's live sessions in the Alto cloud, read again as `on` turns true: Search finds them by name. */
export function useLiveSessions(on: boolean): { sessions: PlacedSession[]; /** They are being read. */ coming: boolean; /** They can't be read now. */ failed: boolean } {
  const { sessions } = useSyncExternalStore(on ? listen : noop, none, none);
  // Whether the read this search began is over: one from before may lack a session made since, or have failed.
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!on) return;
    let stale = false;
    setDone(false);
    void refresh().then(() => !stale && setDone(true));
    return () => void (stale = true);
  }, [on]);
  return { sessions: on ? sessions.filter((s) => s.ended === undefined && s.where === undefined) : [], coming: on && !done, failed: on && done && unread };
}

/** Session `id` pinned to the top bar, or not; the bar shows it once read again. */
export async function pin(id: string, on: boolean): Promise<void> {
  await setPinned(id, on);
  await refresh();
}

/** The file closed in session `id`, as alto.agents.detach does; the person is told what is still open on their other server. */
export async function removeFromSession(file: TabFile, id: string): Promise<void> {
  const f = asFile(file);
  const open = known.sessions.find((s) => s.id === id)?.files.find((x) => isFile(x, f));
  const done = open && (await closeFile(undefined, id, open));
  tellLeft(done?.left ?? []);
  await refresh();
  if (done?.no) throw done.no;
}
