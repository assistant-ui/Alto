// @assistant-ui/appos: what an app's frame uses to reach its LiveWorkers
// (apps/examples/gallery/docs/01-spec/08-live-workers.md), and to know its own version.
//
//   import { appos } from "@assistant-ui/appos";
//   const { id } = await appos.liveWorkers.create("Board"); // on the user's default host
//   const board = await appos.liveWorkers.open(id);
//   await board.call("addStroke", stroke);              // RPC to a method of the class
//   await board.fetch("/hello");                        // the class's fetch()
//   await appos.share(id);                              // appOS's Share sheet: people and links
//
// The backend has no URL of the app's own: `backend.fetch` and `backend.connect` reach it. The app's data (a file's
// routes, its server's) goes straight from this frame to the host it reaches (callTarget: the file's host, or the
// shell's own for the app's server), with the app's own token from that host's broker (DBAT), so appOS's shell never
// carries it. appOS's controls (controlCall: the app's files, a file's info, people, room and upgrade, and what only
// the shell does) go over a MessagePort to the shell, which answers or sends them on itself. `backend.token()` gives
// the app its token, for a backend outside appOS.
//
// Light or dark comes from the shell too, as plain prefers-color-scheme (the
// frame's CSS color-scheme): style with @media or light-dark(), read it with
// matchMedia. Nothing here for it.
//
// Another app's page can live in this one (appos.embed), and so can a file, in the app that opens it
// (appos.embedFile), and this one tells them what is selected (appos.setSelection):
//   const composer = appos.embed(slot, "did:web:…:board", "/composer");   // the Board's composer, in `slot`
//   const week = appos.embedFile(slot, "https://…/simon/team.cal");       // that calendar, live, read-only, in Calendar
//   appos.setSelection({ address, lines: [12, 14], text });               // it quotes what is selected here
// The shown page reads it with appos.onSelection(fn).
import { upgradeSheet } from "./update-text.ts";
import { cliInstallLine } from "./cli-line.ts";
import { LanguageModel } from "./language-model.ts";
import { NO_CHECKED_PARENT, parentOrigin } from "./parent-origin.ts";
import { askBroker, callTarget, controlCall, DbatError, directFetch, directHost, directSocket, hostOrigin, withConnect, type BrokerInfo, type CallTarget, type DirectBackend } from "./dbat.ts";
import { oauthSnapshot, type OAuthClient, type OAuthState } from "./oauth.ts";

export type { OAuthClient, OAuthState } from "./oauth.ts";

export { LanguageModel } from "./language-model.ts";
export type {
  Availability as LanguageModelAvailability,
  CallUsage as LanguageModelCallUsage,
  CreateOptions as LanguageModelCreateOptions,
  Input as LanguageModelInput,
  Message as LanguageModelMessage,
  Params as LanguageModelParams,
  PromptOptions as LanguageModelPromptOptions,
  Tool as LanguageModelTool,
  Usage as LanguageModelUsage,
} from "./language-model.ts";

const VERSION_KEY = "appos:version";
/** The longest string the shell keeps as one (appos.keep): workers/dashboard/src/lib/kept.ts MAX_CHARS. */
const KEPT_CHARS = 1024 * 1024;
/** Request bodies through the handle, like the cloud's own cap. */
const MAX_BODY = 1024 * 1024;

export class CloudError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: Record<string, unknown>;
  constructor(code: string, message: string, status = 0, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "CloudError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/**
 * Whether a call that failed with `e` may work if sent again: the network failed (fetch's TypeError, "unreachable",
 * "timeout") or the host had a passing problem (5xx). A refusal (4xx: a viewer's write, a LiveWorker's own error) or a
 * full store (507) fails the same way every time, so the page shows its message and keeps what it couldn't save.
 */
export function isRetryable(e: unknown): boolean {
  if (e instanceof TypeError) return true;
  if (!(e instanceof CloudError)) return false;
  if (e.status) return e.status >= 500 && e.status !== 507;
  return e.code === "unreachable" || e.code === "timeout";
}

// --- The shell, over postMessage

/** Whether a message is the shell's: from this frame's parent, on the parent's origin as parentOrigin says it. */
function fromShell(e: MessageEvent, origin = parentOrigin()): boolean {
  return e.source === window.parent && (!origin || e.origin === origin);
}

let seq = 0;

/** This app's origin proof (the sandbox's /__appos/proof): its DID and chain. */
async function originProof(): Promise<{ did: string; chain: string }> {
  const proof = (await fetch("/__appos/proof")
    .then((r) => (r.ok ? r.json() : undefined))
    .catch(() => undefined)) as { did?: string; chain?: string } | undefined;
  if (!proof?.did || !proof.chain) throw new CloudError("no-proof", "This copy of the app isn't on an origin appOS can vouch for, so it can't prove which app it is.");
  return { did: proof.did, chain: proof.chain };
}

/**
 * Takes the whole tab to a sign-in's start (liveWorker.oauth's signIn: the host's /dbcr/<DID>/start). appOS adds its
 * way back (its /dbcr/callback and which window to reopen), after asking the person; a no rejects with "declined".
 * From the tap itself, else "needs-user-gesture". Outside appOS it goes there itself.
 */
async function signInRedirect(url: string): Promise<void> {
  if (window.parent === window) {
    location.assign(url);
    return;
  }
  await ask("appos:sign-in-redirect", { url }, PERSON_MS);
}

/**
 * How long a request waits when appOS asks the person first (a sign-in, a permission, a connection, an install): they
 * take their time, and the shell answers once they decide or cancel, so it never times out while the dialog is up.
 */
const PERSON_MS = 24 * 3600_000;

/** Asks the appOS shell; it answers only frames it opened, on their own origin. */
function ask<T>(
  type: string,
  data: Record<string, unknown> = {},
  timeoutMs = 20_000,
  transfer: Transferable[] = [],
): Promise<T> {
  if (window.parent === window) return Promise.reject(new CloudError("no-shell", "Open this app from appOS."));
  const id = `${Date.now()}-${++seq}`;
  const origin = parentOrigin();
  // appOS's agent checked no parent here: the page framing this one is nobody's shell.
  if (origin === NO_CHECKED_PARENT) return Promise.reject(new CloudError("no-shell", "appOS couldn't check the page this app runs in."));
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      removeEventListener("message", onMessage);
      reject(new CloudError("timeout", `appOS did not answer ${type}.`));
    }, timeoutMs);
    const onMessage = (e: MessageEvent) => {
      if (!fromShell(e, origin)) return;
      const d = e.data as { type?: string; id?: string; error?: string; message?: string } | null;
      if (d?.type !== `${type}:reply` || d.id !== id) return;
      clearTimeout(timer);
      removeEventListener("message", onMessage);
      // The shell may add details (version, build, hash) next to the code.
      if (d.error) reject(new CloudError(d.error, d.message ?? d.error, 0, d as Record<string, unknown>));
      else resolve(d as T);
    };
    addEventListener("message", onMessage);
    // The request carries nothing secret; the answer goes to this origin only.
    window.parent.postMessage({ type, id, ...data }, origin ?? "*", transfer);
  });
}

/** Tells the shell something it doesn't answer (appos:badge). Outside a shell, nothing. */
function tell(type: string, data: Record<string, unknown>) {
  if (window.parent === window) return;
  try {
    window.parent.postMessage({ type, ...data }, parentOrigin() ?? "*");
  } catch {
    // A parent that went away.
  }
}

interface Hello {
  did: string;
  /** The app's name, as appOS shows it: its manifest's (short_name, name), else its page's <title>. */
  name?: string;
  /** The manifest's display version. */
  version: string;
  /** appos.build, when the app has builds: what orders versions. */
  build?: number;
  /** The live file this frame runs (the wire name is still `grain`). Missing when this frame was opened without a file. */
  grain?: LiveFile;
  /** Local live files of this app deleted since it last ran. */
  removed?: string[];
  /** CSS px of the shell's own chrome over the start of the app's header; absent is 0 (appos.markSpace()). */
  markSpace?: number;
  /**
   * This frame is a page another app shows (appos.embed): which app. `role: "viewer"`: a file it shows
   * (appos.embedFile), read-only, whatever the person's role; this frame's own calls say so too (DirectBackend.cap).
   */
  embedded?: { app: { did: string; name: string }; role?: "viewer" };
  /** What is selected in that app now. */
  selection?: EmbeddedSelection | null;
  /** A site runs this frame (appos-host's embed), not appOS (appos.onSite). */
  site?: true;
  /** Where the host's DBAT broker is (backend.token()): its frame name in the shell and the host's origin. */
  dbat?: BrokerInfo;
}

/** What is selected in an app (appos.setSelection): the words, and where they are. */
export interface Selection {
  /** Where the text is: the file's address, or the app's own link to the document in it. No spaces. */
  address: string;
  /** The first and last line of it there, counting from 1. */
  lines?: [number, number];
  text: string;
}
/** What is selected in the app that shows this page, with that app as the shell names it (appos.onSelection). */
export interface EmbeddedSelection extends Selection {
  app: { did: string; name: string };
}

/** One file in appos.files.all(): where it is and what it is, never its data. */
export interface IndexedFile {
  key: string;
  title: string;
  /** `ext`: the app's appos.extension, shown after the name; never part of it. */
  app: { did: string; name: string; icon?: string; ext?: string };
  /** "device", "cloud" or a host's name. */
  host: string;
  hostLabel: string;
  /** Where it is stored, in words. */
  location: string;
  size?: number;
  /** When it was last opened on this device. */
  at?: number;
  shared?: true;
  /** A workspace: how many files it names. */
  workspace?: number;
  /** Its app isn't on this device yet: opening the file gets it. */
  install?: true;
  /** Open to the web (appos.requestOpenWeb()); the Files app closes it with appos.files.closeOpenWeb(key). */
  openWeb?: true;
  /** The user's role in it, when its host says. The owner renames, moves, shares and deletes it. */
  role?: "owner" | "editor" | "viewer";
  /** The folder it is in on its host, by id; at the top when absent. */
  folder?: string;
  /** Its address, for whoever may open it: <host>/<owner's handle>/<folders>/<name>.<ext>. */
  url?: string;
  /**
   * The forks of its app that the user made on this device, which it can be forked into (appos.files.fork(key, { into: did })). Only on a
   * file its owner can fork. Absent when there is none.
   */
  forks?: { did: string; name: string }[];
}

/**
 * One of this app's own files (appos.files.list(), appos.files.recent()): what it is and where, never its data. Open
 * it with appos.files.open(file.address).
 */
export interface AppFile {
  name: string;
  /** Its folder's path on its host ("Work/Plans"); "" at the top, and for a file someone shared with the person. */
  folder: string;
  /** Where it is, as people read it: "appOS cloud", "This device" or a host's name. */
  host: string;
  /** When it last changed (ms), to the minute, when its host keeps that (the appOS cloud does). */
  updatedAt?: number;
  /** When the person last opened it on this device (ms). */
  openedAt?: number;
  /** Someone besides its owner is in it, it is someone else's, or it is shared by link. */
  shared: boolean;
  /**
   * Its address (https://<host>/<owner's handle>/<folders>/<name>.<ext>), which changes when it is renamed or moved;
   * or, for a file without one yet (on another host, or on this device), a stand-in only appos.files.open() takes.
   */
  address: string;
}

/** A folder on a host (appos.files.all()). `parent` is "" at the top. */
export interface IndexedFolder {
  id: string;
  host: string;
  name: string;
  parent: string;
}

/**
 * appos.files.all(): every host (this device first), every file and the hosts' folders. A host with `folders`
 * keeps folders and names; one with `trash` moves a deleted file to Trash.
 */
export interface FileIndex {
  hosts: { id: string; label: string; folders?: true; trash?: true }[];
  files: IndexedFile[];
  folders: IndexedFolder[];
}

/** A file in Trash (appos.files.trash()): deleted for good at `purgeAt`. */
export interface TrashedFile {
  key: string;
  title: string;
  app: { did: string; name: string; icon?: string };
  host: string;
  deleted: number;
  purgeAt: number;
}

/**
 * The file this frame runs: one instance of the app. Local live files of one
 * app share its origin's storage, so keep each one's data under its id.
 * The primary live file (the app's first) owns what the origin held before
 * live files existed. A cloud live file is a LiveWorker someone shared: open it with
 * appos.liveWorkers.open(liveFile.actor).
 */
