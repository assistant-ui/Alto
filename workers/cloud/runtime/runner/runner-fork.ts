import { parseDid } from "../../../../packages/app-bundle/src/swbn/identity";
import { BUNDLE_HASH } from "../../../../packages/app-bundle/src/swbn/integrity";
import { liveWorkerId, parseLiveWorkerId } from "../../../../packages/protocol/src/live-workers";
import { fail, json } from "../../answers";
import type { Deployed } from "../../apps/deployment/deploy";
import { forkAsk, forkCaller, forkTarget } from "../../apps/store/fork";
import type { CopySink, copyDatabase } from "../../apps/store/fork-copy";
import { randomId } from "../../b64";
import type { DriveFile } from "../../files/drive/tree";
import type { Blobs } from "../../files/storage/blobs";
import { fileKey, ownerFull, type StorageUse } from "../../files/storage/person-storage";
import type { appRunner, appStore, StorageDid } from "../../identity/did/did-alias";
import { log } from "../../platform/log";
import type { CloudExports } from "../../platform/rpc";
import { jsonBody, type Call } from "../requests";
import type { Meta, Ran } from "./app-runner";

/** The most blob parts one _fork call copies (each a read and a write of up to 1 MB): the call after goes on. */
const FORK_PARTS = 100;

type FileName = NonNullable<Meta["forking"]>["from"];
type Target = Pick<ReturnType<typeof appRunner>, "platformForkBegin" | "platformForkCopy" | "platformForkAbandon" | "platformForkBlobs" | "platformForkFinish">;

export interface ForkSource {
  storageDid(did: string): Promise<StorageDid>;
  running(): Pick<Deployed, "bundleHash"> | undefined;
  store(app: StorageDid): Pick<ReturnType<typeof appStore>, "get" | "adoptPerson" | "homeOf">;
  overFiles(owner: string): Promise<Response | undefined>;
  workspace(owner: string): Pick<ReturnType<CloudExports["Workspace"]["getByName"]>, "storageSet">;
  stored(): Promise<number>;
  target(file: FileName & { app: StorageDid }): Target;
  idsOf(users: string[]): Promise<Record<string, string>>;
  ever(): Record<string, number>;
  oldPeople(): string[] | undefined;
  ran(): Ran | undefined;
  blobs(): Promise<Pick<Blobs, "room">>;
  size(): number | undefined;
  copy(sink: CopySink): ReturnType<typeof copyDatabase>;
  named(meta: Meta): Promise<Pick<DriveFile, "name" | "folder"> | null>;
}

/**
 * POST _fork: a copy of this file as a new one its owner owns, under this app or a fork of it. The first
 * call makes the new file's runner, copies the database in one go and starts on the blobs; while blobs are left it
 * answers 202 { fork }, and the same call with that `fork` goes on. 201 with the new file once it is whole: only
 * then is it in the owner's files. This file is only read.
 */
