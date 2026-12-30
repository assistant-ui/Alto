// Every file a person can reach, of every app (ShellEntry GET /actors): each app's store (AppStore) says which there are,
// and the Drives name and place them. A store nobody asked for hours can take seconds to its first answer, so the listing
// comes in parts (?parts): a line for the person's folders, their agent sessions in Trash (which are no app's) and the
// apps to wait for, then one for each app, as it is in.
import type { CloudExports } from "../../platform/rpc";
import { errorKind, twice } from "../../agents/sessions/agentbase";
import { appStore, didBatch, keptDid } from "../../identity/did/did-alias";
import { ROOT, type DriveFile } from "./tree";
import { addressPath } from "../../../../packages/protocol/src/address";
import { bundleUrl } from "../../../../packages/protocol/src/bundle-url";
import { log } from "../../platform/log";

/** How long an app's store may take before the listing goes without its files. */
const STORE_MS = 15_000;
const OPTIONAL_MS = 2_000;
/** A store that takes this long counts as late in the log. */
const LATE_MS = 1_000;

/** One app's part. `silent`: its store didn't answer, so what is there isn't known. */
type AppFiles = { app: string; files: object[]; trash: object[]; actors?: true; namesUnread?: true } | { app: string; silent: true };

/** A late RPC can still settle. Check before starting another call on its behalf. */
async function within<T>(ms: number, work: (check: () => void) => Promise<T>): Promise<T> {
  const until = Date.now() + ms;
  const timeout = new Error("The listing deadline passed.");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done = false;
  const over = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(timeout), ms)));
  const check = () => {
    if (done || Date.now() >= until) throw timeout;
  };
  try {
    return await Promise.race([work(check), over]);
  } finally {
    clearTimeout(timer);
    done = true;
  }
}