export interface LiveFile {
  id: string;
  kind: "local" | "cloud";
  primary: boolean;
  /** A cloud live file: its LiveWorker's id (the wire name is still `actor`). */
  actor?: string;
  /** A workspace (appos.multiple): the LiveWorkers it names, on any hosts. Open each and merge them. */
  actors?: string[];
  title?: string;
}

/**
 * appos.files.open(): the shell's file picker. This app's files on every host the user is signed in to, and New (on
 * the host the user picks). Resolves to what the user picked or made, or null when they cancelled. Apps with
 * appos.multiple may ask for several; the shell saves them as a workspace. `kind`: one of the app's LiveWorker
 * classes; the sheet lists and makes only files of it. Each file shows the name its LiveWorker's title() method
 * gives, when it has one.
 *
 * appos.files.open(address): opens one of this app's own files (an `address` from appos.files.list() or recent())
 * in its own tab, as App info does, once the shell finds it among this app's files the person can reach. Rejects
 * with CloudError "no-file" for any other address: another app's file, one they can't reach, or nothing.
 */
function openFiles(address: string): Promise<void>;
function openFiles(options?: { multiple?: boolean; kind?: string }): Promise<{ ids: string[]; workspace?: string } | null>;
async function openFiles(arg: string | { multiple?: boolean; kind?: string } = {}): Promise<{ ids: string[]; workspace?: string } | null | void> {
  if (typeof arg === "string") {
    await ask("appos:files-open-address", { address: arg }, 60_000);
    return;
  }
  const { multiple = false, kind } = arg;
  try {
    // The user takes their time: no timeout to speak of.
    return await ask<{ ids: string[]; workspace?: string }>("appos:files-open", { multiple, ...(kind ? { kind } : {}) }, 24 * 3600_000);
  } catch (e) {
    if (e instanceof CloudError && e.code === "cancelled") return null;
    throw e;
  }
}

let hello: Promise<Hello> | undefined;
/**
 * What this frame keeps per host its own calls reach (by CallTarget.to: a file, "server" or "site"): where that host's
 * broker is, the app's token from it until a minute before it runs out, and the build that host runs for this app.
 */
interface TargetState {
  broker?: Promise<BrokerInfo | undefined>;
  kept?: { token: string; until: number };
  build?: Promise<string>;
  connect?: Promise<boolean>;
}
const targets = new Map<string, TargetState>();
const stateOf = (t: CallTarget) => {
  let st = targets.get(t.to);
  if (!st) targets.set(t.to, (st = {}));
  return st;
};
/** What names a target to the shell: the file, or the app's server; a site's calls ask nothing of a shell. */
const targetAsk = (t: CallTarget) => ({ to: t.to });

/** Where a call to `path` goes (callTarget), or "no-broker" when there is no host to go to. */
async function targetOf(h: Hello, path: string): Promise<CallTarget> {
  const t = callTarget(h, path, parentOrigin());
  if (!t) throw new CloudError("no-broker", "This appOS has no host to ask for a token, or nobody is signed in.");
  return t;
}

/**
 * Where one of this frame's own calls goes (backend.fetch's data, backend.connect): the host of what it reaches
 * (callTarget), never the page's word for it, with the app's token from that host and the build that host runs.
 * Throws "no-broker" (with the Sign in sheet on the shell's own host) or "wrong-host".
 */
async function directBackend(h: Hello, path: string): Promise<DirectBackend> {
  const target = await targetOf(h, path);
  let broker = await brokerOf(h, target);
  // A host this appOS couldn't reach (a home server the browser keeps it from, say): "Connect <host>", then once more.
  if (!broker && (await connectedHost(h, target))) {
    stateOf(target).broker = undefined;
    broker = await brokerOf(h, target);
  }
  const to = directHost(target, broker);
  if (!to) {
    // The shell's own host names no broker while nobody is signed in: the same sheet as the shell's.
    if (target.host === hostOrigin(parentOrigin()) && !h.site) explain(new CloudError("signed-out", "Sign in to appOS Cloud first.", 401), liveWorkerPathOf(path));
    throw new CloudError("no-broker", "This appOS has no host to ask for a token, or nobody is signed in.");
  }
  if ("refused" in to) {
    appos.reportError("dbat-wrong-host");
    throw new CloudError("wrong-host", "The shell named a broker on another host than the one this call goes to, so the app doesn't send it there.");
  }
  const st = stateOf(target);
  return {
    host: to.host,
    token: async (fresh) => (await dbatToken(fresh, target)).token,
    build: (again) => {
      if (again || !st.build) {
        const asked = ask<{ hash: string }>("appos:dbat-build", { ...targetAsk(target), ...(again ? { again: true } : {}) }, 120_000).then((r) => r.hash);
        asked.catch(() => st.build === asked && (st.build = undefined));
        st.build = asked;
      }
      return st.build;
    },
    version: h.version,
    ...(h.build !== undefined ? { buildNumber: h.build } : {}),
    ...(h.embedded?.role === "viewer" ? { cap: "viewer" as const } : {}),
  };
}

/**
 * Where the broker of a target's host is: the hello's for the shell's own host (or a site's), else the shell's
 * answer the first time the app needs it (appos:dbat-broker): a host no call needs is never looked up. Undefined
 * when there is none.
 */
async function brokerOf(h: Hello, target: CallTarget): Promise<BrokerInfo | undefined> {
  if (h.site) return h.dbat;
  if (target.host === hostOrigin(parentOrigin()) && h.dbat) return h.dbat;
  const st = stateOf(target);
  const asked = (st.broker ??= ask<{ dbat?: BrokerInfo }>("appos:dbat-broker", targetAsk(target), 15_000).then(
    (r) => r.dbat,
    () => undefined,
  ));
  const info = await asked;
  // None this time: the next call asks again (the shell remembers a host that has none).
  if (!info && st.broker === asked) st.broker = undefined;
  return info;
}

/** The app's token from `target`'s host (the frame's own file's when none is named: backend.token()). */
async function dbatToken(fresh = false, target?: CallTarget): Promise<{ token: string; expires_in: number }> {
  const h = await getHello();
  const t = target ?? (await targetOf(h, h.grain?.actor ? `/actor/${encodeURIComponent(h.grain.actor)}/` : "/server/"));
  const st = stateOf(t);
  const now = Date.now();
  if (!fresh && st.kept && st.kept.until > now) return { token: st.kept.token, expires_in: Math.floor((st.kept.until - now) / 1000) + 60 };
  const ok = (b: BrokerInfo | undefined) => {
    const to = b && directHost(t, b);
    if (!to) throw new DbatError("no_broker");
    if ("refused" in to) throw new DbatError("wrong_host");
    return b!;
  };
  const proof = await originProof();
  try {
    // A host that wants the person first: the shell asks them to connect it, then the ask goes again.
    const got = await withConnect(
      async () => askBroker(ok(await brokerOf(h, t)), proof),
      () => connectedHost(h, t),
      async () => {
        st.broker = undefined;
        return askBroker(ok(await brokerOf(h, t)), proof);
      },
    );
    st.kept = { token: got.token, until: Date.now() + Math.max(0, got.expires_in - 60) * 1000 };
    return got;
  } catch (e) {
    if (e instanceof DbatError) throw new CloudError(e.code === "no_broker" ? "no-broker" : e.code === "wrong_host" ? "wrong-host" : e.code, e.message);
    throw e;
  }
}

/**
 * Whether the shell is the home of what `path` reaches: a personal host's own page framing the app (nomOS's), which
 * serves the app's files itself and carries their calls on its port, as appOS's shell did before DBAT. Such a shell
 * names no broker and doesn't take appos:dbat-broker at all ("unknown", "unsupported"); appOS's shell always takes it,
 * answering none while nobody is signed in (its Sign in sheet then). Only for the shell's own host: a call to a file on
 * another host never goes through the shell.
 */
let shellHome: Promise<boolean> | undefined;
async function shellIsHome(h: Hello, path: string): Promise<boolean> {
  if (h.site || h.dbat) return false;
  const framedBy = hostOrigin(parentOrigin());
  const target = callTarget(h, path, parentOrigin());
  if (!framedBy || target?.host !== framedBy) return false;
  const asked = (shellHome ??= ask("appos:dbat-broker", targetAsk(target), 15_000).then(
    () => false,
    (e: unknown) => {
      const code = e instanceof CloudError ? e.code : undefined;
      // No answer this time (a timeout): the next call asks again.
      if (code === "timeout" && shellHome === asked) shellHome = undefined;
      return code === "unknown" || code === "unsupported";
    },
  ));
  return asked;
}

/** For a target on another host: the shell's "Connect <host>" (appos:dbat-connect); true once that host hands out tokens. */
async function connectedHost(h: Hello, target: CallTarget): Promise<boolean> {
  if (h.site || target.host === hostOrigin(parentOrigin())) return false;
  const st = stateOf(target);
  const asked = (st.connect ??= ask<{ connected?: boolean; offline?: boolean }>("appos:dbat-connect", targetAsk(target), PERSON_MS).then(
    (r) => {
      // The host is out of reach (offline, slow), not kept out: the call fails as offline, with no sheet.
      if (r.offline === true) throw new CloudError("unreachable", `${new URL(target.host).host} can't be reached right now.`);
      return r.connected === true;
    },
    (e: unknown) => {
      if (e instanceof CloudError && e.code === "unreachable") throw e;
      return false;
    },
  ));
  try {
    return await asked;
  } finally {
    if (st.connect === asked) st.connect = undefined;
  }
}

async function readBootHello(): Promise<Hello | undefined> {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as Record<string, unknown>;
  const boot = w["appos:hello"];
  if (!boot) return undefined;
  try {
    delete w["appos:hello"];
  } catch {
    // Non-configurable.
  }
  const d = (await Promise.resolve(boot).catch(() => undefined)) as
    | (Partial<Hello> & { error?: unknown; preflightSkipped?: unknown })
    | undefined;
  return d && typeof d.did === "string" && !d.error && !d.preflightSkipped ? (d as Hello) : undefined;
}

const getHello = () =>
  (hello ??= (async () => (await readBootHello()) ?? (await ask<Hello>("appos:hello", removedListeners.length ? { acks: true } : {})))().then(
    (h) => {
      if (h.name && !named) appName = h.name;
      if (h.removed?.length) void deliverRemoved(removedListeners, h.removed);
      removedSeen = h.removed ?? [];
      if (h.embedded) shownBy(h.selection ?? null);
      return h;
    },
    (e) => ((hello = undefined), Promise.reject(e)),
  ));

const removedListeners: ((ids: string[]) => void | Promise<void>)[] = [];
let removedSeen: string[] | undefined;

/**
 * Hands removed files to the app's listeners, and once each has finished (its deletes done), tells the shell to forget
 * them (appos:removed-done). Until then the shell keeps them, and hands them over again at the next launch.
 */
async function deliverRemoved(fns: readonly ((ids: string[]) => void | Promise<void>)[], ids: string[]) {
  const done = await Promise.allSettled(fns.map(async (fn) => fn(ids)));
  if (fns.length && done.every((r) => r.status === "fulfilled")) tell("appos:removed-done", { ids });
}

/** "0.0.1 (12)" for apps with builds, else the version. */
const labelOf = (h: Pick<Hello, "version" | "build">) => (h.build === undefined ? h.version : `${h.version} (${h.build})`);

// --- Another app's page in this one (appos.embed), a file in its own app (appos.embedFile), and the selection they
// quote (appos.setSelection, onSelection)

let embedSeq = 0;

/**
 * Shows the page at `path` of the app with DID `app` in `slot`, a box of this page's that is the page's place: as wide
 * as the slot, and as tall as the page's content (the slot's height is set to it). The shell runs the page as a frame of
 * its own app, laid over the slot, so it keeps its own storage, files and grants, and this page never reaches into it.
 * The app has to list `path` in its manifest's appos.embeddable. `remove()` takes it away. Outside a shell, nothing.
 */
function embed(slot: HTMLElement, app: string, path: string): { remove(): void } {
  if (typeof app !== "string" || !app || typeof path !== "string" || !path.startsWith("/")) throw new TypeError("appos.embed takes an element, an app's DID and a path starting with /.");
  return showIn(slot, { app, path });
}

