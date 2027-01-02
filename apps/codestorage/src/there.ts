// A person's uncommitted changes in a repository on the server, there and on this device, brought together. The device's record
// (staged.ts) is what the page reads and writes, with or without a network. Here it goes to the server, and what another
// device did there comes back. The server decides where both changed one thing: it keeps both, the other beside it.
//
// Nothing of the device's that the server hasn't is dropped here. What it had goes only once the server says it is gone.
//
// An answer can get lost, and a save can arrive long after it was sent. So before one goes, the record says that what it
// changes is UNSURE there, and it goes again, as it is by then, until an answer comes. Each has a number: the server takes none
// after a later one, and knows which text a device wrote, so that this device's next one goes over it and another's stays beside.
import { CloudError } from "@alto-os/sdk";
import type { DraftSaved, ServerRepo } from "./server";
import { blobId, read, retyped, settle, type Kept } from "./staged";
import { UNSURE, type Sent } from "./store";
import { OBJECT_MAX } from "../shared/git";
import { same } from "../shared/versions";

/** Bigger than the server takes: it stays in this browser alone, and the page says so. */
export const tooBig = (data: Uint8Array | null) => !!data && data.byteLength > OBJECT_MAX;

/**
 * One run, for the record `at` of the person `as` (their id in the app's token). `writes`: whether they may change the
 * repository; one who may only read keeps, takes and drops what they had.
 */
export async function together(server: ServerRepo, repo: string, at: string, as: string, writes: boolean): Promise<void> {
  try {
    await run(server, repo, at, as, writes);
  } catch (e) {
    const code = e instanceof CloudError ? e.code : "";
    // The repository was restored to before. Nothing it lacks now was dropped by the person: this device's copy stays, and all of
    // it goes again. It counts as there only once the server answered that it has it.
    if (code === "taken-back") await settle(repo, at, (now) => ({ now, sent: { files: [], message: { text: "", v: 0 }, last: 0 } }));
    // A later number of this name's was there: a copy of this browser's data is in use elsewhere, too. This one takes a new name.
    else if (code === "draft-late") await settle(repo, at, (now) => ({ now, sent: { device: undefined } }));
    else throw e;
    await run(server, repo, at, as, writes);
  }
}

// A draft's bytes are immutable. An older tab can replace them without updating any sync metadata.
const knownIds = new WeakMap<Uint8Array, string>();
async function stagedId(data: Uint8Array) {
  const known = knownIds.get(data);
  if (known) return known;
  const oid = await blobId(data);
  knownIds.set(data, oid);
  return oid;
}

async function run(server: ServerRepo, repo: string, at: string, as: string, writes: boolean): Promise<void> {
  const was = await read(repo, at);
  const sent = new Map(was.sent?.files);
  const said = was.sent?.message ?? { text: "", v: 0 };
  const known = was.sent?.last ?? 0;
  const oids = new Map(await Promise.all([...was.changes].map(async ([p, data]) => [p, data && (await stagedId(data))] as const)));

  const changed = [...was.changes]
    .filter(([p]) => !sent.has(p) || sent.get(p)!.oid !== oids.get(p) || sent.get(p)!.base !== was.bases.get(p))
    .map(([path, data]) => ({ path, was: sent.get(path)?.v, base: was.bases.get(path), data, oid: oids.get(path)! }));
  const put = writes ? changed.filter((p) => !tooBig(p.data)) : [];
  const drop = [...sent].filter(([p]) => !was.changes.has(p)).map(([path, { v }]) => ({ path, was: v }));
  const typed = !!said.unsure || was.message !== said.text;
  const message = typed && (writes || !was.message) ? { text: was.message, was: said.v } : undefined;
  const saved: DraftSaved = { got: new Map() };
  if (put.length || drop.length || message) {
    let device = "";
    let n = 0;
    await settle(repo, at, (now, before) => {
      device = before.device ?? crypto.randomUUID();
      n = (before.device && before.n) || 0;
      const files = new Map(sent);
      for (const { path, was = 0 } of [...put, ...drop]) files.set(path, { ...files.get(path), v: was, oid: UNSURE });
      // One for each call it may take.
      return { now, sent: { files: [...files], message: message ? { ...said, unsure: true } : said, device, n: n + put.length + 2 } };
    });
    try {
      await server.draftSave(as, known, { put, drop, message, device, n }, saved);
    } catch (e) {
      // The calls that were answered needn't go again.
      const { there, got } = saved;
      if (there)
        await settle(repo, at, (now, before) => {
          const files = new Map(before.files);
          for (const { path, oid, base } of put) if (got.has(path)) files.set(path, { v: got.get(path)!, oid, base });
          return { now, sent: { files: [...files], last: there.v } };
        });
      throw e;
    }
  }
  const { got } = saved;
  const there = saved.there ?? (await server.draftRead(as, known));

  /** Changed here, and not taken by the server. */
  const unsent = new Set(changed.filter((p) => !put.includes(p)).map((p) => p.path));
  /** What is there now, with its bytes where this device hasn't them. */
  const now = new Map<string, { v: number; oid: string | null; base?: string | null; data?: Uint8Array | null }>();
  for (const f of there.files) {
    if (got.get(f.path) === f.v) now.set(f.path, { v: f.v, oid: oids.get(f.path)!, base: f.base });
    else if (sent.get(f.path)?.v === f.v) now.set(f.path, sent.get(f.path)!);
    else if (f.size === null) now.set(f.path, { v: f.v, oid: null, base: f.base, data: null });
    else {
      const its = await server.draftFile(as, f.path);
      // Gone since the list: the next run's.
      if (its) now.set(f.path, { v: its.v, oid: await stagedId(its.data), base: f.base, data: its.data });
    }
  }

  await settle(repo, at, (local) => {
    const files: Sent["files"] = [];
    const next: Kept = { changes: new Map(local.changes), bases: new Map(local.bases), message: local.message };
    for (const p of new Set([...now.keys(), ...sent.keys(), ...local.changes.keys(), ...was.changes.keys()])) {
      const f = now.get(p);
      // Changed here since, or not sent: it stays as it is, over the version it was changed on.
      const own = local.changes.has(p) !== was.changes.has(p) || !same(local.changes.get(p), was.changes.get(p)) || local.bases.get(p) !== was.bases.get(p) || unsent.has(p);
      if (own) {
        // Another device's that this one hasn't taken stays unseen, also if this one's is what it was before.
        const over = f && (f.data === undefined ? f : sent.has(p) && { ...sent.get(p)!, oid: UNSURE });
        if (over) files.push([p, { v: over.v, oid: over.oid, base: over.base }]);
        continue;
      }
      if (!f) {
        next.changes.delete(p);
        next.bases.delete(p);
        continue;
      }
      if (f.data !== undefined) {
        next.changes.set(p, f.data);
        if (f.base === undefined) next.bases.delete(p);
        else next.bases.set(p, f.base);
      }
      files.push([p, { v: f.v, oid: f.oid, base: f.base }]);
    }
    let text: Sent["message"] = there.message;
    if (local.message === was.message && (!typed || message)) next.message = text.text;
    // Typed on since: in the place of what this device sent, with what another put there; or else over what it knew.
    else if (message) next.message = retyped(text.text, was.message, local.message);
    else text = { ...said, unsure: true };
    // Answered whole, the name is done: with a copy of this browser's data in use elsewhere, both would go on under it, and each
    // take the other's for its own. After a restore there may be a copy too many for that.
    const done = saved.there && writes;
    return { now: next, sent: { files, message: text, last: there.v || known, ...(done ? { device: undefined } : {}) } };
  });
}
