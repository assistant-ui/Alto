import { LIVE_FILES, META, committed, done, req, store } from "../../platform/storage/db";
import { parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { movePin } from "../../shell/sidebar/pinned";
import { type LiveFile, invalidateLiveFilesCache, notifyLiveFilesChanged, listLiveFiles, owned, putLiveFile, getLiveFile } from "./records";

/** Keeps which of an app's files here is its home file on `host`, as the host just said (`home`: its LiveWorker; none there when undefined). */
export const rememberHome = (did: string, host: string, home: string | undefined, current?: () => boolean) => rememberHomes(host, new Map([[did, home]]), current);

export async function rememberHomes(host: string, homes: ReadonlyMap<string, string | undefined>, current = () => true): Promise<void> {
  const changed = (g: LiveFile) => homes.has(g.did) && !!g.actor && parseLiveWorkerId(g.actor)?.host === host && !!g.home !== (g.actor === homes.get(g.did));
  const changes = (await listLiveFiles()).filter(changed);
  if (!changes.length || !current()) return;
  const files = await store("readwrite", LIVE_FILES);
  const rows = await Promise.all(changes.map((g) => req(files.get(g.id)) as Promise<LiveFile | undefined>));
  if (!current()) return;
  for (const [i, g] of rows.entries()) {
    const was = changes[i]!;
    if (!g || g.actor !== was.actor || g.did !== was.did || g.of !== was.of || !changed(g)) continue;
    const { home: _was, ...rest } = g;
    files.put(g.actor === homes.get(g.did) ? { ...rest, home: true } : rest);
  }
  await done(files.transaction);
  invalidateLiveFilesCache();
}

/** The meta key of the apps (DIDs) with files on each host besides the cloud, as it last listed them to this device. */
const HOST_APPS = "host-apps";
export const appsOnHosts = async () => ((await req((await store("readonly", META)).get(HOST_APPS))) as Record<string, string[]> | undefined) ?? {};

/** An incomplete listing cannot establish which other apps have no files here. */
export async function noteHostApps(host: string, known: ReadonlyMap<string, boolean>, complete: boolean, current: () => boolean): Promise<void> {
  const s = await store("readwrite", META);
  const all = ((await req(s.get(HOST_APPS))) as Record<string, string[]> | undefined) ?? {};
  const had = all[host];
  if (!current() || (!complete && !had)) return;
  const apps = new Set(complete ? [] : had);
  for (const [did, any] of known) {
    if (any) apps.add(did);
    else apps.delete(did);
  }
  const now = [...apps].sort();
  if (now.join() !== had?.join()) await committed(s.put({ ...all, [host]: now }, HOST_APPS));
}

/**
 * A file on this device moved to a host (files/move-to-host.ts moveToHost): from now on it is LiveWorker `actor`, under the same
 * id, so its app finds what its frame kept for it and moves that in. `guest`: a draft made without an account. One that
 * began in its page is marked as one whose pages keep things here (LiveFile.drafted). Answers the file as it is now.
 */
export async function moveLiveFileTo(id: string, actor: string, guest = false, title?: string): Promise<LiveFile | undefined> {
  const g = await getLiveFile(id);
  if (!g || g.kind !== "local" || g.live || g.actors) return g;
  const moved = owned({ ...g, ...(title && !g.named && { title }), kind: "cloud", actor, unmade: undefined, once: undefined, folder: undefined, ...(guest ? { guest: true as const } : g.unmade && { drafted: true as const }) });
  await putLiveFile(moved);
  // Home finds it by its id here too (files/library.ts); Pinned by its key alone.
  movePin(id, actor);
  notifyLiveFilesChanged();
  return moved;
}

/**
 * Drafts made without an account that the cloud deleted while their page was still open (sign-in.ts draftsGone): each file is
 * one that isn't made yet again, so what its page has goes into a new one (alto-ui/begun), of whoever signs in.
 */
export async function beginAgain(deleted: [file: string, actor: string][]): Promise<void> {
  if (!deleted.length) return;
  const files = await store("readwrite", LIVE_FILES);
  for (const [id, actor] of deleted) {
    const g = (await req(files.get(id))) as LiveFile | undefined;
    // Not one that an account took since, in another tab.
    if (g?.guest && g.actor === actor) files.put({ ...g, kind: "local", actor: undefined, guest: undefined, of: undefined, unmade: true, createdAt: Date.now() });
  }
  await done(files.transaction);
  notifyLiveFilesChanged();
}
