// Taking one file back to an earlier moment, by whoever runs Alto Cloud, for the worst case (RESTORE.md is the runbook).
//
// The way in is RestoreEntry, which no Worker binds: the dashboard's bindings name AppEntry and ShellEntry, so no
// request, app, file owner or agent on a file has a path here. scripts/restore.mjs reaches it over a remote service
// binding, which takes Cloudflare credentials that may edit this Worker, and so could deploy anything in its place anyway.
//
// A file is one Durable Object (AppRunner). Cloudflare rewinds all of it at once: the app's data (its facet's storage is
// part of the object's history) and the supervisor's own rows, who may open the file among them. A rewind of those would
// let back in whoever was removed since, so they are put back as they were just before it. What must outlive the rewind
// is in the BLOBS bucket: a record per restore, and SHUT, which names the one file being restored, or none. Every file reads SHUT
// once, as its object starts (AppRunner #shut), beside what a start does anyway. The rewind ends the object, so the one that
// starts rewound reads it before it answers anybody or hands the app anything, and does neither until its rows are back:
//
//   start    SHUT written, if no other restore holds it, and the record
//   finish   -> platformRewind: today's rows into the record, the rewind set, the object ends
//            -> platformRestored: today's rows back, the object ends again, and every connection with it
//            -> the record done, SHUT names none
//
// finish goes on from wherever it broke off. Until it did, the file is shut from its object's next start on, rewound or not;
// cancel opens one that isn't rewound.
import { WorkerEntrypoint } from "cloudflare:workers";
import { parseLiveWorkerId } from "../../../dashboard/src/lib/live-workers/model";
import { typedSegments } from "../../../dashboard/src/lib/address";
import { cleanHandle } from "../../../dashboard/src/lib/handles";
import { appRunner, storageDid, type StorageDid } from "../did/did-alias";
import type { Deployed } from "../../apps/deployment/deploy";
import { fileAt } from "../../files/drive/tree";
import { instanceName } from "../../routing";
import { log } from "../../platform/log";
import type { Env } from "../../platform/config";

/** How far back Cloudflare keeps a Durable Object's history. */
const HISTORY_MS = 30 * 86400_000;
/** Cloudflare finds a moment only about: how long after its making a file can be taken back to. */
const MADE_MS = 60_000;

export interface RestoreRecord {
  id: string;
  file: { app: StorageDid; className: string; name: string };
  /** The moment restored to, ms. */
  at: number;
  /** Who ran it, as they said. */
  by: string;
  /** What the object is rewound to, and its state just before: the way back. */
  bookmark: string;
  before?: string;
  /** From the rewind until it is done: the supervisor's rows a restore keeps (AppRunner KEPT_ROWS), and the build the file ran. */
  carried?: [string, unknown][];
  running?: Deployed;
  /** The restore this one takes back. */
  undoes?: string;
  done?: number;
  /** Nothing was changed, and why. */
  failed?: string;
}

type Bucket = Env["BLOBS"];
const recordKey = (id: string) => `restores/${id}.json`;
/** When restore `id` began (ms). */
export const startedAt = (id: string) => Number(id.split("-")[0]);

async function read<T>(bucket: Bucket, key: string): Promise<T | undefined> {
  const o = await bucket.get(key);
  return o ? (JSON.parse(new TextDecoder().decode(await o.arrayBuffer())) as T) : undefined;
}
export async function readRecord(bucket: Bucket, id: string): Promise<RestoreRecord> {
  const record = await read<RestoreRecord>(bucket, recordKey(id));
  if (!record) throw new Error(`There is no restore ${id}.`);
  return record;
}
export async function writeRecord(bucket: Bucket, record: RestoreRecord): Promise<void> {
  await bucket.put(recordKey(record.id), new TextEncoder().encode(JSON.stringify(record)));
}

// --- The file being restored

const SHUT = "restores/shut.json";
interface Shut {
  id: string;
  /** The file's instanceName. */
  name: string;
}
/** What anyone hears who asks for that file. */
export const RESTORING = "Alto is restoring this file to an earlier version. Try again in a few minutes.";

