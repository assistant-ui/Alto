import { LIVE_FILES, META, committed, done, req, store } from "../../lib/db";
import { parseLiveWorkerId } from "../../lib/live-workers/model";
import { movePin } from "../../lib/pinned";
import { type LiveFile, invalidateLiveFilesCache, notifyLiveFilesChanged, listLiveFiles, owned, putLiveFile, getLiveFile } from "./records";

/** Keeps which of an app's files here is its home file on `host`, as the host just said (`home`: its LiveWorker; none there when undefined). */
export const rememberHome = (did: string, host: string, home: string | undefined) => rememberHomes(host, new Map([[did, home]]));

export async function rememberHomes(host: string, homes: ReadonlyMap<string, string | undefined>): Promise<void> {
  const changed = (g: LiveFile) => homes.has(g.did) && !!g.actor && parseLiveWorkerId(g.actor)?.host === host && !!g.home !== (g.actor === homes.get(g.did));
  const changes = (await listLiveFiles()).filter(changed);
  if (!changes.length) return;
  const files = await store("readwrite", LIVE_FILES);
  await Promise.all([
    done(files.transaction),
    ...changes.map(async (was) => {
      const g = (await req(files.get(was.id))) as LiveFile | undefined;
      if (!g || g.actor !== was.actor || g.did !== was.did || g.of !== was.of || !changed(g)) return;
      const { home: _was, ...rest } = g;
      files.put(g.actor === homes.get(g.did) ? { ...rest, home: true } : rest);
    }),
  ]);
  invalidateLiveFilesCache();
}

/** The meta key of the apps (DIDs) with files on each host besides the cloud, as it last listed them to this device. */
const HOST_APPS = "host-apps";
export const appsOnHosts = async () => ((await req((await store("readonly", META)).get(HOST_APPS))) as Record<string, string[]> | undefined) ?? {};

/** Keeps what `host` just listed: every app with files there, or (`did`) whether that one has any, on a host that listed them all before. */
export async function noteHostApps(host: string, listed: Iterable<string> | { did: string; any: boolean }): Promise<void> {
  const s = await store("readwrite", META);
  const all = ((await req(s.get(HOST_APPS))) as Record<string, string[]> | undefined) ?? {};
  const had = all[host];
  let now: string[] | undefined;
  if (!("did" in listed)) now = [...new Set(listed)].sort();
  else if (had && had.includes(listed.did) !== listed.any) now = listed.any ? [...had, listed.did].sort() : had.filter((d) => d !== listed.did);
  if (now && now.join() !== had?.join()) await committed(s.put({ ...all, [host]: now }, HOST_APPS));
}

/**
 * A file on this device moved to a host (files/move-to-host.ts moveToHost): from now on it is LiveWorker `actor`, under the same
 * id, so its app finds what its frame kept for it and moves that in. `guest`: a draft made without an account. Answers the file as it is now.
 */
export async function moveLiveFileTo(id: string, actor: string, guest = false): Promise<LiveFile | undefined> {
  const g = await getLiveFile(id);
  if (!g || g.kind !== "local" || g.live || g.actors) return g;
  const moved = owned({ ...g, kind: "cloud", actor, unmade: undefined, ...(guest && { guest: true as const }) });
  await putLiveFile(moved);
  // Home finds it by its id here too (files/library.ts); Pinned by its key alone.
  movePin(id, actor);
  notifyLiveFilesChanged();
  return moved;
}

/**
 * A draft made without an account that the cloud deleted, while its page was still open: the file is one that isn't made yet
 * again, so what the page has goes into a new one (alto-ui/begun), of whoever signs in.
 */
export async function beginAgain(id: string): Promise<void> {
  const g = await getLiveFile(id);
  if (!g?.guest) return;
  await putLiveFile({ ...g, kind: "local", actor: undefined, guest: undefined, of: undefined, unmade: true, createdAt: Date.now() });
  notifyLiveFilesChanged();
}
