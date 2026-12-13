// A copy of assistant-ui/board packages/cli/src/dev/server.ts at 6e42cc1824cf0e04aec01c5f7c26a83da4c3179c: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * `board dev-server`: a board on this machine. It is the board app's own engine and HTTP handler (apps/board, loaded
 * as `board-app/node`), served on loopback, in memory or in a SQLite file. Only the caller differs from the cloud:
 * `Authorization: Bearer dev:<member id>` names the person, where the cloud verifies a sign-in. The first caller is
 * the board's owner; every later one is an editor at once (who is on a board is appOS's, and a dev board has no appOS).
 *
 * Beside the board, its owner's workspace with their Inbox (apps/board/src/actor/workspace.ts, inbox.ts) at
 * `<url>/inbox`: in the cloud each person's workspace is an actor of its own; here the board's owner has one, and anyone
 * else is refused, as the cloud's.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import { Readable } from "node:stream";
import { CLI_CONTRACT } from "../protocol.ts";
import { packageOf } from "../self-update.ts";

type Profile = { id: string; role: "owner" | "editor" | "viewer"; name?: string };
/** What this file uses of `board-app/node` (its types are not loaded: the app is TypeScript Node runs as is). */
type BoardApp = {
  BoardHandler: new (
    store: unknown,
    host: { profiles(): Promise<Profile[]>; setAlarm(at: number): void; info(): { app: string; actor: string }; now?(): number; blobs?: Blobs },
    options?: { floor?: Floor },
  ) => { fetch(request: Request): Promise<Response>; alarm(): Promise<void> };
  WorkspaceHandler: new (exec: (sql: string, ...params: (string | number | null)[]) => Record<string, unknown>[], options?: { now?: () => number; blobs?: Blobs }) => { fetch(request: Request): Promise<Response> };
  MemoryStore: new () => unknown;
  SqlStore: new (exec: (sql: string, ...params: (string | number | null)[]) => Record<string, unknown>[]) => unknown;
  serveCliPackage: (request: Request, bytes: Uint8Array | undefined) => Response;
  serveCliInstall: (request: Request, signUrl: ((path: string) => Promise<string | undefined>) | undefined, bytes: Uint8Array | undefined, built: Floor, release: { build: number; signature: string } | undefined) => Promise<Response>;
};

/** The host's blob storage, as the board uses it for messages' files (apps/board/src/actor/attachments.ts HostBlobs). */
type Blobs = {
  put(key: string, bytes: ArrayBuffer | Uint8Array, options?: { type?: string; append?: boolean }): Promise<{ key: string; size: number; type: string; parts: number }>;
  get(key: string): Promise<{ size: number; type: string; body: ReadableStream<Uint8Array> } | null>;
  delete(key: string): Promise<boolean>;
};

/** Files in memory, for a board on this machine (they go when it stops). */
function memoryBlobs(): Blobs {
  const kept = new Map<string, { parts: Uint8Array[]; type: string }>();
  const join = (parts: Uint8Array[]) => {
    const all = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
    let at = 0;
    for (const p of parts) all.set(p, (at += p.byteLength) - p.byteLength);
    return all;
  };
  return {
    put: async (key, bytes, options) => {
      const part = new Uint8Array(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).slice();
      const had = options?.append ? kept.get(key) : undefined;
      const entry = had ? { ...had, parts: [...had.parts, part] } : { parts: [part], type: options?.type ?? "application/octet-stream" };
      kept.set(key, entry);
      return { key, size: join(entry.parts).byteLength, type: entry.type, parts: entry.parts.length };
    },
    get: async (key) => {
      const entry = kept.get(key);
      if (!entry) return null;
      const bytes = join(entry.parts);
      return { size: bytes.byteLength, type: entry.type, body: new Blob([bytes]).stream() };
    },
    delete: async (key) => kept.delete(key),
  };
}

/** What a board says of itself (apps/board/src/actor/client-gate.ts ClientFloor): its build, the CLI contract below which it refuses a CLI, and the CLI built beside it. */
type Floor = { build?: number; contract?: number; latest?: { version?: string; stamp?: number } };
/**
 * `floor`: what this board says of itself (tests: a board of a later contract, or built beside a newer CLI). Absent:
 * this checkout's contract. `cli`: a board CLI package (.tgz) it serves at /cli.tgz, with GET api/board/cli-install
 * saying which CLI it is, as a Board build serves its own (apps/board/src/actor/board.ts); its signed URL here is the
 * plain one (a board on this machine has no sign-in to skip). Absent: none, as before. `cliRelease`: that package's
 * release build and signature (src/release.ts), said beside it; absent: unsigned, which an installed CLI doesn't update
 * itself to.
 */
export type DevServerOptions = { port?: number; file?: string; now?: () => number; floor?: Floor; cli?: Uint8Array; cliRelease?: { build: number; signature: string } };
export type DevServer = {
  url: string;
  port: number;
  /**
   * An actor upgrade as the platform does it: a new instance of the board on the same storage takes every request from
   * now on, and the old one keeps the connections it holds (an events stream keeps pinging there).
   */
  upgrade: () => void;
  /** Runs the board's own clock work now (agents that went away, waits, Bosun), as its alarm would. */
  tick: () => Promise<void>;
  close: () => Promise<void>;
};