export async function forkFile(source: ForkSource, request: Request, meta: Meta, call: Call, isOwner: boolean): Promise<Response> {
  const refused = forkCaller(request.method, isOwner);
  if (refused) return fail(refused.code, refused.message, refused.status);
  const body = await jsonBody(request);
  if (body === undefined) return fail("too-big", "Request bodies are capped at 1 MB.", 413);
  const ask = forkAsk(body);
  if (!ask) return fail("bad-request", "Send { app?, hash? }, or { app?, fork } to go on with one.", 400);
  const from: FileName & { app: StorageDid } = { app: meta.app, className: meta.className, name: meta.name };
  if (ask.app !== undefined && !parseDid(ask.app)) return fail("bad-request", "app is the DID of the app the copy belongs to.", 400);
  // The DID the copy's data is kept under, as for any file.
  const app = ask.app === undefined ? meta.app : await source.storageDid(ask.app);
  let to: FileName & { app: StorageDid };
  if (ask.fork) {
    const ref = parseLiveWorkerId(ask.fork);
    if (!ref || ref.host !== "cloud" || ref.name !== meta.className) return fail("no-fork", "No such fork is under way.", 404);
    to = { app, className: meta.className, name: ref.key };
  } else {
    const hash = app === meta.app ? (source.running()?.bundleHash ?? call.client.hash) : ask.hash;
    const record: Deployed | null = hash && BUNDLE_HASH.test(hash) ? await source.store(app).get(hash) : null;
    if (!record) return fail("bundle-unknown", "Upload this bundle to the cloud first.", 409, { hash: hash ?? "" });
    // By the DID each keeps its files under: a build made since the app moved names its new one.
    const kept = (did: string) => source.storageDid(did);
    const asKept = { backend: record.backend, did: await kept(record.did), heritage: await Promise.all((record.heritage ?? []).map(async (h) => ({ ...h, did: await kept(h.did) }))) };
    const no = forkTarget(meta.app, meta.className, asKept);
    if (no) return fail(no.code, no.message, no.status);
    const over = await source.overFiles(meta.owner);
    if (over) return over;
    to = { app, className: meta.className, name: randomId(16) };
    // The copy's whole size at once, before anything is copied.
    const use: (StorageUse & { ok: boolean }) | undefined = await source.workspace(meta.owner).storageSet(meta.owner, "files", fileKey(to), await source.stored(), true).catch(() => undefined);
    if (use && !use.ok) return fail("quota", ownerFull(use), 507);
    const target = source.target(to);
    const named = await source.idsOf([meta.owner, ...Object.keys(source.ever()), ...(source.oldPeople() ?? [])]);
    // Another app gets the owner's id alone, before anything there is about them.
    const own = named[meta.owner]!;
    const ids = app === meta.app ? named : { [meta.owner]: own };
    if (app !== meta.app) await source.store(app).adoptPerson(meta.owner, own);
    const began: boolean = await target.platformForkBegin(to, meta.owner, record, from, source.ran() ?? null, (await source.blobs()).room().bytes, ids, source.size());
    if (!began) return fail("exists", "This live file exists already.", 409);
    try {
      const sink: CopySink = {
        create: (...args) => target.platformForkCopy(from, "create", args),
        write: (...args) => target.platformForkCopy(from, "write", args),
        put: (...args) => target.platformForkCopy(from, "put", args),
        finish: (...args) => target.platformForkCopy(from, "finish", args),
      };
      const copied = await source.copy(sink);
      log("fork-copied", { app: meta.app, to: app, class: meta.className, ...copied });
    } catch (e) {
      log("fork-failed", { app: meta.app, to: app, message: e instanceof Error ? e.message : String(e) });
      await target.platformForkAbandon(from).catch(() => {});
      return fail("fork-failed", "Couldn't copy this file. Nothing was made. Try again.", 500);
    }
  }
  const target = source.target(to);
  const id = liveWorkerId({ host: "cloud", name: to.className, key: to.name });
  const blobs: { done: boolean } | null = await target.platformForkBlobs(from, FORK_PARTS);
  if (!blobs) return fail("no-fork", "No such fork is under way.", 404);
  if (!blobs.done) return json({ fork: id }, 202);
  const named = await source.named(meta);
  // A fork of the app takes over where the person was: their home file's copy is the fork's home file.
  const home = app !== meta.app && (await source.store(meta.app).homeOf(meta.owner).catch(() => null))?.name === meta.name;
  const made: { title: string } | { error: string; message: string; status: number; hash?: string } | null = await target.platformForkFinish(from, named?.name ?? meta.className, named?.folder, home);
  if (!made) return fail("no-fork", "No such fork is under way.", 404);
  if ("error" in made) return fail(made.error, made.message, made.status, { hash: made.hash });
  log("forked", { app: meta.app, to: app, class: meta.className });
  return json({ id, name: to.className, app, role: "owner", title: made.title }, 201);
}
