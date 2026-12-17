// Each LiveWorker file is a Pinboard instance (pinned by its id), and each instance keeps one box: a walled Node
// process (@assistant-ui/pinboard/sandbox) running the file's build of the app's class, unchanged, through the kit's
// boxModules. The box can touch only its own folder; what the host keeps for the file (its blobs' index and bytes, its
// sealing key) sits in a folder of the host's beside it, which the box never reaches. Pinboard stops an idle file's
// box, and the next request starts it again on the same folder. A deleted file's row is gone before its instance is
// evicted and its folders removed (server.ts finishDeletion), so an instance started for it after that creates nothing.
import { randomBytes } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pinned } from "@assistant-ui/pinboard";
import { SandboxError, createSandbox, type Sandbox } from "@assistant-ui/pinboard/sandbox";
import { Hono } from "hono";
import { codePath, keptBuild } from "./bundles.ts";
import { boxOutbound, type Lookup } from "./egress.ts";
import { BOX_PLATFORM, Blobs, NoMethodError, boxModules, boxPlatform, boxedLiveWorker, fileBlobObjects, type BoxedLiveWorker, type Deployed } from "./kit.ts";
import type { FileRow, Store } from "./store.ts";

export interface BoxLimits {
  /** Wall time for one call into the box, and for starting it. */
  callMs: number;
  /** The box's resident memory before it's stopped. */
  memoryMb: number;
}

export interface FilesOptions {
  store: Store;
  activeFiles: Map<string, () => Promise<void>>;
  dataDir: string;
  /** The host's origin: the URL a LiveWorker's fetch() sees requests on. */
  origin: string;
  now: () => number;
  limits: BoxLimits;
  lookup?: Lookup;
  onLog?: (file: string, line: string) => void;
  /**
   * The origins an app's own page called it from, with a token of its own this host handed that origin (the door's
   * check): env.appos.origins has them beside the shells', so the app's page passes an origin check such as Statewire's.
   * appOS makes a frame's origin from the app and the shell's own salt, so only a token names it.
   */
  appOrigins?: (did: string) => readonly string[];
}

export const boxDir = (dataDir: string, id: string) => join(dataDir, "boxes", id);
export const hostDir = (dataDir: string, id: string) => join(dataDir, "host", id);
/** The LiveWorker's storage in its box's folder (box-entry.ts DATABASE). */
const BOX_DATABASE = "liveworker.sqlite";

/**
 * Where a box's SQLite is in its commits: its header's change counter, which SQLite bumps on each commit and never on a
 * read or a rollback, and its -wal's size and time, should the app have turned WAL on. Read without a lock, so the box's
 * writes never wait on it.
 */
function commitsOf(path: string): string {
  // None yet counts as the first commit: the table the box makes for its kv when it first starts isn't a change.
  let counter = "1";
  try {
    const fd = openSync(path, "r");
    try {
      const b = Buffer.alloc(4);
      if (readSync(fd, b, 0, 4, 24) === 4) counter = String(b.readUInt32BE(0));
    } finally {
      closeSync(fd);
    }
  } catch {
    // None yet: the box hasn't started.
  }
  const wal = statSync(`${path}-wal`, { throwIfNoEntry: false });
  return `${counter} ${wal ? `${wal.size} ${wal.mtimeMs}` : ""}`;
}

/** A call the file can't answer: its status and the JSON the shell gets. */
/**
 * Starts an empty box, calls it and stops it, so a machine that can't wall a box in (no bubblewrap, or AppArmor keeping
 * it from making namespaces) says so before the host serves, not at every file's first call.
 */
