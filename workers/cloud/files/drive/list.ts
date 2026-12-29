// Every file a person can reach, of every app (ShellEntry GET /actors): each app's store (AppStore) says which there are,
// and the Drives name and place them. A store nobody asked for hours can take seconds to its first answer, so the listing
// comes in parts (?parts): a line for the person's folders, their agent sessions in Trash (which are no app's) and the
// apps to wait for, then one for each app, as it is in.
import { errorKind, twice } from "../../agents/sessions/agentbase";
import { appStore, didBatch, keptDid } from "../../identity/did/did-alias";
import type { AppStore } from "../../apps/store/app-store";
import { ROOT, type DriveFile } from "./tree";
import { addressPath } from "../../../dashboard/src/lib/address";
import { bundleUrl } from "../../../dashboard/src/lib/bundle-url";
import type { Drive } from "./owner";
import { log } from "../../platform/log";
import type { Workspace } from "../../identity/accounts/workspace";

/** How long an app's store may take before the listing goes without its files. */
const STORE_MS = 15_000;
/** A store that takes this long counts as late in the log. */
const LATE_MS = 1_000;

/** One app's part. `silent`: its store didn't answer, so what is there isn't known. */
type AppFiles = { app: string; files: object[]; trash: object[] } | { app: string; silent: true };

/** The person's folders, trashed agent sessions and the apps they have files of, at once, and each app's files as its store answers. No part rejects. */
export async function listFiles(exports: any, user: string, accountHandle: string | undefined) {
  const began = Date.now();
  const directory = exports.Directory.getByName("all");
  // Their handle starts their files' paths (claimed here the first time, as on /me).
  const batch = didBatch(exports);
  const aliases = (exports.Inbox.getByName(user).apps() as Promise<string[]>).then((noted) =>
    Promise.all(noted.map(async (kept) => [kept, await batch.allDids(keptDid(kept))] as const)),
  );
  const [names, mine, handle, trashedSessions]: [Awaited<typeof aliases>, ReturnType<Drive["list"]>, string, ReturnType<Workspace["trashedSessions"]> | null] = await Promise.all([
    aliases,
    exports.Drive.getByName(user).list(),
    directory.claim(user, accountHandle),
    // Null: they couldn't be read, which Trash says (loadTrash). The files don't wait or fail for it.
    twice(() => exports.Workspace.getByName(user).trashedSessions() as Promise<ReturnType<Workspace["trashedSessions"]>>).catch((e: unknown) => (log("sessions-trash-unread", { error: errorKind(e) }), null)),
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

  const others = new Set<string>();
  const read = async (kept: string, did: string) => {
    const store = appStore(exports, keptDid(kept));
    const listed: ReturnType<AppStore["fileList"]> = await store.fileList(user);
    if (!listed) return { files: [], trash: [] };
    // The app's newest build here, for a device without it.
    const { liveWorkers, trashed } = listed;
    const app = { did, src: bundleUrl(listed.did, listed.hash) };
    // Someone else's: its name and its address; which of their folders it is in stays theirs.
    const theirs = new Map<string, { title: string; path?: string }>();
    const owners = new Map<string, { app: string; id: string }[]>();
    for (const { owner, id } of liveWorkers) {
      if (!owner || owner === user) continue;
      const ids = owners.get(owner) ?? [];
      ids.push({ app: kept, id });
      owners.set(owner, ids);
    }
    await Promise.all(
      [...owners].map(async ([owner, ids]) => {
        others.add(owner);
        const [got, theirHandle]: [((DriveFile & { path?: string[] }) | null)[], string | null] = await Promise.all([
          exports.Drive.getByName(owner).names(ids).catch(() => []),
          directory.handleOf(owner),
        ]);
        for (const d of got) {
          const path = d && pathOf(theirHandle, d.path);
          if (d) theirs.set(d.id, { title: d.name, ...(path ? { path } : {}) });
        }
      }),
    );
    return {
      // Who is in the shared ones is /actors/people.
      files: liveWorkers.map(({ owner, ...f }) => ({ ...f, app, ...(owner && owner !== user ? theirs.get(f.id) : named.get(`${kept} ${f.id}`)) })),
      // In every app, so a device without an app still lists (and restores) its deleted files.
      trash: trashed.map(({ name: _n, role: _r, ...t }) => ({ ...t, app })),
    };
  };

  const headMs = Date.now() - began;
  let firstFileMs: number | undefined;
  const took: number[] = [];
  const parts = [...apps].map(async ([app, kept]): Promise<AppFiles> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new Error("The app's store didn't answer in time.")), STORE_MS)));
    try {
      // Asked again at once where it failed: a store that restarts for a deploy fails what it was doing.
      const all = await Promise.race([Promise.all(kept.map((k) => read(k, app).catch(() => read(k, app)))), over]);
      if (all.some((part) => part.files.length)) firstFileMs ??= Date.now() - began;
      return { app, files: all.flatMap((a) => a.files), trash: all.flatMap((a) => a.trash) };
    } catch (e) {
      log("files-store-silent", { app, ms: Date.now() - began, message: e instanceof Error ? e.message.slice(0, 200) : String(e) });
      return { app, silent: true };
    } finally {
      clearTimeout(timer);
      took.push(Date.now() - began);
    }
  });
  /** Logs how long it took, once every app is in: `most` is when all but the slowest were. */
  const logged = Promise.all(parts).then((all) => {
    const files = all.reduce((n, p) => n + ("files" in p ? p.files.length : 0), 0);
    log("files-listed", { ms: Date.now() - began, headMs, firstFileMs, most: took.at(-2) ?? 0, late: took.filter((ms) => ms > LATE_MS).length, apps: all.length, files, owners: others.size });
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
