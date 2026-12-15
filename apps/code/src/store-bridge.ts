// The workspace on this device for the extension host (README, "Code"). The extension host's worker runs on the
// app's companion origin, apart from the app's storage, so the built-in extension's file system and search
// (extensions/workspace-fs/extension.ts) make their store.ts calls on this page, over the extension's port
// (options/store-port.ts, `messagePorts`):
// each call by name and id, its result or StoreError back. Every extension shares the extension host's realm, so any
// of them could take that port: this page answers only for the folder the window opened.
import { CHANGED, type ChangeType, CREATED, createDirectory, DELETED, filesUnder, pathsUnder, readDirectory, readFile, remove, rename, stat, StoreError, type StoreErrorCode, writeFile } from "./store";

/** The store calls the extension makes, by name; each takes the database first, which this page passes. */
const CALLS = { stat, readDirectory, readFile, createDirectory, writeFile, remove, rename, pathsUnder, filesUnder };
type Calls = typeof CALLS;
type Call = keyof Calls;
type Args<K extends Call> = Calls[K] extends (db: IDBDatabase, ...args: infer A) => unknown ? A : never;

interface StoreRequest {
  type: "store";
  id: string;
  call: Call;
  args: unknown[];
}
interface StoreReply {
  type: "store";
  id: string;
  result?: unknown;
  error?: { code?: StoreErrorCode; path?: string; message: string };
}

/** How many of each call's first arguments are paths. */
const PATHS: Record<Call, number> = { stat: 1, readDirectory: 1, readFile: 1, createDirectory: 1, writeFile: 1, remove: 1, rename: 2, pathsUnder: 1, filesUnder: 1 };

/** Whether `path` is `root` or in it: a plain absolute path, with no "." or ".." segment to leave it by. */
export function inFolder(path: unknown, root: string): boolean {
  if (typeof path !== "string" || !path.startsWith("/") || path.split("/").some((segment, i) => (i > 0 && !segment) || segment === "." || segment === "..")) return false;
  return path === root || path.startsWith(`${root}/`);
}

/** What a store call that went through changed, as the extension reports its own. */
function changesOf(call: Call, args: unknown[], result: unknown): { change: ChangeType; path: string }[] {
  const path = args[0] as string;
  if (call === "writeFile") return [{ change: result ? CREATED : CHANGED, path }];
  if (call === "createDirectory") return [{ change: CREATED, path }];
  if (call === "remove") return [{ change: DELETED, path }];
  if (call === "rename") return [{ change: DELETED, path }, { change: CREATED, path: args[1] as string }];
  return [];
}

/**
 * Answers the store calls that come in on `port` (the page's end) against `db`, for paths in the folder `root` only.
 * `changed` hears what each call that went through changed.
 */
export function serveStore(port: MessagePort, db: IDBDatabase, root: string, changed?: (changes: { change: ChangeType; path: string }[]) => void): void {
  port.addEventListener("message", async ({ data }: MessageEvent<StoreRequest | { type?: unknown }>) => {
    if (data.type !== "store") return;
    const { id, call, args } = data as StoreRequest;
    let reply: StoreReply;
    try {
      if (!Object.hasOwn(CALLS, call)) throw new Error(`There's no store call ${call}.`);
      // findIndex, not find: an undefined path argument is outside too.
      const outside = args.slice(0, PATHS[call]).findIndex((path) => !inFolder(path, root));
      if (outside !== -1 || args.length < PATHS[call]) throw new StoreError("NoPermissions", String(args[outside]));
      const run = CALLS[call] as (db: IDBDatabase, ...args: unknown[]) => Promise<unknown>;
      const result = await run(db, ...args);
      reply = { type: "store", id, result };
      const changes = changesOf(call, args, result);
      if (changes.length) changed?.(changes);
    } catch (error) {
      reply = { type: "store", id, error: error instanceof StoreError ? { code: error.code, path: error.path, message: error.message } : { message: error instanceof Error ? error.message : String(error) } };
    }
    port.postMessage(reply);
  });
  port.start();
}

/** A change to the workspace made on the page, by the terminal's Linux (terminal-fs.ts), for the extension to report. */
export interface StoreChange {
  type: "changed";
  change: ChangeType;
  path: string;
}

/** The extension's end of the port: the ipc proposal's vscode.MessagePassingProtocol. */
export interface Protocol {
  readonly onDidReceiveMessage: (listener: (message: unknown) => unknown) => { dispose(): void };
  postMessage(message: unknown): void;
}

/** The store calls, made on the page over `port`; a StoreError from there is thrown here as one. `changed` hears the page's own changes. */
export function storeOverPort(port: Protocol, changed?: (type: ChangeType, path: string) => void) {
  const pending = new Map<string, (reply: StoreReply) => void>();
  let lastId = 0;
  const subscription = port.onDidReceiveMessage((message) => {
    const reply = message as StoreReply | StoreChange;
    if (reply?.type === "store") pending.get(reply.id)?.(reply);
    if (reply?.type === "changed") changed?.(reply.change, reply.path);
  });
  const call = <K extends Call>(name: K, ...args: Args<K>) =>
    new Promise<Awaited<ReturnType<Calls[K]>>>((resolve, reject) => {
      // Strings, so they never meet the language model's numbered calls on the same port.
      const id = `store-${++lastId}`;
      pending.set(id, (reply) => {
        pending.delete(id);
        if (!reply.error) return resolve(reply.result as Awaited<ReturnType<Calls[K]>>);
        const { code, path, message } = reply.error;
        reject(code && path !== undefined ? new StoreError(code, path) : new Error(message));
      });
      port.postMessage({ type: "store", id, call: name, args } satisfies StoreRequest);
    });
  return { call, dispose: () => subscription.dispose() };
}