export async function checkBoxes(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "apposd-check-"));
  try {
    const box = await createSandbox({ modules: { "check.js": 'export default { fetch: () => new Response("ok") };' }, mainModule: "check.js", files: dir });
    try {
      const text = await (await box.fetch(new Request("http://check/"))).text();
      if (text !== "ok") throw new Error(`an empty box answered ${JSON.stringify(text)}`);
    } finally {
      await box.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export class FileError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

interface Live {
  box: Sandbox.Instance;
  worker: BoxedLiveWorker;
  build: string;
  /** The origins it was attached with: env.appos.origins (the shells', then its app's own), which a box learns once. */
  origins: string;
  dead: boolean;
}

export function fileObject(o: FilesOptions) {
  return pinned(async (ctx) => {
    const id = ctx.id;
    // A request already reading its body can reach Pinboard after the file was deleted.
    if (!o.store.file(id)) {
      return {
        fetch() {
          ctx.abort();
          return Response.json({ error: "no-actor", message: "This file was deleted." }, { status: 404 });
        },
      };
    }
    const owner = o.store.owner();
    if (!owner) throw new Error("apposd has no owner: run apposd init.");
    const own = hostDir(o.dataDir, id);
    mkdirSync(own, { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(join(own, "host.sqlite"));
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL");
    let dbOpen = true;
    const closeDb = () => {
      if (dbOpen) db.close();
      dbOpen = false;
    };
    let pendingAt: number | undefined;
    const persistChange = () => {
      if (pendingAt === undefined) return;
      o.store.touch(id, pendingAt);
      pendingAt = undefined;
    };
    const tryPersistChange = () => {
      try {
        persistChange();
      } catch (e) {
        o.onLog?.(id, `Could not record the modification time: ${messageOf(e)}`);
      }
    };
    const blobs = new Blobs({ exec: (q, ...a) => db.prepare(q).all(...a), objects: fileBlobObjects(join(own, "blobs")) });
    const changes = db.prepare("SELECT total_changes() AS n");
    let blobWrites = changes.get()!.n;
    async function blobWrite<T>(operation: Promise<T>) {
      try {
        return await operation;
      } finally {
        // The index can commit a deletion even if removing its parts later fails.
        const writes = changes.get()!.n;
        if (writes !== blobWrites) {
          blobWrites = writes;
          pendingAt = o.now();
          tryPersistChange();
        }
      }
    }
    const sealPath = join(own, "seal-key");
    if (!existsSync(sealPath)) writeFileSync(sealPath, randomBytes(32).toString("base64url"), { mode: 0o600, flag: "wx" });
    const people = [{ id: owner.id, role: "owner" as const, name: owner.name }];
    // The box's own SQLite, in its folder, which the host owns and reads: a commit there is a change to the file.
    const boxDb = join(boxDir(o.dataDir, id), BOX_DATABASE);
    let seenCommits = commitsOf(boxDb);
    const sawCommits = () => {
      const commits = commitsOf(boxDb);
      if (commits !== seenCommits) {
        seenCommits = commits;
        pendingAt = o.now();
      }
      tryPersistChange();
    };
    const platform = boxPlatform({
      profiles: () => people,
      members: () => people.map(({ id, role }) => ({ id, role })),
      sealKey: () => readFileSync(sealPath, "utf8"),
      blobPut: (key: unknown, bytes: Uint8Array, options?: { type?: unknown; append?: unknown }) => blobWrite(blobs.put(key, bytes, options)),
      blobHead: (key: unknown) => blobs.head(key),
      blobPart: (key: unknown, n: unknown) => blobs.part(key, n),
      blobDelete: (key: unknown) => blobWrite(blobs.delete(key)),
      blobList: (options?: { after?: unknown; limit?: unknown }) => blobs.list(options),
    });
    const caller = { user: owner.id, roles: ["owner"] };

    const originsOf = (did: string) => [...o.store.shellOrigins(), ...(o.appOrigins?.(did) ?? [])];

    let current: Promise<Live> | undefined;
    let stopped = false;
    // One start or switch at a time: two requests that both find a new build mustn't both start a box for it.
    let turn: Promise<unknown> = Promise.resolve();
    const inTurn = <T>(f: () => Promise<T>): Promise<T> => {
      const run = turn.then(f, f);
      turn = run.catch(() => {});
      return run;
    };

    const start = async (row: FileRow): Promise<Live> => {
      const build = keptBuild(o, row.build);
      if (!build) throw new FileError("bundle-unknown", "This file's build isn't on this host any more.", 409);
      const { record } = build;
      const code = await readFile(codePath(o.dataDir, row.build), "utf8");
      const box = await createSandbox({
        ...boxModules(code, row.className),
        files: boxDir(o.dataDir, id),
        bindings: { [BOX_PLATFORM]: platform },
        outbound: boxOutbound(record.network, o.lookup),
        limits: o.limits,
        onLog: (line) => o.onLog?.(id, line),
      });
      const origins = originsOf(row.did);
      const live: Live = { box, build: row.build, origins: origins.join(" "), dead: false, worker: undefined as unknown as BoxedLiveWorker };
      void box.stopped.then(() => (live.dead = true));
      // A box that ended on its own (a crash, a limit) says so with a SandboxError other than its handler's.
      const fetch = (r: Request) =>
        box.fetch(r).catch((e: unknown) => {
          if (e instanceof SandboxError && e.code !== "handler-error") live.dead = true;
          throw e;
        });
      live.worker = boxedLiveWorker(fetch, attachOf(record, row, owner.id, origins));
      // A file that ran another build runs this one's onUpgrade before anything else reaches it.
      if (row.ran && row.ran !== row.build) {
        const from = o.store.build(row.ran)?.record.version ?? "";
        try {
          await live.worker.upgrade(from, record.version);
        } catch (e) {
          await box.stop();
          throw new FileError("upgrade-failed", `This file's onUpgrade(${from}, ${record.version}) failed: ${messageOf(e)}`, 503);
        }
      }
      if (row.ran !== row.build) o.store.setRan(id, row.build);
      return live;
    };

    /**
     * The box for the file's build now: the running one, or a new one on a build that changed, a box that ended, or
     * origins that changed since it started (a shell signed in or out, the app's page called from an origin it hadn't).
     */
    const live = () =>
      inTurn(async () => {
        // A call waiting while the file was deleted says so, rather than to call again.
        const row = o.store.file(id);
        if (!row) throw new FileError("no-actor", "This file was deleted.", 404);
        if (stopped) throw new FileError("box-stopped", "This file's box was stopping. Call it again.", 503);
        const was = current && (await current.catch(() => undefined));
        if (was && !was.dead && was.build === row.build && was.origins === originsOf(row.did).join(" ")) return was;
        if (was && !was.dead) await was.box.stop();
        current = start(row);
        return current;
      });

    const stop = () =>
      inTurn(async () => {
        stopped = true;
        const was = current && (await current.catch(() => undefined));
        await was?.box.stop();
        sawCommits();
        current = undefined;
        closeDb();
      });
    o.activeFiles.set(id, async () => {
      await stop();
      ctx.abort();
    });
    ctx.onStop(async () => {
      await stop();
      o.activeFiles.delete(id);
    });

    const app = new Hono();
    app.post("/control/rpc", async (c) => {
      const { method, args } = (await c.req.json()) as { method: string; args: unknown[] };
      try {
        const result = await (await live()).worker.rpc(method, args, caller);
        return c.json({ result: result === undefined ? null : result });
      } catch (e) {
        return answer(e, "rpc-error", 400);
      } finally {
        sawCommits();
      }
    });
    app.get("/control/info", (c) => c.json({ storage: blobs.room() }));
    app.all("/app/*", async (c) => {
      const url = new URL(c.req.url);
      const path = url.pathname.slice("/app".length) || "/";
      const headers = new Headers(c.req.raw.headers);
      for (const k of Array.from(headers.keys())) if (k.startsWith("x-appos-")) headers.delete(k);
      headers.set("x-appos-user", caller.user);
      headers.set("x-appos-roles", caller.roles.join(","));
      const method = c.req.method;
      const body = method === "GET" || method === "HEAD" ? null : await c.req.arrayBuffer();
      const request = new Request(`${o.origin}${path}${url.search}`, { method, headers, body, redirect: "manual" });
      try {
        const res = await (await live()).worker.fetch(request);
        return withoutPlatformHeaders(res);
      } catch (e) {
        return answer(e, "fetch-error", 500);
      } finally {
        // Writes after the response starts streaming are seen when the next call ends, or at stop.
        sawCommits();
      }
    });
    return app;
  });
}

function attachOf(record: Deployed, row: FileRow, owner: string, origins: string[]) {
  return {
    app: row.did,
    owner,
    version: record.version,
    instance: { className: row.className, name: row.id, owner },
    origins,
  };
}

/** The app's answer without x-appos-* headers: those are the platform's word, never an app's. */
function withoutPlatformHeaders(res: Response): Response {
  const headers = new Headers(res.headers);
  let changed = false;
  for (const k of Array.from(headers.keys())) {
    if (k.startsWith("x-appos-")) {
      headers.delete(k);
      changed = true;
    }
  }
  return changed ? new Response(res.body, { status: res.status, statusText: res.statusText, headers }) : res;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What the shell gets for a call that failed: the app's own error, the box's end, or the file's. */
function answer(e: unknown, appCode: string, appStatus: number): Response {
  if (e instanceof FileError) return Response.json({ error: e.code, message: e.message }, { status: e.status });
  if (e instanceof NoMethodError) return Response.json({ error: "no-method", message: e.message }, { status: 404 });
  if (e instanceof SandboxError) {
    if (e.code === "handler-error") return Response.json({ error: appCode, message: e.message }, { status: appStatus });
    return Response.json({ error: `box-${e.code}`, message: `This file's box ended: ${e.message}` }, { status: 503, headers: { "retry-after": "1" } });
  }
  const message = messageOf(e);
  // A write over the storage quota keeps the platform's code (the cloud's storage-full).
  if (message.startsWith("storage-full: ")) return Response.json({ error: "storage-full", message: message.slice("storage-full: ".length) }, { status: 507 });
  return Response.json({ error: appCode, message }, { status: appStatus });
}
