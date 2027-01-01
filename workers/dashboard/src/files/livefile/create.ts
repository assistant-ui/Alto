import type { InstalledApp } from "../../apps/records/model";
import { loadAccount } from "../../account/session";
import { LIVE_FILES, committed, req, store } from "../../platform/storage/db";
import { personHere, personKnown } from "../../account/person-here";
import { type LiveFile, invalidateLiveFilesCache, notifyLiveFilesChanged, allLiveFiles, inCloud, unowned, whose, owned, sortRecent, unhide } from "./records";
import { CloudError } from "../../platform/cloud/request";
import { nameKey } from "../../../../../packages/protocol/src/file-names";

type NewLiveFile = {
  kind?: "local" | "cloud";
  actor?: string;
  actors?: string[];
  live?: { id: string; key: string };
  from: LiveFile["from"];
  title?: string;
  /** A person gave it that title (LiveFile.named). */
  named?: boolean;
  /** It begins in its page (LiveFile.unmade); `once` and `folder` as there. */
  unmade?: true;
  once?: string;
  folder?: string;
  /** A draft made without an account (LiveFile.guest). */
  guest?: true;
  /** Whose it is known by: nothing is written once somebody else, or nobody, is here (mustBeHere). */
  who?: string | null;
};

/** Throws "signed-out" unless `who` (personHere, as something of theirs was read; undefined: not known) is still who is here. */
export function mustBeHere(who: string | null | undefined): void {
  if (who !== undefined && personHere() !== who) throw new CloudError("signed-out", "The sign-in changed meanwhile. Try again.");
}

/** Makes a live file of `app`, a new one each time: for one there may be already, findOrCreateLiveFile. The first live file of an app takes the app's id. */
export function createLiveFile(app: Pick<InstalledApp, "id" | "bundleId" | "name">, opts: NewLiveFile): Promise<LiveFile> {
  return findOrCreateLiveFile(app, () => undefined, opts);
}

/**
 * The app's live file `pick` finds among its files (most recently opened first), else a new one as createLiveFile
 * makes it. One transaction for both: two opens of one link at once (two tabs, or React's development double
 * effect) find one file, never one each.
 */
export async function findOrCreateLiveFile(
  app: Pick<InstalledApp, "id" | "bundleId" | "name">,
  pick: (files: LiveFile[]) => LiveFile | undefined,
  opts: NewLiveFile,
): Promise<LiveFile> {
  // Another account's file of the same LiveWorker is theirs: this one's is a record of its own. One with no owner, from
  // before, is whoever's opens it.
  if (inCloud(opts) && !personKnown() && (await allLiveFiles()).some((g) => g.app === app.id && g.of)) await loadAccount();
  const is = await whose();
  const files = await store("readwrite", LIVE_FILES);
  const all = (await req(files.getAll())) as LiveFile[];
  const existing = sortRecent(all.filter((g) => g.app === app.id && (is(g) === "ours" || (inCloud(opts) && unowned(g)))));
  const found = pick(existing);
  // From here to the write nothing is waited for.
  mustBeHere(opts.who);
  if (found) {
    if (!unowned(found) || !inCloud(found)) {
      // Another window may have made it just now, and this one not have heard yet: its tab would close (shell/tabs/app-host.tsx).
      if (!(await allLiveFiles()).some((g) => g.id === found.id)) invalidateLiveFilesCache();
      return found;
    }
    const own = owned(found);
    await committed(files.put(own));
    notifyLiveFilesChanged();
    return own;
  }
  const first = !all.some((g) => g.app === app.id || g.id === app.id);
  const kind = opts.kind ?? "local";
  // One that begins in its page with somebody signed in, or last known to be, is theirs alone until it is made (whose).
  const person = kind === "local" && opts.unmade ? personHere() : undefined;
  const liveFile = owned({
    id: first ? app.id : crypto.randomUUID(),
    app: app.id,
    did: app.bundleId,
    kind,
    ...(opts.guest ? { guest: true as const } : {}),
    ...(kind === "cloud" ? (opts.actors ? { actors: [...opts.actors] } : { actor: opts.actor }) : {}),
    ...(kind === "local" && opts.live ? { live: { id: opts.live.id, key: opts.live.key } } : {}),
    ...(kind === "local" && opts.unmade ? { unmade: person ? (true as const) : ("untouched" as const), ...(person && { of: person }), ...(opts.once && { once: opts.once }), ...(opts.folder && { folder: opts.folder }) } : {}),
    ...(opts.title ? { title: opts.title } : !first && opts.from === "new" ? { title: nextName(app.name, existing) } : {}),
    ...(opts.title && opts.named ? { named: true as const } : {}),
    from: opts.from,
    ...(first ? { primary: true } : {}),
    createdAt: Date.now(),
  });
  await committed(files.put(liveFile));
  invalidateLiveFilesCache();
  // Opened again (a share link, the picker): back in Files.
  if (liveFile.actor) await unhide(liveFile.actor);
  notifyLiveFilesChanged();
  return liveFile;
}

/** New's name for an app's next file: "<app> <n>", the first n from its count up that none of its files has. */
function nextName(name: string, files: LiveFile[]): string {
  const taken = new Set(files.map((g) => nameKey(g.title || name)));
  let n = files.length + 1;
  while (taken.has(nameKey(`${name} ${n}`))) n++;
  return `${name} ${n}`;
}

/** A new file on this device. New (on Home, or alto.newLiveFile()) makes a LiveWorker instead when the app has them (src/files/create.ts). */
export function newLiveFile(app: Pick<InstalledApp, "id" | "bundleId" | "name">, unmade = false) {
  return createLiveFile(app, { from: "new", ...(unmade && { unmade }) });
}