export const readShut = async (bucket: Bucket): Promise<Shut | undefined> => (await atShut(bucket)).shut;

/** SHUT now, and `write`: writes it anew unless anybody else has since. */
async function atShut(bucket: Bucket): Promise<{ shut?: Shut; write(next: Shut | null): Promise<unknown> }> {
  const o = await bucket.get(SHUT);
  const shut = o ? (JSON.parse(new TextDecoder().decode(await o.arrayBuffer())) as Shut | null) : null;
  const onlyIf = new Headers(o ? { "If-Match": o.httpEtag } : { "If-None-Match": "*" });
  return { ...(shut ? { shut } : {}), write: (next) => bucket.put(SHUT, new TextEncoder().encode(JSON.stringify(next)), { onlyIf }) };
}

/** How long one read of SHUT may take before it counts as failed. */
const READ_MS = 10_000;

/** Whether the file `name` (instanceName) is being restored; undefined when the bucket can't say. */
export async function isShut(bucket: Bucket, name: string): Promise<boolean | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // One that never answers would keep the next call from asking again.
    const never = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("timeout")), READ_MS)));
    return (await Promise.race([readShut(bucket), never]))?.name === name;
  } catch (e) {
    log("restore-shut-unread", { error: e instanceof Error ? e.name : "unknown" });
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

// --- The way in

export class RestoreEntry extends WorkerEntrypoint<Env> {
  #runner(file: RestoreRecord["file"]) {
    return appRunner(this.ctx.exports, file.app, file);
  }

  /**
   * The file at `address` now (/<handle>/<folders>/<name>, or its URL), as look() and start() name it, and its owner's
   * user id. It may be another than the one that was lost: `name` and `made` tell, and `unused`, what of the address is past it.
   */
  async find(address: string): Promise<{ app: string; file: string; name: string; made?: string; owner: string; unused?: string }> {
    const [first = "", ...path] = typedSegments(address) ?? [];
    const handle = cleanHandle(first);
    const at = await fileAt(this.ctx.exports, handle, path);
    if (at) {
      const { app, id, name, rest } = at.hit;
      const made: number | null = await this.ctx.exports.Drive.getByName(at.owner).made(app, id);
      return { app, file: id, name, ...(made === null ? {} : { made: new Date(made).toISOString() }), owner: at.owner, ...(rest.length ? { unused: rest.join("/") } : {}) };
    }
    const owner: string | null = await this.ctx.exports.Directory.getByName("all").userOf(handle, true);
    throw new Error(owner ? `@${handle} has no file there; a draft and one in Trash have no address. Their user id: ${owner}` : `Nobody has or had the handle @${handle}.`);
  }

  /** What a restore of `file` (its id, cloud-<Class>-<key>) to `at` would go back to. Changes nothing. */
  async look(app: string, file: string, at: number) {
    const ref = parseLiveWorkerId(file);
    if (!ref || ref.host !== "cloud") throw new Error(`${file} isn't a cloud file's id (cloud-<Class>-<key>).`);
    if (!Number.isFinite(at) || at > Date.now() || at < Date.now() - HISTORY_MS) throw new Error("The time must be in the last 30 days.");
    const target = { app: await storageDid(this.ctx.exports, app), className: ref.name, name: ref.key };
    const { error, ...seen }: { owner: string; bookmark: string; error?: string } = await this.#runner(target).platformRestoreLook(at);
    // A copy is in its owner's Drive only once it is whole.
    const made: number | null = await this.ctx.exports.Drive.getByName(seen.owner).made(target.app, file);
    if (made === null) throw new Error("Its owner's Drive doesn't have this file, so when it was made can't be told.");
    if (at < made + MADE_MS) throw new Error(`This file was made at ${new Date(made).toISOString()}: give a time at least a minute later.`);
    if (error !== undefined) throw new Error(`Cloudflare has no state of this file for that time: ${error}`);
    return { file: target, at, ...seen };
  }

  /** Begins to take `file` back to `at`: writes it down. finish() does the rest. */
  async start(app: string, file: string, at: number, by: string): Promise<string> {
    const seen = await this.look(app, file, at);
    return this.#start({ file: seen.file, at, by, bookmark: seen.bookmark });
  }

  /** Begins to take restore `id` back: the file as it was just before it. What was written since is lost. */
  async undo(id: string, by: string): Promise<string> {
    const was = await readRecord(this.env.BLOBS, id);
    if (!was.done || !was.before || was.failed) throw new Error(`Restore ${id} isn't done, or changed nothing.`);
    return this.#start({ file: was.file, at: startedAt(id), by, bookmark: was.before, undoes: id });
  }

  /** Gives restore `id` up before it rewound the file, which opens as it is. */
  async cancel(id: string): Promise<void> {
    const record = await readRecord(this.env.BLOBS, id);
    if (!(await this.#runner(record.file).platformRestoreCancel(id))) throw new Error(`Restore ${id} is past cancelling. Run: node scripts/restore.mjs finish ${id} (undo takes it back)`);
    await this.#open(record);
  }

  async #start(what: Omit<RestoreRecord, "id">): Promise<string> {
    const bucket = this.env.BLOBS;
    const id = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    await writeRecord(bucket, { id, ...what });
    // One at a time, whatever the file: a second would take the rows of a file half restored for today's.
    const now = await atShut(bucket);
    if (!now.shut) await now.write({ id, name: instanceName(what.file.app, what.file) });
    const holds = (await readShut(bucket))?.id;
    if (holds !== id) throw new Error(`Nothing was changed: restore ${holds} isn't finished. Run: node scripts/restore.mjs finish ${holds}`);
    log("restore-started", { id, app: what.file.app, class: what.file.className, at: what.at, by: what.by, ...(what.undoes ? { undoes: what.undoes } : {}) });
    return id;
  }

  /** Does what is left of restore `id`, and opens the file. Safe to call again, and twice at once. */
  finish(id: string): Promise<Omit<RestoreRecord, "carried" | "running">> {
    const run = this.#finish(id);
    // Whoever asked may hang up.
    this.ctx.waitUntil(run.catch(() => {}));
    return run;
  }

  async #finish(id: string) {
    const bucket = this.env.BLOBS;
    const record = await readRecord(bucket, id);
    const shut = await readShut(bucket);
    if (record.done) return this.#open(record);
    if (shut?.id !== id) throw new Error(`Restore ${id} never began.`);
    const runner = () => this.#runner(record.file);
    // The object ends itself to take the rewind, so this call fails when it worked; it answers only that it couldn't begin.
    let failed: string | undefined = await runner().platformRewind(id).catch(() => undefined);
    // Cancelled, or finished by another call, meanwhile.
    const since = await readRecord(bucket, id);
    if (since.done) return this.#open(since);
    for (let tries = 1; !failed; tries++) {
      // It ends the object after each of its steps, so that call fails too, and the next one says how it stands.
      const how: "restored" | "unchanged" | undefined = await runner()
        .platformRestored(id, tries)
        .catch((e: unknown) => {
          if (tries >= 10) throw new Error(`Restore ${id} isn't finished, and a file it rewound stays shut. Run: node scripts/restore.mjs finish ${id} (${e instanceof Error ? e.message : String(e)})`);
        });
      if (how === "restored") break;
      if (how === "unchanged") failed = "Cloudflare didn't rewind the file.";
      else await new Promise((r) => setTimeout(r, 200 * tries));
    }
    const now = await readRecord(bucket, id);
    const done: RestoreRecord = { ...now, done: now.done ?? Date.now(), ...(failed ? { failed } : {}) };
    // Who may open the file is the file's again: no copy of its links' secret stays here.
    delete done.carried;
    delete done.running;
    await writeRecord(bucket, done);
    log("restore-done", { id, app: record.file.app, class: record.file.className, ...(failed ? { failed } : {}) });
    return this.#open(done);
  }

  async #open(record: RestoreRecord) {
    // Another call may open it at the same time, and the next restore begin at once: that one's SHUT stays.
    const now = await atShut(this.env.BLOBS);
    if (now.shut?.id === record.id) await now.write(null);
    return record;
  }
}