const BOARD_APP = "board-app/node";

type Exec = (sql: string, ...params: (string | number | null)[]) => Record<string, unknown>[];

/** SQLite in memory or in a file, as an actor's storage runs statements. */
async function sqlite(file: string | undefined): Promise<Exec> {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(file ?? ":memory:");
  return (sql, ...params) => {
    const statement = db.prepare(sql);
    if (/^\s*(SELECT|WITH|PRAGMA)|\bRETURNING\b/i.test(sql)) return statement.all(...params) as Record<string, unknown>[];
    statement.run(...params);
    return [];
  };
}

// In memory or in a file, the board's store is SQLite (its conversations are rows).
const store = async (app: BoardApp, file: string | undefined): Promise<unknown> => new app.SqlStore(await sqlite(file));

export async function startDevServer(options: DevServerOptions = {}): Promise<DevServer> {
  let app: BoardApp;
  try {
    app = (await import(BOARD_APP)) as BoardApp;
  } catch (error) {
    throw new Error(`The board app is not here to run (${error instanceof Error ? error.message.split("\n")[0] : String(error)}). A local board needs the Board's checkout (assistant-ui/board, pnpm install there; the appOS CLI's copy of this has no board app beside it) and Node 22.18 or later.`);
  }
  const people = new Map<string, Profile>();
  let alarm: NodeJS.Timeout | undefined;
  const kept = await store(app, options.file);
  const blobs = memoryBlobs();
  const make = () => new app.BoardHandler(kept, {
    profiles: async () => [...people.values()],
    setAlarm: (at) => {
      // With a test's clock the test ticks by hand.
      if (options.now) return;
      clearTimeout(alarm);
      alarm = setTimeout(() => void handler.alarm().catch(() => {}), Math.max(0, Math.min(at - Date.now(), 2 ** 31 - 1)));
      alarm.unref();
    },
    info: () => ({ app: "did:dev:board", actor: "cloud-Board-dev" }),
    blobs,
    ...(options.now && { now: options.now }),
  }, options.floor ? { floor: options.floor } : {});
  let handler = make();
  // The owner's workspace and Inbox: its own storage (a file beside the board's when the board has one).
  const inbox = new app.WorkspaceHandler(await sqlite(options.file && `${options.file}.inbox`), { blobs: memoryBlobs(), ...(options.now && { now: options.now }) });

  const toRequest = (request: IncomingMessage, abort: AbortSignal): Request => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      // The caller comes from the bearer alone, never from headers a client sends.
      if (typeof value === "string" && name !== "authorization" && !name.startsWith("x-appos-")) headers.set(name, value);
    }
    const member = /^Bearer dev:(.+)$/.exec(request.headers.authorization ?? "")?.[1];
    if (member) {
      if (!people.has(member)) people.set(member, { id: member, role: people.size ? "editor" : "owner", name: member });
      headers.set("x-appos-user", member);
      headers.set("x-appos-roles", people.get(member)!.role);
    }
    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    return new Request(`http://localhost${request.url ?? "/"}`, {
      method: request.method,
      headers,
      signal: abort,
      ...(hasBody && { body: Readable.toWeb(request) as unknown as BodyInit, duplex: "half" }),
    } as RequestInit);
  };

  // The CLI package it serves, and which CLI that is (read from the package itself).
  const served = options.cli && packageOf(options.cli);
  if (options.cli && !served) throw new Error("--cli: that file isn't a package (.tgz).");
  const built: Floor = { contract: served?.contract ?? CLI_CONTRACT, latest: { ...(served && { version: served.version }), ...(served?.stamp !== undefined && { stamp: served.stamp }) } };
  let origin = "";
  const signUrl = async (path: string) => `${origin}${path}?sig=dev`;
  const cliRoutes = (request: Request): Promise<Response> | Response | undefined => {
    const path = new URL(request.url).pathname;
    if (path === "/cli.tgz") return app.serveCliPackage(request, options.cli);
    if (path === "/api/board/cli-install" && request.method === "GET") return app.serveCliInstall(request, signUrl, options.cli, built, options.cliRelease);
    return undefined;
  };

  const server: Server = createServer((request, response) => {
    const abort = new AbortController();
    response.on("close", () => abort.abort());
    (async () => {
      const toInbox = /^\/inbox(\/|$)/.test(request.url ?? "");
      if (toInbox) request.url = (request.url ?? "/").slice("/inbox".length) || "/";
      const asked = toRequest(request, abort.signal);
      const answer = await ((!toInbox && cliRoutes(asked)) || (toInbox ? inbox : handler).fetch(asked));
      response.writeHead(answer.status, Object.fromEntries(answer.headers));
      if (answer.body) for await (const chunk of answer.body as unknown as AsyncIterable<Uint8Array>) response.write(chunk);
      response.end();
    })().catch((error: unknown) => {
      if (abort.signal.aborted) return;
      if (!response.headersSent) response.writeHead(500, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "internal", message: error instanceof Error ? error.message : "The board failed." }));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  origin = `http://127.0.0.1:${port}`;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    tick: () => handler.alarm(),
    upgrade: () => void (handler = make()),
    close: () =>
      new Promise((resolve) => {
        clearTimeout(alarm);
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