/**
 * Shows the file at `address` (its link, as appos.files.list() and the Files app give it) in `slot`, in the app that
 * opens it, read-only: the shell finds the file, checks they may open it and that its app lets its files be shown in
 * other apps (appos.embeddableFiles: true in that app's manifest), and runs that app's frame on it over the slot, with
 * its own storage and grants, as a viewer whatever the person's role (the owner too): nothing clicked in the slot
 * changes the file. It stays live as the file changes. This page gets none of it: not the file's data, its app or a
 * token. A file that won't show (nothing there, not shared with them, signed out, an app that doesn't allow it) shows
 * "Can't open this file" and why in the slot; nothing is thrown here. Size the slot: unlike embed's, it keeps its size
 * (the file's height would tell this page whether it opened). Outside a shell, nothing.
 */
function embedFile(slot: HTMLElement, address: string): { remove(): void } {
  if (typeof address !== "string" || !address) throw new TypeError("appos.embedFile takes an element and a file's address.");
  return showIn(slot, { address });
}

/** Asks the shell to show `what` over `slot`, and follows the slot as it moves and sizes. */
function showIn(slot: HTMLElement, what: { app: string; path: string } | { address: string }): { remove(): void } {
  if (window.parent === window) return { remove() {} };
  const id = `embed-${++embedSeq}`;
  let sent = "";
  let frame = 0;
  // Where the slot is in this frame's viewport, sent when it changes (its size, a scroll, the layout around it).
  const send = () => {
    frame = 0;
    const r = slot.getBoundingClientRect();
    const rect = { x: r.left, y: r.top, width: r.width, height: r.height };
    const key = JSON.stringify(rect);
    if (key === sent) return;
    sent = key;
    tell("appos:embed", { id, ...what, rect });
  };
  const later = () => void (frame ||= requestAnimationFrame(send));
  const sizes = new ResizeObserver(later);
  sizes.observe(slot);
  sizes.observe(document.documentElement);
  addEventListener("scroll", later, { capture: true, passive: true });
  addEventListener("resize", later);
  const onSize = (e: MessageEvent) => {
    const d = e.data as { type?: unknown; id?: unknown; height?: unknown } | null;
    if (!fromShell(e) || d?.type !== "appos:embed-size" || d.id !== id || typeof d.height !== "number") return;
    slot.style.height = `${d.height}px`;
  };
  addEventListener("message", onSize);
  send();
  return {
    remove() {
      if (frame) cancelAnimationFrame(frame);
      sizes.disconnect();
      removeEventListener("scroll", later, { capture: true });
      removeEventListener("resize", later);
      removeEventListener("message", onSize);
      tell("appos:embed-end", { id });
    },
  };
}

/**
 * Tells the pages this one shows (appos.embed, appos.embedFile) what is selected here, as it changes: the words, the
 * address of what they are in, and their lines there. null: nothing is selected. Nothing comes back.
 */
function setSelection(selection: Selection | null): void {
  if (selection !== null && (typeof selection?.address !== "string" || typeof selection.text !== "string")) throw new TypeError("appos.setSelection takes { address, lines?, text } or null.");
  tell("appos:selection", { selection: selection && { address: selection.address, ...(selection.lines && { lines: [selection.lines[0], selection.lines[1]] }), text: selection.text } });
}

let shownSelection: EmbeddedSelection | null = null;
let shown = false;
const selectionListeners = new Set<(s: EmbeddedSelection | null) => void>();

/** This frame is a page another app shows: its selection from now on, and the page's height for the slot. */
function shownBy(first: EmbeddedSelection | null) {
  if (shown) return;
  shown = true;
  shownSelection = first;
  for (const fn of [...selectionListeners]) fn(shownSelection);
  addEventListener("message", (e: MessageEvent) => {
    const d = e.data as { type?: unknown; selection?: EmbeddedSelection | null } | null;
    if (!fromShell(e) || d?.type !== "appos:selection") return;
    shownSelection = d.selection ?? null;
    for (const fn of [...selectionListeners]) fn(shownSelection);
  });
  reportHeight();
}

/** The page's height is its body's: sent as it changes, for the slot. A page that is shown keeps its body as tall as what it shows. */
function reportHeight() {
  let last = -1;
  const send = () => {
    const body = document.body;
    if (!body) return;
    const height = Math.ceil(body.getBoundingClientRect().bottom + scrollY + (parseFloat(getComputedStyle(body).marginBottom) || 0));
    if (height === last) return;
    last = height;
    tell("appos:embed-size", { height });
  };
  const watch = () => {
    new ResizeObserver(send).observe(document.body);
    send();
  };
  if (document.body) watch();
  else addEventListener("DOMContentLoaded", watch, { once: true });
}

/**
 * For a page another app shows (appos.embed): `fn` hears what is selected in that app, now and each time it changes
 * (null for nothing), with the app. Never called in a page no app shows. Returns the unsubscribe.
 */
function onSelection(fn: (selection: EmbeddedSelection | null) => void): () => void {
  selectionListeners.add(fn);
  if (shown) queueMicrotask(() => selectionListeners.has(fn) && fn(shownSelection));
  else if (window.parent !== window) void getHello().catch(() => {});
  return () => void selectionListeners.delete(fn);
}

// --- Versions: one origin, one active version per device

let current:
  | { version: string; build?: number; previousVersion?: string; upgrade?: { from: string; to: string } }
  | undefined;
const upgradeListeners: ((from: string, to: string) => void | Promise<void>)[] = [];
// One read per frame: two calls at once (onUpgrade calls ready() too) would read the label the first just wrote and
// lose previousVersion. A failed read is tried again on the next call.
let readying: Promise<NonNullable<typeof current>> | undefined;

function ready() {
  readying ??= readVersion().catch((e: unknown) => {
    readying = undefined;
    throw e;
  });
  return readying;
}

async function readVersion() {
  const h = await getHello();
  // Kept as a label, so a new build with the same display version still counts.
  const label = labelOf(h);
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(VERSION_KEY);
    localStorage.setItem(VERSION_KEY, label);
  } catch {
    /* storage blocked: every launch looks like a first one */
  }
  current = {
    version: h.version,
    ...(h.build !== undefined ? { build: h.build } : {}),
    ...(stored && stored !== label ? { previousVersion: stored, upgrade: { from: stored, to: label } } : {}),
  };
  if (current.upgrade) for (const fn of upgradeListeners) void fn(current.upgrade.from, current.upgrade.to);
  return current;
}

// --- Sheets the SDK shows by itself (sign in, update, approve)

let sheetHost: HTMLElement | undefined;
function closeSheet() {
  sheetHost?.remove();
  sheetHost = undefined;
}