/** The person's folders, trashed agent sessions and the apps they have files of, at once, and each app's files as its store answers. No part rejects. */
export async function listFiles(exports: CloudExports, user: string, accountHandle: string | undefined) {
  const began = Date.now();
  const directory = exports.Directory.getByName("all");
  // Their handle starts their files' paths (claimed here the first time, as on /me).
  const batch = didBatch(exports);
  const aliases = exports.Inbox.getByName(user).apps().then((noted) =>
    Promise.all(noted.map(async (kept) => [kept, await batch.allDids(keptDid(kept))] as const)),
  );
  const sessions = within(OPTIONAL_MS, (check) => twice(async () => {
    check();
    return exports.Workspace.getByName(user).trashedSessions();
  })).catch((e: unknown) => (log("sessions-trash-unread", { error: errorKind(e) }), null));
  const [names, mine, handle] = await Promise.all([
    aliases,
    exports.Drive.getByName(user).list(),
    directory.claim(user, accountHandle),
  ]);
  // Noted under the DID the app's data is kept by; listed under its newest (did-alias.ts), which two may share.
  const apps = new Map<string, string[]>();
  /** Each of those and every DID it has had, so a device that still runs it as an older one finds it, and an app in none has no files. */
  const dids: Record<string, string[]> = {};
  for (const [kept, all] of names) {
    const did = all.at(-1)!;
    apps.set(did, [...(apps.get(did) ?? []), kept]);
    dids[did] = [...new Set([...(dids[did] ?? []), ...all])];
  }

  const folderOf = new Map(mine.folders.map((f) => [f.id, f]));
  const pathIn = (d: DriveFile) => {
    const out = [d.name];
    for (let at = d.folder, n = 0; at !== ROOT && n < 64; n++) {
      const f = folderOf.get(at);
      if (!f) break;
      out.unshift(f.name);
      at = f.parent;
    }
    return out;
  };
  const pathOf = (h: string | null, segments: string[] | undefined) => (h && segments ? addressPath(h, segments) : undefined);
  /** A file's name and place, by its app's DID and its id. */
  const named = new Map<string, { title: string; folder?: string; path?: string; draft?: true; named?: true }>();
  for (const d of mine.files) {
    if (d.trashed !== undefined) continue;
    const path = pathOf(handle, pathIn(d));
    named.set(`${d.app} ${d.id}`, { title: d.name, ...(d.named ? { named: true as const } : {}), ...(d.draft ? { draft: true as const } : { ...(d.folder !== ROOT ? { folder: d.folder } : {}), ...(path ? { path } : {}) }) });
  }

  const handles = new Map<string, Promise<string | null | undefined> | undefined>();
  const slowest = { storeMs: 0, namesMs: 0, handleMs: 0 };
  const reads = { storeMs: 0, namesMs: 0, handleMs: 0 };
  type Call = { part: keyof typeof slowest; start: number };
  const unanswered = new Set<Call>();
  const count = ({ part, start }: Call) => {
    slowest[part] = Math.max(slowest[part], Date.now() - start);
  };
  const timed = async <T>(part: Call["part"], ask: () => PromiseLike<T>): Promise<T> => {
    const call = { part, start: Date.now() };
    reads[part]++;
    unanswered.add(call);
    try {
      return await ask();
    } finally {
      unanswered.delete(call);
      count(call);
    }
  };
  const handleOf = (owner: string) => {
    let reading = handles.get(owner);
    if (!reading) {
      reading = within(OPTIONAL_MS, () => timed("handleMs", () => directory.handleOf(owner))).catch(() => {
        handles.set(owner, undefined);
        return undefined;
      });
      handles.set(owner, reading);
    }
    return reading;
  };
  const read = async (kept: string, did: string, check: () => void) => {
    const listed = await twice(async () => {
      check();
      return timed("storeMs", () => appStore(exports, keptDid(kept)).fileList(user));
    });
    check();
    if (!listed) return { files: [], trash: [], listed: false };
    // The app's newest build here, for a device without it.
    const { liveWorkers, trashed } = listed;
    const app = { did, src: bundleUrl(listed.did, listed.hash) };
    // Someone else's: its name and its address; which of their folders it is in stays theirs.
    let namesUnread = false;
    const theirs = new Map<string, { title?: string; path?: string; named?: true; nameGap?: "title" | "path" }>();
    const owners = new Map<string, { app: string; id: string }[]>();
    for (const { owner, id } of liveWorkers) {
      if (!owner || owner === user) continue;
      const ids = owners.get(owner) ?? [];
      ids.push({ app: kept, id });
      owners.set(owner, ids);
    }
    await Promise.all(
      [...owners].map(async ([owner, ids]) => {
        const [got, theirHandle] = await Promise.all([
          within(OPTIONAL_MS, () => timed("namesMs", () => exports.Drive.getByName(owner).names(ids))).catch(() => undefined),
          handleOf(owner),
        ]);
        if (got === undefined || theirHandle === undefined) namesUnread = true;
        if (!got) {
          for (const { id } of ids) theirs.set(id, { nameGap: "title" });
          return;
        }
        for (const d of got) {
          const path = d && pathOf(theirHandle ?? null, d.path);
          if (d) theirs.set(d.id, { title: d.name, ...(d.named ? { named: true as const } : {}), ...(path ? { path } : {}), ...(theirHandle === undefined && { nameGap: "path" as const }) });
        }
      }),
    );
    return {
      listed: true,
      namesUnread,
      // Who is in the shared ones is /actors/people.
      files: liveWorkers.map(({ owner, ...f }) => ({ ...f, app, ...(owner && owner !== user ? theirs.get(f.id) : named.get(`${kept} ${f.id}`)) })),
      // In every app, so a device without an app still lists (and restores) its deleted files.
      trash: trashed.map(({ name: _n, role: _r, ...t }) => ({ ...t, app })),
    };
  };

  let firstFileMs: number | undefined;
  const took: number[] = [];
  const parts = [...apps].map(async ([app, kept]): Promise<AppFiles> => {
    try {
      const all = await within(STORE_MS, (check) => Promise.all(kept.map((k) => read(k, app, check))));
      if (all.some((part) => part.files.length)) firstFileMs ??= Date.now() - began;
      // A public DID can cover several stores. Only a single matching store can stand in for the app's own /actors.
      const actors = kept.length === 1 && all[0]!.listed && (await batch.storageDid(app)) === kept[0];
      return { app, ...(actors && { actors: true as const }), files: all.flatMap((a) => a.files), trash: all.flatMap((a) => a.trash), ...(all.some((a) => a.namesUnread) && { namesUnread: true as const }) };
    } catch (e) {
      log("files-store-silent", { app, ms: Date.now() - began, message: e instanceof Error ? e.message.slice(0, 200) : String(e) });
      return { app, silent: true };
    } finally {
      took.push(Date.now() - began);
    }
  });
  const trashedSessions = await sessions;
  const headMs = Date.now() - began;
  /** Logs how long it took, once every app is in or given up on: `most` is when all but the slowest were. */
  const logged = Promise.all(parts).then((all) => {
    const pending = { storeMs: 0, namesMs: 0, handleMs: 0 };
    for (const call of unanswered) {
      count(call);
      pending[call.part]++;
    }
    const files = all.reduce((n, p) => n + ("files" in p ? p.files.length : 0), 0);
    log("files-listed", {
      ms: Date.now() - began, headMs, firstFileMs: firstFileMs === undefined ? undefined : Math.max(headMs, firstFileMs),
      most: took.length < 2 ? 0 : Math.max(headMs, took.at(-2)!), late: took.filter((ms) => ms > LATE_MS).length, apps: all.length, files, owners: handles.size,
      handleReads: reads.handleMs, nameReads: reads.namesMs, storeReads: reads.storeMs, ...slowest,
      handlePending: pending.handleMs, namesPending: pending.namesMs, storePending: pending.storeMs,
    });
  });
  return { head: { handle, folders: mine.folders, trashedSessions, apps: [...apps.keys()], dids }, parts, logged };
}

/** The listing as it comes, a JSON line for each part. */
export function filesAsTheyCome({ head, parts }: Awaited<ReturnType<typeof listFiles>>): Response {
  const line = (part: object) => new TextEncoder().encode(`${JSON.stringify(part)}\n`);
  const body = new ReadableStream<Uint8Array>({
    async start(out) {
      out.enqueue(line(head));
      await Promise.all(parts.map(async (part) => out.enqueue(line(await part))));
      out.close();
    },
  });
  return new Response(body, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store, no-transform" } });
}