/** A small modal sheet inside the app's frame. */
function showSheet(opts: {
  title: string;
  text: string;
  actions?: { label: string; primary?: boolean; run: () => void | Promise<void> }[];
  dismissable?: boolean;
}) {
  closeSheet();
  const host = document.createElement("div");
  host.setAttribute("data-appos-sheet", "");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>
    :host { all: initial; }
    .scrim { position: fixed; inset: 0; z-index: 2147483647; display: grid; place-items: end center;
      background: rgb(0 0 0 / .35); font: 14px/1.4 ui-sans-serif, system-ui, sans-serif; }
    .sheet { box-sizing: border-box; width: min(420px, calc(100vw - 24px)); margin: 12px; padding: 18px;
      border-radius: 14px; background: #fff; color: #111; box-shadow: 0 10px 40px rgb(0 0 0 / .25); }
    h2 { margin: 0 0 6px; font-size: 16px; } p { margin: 0 0 14px; color: #555; }
    .row { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
    button { font: inherit; padding: 8px 14px; border-radius: 9px; border: 1px solid #ccc; background: transparent; color: inherit; cursor: pointer; }
    button.primary { background: #111; color: #fff; border-color: #111; }
    @media (prefers-color-scheme: dark) { .sheet { background: #1b1b1b; color: #eee; } p { color: #aaa; }
      button { border-color: #444; } button.primary { background: #eee; color: #111; border-color: #eee; } }
  </style><div class="scrim" role="dialog" aria-modal="true"><div class="sheet"><h2></h2><p></p><div class="row"></div></div></div>`;
  root.querySelector("h2")!.textContent = opts.title;
  root.querySelector("p")!.textContent = opts.text;
  const row = root.querySelector(".row")!;
  const actions = [...(opts.actions ?? [])];
  if (opts.dismissable !== false) actions.unshift({ label: "Not now", run: () => {} });
  for (const a of actions) {
    const b = document.createElement("button");
    b.textContent = a.label;
    if (a.primary) b.className = "primary";
    b.onclick = async () => {
      b.disabled = true;
      try {
        await a.run();
      } finally {
        // A sheet the action showed instead (why it failed) stays.
        if (sheetHost === host) closeSheet();
      }
    };
    row.append(b);
  }
  document.body.append(host);
  sheetHost = host;
}

// Read as the module loads, so guarded: a Next.js client component that imports it is evaluated on the server too.
/** The app's name in the SDK's sheets: appOS's (its manifest's) once a hello answered; until then the page's title. */
let appName = (typeof document !== "undefined" && document.title) || "this app";
/** setName() was called: its name stays. */
let named = false;

/** The LiveWorker a backend path belongs to ("/actor/<id>"), if any. */
const liveWorkerPathOf = (path: string) => /^\/actor\/[^/?#]+/.exec(path)?.[0];

/**
 * The owner's Approve or Deny of the newer build waiting on the LiveWorker at `liveWorkerPath`; `done` runs once the host
 * took it. A refusal shows the host's words in a sheet of its own, with Try again when the app's identity couldn't be
 * checked just then.
 */
async function decideUpgrade(liveWorkerPath: string, approve: boolean, done?: () => void) {
  const open = sheetHost;
  try {
    await liveWorkerJson(`${liveWorkerPath}/_upgrade`, { method: "POST", json: { approve } });
  } catch (e) {
    // liveWorkerJson's explain() already put up its own sheet for it (Sign in).
    if (sheetHost && sheetHost !== open) return;
    const again = e instanceof CloudError && e.code === "identity-offline";
    showSheet({
      title: `Couldn't ${approve ? "approve" : "deny"} the update`,
      text: e instanceof Error ? e.message : String(e),
      dismissable: again,
      actions: [
        again
          ? { label: "Try again", primary: true, run: () => decideUpgrade(liveWorkerPath, approve, done) }
          : { label: "OK", primary: true, run: () => {} },
      ],
    });
    return;
  }
  done?.();
}

/** Shows the built-in sheet for a cloud problem the user can act on (`liveWorkerPath`: the LiveWorker the call went to). */
export function explain(error: CloudError, liveWorkerPath?: string) {
  switch (error.code) {
    case "signed-out":
      showSheet({
        title: "Sign in to continue",
        text: `Sign in to appOS Cloud to use ${appName}'s shared data.`,
        actions: [{ label: "Sign in to appOS Cloud", primary: true, run: () => void ask("appos:sign-in").catch(() => {}) }],
      });
      break;
    case "upgrade-pending":
    case "upgrade-denied": {
      const sheet = upgradeSheet(appName, error.code, error.message, error.details);
      const reload = () => location.reload();
      showSheet({
        title: sheet.title,
        text: sheet.text,
        // The owner decides here, on the LiveWorker the call went to; once it's approved the page loads the new build.
        actions: liveWorkerPath
          ? sheet.actions.map((a) =>
              a === "approve"
                ? { label: "Approve", primary: true, run: () => decideUpgrade(liveWorkerPath, true, reload) }
                : { label: "Deny", run: () => decideUpgrade(liveWorkerPath, false) },
            )
          : [],
      });
      break;
    }
  }
}

// --- The shell's port: appOS's controls (controlCall) and what the shell hears of the app's own calls ("seen")

type Wire =
  | { op: "head"; id: number; status: number; statusText: string; headers: [string, string][] }
  | { op: "chunk"; id: number; data: Uint8Array }
  | { op: "end"; id: number }
  | { op: "error"; id: number; code: string; message: string };

interface Pending {
  head?: (res: Response) => void;
  fail?: (e: Error) => void;
  stream?: ReadableStreamDefaultController<Uint8Array>;
}

let port: Promise<MessagePort> | undefined;
let nextId = 0;
const pending = new Map<number, Pending>();

function onWire(e: MessageEvent) {
  const m = e.data as Wire;
  const p = pending.get(m?.id);
  if (!p) return;
  switch (m.op) {
    case "head": {
      const stream = new ReadableStream<Uint8Array>({
        start: (c) => void (p.stream = c),
        cancel: () => {
          pending.delete(m.id);
          void port?.then((pt) => pt.postMessage({ op: "abort", id: m.id }));
        },
      });
      const nullBody = m.status === 204 || m.status === 205 || m.status === 304;
      p.head?.(new Response(nullBody ? null : stream, { status: m.status, statusText: m.statusText, headers: m.headers }));
      p.head = p.fail = undefined;
      break;
    }
    case "chunk":
      p.stream?.enqueue(m.data);
      break;
    case "end":
      pending.delete(m.id);
      try {
        p.stream?.close();
      } catch {
        /* cancelled */
      }
      break;
    case "error": {
      pending.delete(m.id);
      const err = new CloudError(m.code, m.message);
      if (p.fail) p.fail(err);
      else p.stream?.error(err);
      break;
    }
  }
}

/** The port to the shell, set up on first use and pipelined so the first call doesn't wait on appos:backend:reply. */
function bridge(): Promise<MessagePort> {
  if (window.parent === window) return Promise.reject(new CloudError("no-shell", "Open this app from appOS."));
  if (!port) {
    const channel = new MessageChannel();
    channel.port1.onmessage = onWire;
    const ready = Promise.resolve(channel.port1);
    port = ready;
    ask("appos:backend", {}, 20_000, [channel.port2]).catch((e: unknown) => {
      if (port === ready) port = undefined;
      channel.port1.close();
      const err = e instanceof CloudError ? e : new CloudError("unavailable", e instanceof Error ? e.message : String(e));
      for (const [id, p] of [...pending]) {
        pending.delete(id);
        if (p.fail) p.fail(err);
        else p.stream?.error(err);
      }
    });
  }
  return port;
}

/** A backend path: "/actors", "/actor/cloud-Board-x/sw". Never a URL. */
function backendPath(input: string | Request): string {
  let path: string;
  if (typeof input === "string") path = input;
  else {
    // A Request made from a path resolves against this page; only that is accepted.
    const u = new URL(input.url);
    if (u.origin !== location.origin) throw new TypeError("backend.fetch takes a backend path, not another site's URL.");
    path = u.pathname + u.search;
  }
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new TypeError(`backend.fetch takes a path like "/actor/<id>/x", not ${JSON.stringify(path)}.`);
  }
  return path;
}

/**
 * A body's bytes, with the type its encoding gives it (a FormData's multipart boundary, a URLSearchParams' form type,
 * a Blob's own type): the same encoding, so the type matches the bytes. Ends early when the signal aborts.
 */
async function bodyBytes(
  body: BodyInit | null | undefined,
  signal: AbortSignal | null | undefined,
): Promise<{ bytes?: ArrayBuffer; type?: string | null }> {
  if (body === null || body === undefined) return {};
  const encoded = new Response(body);
  const read = encoded.arrayBuffer();
  const bytes = signal
    ? await Promise.race([
        read,
        new Promise<never>((_, reject) => {
          const stop = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
          if (signal.aborted) stop();
          else signal.addEventListener("abort", stop, { once: true });
        }),
      ])
    : await read;
  if (bytes.byteLength > MAX_BODY) throw new CloudError("too-big", "Request bodies are capped at 1 MB.", 413);
  return { bytes, type: encoded.headers.get("content-type") };
}

/**
 * The app's backend. It has no URL: `fetch()` can't reach it, so a URL that
 * came from anywhere (a link, a message, another site) never becomes a call
 * to it. Paths name a LiveWorker and what to send it:
 *
 *   /whoami
 *   /actors                    GET: the user's LiveWorkers; POST /actors/<Class>: a new one
 *   /actor/<id>/<path>         one LiveWorker
 */
/** The platform's headers on a direct answer, which the shell hears and the app's code doesn't (app-direct.ts exposes them). */
const PLATFORM_HEADERS = ["x-appos-role", "x-appos-ai-refused", "x-appos-ai-since"];

/**
 * One of the app's own calls (backend.fetch's data): straight to the host it reaches (callTarget) with the app's token from it.
 * The shell hears only what it shows the person (the access the answer says, an AI call it refused), and the same
 * sheets show for what the person can act on. Rejects with a CloudError when there is no host to ask ("no-broker"),
 * the host wants the person first, or the page's host isn't the file's ("wrong-host").
 */
async function ownCall(path: string, init: { method: string; headers: Headers; body?: ArrayBuffer; signal?: AbortSignal | null }): Promise<Response> {
  const h = await getHello();
  if (await shellIsHome(h, path)) return portCall(path, init.method, init.headers, init.body, init.signal);
  const res = await directFetch(await directBackend(h, path), path, init).catch((e: unknown) => {
    // Signed out of the host: the same sheet as the shell's, with its Sign in.
    if (e instanceof CloudError && e.code === "login_required" && !h.site && callTarget(h, path, parentOrigin())?.host === hostOrigin(parentOrigin())) explain(new CloudError("signed-out", e.message, 401), liveWorkerPathOf(path));
    throw e;
  });
  const err = res.ok ? undefined : await errorOf(res.clone());
  if (!h.site) {
    void bridge()
      .then((pt) =>
        pt.postMessage({
          op: "seen",
          path,
          status: res.status,
          ...(err ? { error: err.code } : {}),
          ...Object.fromEntries(PLATFORM_HEADERS.flatMap((k) => (res.headers.has(k) ? [[k, res.headers.get(k)]] : []))),
        }),
      )
      .catch(() => {});
  }
  if (err) explain(err, liveWorkerPathOf(path));
  if (!PLATFORM_HEADERS.some((k) => res.headers.has(k))) return res;
  const headers = new Headers(res.headers);
  for (const k of PLATFORM_HEADERS) headers.delete(k);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export const backend = {
  /**
   * Sends a request to the backend; resolves to its streamed response, whatever its status. The app's data (a file's
   * own routes, /server/…, /whoami) goes straight from this app's origin to the host the file is on, with this app's
   * own token (backend.token()), so appOS's shell never carries it; appOS's controls (/actors, /trash, a file's _info,
   * people, room and upgrade, and what only the shell does) go through the shell. Rejects with a CloudError when there
   * is no host to ask ("no-broker": nobody is signed in, with appOS's Sign in sheet), the host wants the person first
   * ("login_required", "consent_required"), or the page's host isn't the file's ("wrong-host").
   */
  async fetch(input: string | Request, init: RequestInit = {}): Promise<Response> {
    const path = backendPath(input);
    const req = typeof input === "string" ? undefined : input;
    const method = (init.method ?? req?.method ?? "GET").toUpperCase();
    const headers = new Headers(init.headers ?? req?.headers);
    const signal = init.signal ?? req?.signal;
    signal?.throwIfAborted();
    const encoded = await bodyBytes(
      init.body !== undefined ? init.body : req && !["GET", "HEAD"].includes(method) ? req.body : undefined,
      signal,
    );
    const body = encoded.bytes;
    if (encoded.type && !headers.has("content-type")) headers.set("content-type", encoded.type);
    // The app's data goes straight to its file's host with its own token: the shell never carries it. Only appOS's
    // controls (its files, who is on one, its room and build) go through the shell.
    if (!controlCall(path, method)) return ownCall(path, { method, headers, ...(body && method !== "GET" && method !== "HEAD" ? { body } : {}), signal });
    return portCall(path, method, headers, body, signal);
  },

  /**
   * A WebSocket to the backend, straight from the app's origin with its own token (backend.connect): the shell never
   * carries it. Live connections reach files in the appOS cloud; another host answers whether it takes them. A host
   * whose own page is the shell (shellIsHome) carries no sockets: "unsupported", and the app uses its HTTP transport.
   */
  async connect(path: string, protocols: string | string[] = []): Promise<WebSocket> {
    const p = backendPath(path);
    const h = await getHello();
    if (await shellIsHome(h, p)) throw new CloudError("unsupported", "This app's host carries no live connections.");
    return directSocket(await directBackend(h, p), p, typeof protocols === "string" ? [protocols] : protocols);
  },

  /** This app's own token from its file's host (backend.token): `{ token, expires_in }`. */
  token: (): Promise<{ token: string; expires_in: number }> => dbatToken(),

};

/** One call over the shell's port: appOS's controls, and the app's data on a host whose own page is the shell (shellIsHome). */
async function portCall(path: string, method: string, headers: Headers, body: ArrayBuffer | undefined, signal: AbortSignal | null | undefined): Promise<Response> {
  const pt = await bridge();
  // Cancelled while the body was read or the bridge opened: nothing is sent. From here to the post, no await.
  signal?.throwIfAborted();
  const id = ++nextId;
  return new Promise<Response>((resolve, reject) => {
    pending.set(id, { head: resolve, fail: reject });
    signal?.addEventListener(
      "abort",
      () => {
        const p = pending.get(id);
        pending.delete(id);
        pt.postMessage({ op: "abort", id });
        const reason = signal.reason ?? new DOMException("Aborted", "AbortError");
        if (p?.fail) p.fail(reason);
        else {
          try {
            p?.stream?.error(reason);
          } catch {
            /* already closed */
          }
        }
      },
      { once: true },
    );
    pt.postMessage({ op: "fetch", id, method, path, headers: [...headers], body }, body ? [body] : []);
  });
}

/** @deprecated backend.connect answers a WebSocket, straight to the host; the shell's relay is gone. */
export type BackendSocket = WebSocket;

type Init = RequestInit & { json?: unknown };

async function errorOf(res: Response): Promise<CloudError | undefined> {
  try {
    const b = (await res.json()) as { error?: string; message?: string } & Record<string, unknown>;
    if (typeof b.error === "string") return new CloudError(b.error, b.message ?? b.error, res.status, b);
  } catch {
    /* not JSON */
  }
  return undefined;
}

/** A file link's data (/a/<did>/<name>#d=<data>), as the shell passes it: base64url text. */
function launchDataOnce(): string | undefined {
  if (typeof location === "undefined") return undefined;
  const m = /^#appos-data=([A-Za-z0-9_-]+)$/.exec(location.hash);
  if (!m) return undefined;
  history.replaceState(history.state, "", location.pathname + location.search);
  return m[1];
}

/** The LiveWorker a share link opened this app on, and the link's key, as the shell passes them. */
function launchLinkOnce(): { actor: string; key: string } | undefined {
  if (typeof location === "undefined") return undefined;
  const m = /^#appos-actor=([^&]+)&k=([A-Za-z0-9_-]+)$/.exec(location.hash);
  if (!m) return undefined;
  history.replaceState(history.state, "", location.pathname + location.search);
  return { actor: decodeURIComponent(m[1]), key: m[2] };
}

// --- LiveWorkers (apps/examples/gallery/docs/01-spec/08-live-workers.md)
//
// An actor is one instance of a class the manifest lists in appos.actors,
// with its own state, addressed by an id. The app asks for one; appOS puts
// it on the user's default host (the appOS cloud, or a backend they signed
// in to). The id names that host, so the app keeps it and never needs to know.

export type LiveWorkerRole = "owner" | "editor" | "viewer";

export interface LiveWorkerEntry {
  id: string;
  /** The LiveWorker's class, as appos.actors names it. */
  name: string;
  /** The signed-in user's role in it. */
  role: LiveWorkerRole;
  /** Opens the app on this LiveWorker, for people who hold a role in it. */
  url?: string;
}

export interface LiveWorkerInfo {
  id: string;
  className: string;
  owner: string;
  isOwner: boolean;
  /** The signed-in user's roles here. */
  roles: LiveWorkerRole[];
  /** The owner sees every grant: user → role. */
  grants?: Record<string, "editor" | "viewer">;
  running?: { version: string; build?: number; hash: string };
  /** A newer build a member asked for, waiting for the owner, and the hosts it may reach that the running one may not. */
  pending?: { version: string; build?: number; hash: string; by: string; denied: boolean; reaches?: string[] };
  /**
   * Open to the web (appos.requestOpenWeb()): since when, and `url`, the file's address plus ".git", where git's smart
   * HTTP reaches it from anywhere (no url while the file has no address yet); else null.
   */
  openWeb?: { url?: string; since: number } | null;
  /**
   * Its address (https://<host>/<owner's handle>/<folders>/<name>), for whoever may open it: what a CLI or an agent
   * names the file by (appos.cliLine). It changes when the file is renamed or moved. None while it has none.
   */
  address?: string;
  /**
   * The room its blobs have (LiveWorker.blobs): `bytes` and `blobs` (how many) now, and `most`, the most bytes its
   * host gives one file (appos.requestStorage asks for more, up to it). Null on a host that keeps no blobs.
   */
  storage?: { bytes: number; blobs: number; most: number } | null;
}

/** A person in a LiveWorker, to show: never an email. */
export interface LiveWorkerProfile {
  id: string;
  role: LiveWorkerRole;
  name?: string;
  image?: string;
}

async function liveWorkerJson<T>(path: string, init: Init = {}): Promise<T> {
  const headers = new Headers(init.headers);
  let body = init.body;
  if (init.json !== undefined) {
    body = JSON.stringify(init.json);
    headers.set("content-type", "application/json");
  }
  const { json: _, ...rest } = init;
  const res = await backend.fetch(path, { ...rest, headers, body });
  if (!res.ok) {
    const err = (await errorOf(res)) ?? new CloudError("error", `${path} failed (${res.status})`, res.status);
    explain(err, liveWorkerPathOf(path));
    throw err;
  }
  return (await res.json()) as T;
}

/** A connection to one LiveWorker: RPC and fetch, each with the user's claims. A socket is backend.connect(`${path}/…`). */
export class LiveWorker {
  readonly path: string;
  /** The signed-in user's roles, as of open(). */
  roles: LiveWorkerRole[] = [];
  readonly id: string;
  constructor(id: string) {
    this.id = id;
    this.path = `/actor/${encodeURIComponent(id)}`;
  }

  /** backend.fetch() to the LiveWorker's own fetch handler, at `sub` under it. Problems the user can act on get the SDK's sheets. */
  async fetch(sub = "/", init: RequestInit = {}): Promise<Response> {
    const res = await backend.fetch(this.path + (sub.startsWith("/") ? sub : `/${sub}`).replace(/^\/$/, ""), init);
    if (!res.ok) {
      const err = await errorOf(res.clone());
      if (err) explain(err, this.path);
    }
    return res;
  }

  /**
   * Experimental. Where this file's sign-in to the provider `client` describes stands, as a snapshot whose shape is the
   * next step (OAuthState): needs-client, signed-out (signIn()) or signed-in. Its actions answer the next snapshot. The
   * calls go to the file's host from this app's origin with its own token, never through appOS's shell; the provider's
   * code goes to the host and on to the file's backend, never to this page. Reading it is for anyone who may call the
   * file; the actions are its owner's. Rejects with a CloudError, "unsupported" on a host without it.
   */
  async oauth<C extends OAuthClient>(client: C): Promise<OAuthState<C>> {
    const def = { ...client, scopes: [...client.scopes] };
    const call = async (op: string, input?: unknown) => {
      const res = await backend.fetch(`${this.path}/_oauth`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, client: def, ...(input !== undefined ? { input } : {}) }) });
      if (res.ok) return res.json();
      const err = (await errorOf(res)) ?? new CloudError("error", `The sign-in call failed (${res.status}).`, res.status);
      throw err.code === "not-found" ? new CloudError("unsupported", "This file's host has no sign-in for apps.", res.status) : err;
    };
    return oauthSnapshot<C>({ call, redirect: signInRedirect }, await call("state"));
  }

  /** Calls a method of the LiveWorker's class. Throws CloudError on failure. */
  async call<T = unknown>(method: string, ...args: unknown[]): Promise<T> {
    return (await liveWorkerJson<{ result: T }>(`${this.path}/_rpc`, { method: "POST", json: { method, args } })).result;
  }

  /**
   * The owner and members to show: [{ id, role, name?, image? }]. `name` and
   * `image` (an https avatar URL) come from each person's assistant-ui
   * account; someone who never signed in to appOS has only id and role.
   * The backend reads the same list with env.appos.profiles(). Cloud LiveWorkers only.
   */
  async profiles(): Promise<LiveWorkerProfile[]> {
    return (await liveWorkerJson<{ profiles: LiveWorkerProfile[] }>(`${this.path}/_profiles`)).profiles;
  }

  /** Owner, roles, the build it runs. Shows the owner a newer build a member asked for (Approve / Deny). */
  async info(): Promise<LiveWorkerInfo> {
    const info = await liveWorkerJson<LiveWorkerInfo>(`${this.path}/_info`);
    this.roles = info.roles;
    const p = info.pending;
    if (info.isOwner && p && !p.denied) {
      const decide = (approve: boolean) => decideUpgrade(this.path, approve);
      // The same words as explain()'s sheet for this decision.
      const { title, text } = upgradeSheet(appName, "upgrade-pending", "", {
        canApprove: true,
        running: info.running?.version,
        runningBuild: info.running?.build,
        requested: p.version,
        requestedBuild: p.build,
        reaches: p.reaches,
      });
      showSheet({
        title,
        text,
        dismissable: false,
        actions: [
          { label: "Deny", run: () => decide(false) },
          { label: "Approve", primary: true, run: () => decide(true) },
        ],
      });
    }
    return info;
  }
}

const liveWorkers = {
  /**
   * A new LiveWorker of class `name`, owned by the user, on their default host.
   * `host` says where it went: "cloud" or the host's name.
   */
  create(name: string) {
    return liveWorkerJson<LiveWorkerEntry & { url: string; host: string }>(`/actors/${encodeURIComponent(name)}`, { method: "POST" });
  },
  /**
   * A connection to a LiveWorker the user holds a role in. Rejects with "not-member" otherwise. A share link that
   * launched this app on `id` is joined first, so opening the file's actor works for someone new to it.
   */
  async open(id: string): Promise<LiveWorker> {
    if (launchLink && launchLink.actor === id) return (await liveWorkers.launched())!;
    const a = new LiveWorker(id);
    await a.info();
    return a;
  },
  /** The LiveWorkers the user owns or holds a role in, on every host. */
  async list(): Promise<LiveWorkerEntry[]> {
    return (await liveWorkerJson<{ actors: LiveWorkerEntry[] }>("/actors")).actors;
  },
  /**
   * Owner only: takes `user`'s role in LiveWorker `id` away (a pending invite of theirs is withdrawn). A share link
   * doesn't let them back in. Works from the app's page and its server alike: taking access away is the app's to do;
   * adding someone is the person's, in appOS's Share sheet (`appos.share(id)`).
   */
  async revoke(id: string, user: string): Promise<void> {
    await liveWorkerJson(`${new LiveWorker(id).path}/_members`, { method: "DELETE", json: { user } });
  },
  /**
   * The LiveWorker a share link opened this app on, once joined (the person said yes to the link in appOS, which
   * joined it; this asks once per launch). Undefined when the app was not opened from one.
   */
  async launched(): Promise<LiveWorker | undefined> {
    const l = launchLink;
    if (!l) return undefined;
    // One join for the link, however many open() it: the link is spent once the join succeeds, or once the file
    // refuses it for good (a 4xx: revoked, expired, removed). A join that failed otherwise is tried again next time.
    joining ??= (async () => {
      const a = new LiveWorker(l.actor);
      try {
        await liveWorkerJson(`${a.path}/_join`, { method: "POST", json: { key: l.key } });
      } catch (e) {
        const status = (e as { status?: unknown }).status;
        if (typeof status === "number" && status >= 400 && status < 500 && status !== 429) launchLink = undefined;
        joining = undefined;
        throw e;
      }
      launchLink = undefined;
      await a.info();
      return a;
    })();
    return joining;
  },
};

/**
 * Shares LiveWorker `id`: opens appOS's Share sheet for it, the people on it with their role and the link each joined
 * by, and, for its owner, inviting people and the share links (new, copy, revoke). The same sheet for every app;
 * resolves once it is shown. `id` is one of this app's files. Call it from the person's click or key press in the app,
 * within a few seconds of it: without one it rejects with code "needs-user-gesture" and nothing opens.
 */
async function share(id: string): Promise<void> {
  await ask("appos:share-sheet", { actor: id });
}

/**
 * What appOS tells the page when the person's role in a LiveWorker changed: their new role (granted, or changed by
 * its owner), or null once they lost access (revoked, or they left on another device).
 */
export interface AccessChange {
  actor: string;
  role: LiveWorkerRole | null;
}

/**
 * Calls `fn` when appOS finds the signed-in person's role in a LiveWorker
 * changed: an answer from it, to this page's calls, says a role other than
 * the last one did. A role change ends their connections to it: a page
 * holding an event stream hears the new role when it redials, and a page
 * holding only a WebSocket on its next fetch or RPC call. Returns an
 * unsubscribe.
 */
function onAccess(fn: (change: AccessChange) => void): () => void {
  const origin = parentOrigin();
  const listener = (e: MessageEvent) => {
    if (!fromShell(e, origin)) return;
    const d = e.data as { type?: unknown; actor?: unknown; role?: unknown } | null;
    if (d?.type !== "appos:access" || typeof d.actor !== "string") return;
    fn({ actor: d.actor, role: d.role === "owner" || d.role === "editor" || d.role === "viewer" ? d.role : null });
  };
  addEventListener("message", listener);
  return () => removeEventListener("message", listener);
}

// --- Shared by link: a live file whose data lives in the appOS cloud
//
// No owner and no sign-in: the file's link (/f/<id>#k=<key>) is the
// capability, and anyone who has it can open and edit the file. The data is
// one text value in the app's own format; a write replaces it and the last
// one wins. The shell holds the connection and the key.

export type LiveTextStatus =
  | { state: "connecting" }
  | { state: "live"; peers: number }
  | { state: "offline"; message: string }
  | { state: "error"; code: string; message: string };

/** The text of the live file this frame runs, when it is shared by link (appos.liveText()). */
export class LiveText {
  /** The link that opens this file, to copy and send. */
  readonly url: string;
  #port: MessagePort;
  #data: string | undefined;
  /** The newest local write the cloud hasn't confirmed. */
  #pending: string | undefined;
  #sent = 0;
  #acked = 0;
  #first: Promise<string>;
  #resolveFirst!: (data: string) => void;
  #changeFns = new Set<(data: string) => void>();
  #statusFns = new Set<(s: LiveTextStatus) => void>();
  #status: LiveTextStatus = { state: "connecting" };

  /** @internal */
  constructor(port: MessagePort, url: string) {
    this.url = url;
    this.#port = port;
    this.#first = new Promise((r) => (this.#resolveFirst = r));
    port.onmessage = (e) => this.#onMessage(e.data as Record<string, unknown>);
    port.start();
  }

  /** The file's text as this frame last saw it; undefined until loaded(). */
  get data(): string | undefined {
    return this.#data;
  }
  get status(): LiveTextStatus {
    return this.#status;
  }

  /** Resolves with the file's text once the cloud has sent it. */
  loaded(): Promise<string> {
    return this.#first;
  }

  /** Runs `fn` with the text whenever someone else changed the file. */
  onChange(fn: (data: string) => void): () => void {
    this.#changeFns.add(fn);
    return () => void this.#changeFns.delete(fn);
  }

  /** Runs `fn` when the connection changes (connecting, live with N people, offline). */
  onStatus(fn: (s: LiveTextStatus) => void): () => void {
    this.#statusFns.add(fn);
    return () => void this.#statusFns.delete(fn);
  }

  /** Replaces the file's text for everyone. Resent after a reconnect until the cloud confirms it. */
  save(data: string) {
    this.#data = data;
    this.#pending = data;
    this.#put(data);
  }

  /** True while a local write is not yet in the cloud. */
  get saving(): boolean {
    return this.#pending !== undefined;
  }

  close() {
    this.#port.postMessage({ t: "close" });
    this.#port.close();
  }

  #put(data: string) {
    this.#sent++;
    this.#port.postMessage({ t: "put", data });
  }

  #setStatus(s: LiveTextStatus) {
    this.#status = s;
    for (const fn of this.#statusFns) fn(s);
  }

  #changed(data: string) {
    if (data === this.#data) return;
    this.#data = data;
    for (const fn of this.#changeFns) fn(data);
  }

  #onMessage(m: Record<string, unknown>) {
    switch (m.t) {
      case "welcome": {
        // A new connection: what was sent before may be lost.
        this.#sent = this.#acked = 0;
        const data = m.data as string;
        const first = this.#data === undefined;
        if (this.#pending !== undefined && this.#pending !== data) this.#put(this.#pending);
        else {
          this.#pending = undefined;
          if (first) this.#data = data;
          else this.#changed(data);
        }
        this.#setStatus({ state: "live", peers: m.peers as number });
        if (first) this.#resolveFirst(this.#data ?? data);
        break;
      }
      case "ack":
        if (++this.#acked >= this.#sent) this.#pending = undefined;
        break;
      case "data":
        // A write that reached the cloud before ours: ours replaces it.
        if (this.#pending === undefined) this.#changed(m.data as string);
        break;
      case "peers":
        if (this.#status.state === "live") this.#setStatus({ state: "live", peers: m.peers as number });
        break;
      case "error":
        // A save refused (too big, not understood) is answered too: it won't come back as an ack.
        if ((m.code === "too-big" || m.code === "bad-message") && ++this.#acked >= this.#sent) this.#pending = undefined;
        if (m.code === "offline") this.#setStatus({ state: "offline", message: String(m.message) });
        else this.#setStatus({ state: "error", code: String(m.code), message: String(m.message) });
        break;
    }
  }
}

async function liveText(): Promise<LiveText | undefined> {
  const channel = new MessageChannel();
  try {
    const r = await ask<{ url: string }>("appos:live-file", {}, 20_000, [channel.port2]);
    return new LiveText(channel.port1, r.url);
  } catch (e) {
    channel.port1.close();
    if (e instanceof CloudError && e.code === "not-live") return undefined;
    throw e;
  }
}

/**
 * Moves the file this frame runs to the appOS cloud as a live file holding
 * `data` (text, at most 512 KB), and returns its link. Anyone with the link
 * opens the file and edits it live; no sign-in. Already live: its link.
 * Afterwards appos.liveText() connects to it.
 */
async function shareFile(data: string): Promise<{ url: string; created: boolean }> {
  return ask<{ url: string; created: boolean }>("appos:share-file", { data }, 30_000);
}

// --- Shell capabilities: permissions, AI, voice (workers/dashboard/src/lib/capabilities)
//
// The app asks for a capability type; the shell picks the provider the user
// set up (their own key, a device model, later a gateway), holds the keys
// and the microphone, and asks the user once per app.

/**
 * "clipboard" is reading the clipboard, for an app whose manifest declares "clipboard-read" (appos.permissions): once
 * granted, the app's frame may read it from its next launch, which appos.restart() brings on.
 */
export type Capability = "ai" | "microphone" | "github" | "atproto" | "clipboard" | "local-network";
export type PermissionState = "granted" | "denied" | "prompt";

/** A port to the shell for one AI call or voice session. */
function shellPort(type: string): MessagePort {
  if (window.parent === window) throw new CloudError("no-shell", "Open this app from appOS.");
  const ch = new MessageChannel();
  window.parent.postMessage({ type }, parentOrigin() ?? "*", [ch.port2]);
  ch.port1.start();
  return ch.port1;
}

function postPlain(port: MessagePort, msg: unknown) {
  try {
    port.postMessage(msg);
  } catch {
    // Functions or class instances in the options: send their JSON form.
    port.postMessage(JSON.parse(JSON.stringify(msg)));
  }
}

const capError = (e: { code?: string; message?: string }) => new CloudError(e.code ?? "error", e.message ?? "The call failed.");

export type StreamPart = { type: string; [k: string]: unknown };

/**
 * One AI call to the shell (the "appos:ai" port): AI SDK LanguageModelV4
 * call options in (prompt, tools, maxOutputTokens…; no headers or signal),
 * its stream parts out. `model` is a hint: the provider the user set up
 * decides. Errors with code "not-configured" mean no AI is set up; offer
 * appos.openSettings().
 */
export function aiCall(options: Record<string, unknown>, model?: string, signal?: AbortSignal): ReadableStream<StreamPart> {
  const port = shellPort("appos:ai");
  let ended = false;
  const stop = () => {
    if (ended) return;
    ended = true;
    signal?.removeEventListener("abort", onAbort);
    postPlain(port, { op: "abort" });
    port.close();
  };
  let onAbort = () => {};
  return new ReadableStream<StreamPart>({
    start(controller) {
      // An abort ends the stream with the signal's reason, so a reader that doesn't cancel itself isn't left waiting.
      onAbort = () => {
        if (ended) return;
        stop();
        controller.error(signal?.reason);
      };
      if (signal?.aborted) {
        ended = true;
        port.close();
        controller.error(signal.reason);
        return;
      }
      signal?.addEventListener("abort", onAbort, { once: true });
      const finish = () => {
        ended = true;
        signal?.removeEventListener("abort", onAbort);
        port.close();
      };
      port.onmessage = (e: MessageEvent) => {
        if (ended) return;
        const d = e.data as { part?: StreamPart; done?: boolean; error?: { code?: string; message?: string } };
        if (d.part) {
          const p = d.part;
          controller.enqueue(p.type === "error" ? { type: "error", error: capError(p.error as { code?: string; message?: string }) } : p);
        } else if (d.done) {
          finish();
          controller.close();
        } else if (d.error) {
          finish();
          controller.error(capError(d.error));
        }
      };
      postPlain(port, { op: "stream", model, options });
    },
    cancel: stop,
  });
}


export type VoiceEvent =
  | { event: "listening"; provider: string; onDevice: boolean; downloading?: boolean }
  | { event: "level"; level: number }
  | { event: "partial"; text: string; start: number }
  | { event: "final"; text: string; start: number; end: number; speaker?: number }
  | { event: "error"; code: string; message: string }
  | { event: "end" };

/**
 * Live transcription. The shell holds the mic and the provider; the app gets
 * text. Times are seconds since listening started. Ends with an "end" event
 * (after an "error" one when it failed).
 */
function transcribe(
  options: { language?: string; keyterms?: string[] },
  onEvent: (e: VoiceEvent) => void,
): { stop(): void; ended: Promise<void> } {
  let port: MessagePort;
  try {
    port = shellPort("appos:voice");
  } catch (e) {
    const err = e as CloudError;
    queueMicrotask(() => {
      onEvent({ event: "error", code: err.code, message: err.message });
      onEvent({ event: "end" });
    });
    return { stop() {}, ended: Promise.resolve() };
  }
  const ended = new Promise<void>((resolve) => {
    port.onmessage = (e: MessageEvent) => {
      const ev = e.data as VoiceEvent;
      onEvent(ev);
      if (ev.event === "end") {
        port.close();
        resolve();
      }
    };
  });
  postPlain(port, { op: "start", options });
  return { stop: () => postPlain(port, { op: "stop" }), ended };
}

const permissions = {
  /** The grant now: "prompt" until the user has answered. */
  async query(cap: Capability): Promise<PermissionState> {
    return (await ask<{ state: PermissionState }>("appos:permission", { cap })).state;
  },
  /** Asks the user (the shell's prompt) if they never have; the answer is remembered per app. */
  async request(cap: Capability): Promise<PermissionState> {
    return (await ask<{ state: PermissionState }>("appos:permission", { cap, request: true }, PERSON_MS)).state;
  },
};

// --- Connections (apps/examples/gallery/docs/01-spec/10-connections.md)
//
// The person's accounts at other services, held by appOS: GitHub and their Atmosphere account ("atproto", to publish
// records: apps/examples/gallery/docs/01-spec/11-atproto.md), each connected once in appOS Settings, and servers they choose (an MCP server, an
// API), connected in appOS's own dialog when the app asks. The app sends requests without
// credentials and appOS adds the token or key on the way out, only to the connection's own server. The app never
// sees one. Declared in the manifest: appos.connections { github: { scopes }, atproto: { scopes }, custom: true }.

export interface ConnectionInit {
  method?: string;
  /** appOS sets authorization itself; an app's own, and its cookies, are dropped. */
  headers?: Record<string, string> | Headers;
  /** A string, or an object sent as JSON. */
  body?: string | Record<string, unknown> | null;
}

/** A connection the app may use: never a credential. */
export interface Connection {
  /** What fetch takes: "github", "atproto", or a custom connection's id. */
  id: string;
  /** "github", "atproto" or "custom". */
  provider: string;
  /** Who it is connected as (a GitHub login, an Atmosphere handle), or the name it was added with. */
  label: string;
  /** The scopes the app may use (GitHub's "read", "write"; atproto's "repo:<collection>"); none for a custom connection. */
  scopes: string[];
  /** A custom connection's address, or the server the person's Atmosphere account is on: where its fetches go. */
  url?: string;
}

/**
 * One request through a connection, to a full https URL on its own server: connections.fetch("github",
 * "https://api.github.com/user") answers a Response. Bodies are text, up to 8 MB; redirects come back as they are.
 * Throws a CloudError when appOS won't make the call: "not-found" (no such connection for this app: never added, or
 * the person removed it), "host" (a URL that isn't the connection's server), "not-declared", "not-connected",
 * "reconnect", "bad-request", and for GitHub and atproto "denied" and "scope".
 */
async function connectionFetch(id: string, url: string, init: ConnectionInit = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (init.headers) new Headers(init.headers).forEach((v, k) => (headers[k] = v));
  const body = init.body === undefined || init.body === null ? null : typeof init.body === "string" ? init.body : JSON.stringify(init.body);
  const { answer } = await ask<{ answer: { status: number; headers: Record<string, string>; body: string } }>(
    "appos:connections",
    { op: "fetch", connection: id, request: { method: init.method ?? "GET", url, headers, body } },
    10 * 60_000,
  );
  const empty = answer.status === 204 || answer.status === 205 || answer.status === 304 || (init.method ?? "GET").toUpperCase() === "HEAD";
  return new Response(empty ? null : answer.body, { status: answer.status, headers: answer.headers });
}

const connections = {
  /**
   * Asks the person to connect this app to the server at `url`, in appOS's own dialog: they sign in at the server
   * (MCP's OAuth) or type a key there, never into the app's page. Answers the new connection's { id }; throws
   * "denied" when they don't, and "rate-limited", with no dialog, past 5 of what the app asks appOS to show in 10
   * seconds. `liveWorker`: the file whose LiveWorker is to use it (env.appos.connections), for the file's owner and
   * editors; by default the file this page runs.
   */
  async add(input: { url: string; label?: string; liveWorker?: string }): Promise<{ id: string }> {
    return (await ask<{ connection: { id: string } }>("appos:connections", { op: "add", url: input.url, label: input.label, liveWorker: input.liveWorker }, PERSON_MS)).connection;
  },
  /** The connections this app may use now: GitHub and atproto once the person connected each and allowed the app, and the ones they added for it. */
  async list(): Promise<Connection[]> {
    return (await ask<{ connections: Connection[] }>("appos:connections", { op: "list" })).connections;
  },
  fetch: connectionFetch,
  /** Removes a connection the person added for this app: appOS forgets its key or sign-in. False when there was none. */
  async remove(id: string): Promise<boolean> {
    return (await ask<{ removed: boolean }>("appos:connections", { op: "remove", connection: id })).removed;
  },
};

// --- GitHub: the "github" connection (apps/examples/gallery/docs/01-spec/09-github.md)

const GITHUB_API = "https://api.github.com";

/**
 * GitHub's REST or GraphQL API as the person: github.fetch("/repos/o/r/pulls/1") is connections.fetch("github",
 * "https://api.github.com/repos/o/r/pulls/1"). The first call asks the person (appOS's prompt); "not-connected" makes
 * appOS offer Connect GitHub itself.
 */
const githubFetch = (path: string, init: ConnectionInit = {}): Promise<Response> => connectionFetch("github", path.startsWith("/") ? `${GITHUB_API}${path}` : path, init);

const GITHUB_PERMISSIONS = ["admin", "maintain", "push", "triage", "pull"] as const;
export type GithubPermission = "admin" | "maintain" | "write" | "triage" | "read";

/**
 * The person's access to owner/repo on GitHub: "admin", "maintain", "write", "triage", "read", or null when GitHub
 * shows them none (a private repository they can't see, one that doesn't exist or moved).
 */
async function githubPermission(owner: string, repo: string): Promise<GithubPermission | null> {
  const res = await githubFetch(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
  if (res.status !== 200) {
    if ([301, 302, 307, 403, 404].includes(res.status)) return null;
    throw new CloudError("github", `GitHub answered ${res.status} for ${owner}/${repo}.`, res.status);
  }
  const r = (await res.json()) as { full_name?: string; permissions?: Record<string, boolean> };
  if ((r.full_name ?? "").toLowerCase() !== `${owner}/${repo}`.toLowerCase()) return null;
  const top = GITHUB_PERMISSIONS.find((k) => r.permissions?.[k] === true);
  return top === "push" ? "write" : top === "pull" ? "read" : (top ?? null);
}

const github = { fetch: githubFetch, permission: githubPermission };

let launchLink = launchLinkOnce();
/** The share link's join while it runs or once it has (liveWorkers.launched). */
let joining: Promise<LiveWorker> | undefined;
let launchedData = launchDataOnce();

export const appos = {
  /** The app's backend: backend.fetch(path), backend.connect(path). No URL reaches it. */
  backend,
  /** The app's LiveWorkers: create, open, list, revoke, launched (appos.actors in the manifest). */
  liveWorkers,
  /** Shares a LiveWorker: opens appOS's Share sheet for it, its people and links. */
  share,
  /**
   * appOS's Share sheet for a LiveWorker.
   * @deprecated The same call as appos.share(id), which stays; openShare goes in a later release.
   */
  openShare: share,
  /** Hears when the person's role in a LiveWorker changed, null once they lost access: onAccess(({ actor, role }) => …). */
  onAccess,
  /** { version, previousVersion }: previousVersion only on the first launch after an update. */
  ready,
  /** This build's manifest version (after ready()). */
  get version(): string | undefined {
    return current?.version;
  },
  /** This build's appos.build, if the app has builds (after ready()). */
  get build(): number | undefined {
    return current?.build;
  },
  /**
   * Asks the shell for this app's newest build now (the app's server said it
   * is too old, or the app came back into view): the shell checks the app's
   * update feed and applies what it lists at once, relaunching this frame.
   * Answers when there was nothing to apply ("none"), or the check failed.
   */
  checkForUpdate(): Promise<{ status: string; version?: string; build?: number; error?: string }> {
    // The shell answers a failed check with its `error` field, which ask() rejects on: here it is an answer.
    return ask<{ status: string; version?: string; build?: number; error?: string }>("appos:check-update", {}, 120_000).catch((e: unknown) => {
      if (e instanceof CloudError && e.details.status === "failed") return { status: "failed", error: e.code };
      throw e;
    });
  },
  /**
   * What this origin ran before, on the first launch after an update (after
   * ready()): the version, or "0.0.1 (12)" for apps with builds.
   */
  get previousVersion(): string | undefined {
    return current?.previousVersion;
  },
  /**
   * This app's command-line tool (manifest `appos.cli`): the line a person pastes into a terminal to install it and run
   * `command args…` (cliInstallLine), or undefined when the app's DID isn't did:web or `command` isn't a command name
   * (a-z, 0-9 and -, up to 32). Show it where people get the CLI.
   */
  async cliLine(command: string, args: readonly string[] = []): Promise<string | undefined> {
    return cliInstallLine((await getHello()).did, command, args);
  },
  /** Runs once, on the first launch after an update: migrate local data here. */
  onUpgrade(fn: (from: string, to: string) => void | Promise<void>) {
    upgradeListeners.push(fn);
    if (current?.upgrade) void fn(current.upgrade.from, current.upgrade.to);
    else void ready().catch(() => {});
  },
  /**
   * The data a file link opened this app with (/a/<did>/<name>#d=<data>),
   * the first time it is asked: the link's <data> as it is, base64url, for
   * the app to decode into its own format. The file is local and the link
   * reopens it, so fill the file only when it is new. It came from a link:
   * treat it as untrusted input.
   * @deprecated Nothing makes file links any more (a live file's link, appos.shareFile, replaced them). It goes in the
   * release after 0.0.24, with the shell's #d= and bare /a/<did> branches (ShareOpen, FILE_LINK_DATA, dataStartPath).
   */
  launchData() {
    const d = launchedData;
    launchedData = undefined;
    return d;
  },
  /**
   * The live file this frame runs, connected: load with loaded(), write with
   * save(), hear others with onChange(). Undefined when the file is not live
   * (see shareFile()).
   */
  liveText,
  /** Moves this frame's file to the cloud as a live file; resolves to its link. */
  shareFile,
  /**
   * The live file this frame runs; undefined when this frame was opened without a file. In an app with LiveWorkers
   * (appos.actors) a file is a LiveWorker on the person's host: open `actor` with appos.liveWorkers.open(). appOS
   * picks the host, and moves a file made on this device (signed out) to it the next time it opens with a host that
   * takes it, under the same `id` (only for an app whose manifest says `"appos": { "movesIn": true }`; any other
   * app's file stays on this device). So `actor` is missing while no host can (signed out, offline). A frame's own
   * storage is only a cache (Safari wipes it at every quit): what the app kept there for `id` meanwhile, it moves
   * into the LiveWorker when it finds both, then deletes it there.
   */
  async liveFile(): Promise<LiveFile | undefined> {
    return (await getHello()).grain;
  },
  /** The person's files of this app: the shell's Open and New dialogs, and this app's own list of them. */
  files: {
    /** The shell's Open dialog, or with an address, one of this app's own files in its tab (see openFiles). */
    open: openFiles,
    /**
     * This app's files the person owns or that are shared with them, on every host the shell is signed in to and this
     * device, by name: what each is and where, never its data. Only this app's own type: other apps' files come only
     * through the shell's Open dialog. `folder`: only those in that folder ("" the top, "Work/Plans" deeper).
     */
    async list({ folder }: { folder?: string } = {}): Promise<AppFile[]> {
      return (await ask<{ files: AppFile[] }>("appos:files-list", folder === undefined ? {} : { folder }, 60_000)).files;
    },
    /** This app's files the person opened on this device lately, newest first: `limit` of them (10; at most 50). */
    async recent({ limit }: { limit?: number } = {}): Promise<AppFile[]> {
      return (await ask<{ files: AppFile[] }>("appos:files-recent", limit === undefined ? {} : { limit }, 60_000)).files;
    },
    /**
     * The shell's New dialog: the user picks a host, a folder and a name, and the shell makes a file of this app
     * there (of `kind`, one of the app's LiveWorker classes, when given). Resolves to its LiveWorker id (open it with
     * appos.liveWorkers.open(id)), or null when the user cancelled. The app never sees the user's other files.
     */
    async create({ kind }: { kind?: string } = {}): Promise<{ id: string } | null> {
      try {
        const { actor } = await ask<{ actor: string }>("appos:files-new", { ...(kind ? { kind } : {}) }, 24 * 3600_000);
        return { id: actor };
      } catch (e) {
        if (e instanceof CloudError && e.code === "cancelled") return null;
        throw e;
      }
    },
    /**
     * The Files app only (did:web:appos.assistant-ui.workers.dev:apps:files):
     * every file of every app, on this device and every host, read-only:
     * where each is, never its data. Other apps get CloudError "forbidden".
     */
    all(): Promise<FileIndex> {
      return ask<FileIndex>("appos:files-all", {}, 60_000);
    },
    /** The Files app only: opens a file all() listed in its own app, in a tab. */
    openInApp(key: string): Promise<void> {
      return ask<void>("appos:files-open-in", { key }, 60_000);
    },
    /** The Files app only: closes a file all() listed as openWeb to the web. */
    closeOpenWeb(key: string): Promise<void> {
      return ask<void>("appos:files-close-open-web", { key }, 60_000);
    },
    /**
     * The Files app only: renames a file. Names are unique in a folder by name alone; a taken one rejects with
     * CloudError "name-taken". Resolves to the name it has now. `from`: the name the caller showed the person; when the
     * file is called something else now, nothing changes and it rejects with CloudError "changed".
     */
    async rename(key: string, name: string, { from }: { from?: string } = {}): Promise<string> {
      return (await ask<{ title: string }>("appos:files-do", { op: "rename", key, name, ...(from !== undefined ? { from } : {}) }, 60_000)).title;
    },
    /** The Files app only: moves a file into a folder on its host ("" for the top). `from`: as for rename(). */
    async move(key: string, folder: string, { from }: { from?: string } = {}): Promise<void> {
      await ask("appos:files-do", { op: "move", key, folder, ...(from !== undefined ? { from } : {}) }, 60_000);
    },
    /**
     * The Files app only: deletes a file. Its owner's goes to Trash where its host has one ("trash") and for good
     * elsewhere ("delete"); anyone else's leaves their view on this device ("remove") and stays for its owner.
     * `expect`: what the caller showed the person. When the shell would now do something else (the file's app was
     * installed meanwhile, say), it does nothing and rejects with CloudError "changed", whose `details.kind` is what
     * it would do now. `at`: the file's `at` as listed; a file on this device made since under the same key (another
     * one) stays, and it rejects with CloudError "no-file". `from`: as for rename().
     */
    async delete(key: string, { expect, at, from }: { expect?: "trash" | "delete" | "remove"; at?: number; from?: string } = {}): Promise<"trash" | "delete" | "remove"> {
      return (await ask<{ kind: "trash" | "delete" | "remove" }>("appos:files-do", { op: "delete", key, ...(expect ? { expect } : {}), ...(at !== undefined ? { at } : {}), ...(from !== undefined ? { from } : {}) }, 60_000)).kind;
    },
    /** The Files app only: opens the shell's Share sheet on a file (its people, roles and links). */
    async share(key: string): Promise<void> {
      await ask("appos:files-do", { op: "share", key }, 60_000);
    },
    /**
     * The Files app only: forks a file, which copies it on its host. The copy has the file's data and one member, the
     * user; the file's sign-ins and who it is shared with are never copied, and the file itself doesn't change. With no
     * `into` the copy is a duplicate, a file of the same app. With `into` (a `did` from the file's `forks`) it belongs
     * to that fork of the app, and appOS asks the user first, naming the fork: when they say no, this rejects with
     * CloudError "cancelled". Only the owner of a file on the appOS cloud forks it (CloudError "forbidden",
     * "unsupported"). Resolves to the copy's name. `from`: as for rename().
     */
    async fork(key: string, { into, from }: { into?: string; from?: string } = {}): Promise<string> {
      return (await ask<{ title: string }>("appos:files-do", { op: "fork", key, ...(into !== undefined ? { into } : {}), ...(from !== undefined ? { from } : {}) }, 24 * 3600_000)).title;
    },
    /** The Files app only: the files in Trash, newest first. */
    async trash(): Promise<TrashedFile[]> {
      return (await ask<{ files: TrashedFile[] }>("appos:files-do", { op: "trash" }, 60_000)).files;
    },
    /** The Files app only: back from Trash, in its folder (or at the top), its name suffixed if it was taken. */
    async restore(key: string): Promise<void> {
      await ask("appos:files-do", { op: "restore", key }, 60_000);
    },
    /** The Files app only: deletes a file in Trash for good, for everyone. */
    async purge(key: string): Promise<void> {
      await ask("appos:files-do", { op: "purge", key }, 60_000);
    },
    /** The Files app only: the shell's New dialog at a host and folder; the user picks the app. The file opens in it. */
    async newFile(host: string, folder = ""): Promise<boolean> {
      try {
        await ask("appos:files-do", { op: "new", host, folder }, 24 * 3600_000);
        return true;
      } catch (e) {
        if (e instanceof CloudError && e.code === "cancelled") return false;
        throw e;
      }
    },
    /**
     * The Files app only: deletes every file in Trash for good. `files`: the ones the caller showed (trash() entries);
     * only those go, and none when one of them changed since (CloudError "changed").
     */
    async emptyTrash(files?: Pick<TrashedFile, "key" | "deleted">[]): Promise<void> {
      await ask("appos:files-do", { op: "empty", ...(files ? { files: files.map(({ key, deleted }) => ({ key, deleted })) } : {}) }, 300_000);
    },
    /** The Files app only: a host's folders. Folders only organize; sharing is per file. */
    folders: {
      async create(host: string, name: string, parent = ""): Promise<IndexedFolder> {
        return (await ask<{ folder: IndexedFolder }>("appos:files-do", { op: "mkdir", host, name, parent }, 60_000)).folder;
      },
      async rename(host: string, id: string, name: string): Promise<IndexedFolder> {
        return (await ask<{ folder: IndexedFolder }>("appos:files-do", { op: "folder", host, id, name }, 60_000)).folder;
      },
      async move(host: string, id: string, parent: string): Promise<IndexedFolder> {
        return (await ask<{ folder: IndexedFolder }>("appos:files-do", { op: "folder", host, id, parent }, 60_000)).folder;
      },
      /** An empty folder only (CloudError "not-empty" otherwise). */
      async delete(host: string, id: string): Promise<void> {
        await ask("appos:files-do", { op: "rmdir", host, id }, 60_000);
      },
    },
  },
  /**
   * Makes a new file of this app and opens it in its own tab: through the shell's New dialog (host, folder, name)
   * when the app has LiveWorkers, else on this device. Null when the user cancelled the dialog.
   */
  async newLiveFile(): Promise<{ id: string; kind: "local" | "cloud" } | null> {
    try {
      // The reply's `id` names the request; the file is `file`.
      const r = await ask<{ file: string; kind: "local" | "cloud" }>("appos:new-grain", {}, 24 * 3600_000);
      return { id: r.file, kind: r.kind };
    } catch (e) {
      if (e instanceof CloudError && e.code === "cancelled") return null;
      throw e;
    }
  },
  /**
   * Opens another of this app's files (its id from liveFile()) in its own tab, as App info does: an app that
   * lists its own files opens one this way. Rejects with CloudError "no-file" for an id that isn't this app's.
   */
  async openLiveFile(id: string): Promise<void> {
    await ask("appos:open-grain", { file: id });
  },
  /**
   * Asks appOS to open the file this frame runs (a LiveWorker in the appOS cloud) to the open web, for an app whose
   * manifest declares appos.openWeb. appOS shows its own prompt to the file's owner; the app never sets it. Answers
   * { open: true, url } (already open: no prompt), or { open: false } when the owner said no. `url` is the file's
   * address plus ".git" (none while the file has no address yet): git's smart HTTP there (`<url>/info/refs`,
   * `/git-upload-pack`, `/git-receive-pack`) reaches the LiveWorker's fetch() at that route, with no user the platform
   * vouches for (caller() is { roles: [], web: true }) and Authorization untouched: the app checks who they are. Every
   * refusal there answers as an address that names nothing. The owner closes it in App info or the Files app.
   */
  requestOpenWeb(): Promise<{ open: boolean; url?: string }> {
    return ask("appos:open-web", {}, 24 * 3600_000);
  },
  /**
   * Asks for room for `bytes` of blobs in all (env.appos.blobs) in the file this frame runs, past the 1 GB every file
   * has, for an app whose manifest declares appos.storage. Room enough already: { allowed: true, bytes } at once, the
   * room it has. Otherwise appOS asks the file's owner in its own prompt: { allowed: true, bytes } with the new room, or
   * { allowed: false, bytes } with the room it still has. Rejects with CloudError "host-limit" (its `most`: the most
   * the file's host gives one, when it gives any) for more than the host gives, "forbidden" for someone other than
   * the owner when it would need a prompt, "not-declared" without appos.storage. The owner can take it back in App
   * info; nothing is deleted then, and puts past the room fail with "full".
   */
  requestStorage(bytes: number): Promise<{ allowed: boolean; bytes: number }> {
    return ask("appos:storage", { bytes }, 24 * 3600_000);
  },
  /**
   * Keeps `value` under `key` on this device in appOS's own storage, which outlasts a Safari quit (WebKit keeps an
   * app's localStorage and IndexedDB only while Safari runs). A string or a Blob up to 10 MB (50 MB an app), 500 keys an
   * app; null forgets it. A string over 1M characters is kept as a Blob, which only kept(keys) answers. One that
   * doesn't fit isn't kept, and the one before it under `key` goes too. Nothing leaves the device, and nothing comes
   * back. Outside a shell it does nothing.
   */
  keep(key: string, value: string | Blob | null): void {
    tell("appos:keep", { key, value: typeof value === "string" && value.length > KEPT_CHARS ? new Blob([value]) : value });
  },
  /**
   * What appos.keep kept on this device: every string (no `keys`), or the values of up to 50 `keys`, Blobs too. Rejects
   * with CloudError "unavailable" when this device's storage can't be read, and "no-shell" outside a shell.
   */
  async kept(keys?: string[]): Promise<Record<string, string | Blob>> {
    return (await ask<{ values: Record<string, string | Blob> }>("appos:keep-ask", keys ? { keys } : {})).values;
  },
  /**
   * Local live files the user deleted since the app last ran: delete their data
   * (it shares this origin). Called once per launch with the ids; return a promise that settles once they're deleted.
   * Until it resolves (a launch closed first, or it rejects), the next launch hands the same ids again. That holds
   * for a callback set before the app's first appOS call (at its module's top, say); the ids go to a later one once.
   */
  onLiveFileRemoved(fn: (ids: string[]) => void | Promise<void>) {
    removedListeners.push(fn);
    if (removedSeen?.length) void deliverRemoved([fn], removedSeen);
    else void getHello().catch(() => {});
  },
  /**
   * Names the app in the SDK's sheets.
   * @deprecated The sheets use the app's name from its manifest (else its page's <title>); drop the call.
   */
  setName(name: string) {
    appName = name;
    named = true;
  },
  /** Names the file this frame runs, as Home and the tab show it. */
  async setTitle(title: string): Promise<void> {
    await ask("appos:set-title", { title });
  },
  /**
   * A count for the shell to show on this app's tile or tab (unread items, say); 0 clears it. A whole number,
   * 0 or more. Nothing comes back, and a shell may show it or ignore it (appOS itself ignores it).
   * Outside a shell it does nothing.
   */
  setBadge(count: number): void {
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError("appos.setBadge takes a whole number, 0 or more.");
    tell("appos:badge", { count });
  },
  /**
   * Reports an error the app caught and showed (a screen that says something failed), as appOS's sandbox reports the
   * page's uncaught errors on its own: appOS files it where the app's errors go (the host of the file it has open, or
   * appOS's log), once per code and message, repeats as a count. `code` names what failed, steadily
   * ("runs-didnt-load"); `error` is what was thrown or shown, of which only its first line goes. Never put what people
   * wrote in either. Nothing comes back; outside a shell it does nothing (appos:error-report).
   */
  reportError(code: string, error?: unknown): void {
    const message = error === undefined ? "" : error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    tell("appos:error-report", { report: { code, message, route: location.pathname } });
  },
  /** Another app's page in this one: embed(slot, did, path); see appos.embeddable in that app's manifest. */
  embed,
  /** A file in this page, in the app that opens it, read-only: embedFile(slot, address); see appos.embeddableFiles in that app's manifest. */
  embedFile,
  /** What is selected here, for the pages this one shows: setSelection({ address, lines?, text }) or null. */
  setSelection,
  /** In a page another app shows: what is selected in that app, now and as it changes. */
  onSelection,
  /** Whether a site runs this page (appos-host's embed) rather than appOS. False in a tab of its own. */
  async onSite(): Promise<boolean> {
    if (window.parent === window) return false;
    try {
      return (await getHello()).site === true;
    } catch (e) {
      // appos-host up to 0.0.41 answers hello "unavailable"; appOS's shells always answer it.
      return e instanceof CloudError && e.code === "unavailable";
    }
  },
  /**
   * How many CSS px of the shell's own chrome (a host page's mark, say) cover the start of the app's header, from
   * the shell's hello: pad the header's start by it. 0 when the shell says nothing (appOS itself) or outside a shell.
   */
  async markSpace(): Promise<number> {
    if (window.parent === window) return 0;
    const m = (await getHello()).markSpace;
    return typeof m === "number" && Number.isFinite(m) && m > 0 ? m : 0;
  },
  /**
   * Starts the app again in a fresh frame, on the page it is on: what a grant that the frame gets only as it loads
   * needs (the "clipboard" permission). Save what must survive first; nothing else carries over. The promise never
   * resolves; it rejects where nothing can restart the app. Outside appOS it reloads the page.
   */
  restart(): Promise<never> {
    if (window.parent === window) {
      location.reload();
      return new Promise<never>(() => {});
    }
    return ask<never>("appos:restart", {}, 10_000);
  },
  /**
   * Holds the app off the screen while it gets ready: appOS shows the app's frame once its page has painted, and, after
   * a call to this, not before every hold is released (call what it returns once the app looks ready). Call it before
   * the page first paints, as the app starts; a hold taken after appOS showed the app does nothing. A hold appOS hears
   * no release for lasts a few seconds at most. Outside appOS, nothing.
   */
  delayShow(): () => void {
    if (window.parent === window) return () => {};
    const hold = `${Date.now()}-${++seq}`;
    tell("appos:hold", { hold });
    let released = false;
    return () => {
      if (released) return;
      released = true;
      tell("appos:release", { hold });
    };
  },
  /**
   * Opens a web page (https) as a new top-level page with no opener: sign-in pages, docs, anything outside the
   * app. Call it from the tap or click itself. A popup the app's sandboxed frame opens inherits the sandbox,
   * and browsers won't show pages that send Cross-Origin-Opener-Policy there; the shell opens it instead.
   * Outside appOS it opens the page itself.
   */
  async openExternal(url: string): Promise<void> {
    if (window.parent === window) {
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    await ask("appos:open-external", { url });
  },
  /**
   * @deprecated backend.fetch, backend.connect and backend.token() do this now: backend.fetch's data goes straight to the
   * file's host with the app's own token. These stay one more release.
   *
   * Experimental. DBAT (DID-Bound App Tokens): a short token from the person's host for this app alone, which the app
   * presents to its own backend (one outside appOS too). The host's broker, a frame the shell shows beside the app,
   * hands it straight to this app's origin after checking it against the app's DID, so the shell never holds it.
   *   - `token()`: `{ token, expires_in }`, a JWT whose `aud` is this app's DID, `iss` the host's origin, `sub` the
   *     person there and `origin` this app's origin, signed with a key at the host's
   *     `/.well-known/openid-configuration` jwks_uri. Kept until a minute before it runs out. When the broker needs a
   *     tap (Safari, a new shell), it shows its own button and this waits for it. Rejects with a CloudError: "no-broker"
   *     (this appOS has no host to ask, or it's signed out), "login_required", "consent_required", "wrong_origin",
   *     "timeout".
   */
  dbat: {
    /** @deprecated backend.token(). */
    token: (): Promise<{ token: string; expires_in: number }> => backend.token(),
    /** @deprecated backend.fetch: the same call. */
    fetch: (path: string, init: RequestInit = {}): Promise<Response> => backend.fetch(path, init),
    /** @deprecated backend.connect: the same socket. */
    connect: (path: string, protocols: string | string[] = []): Promise<WebSocket> => backend.connect(path, protocols),
  },
  /**
   * Hands appOS a signed app bundle (.swbn bytes) to install: appOS asks the person in its own prompt, then installs
   * the app and opens it in a tab. Rejects with code "declined" when they say no. The app it installs is like any
   * other: its own sandbox, its own data, and its manifest's appos.network. A bundle of an installed app updates it, and
   * only with a newer release; the very bundle installed only opens it. For one that isn't newer, appOS tells the
   * person, and it rejects with "declined" once they close that, as after a no.
   */
  async install(bundle: ArrayBuffer): Promise<{ name: string; did: string }> {
    return (await ask<{ app: { name: string; did: string } }>("appos:install", { bundle }, PERSON_MS, [bundle])).app;
  },
  /**
   * Opens appOS Settings (AI & voice, permissions), e.g. after a "not-configured" error. Call it from the person's
   * click or key press in the app (a button's onClick), within a few seconds of it: without one it rejects with code
   * "needs-user-gesture" and nothing opens, so an app can't put Settings in front of the person on its own.
   */
  async openSettings(): Promise<void> {
    await ask("appos:open-settings");
  },
  permissions,
  /**
   * Language models through the shell (the "ai" capability), in the shape of the browser's Prompt API:
   * `const s = await appos.LanguageModel.create(); await s.prompt("Hi")`. The one way an app calls a model.
   */
  LanguageModel,
  /** Live transcription through the shell (the "microphone" capability). */
  voice: { transcribe },
  /** The person's accounts at other services through appOS (appos.connections in the manifest): add, list, fetch, remove. */
  connections,
  /** GitHub through appOS, as the person: the "github" connection's fetch, and permission. */
  github,
};

// appos.files's calls are what the build tools look for (files-calls.ts): this fails to compile, naming the call,
// while a call of appos.files isn't listed there, or a listed one isn't a call.
type FilesCall = keyof typeof appos.files;
type ListedFilesCall = (typeof import("./files-calls.ts").FILES_CALLS)[number];
const filesCallsListed: [Exclude<FilesCall, ListedFilesCall>, Exclude<ListedFilesCall, FilesCall>] extends [never, never] ? true : [Exclude<FilesCall, ListedFilesCall>, Exclude<ListedFilesCall, FilesCall>] = true;
void filesCallsListed;

export default appos;
