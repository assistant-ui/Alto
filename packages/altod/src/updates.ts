// Files stay on the newest build their app's feed lists, with no shell opening them: every few minutes altod reads the
// feed of each app that has a file here (the cloud's rule for which: followedFeed; for an app that moved, moved.ts), keeps its newest build as one a shell
// sends (keepBundle), and moves each file to it. The file's folders are copied first, with its box stopped. If the build
// doesn't start on the file, onUpgrade included, the copy and the build before it are put back. If its own code failed, that
// build isn't tried on the file again; after any other failure (no room, a limit, every box in use) it is, later and at
// most 6 hours apart. An update that lets the app's backend reach more hosts waits for the owner, who takes it by
// opening the file in Alto (file-builds.ts gate).
import { execFile } from "node:child_process";
import { constants, existsSync } from "node:fs";
import { cp, mkdir, readdir, rename, statfs } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import type { Alone } from "./alone.ts";
import { keepBundle, pruneBuilds, runnableBuild } from "./bundles.ts";
import { checkedGet, type Lookup } from "./egress.ts";
import { boxDir, goBack, hostDir, removeFolder } from "./file-database.ts";
import { readBytes } from "./http.ts";
import { DeployError, MAX_BUNDLE_BYTES, MAX_FEED_BYTES, addedHosts, bytesHash, followedFeed, hostsText, movedSince, parseUpdateManifest, pickUpdate, releaseLess, releaseOf, type Deployed, type UpdateEntry } from "./kit.ts";
import type { Moves } from "./moved.ts";
import type { UnstableOwner } from "./public.ts";
import type { BuildRow, FileRow, Store } from "./store.ts";
import { Withdrawn, type Allowed } from "./withdrawn.ts";
import { flush, flushAll } from "../../host-kit/flush.ts";
import { releaseLabel, sameRelease } from "../../app-bundle/src/swbn/release.ts";

const FOLLOW_MS = 10 * 60_000;
const FEED_MS = 10_000;
const BUNDLE_MS = 60_000;
/**
 * How long the copy from before an update that went well stays: a build that starts can still have spoiled data, and an
 * owner has no other way back. What people deleted since is still in it, so a program can have it gone at once (keepsCopy).
 */
const COPY_MS = 14 * 24 * 60 * 60_000;
/** How long a build no file needs stays after a shell last asked for it. */
const BUILD_IDLE_MS = 60 * 60_000;
/** The longest until what failed for no fault of the build's is tried again: each try copies the file, or fetches the build. */
const AGAIN_MS = 6 * 60 * 60_000;

/** A file's folders as they were before its last update that went well. */
const copyDir = (dataDir: string, id: string) => join(dataDir, "updates", id);
/** As they were before the one under way, to undo it with: apart, so that one that fails, or a way back, leaves the copy from before. */
const undoDir = (dataDir: string, id: string) => `${copyDir(dataDir, id)}.undo`;
/** The same while it is being made: of no use when that is cut off. */
const MAKING = ".making";

/**
 * As a file system can: without copying bytes where it shares them. A link an app left is copied as the link it is. On the
 * disk once it resolves: what it is a copy of is written to or removed next. On a Mac by its own cp: Node's copies every byte
 * there whatever `mode` says (26.15). cp does so too, silently, on a disk that isn't APFS (the system's own always is), so that is said.
 */
async function copy(from: string, to: string, log: (line: string) => void) {
  if (process.platform === "darwin") {
    const [here, system] = await Promise.all([statfs(from), statfs("/")]);
    if (here.type !== system.type) log(`${from} is on a disk that can't share a copy's bytes, so each copy of it takes its full size.`);
    await promisify(execFile)("/bin/cp", ["-cRP", from, to]);
  } else await cp(from, to, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE });
  await flushAll(to);
  await flush(dirname(to));
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const labelOf = (build: BuildRow) => releaseLabel(releaseOf(build.record));

/**
 * Whether the program holds `record`'s build back from the file (unstable_runBuild): one no newer than
 * the newest that was there when the file was put on an older one. A build newer than that isn't, so a repaired one arrives by itself, and with it the hold is over.
 */
export function heldBack(store: Store, file: FileRow, record: Deployed): boolean {
  return holdOf(store, file) !== undefined && !releaseLess(file.held!.upTo, releaseOf(record));
}
/** The hold on a file, while it runs an older build than it is held back from. */
export function holdOf(store: Store, file: FileRow): FileRow["held"] | undefined {
  const running = store.build(file.build);
  return file.held && running && releaseLess(releaseOf(running.record), file.held.upTo) ? file.held : undefined;
}

/**
 * Why a file didn't start on a build. `bad`: the build's own code failed, so it would again, and it isn't tried on that
 * file any more. Whatever else it was (no room, a limit, every box in use), this host may have it another time.
 */
export type NotStarted = { why: string; bad: boolean };

export function createUpdates(o: {
  store: Store;
  dataDir: string;
  now: () => number;
  lookup?: Lookup;
  alone: Alone;
  moves: Moves;
  /** Stops the file's box and closes its databases. Whether it was open. */
  close: (id: string) => Promise<boolean>;
  /** Throws why the file's data can't be opened. */
  check: (file: FileRow) => void;
  /** Starts the file on the build its row names, onUpgrade included. */
  start: (id: string) => Promise<NotStarted | undefined>;
  /** The file's data or build was changed from outside: its schedules are read again. */
  changed: (id: string) => Promise<unknown>;
  mode: UnstableOwner["updates"];
  keepsCopy: UnstableOwner["keepsUpdateCopy"];
  onProblem: UnstableOwner["onUpdateProblem"];
  log: (line: string) => void;
  everyMs?: number | undefined;
  buildIdleMs?: number | undefined;
}) {
  const { store, dataDir, alone } = o;
  let on = false;
  let timer: NodeJS.Timeout | undefined;
  let round: Promise<void> = Promise.resolve();
  /** The newest build each app's feed listed when it was last read. */
  const listed = new Map<string, string>();
  let stopping = new AbortController();
  /** What was last said of an app or a file, until it is over: each is said once. */
  const said = new Map<string, string>();
  /** The build that failed last, by file (its start) or by app (its bundle), and when it is tried again. altod's end forgets them. */
  const waitsFor = new Map<string, { build: string; why: unknown; tries: number; until: number }>();
  const everyMs = o.everyMs ?? FOLLOW_MS;
  const waiting = (about: string, build: string) => {
    const last = waitsFor.get(about);
    return last?.build === build && o.now() < last.until ? last : undefined;
  };
  /** Holds a build back: for good when it is `bad`, else twice as long each time. Whether it failed here before. */
  function holdBack(about: string, build: string, why: unknown, bad: boolean): boolean {
    const last = waitsFor.get(about);
    const tries = last?.build === build ? last.tries + 1 : 0;
    waitsFor.set(about, { build, why, tries, until: bad ? Infinity : o.now() + Math.min(everyMs * 2 ** tries, AGAIN_MS) });
    return tries > 0;
  }

  function problem(app: string, id: string | undefined, message: string | undefined) {
    const about = id ?? app;
    if (message === undefined) return void said.delete(about);
    if (said.get(about) === message) return;
    said.set(about, message);
    o.log(`${about}: ${message}`);
    try {
      o.onProblem?.({ app, ...(id ? { id } : {}), message });
    } catch (e) {
      o.log(`onUpdateProblem failed: ${messageOf(e)}`);
    }
  }

  async function get(url: string, most: number, ms: number): Promise<Uint8Array<ArrayBuffer>> {
    const at = new URL(url);
    const res = await checkedGet(at, o.lookup, { signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(ms)]) });
    if (res.status !== 200) {
      await res.body?.cancel();
      throw new Error(`${at.host} answered ${res.status}.`);
    }
    const bytes = await readBytes(res, most);
    if (!bytes) throw new Error(`${at.host} answered more than ${most / 1024} KB.`);
    return bytes;
  }

  /** The newest build the app's feed lists, kept here and signed as the DID the app has now, or undefined for an app that names no feed. */
  async function newest(app: string): Promise<BuildRow | undefined> {
    const kept = store.builds(app);
    if (!kept.length) return;
    // Of the DID the app has now, where one is here: a build of an older DID says nothing of its feed any more.
    const own = kept.filter((b) => !movedSince(b.record, store.didsOf(app)));
    const { record } = (own.length ? own : kept).reduce((a, b) => (releaseLess(releaseOf(a.record), releaseOf(b.record)) ? b : a));
    // Until a build of the DID the app moved to is here, its document's word for the feed is all there is.
    const signed = record.identity.id;
    const feed = signed === store.newestDid(app) ? followedFeed(signed, record.identity, record.update) : store.movedFeed(app);
    if (!feed) return;
    const entries = parseUpdateManifest(JSON.parse(new TextDecoder().decode(await get(feed, MAX_FEED_BYTES, FEED_MS))), feed);
    const entry = pickUpdate(entries, undefined);
    // An app that left this feed, say: its files would stay on their build, and nothing would show it.
    if (!entry) throw new Error("its feed lists no build.");
    // Not one of an older DID, which may have the same release.
    return own.find((b) => sameRelease(releaseOf(b.record), entry) && (!entry.hash || b.hash === entry.hash)) ?? (await keep(app, entry));
  }

  async function keep(app: string, entry: UpdateEntry): Promise<BuildRow> {
    const key = `${entry.build ?? ""}:${entry.hash ?? entry.src}`;
    const before = waiting(app, key);
    if (before) throw before.why;
    const bytes = await get(entry.src, MAX_BUNDLE_BYTES, BUNDLE_MS);
    try {
      await o.moves.accept(app, bytes);
      const build = await keepBundle({ store, dataDir, now: o.now(), document: o.moves.document }, app, entry.hash ?? (await bytesHash(bytes)), bytes);
      if (!sameRelease(releaseOf(build.record), entry)) throw new DeployError(`its feed lists ${releaseLabel(entry)}, but that bundle is ${labelOf(build)}.`, "wrong-build", 422);
      const moved = movedSince(build.record, store.didsOf(app));
      if (moved) throw new DeployError(`its feed lists version ${labelOf(build)}, which is signed as a DID the app moved from, and ${moved} is its own now.`, "moved", 422);
      o.log(`kept ${app} ${labelOf(build)}, from its feed`);
      waitsFor.delete(app);
      return build;
    } catch (e) {
      // A check that couldn't be made (503) is no refusal. The keys a DID lists may change, and the lowest build it allows, and an app may move to the DID that signed it; the bundle's bytes never do.
      holdBack(app, key, e, e instanceof DeployError && e.status !== 503 && !["identity", "wrong-app", "withdrawn"].includes(e.code));
      throw e;
    }
  }

  /** Why the file stays on its build for now, for the owner to hear; undefined when it may move, "" when there is nothing to say. */
  function waits(file: FileRow, to: BuildRow, all: boolean): string | undefined {
    const running = store.build(file.build);
    // One that never ran starts on the build of the shell that made it.
    if (!running || !file.ran || !releaseLess(releaseOf(running.record), releaseOf(to.record))) return "";
    if (heldBack(store, file, to.record)) return `it is held on version ${labelOf(running)} of its app by the program altod runs in, so version ${labelOf(to)} doesn't reach it. A newer one will.`;
    // Said when it failed.
    if (file.failed === to.hash || waiting(file.id, to.hash)) return said.get(file.id) ?? "";
    if (!to.record.backend?.classes.includes(file.className)) return `version ${labelOf(to)} of its app has no class ${file.className}, so it stays on ${labelOf(running)}.`;
    const hosts = all ? [] : addedHosts(running.record.network, to.record.network);
    if (hosts.length) return `version ${labelOf(to)} of its app also reaches ${hostsText(hosts)}. Open the file in Alto to take it.`;
    return undefined;
  }

  async function moveFile(id: string, to: Allowed, all: boolean): Promise<void> {
    const file = store.file(id);
    // One whose last update isn't undone yet is no state to copy: the copy there is the only good one.
    if (!file || !on || store.updateUnderWay(id)) return;
    const why = waits(file, to, all);
    if (why !== undefined) return problem(file.did, id, why || undefined);
    const open = await o.close(id);
    try {
      o.check(file);
    } catch (e) {
      // Its own trouble, which a call to it hears too: no build is to blame.
      return problem(file.did, id, `it can't be updated, as it can't open: ${messageOf(e)}`);
    }
    try {
      await copyFirst(id);
    } catch (e) {
      return later(file, to, messageOf(e));
    }
    if (!on || !store.file(id)) return;
    // Its move may have been taken while the folders were copied.
    if (movedSince(to.record, store.didsOf(file.did))) return removeFolder(undoDir(dataDir, id));
    await begin(file, to);
    let failed = await o.start(id);
    // Deleted meanwhile: its deletion waits for this to end.
    if (!store.file(id)) return;
    if (failed?.bad && on) failed = await o.start(id);
    if (!failed) {
      store.endUpdate(id, o.now());
      waitsFor.delete(id);
      problem(file.did, id, undefined);
      o.log(`${id}: updated to ${labelOf(to)}`);
      await moveCopy(id);
      // Else one release leaves a box, a process of its own, for each of the app's files until it has idled out.
      if (!open) await o.close(id);
      return;
    }
    // altod is stopping, which ends a box too: the copy is put back at the next start.
    if (!on) return;
    await putBack(id, failed.bad ? to.hash : undefined);
    if (failed.bad) problem(file.did, id, `version ${labelOf(to)} of its app didn't start on it, so it is back as it was before: ${failed.why}`);
    else later(file, to, failed.why);
  }

  async function begin(file: FileRow, to: Allowed) {
    try {
      store.beginUpdate(file, to);
    } catch (e) {
      // No update names the copy, so nothing else would remove it.
      await removeFolder(undoDir(dataDir, file.id));
      throw e;
    }
  }

  /** Puts the copy from before an update that went well in the place of the one before, or removes both where the app keeps none. What fails is tried again in the next round. */
  async function moveCopy(id: string) {
    const [from, to] = [undoDir(dataDir, id), copyDir(dataDir, id)];
    try {
      const keeps = keepsCopy(id);
      if (!keeps) await removeFolder(from);
      if (!keeps || existsSync(from)) await removeFolder(to);
      if (existsSync(from)) await rename(from, to);
      if (keeps) store.copyMoved(id);
      else store.dropUpdates(id);
    } catch (e) {
      o.log(`${id}: could not put the copy from before its last update in its place: ${messageOf(e)}`);
    }
  }

  /** Copies the file's folders as they are, its box stopped. */
  async function copyFirst(id: string) {
    if (store.updatesEnded().includes(id)) await moveCopy(id);
    if (store.updatesEnded().includes(id)) throw new Error("the copy from before its last update isn't in its place yet; the log says why.");
    // Another altod's round can't be here: one holds the folder.
    const making = copyDir(dataDir, id) + MAKING;
    try {
      await removeFolder(making);
      await mkdir(making, { recursive: true, mode: 0o700 });
      await copy(boxDir(dataDir, id), join(making, "box"), o.log);
      await copy(hostDir(dataDir, id), join(making, "host"), o.log);
      await removeFolder(undoDir(dataDir, id));
      await rename(making, undoDir(dataDir, id));
      await flush(join(dataDir, "updates"));
      await flush(dataDir);
    } catch (e) {
      await removeFolder(making);
      throw new Error(`it couldn't be copied first: ${messageOf(e)}`);
    }
  }

  /**
   * Puts the file on a build its program names, with its data as it is, and holds back what is newer here. An older build
   * gets no onUpgrade, as there is none for the way back. `unread`: what couldn't be checked, for the log. Throws why not, and then the file is as it was. Alone with the file, which is settled.
   */
  async function runBuild(id: string, to: Allowed, unread: string | undefined): Promise<void> {
    const file = store.file(id)!;
    const running = store.build(file.build);
    const back = !running || releaseLess(releaseOf(to.record), releaseOf(running.record));
    const newest = [to, ...store.builds(file.did)].map((b) => releaseOf(b.record)).reduce((a, b) => (releaseLess(a, b) ? b : a));
    const held = releaseLess(releaseOf(to.record), newest) ? { upTo: newest, at: o.now() } : null;
    const say = () => {
      said.delete(id);
      waitsFor.delete(id);
      const hosts = running ? addedHosts(running.record.network, to.record.network) : [];
      o.log(`${id}: the program put it on ${labelOf(to)}${hosts.length ? `, which also reaches ${hostsText(hosts)}` : ""}${held ? `, and holds back what is newer here, up to ${releaseLabel(newest)}` : ""}${unread ? `. ${unread}.` : ""}`);
    };
    if (file.build === to.hash || !file.ran) {
      store.atomic(() => {
        store.moveTo(id, to);
        store.setHeld(id, held);
      });
      return say();
    }
    if (!on) throw new Error("altod isn't started, or is stopping.");
    await o.close(id);
    o.check(file);
    await copyFirst(id);
    if (!on || !store.file(id)) throw new Error("altod is stopping, or the file was deleted.");
    await begin(file, to);
    let why: string | undefined;
    try {
      if (back) {
        // Data from before an update that never ended is older than the build the row names, and may be older than this one.
        const data = store.build(file.ran);
        goBack(dataDir, store, id, data && releaseLess(releaseOf(data.record), releaseOf(to.record)) ? undefined : to.hash);
      }
      why = (await o.start(id))?.why;
    } catch (e) {
      why = messageOf(e);
    }
    if (!store.file(id)) throw new Error("The file was deleted.");
    if (why === undefined) {
      // A way back is no update: the copy worth having is the one from before the build it goes back from.
      store.atomic(() => {
        store.endUpdate(id, back ? undefined : o.now());
        store.setHeld(id, held);
      });
      say();
      if (!back) return moveCopy(id);
      await removeFolder(undoDir(dataDir, id)).catch((e: unknown) => o.log(`${id}: could not remove the copy made for its way back; altod's next start does: ${messageOf(e)}`));
      if (!keepsCopy(id)) await dropCopy(id);
      return;
    }
    // altod is stopping, which ends a box too: the copy is put back at the next start.
    if (on) await putBack(id);
    throw new Error(`Version ${labelOf(to)} of its app didn't start on it, so it ${on ? "is" : "will be, at altod's next start,"} as it was before: ${why}`);
  }

  /** Said once for each build: what differs from try to try, such as the memory it took, is no news. */
  function later(file: FileRow, to: BuildRow, why: string) {
    if (!holdBack(file.id, to.hash, why, false)) problem(file.did, file.id, `it can't be updated to version ${labelOf(to)} of its app for now, so it stays as it was. altod tries again later: ${why}`);
  }

  /**
   * The file as it was before the update that is under way. `failed`: the build that isn't tried on it again. One that
   * fails midway leaves the file shut (server.ts callFile) until a later one succeeds.
   */
  async function putBack(id: string, failed?: string): Promise<void> {
    await o.close(id);
    const undo = undoDir(dataDir, id);
    if (!["box", "host"].every((part) => existsSync(join(undo, part)))) {
      // What is there is all there is.
      store.endUpdate(id);
      throw new Error(`its copy from before the update is gone from ${undo}, so it stays as the update left it.`);
    }
    for (const [part, to] of [["box", boxDir(dataDir, id)], ["host", hostDir(dataDir, id)]] as const) {
      const from = join(undo, part);
      await removeFolder(to);
      await copy(from, to, o.log);
    }
    store.undoUpdate(id, failed);
    await o.changed(id);
    await removeFolder(undo);
  }

  /**
   * Undoes an update of the file that didn't end, if there is one. Alone with the file, and asked only then: one that runs
   * (runBuild) looks the same until its end, and would be undone after it.
   */
  async function finish(id: string) {
    if (store.updateUnderWay(id)) await putBack(id);
  }

  async function follow(): Promise<void> {
    for (const id of store.updatesUnderWay()) if (on) await alone.run(id, () => finish(id)).catch((e: unknown) => o.log(`${id}: could not undo its update: ${messageOf(e)}`));
    for (const id of store.updatesEnded()) if (on) await alone.run(id, async () => void (store.updatesEnded().includes(id) && (await moveCopy(id))));
    const goes = (id: string) => store.updatesDone(keepsCopy(id) ? o.now() - COPY_MS : undefined).includes(id);
    for (const id of store.updatesDone()) if (on && goes(id)) await alone.run(id, async () => void (goes(id) && (await dropCopy(id))));
    const apps = Map.groupBy(store.files(), (f) => f.did);
    for (const app of store.buildApps()) if (!apps.has(app)) await prune(app, undefined);
    for (const [app, files] of apps) {
      if (!on) return;
      let to: BuildRow | undefined;
      let all = false;
      try {
        // Apart from its builds: GET /files has to name its newest DID, or Alto keeps the person's devices on the old one.
        const was = store.newestDid(app);
        await o.moves.round(app);
        // What was refused as another app's may be its own now.
        if (store.newestDid(app) !== was) waitsFor.delete(app);
        const mode = o.mode?.(app) ?? "same-hosts";
        if (mode === "none") {
          await prune(app, undefined);
          continue;
        }
        if (mode !== "all" && mode !== "same-hosts") throw new Error(`unstable_owner.updates answered ${JSON.stringify(mode)}.`);
        all = mode === "all";
        to = await newest(app);
        if (to && !(await runnableBuild({ store, dataDir }, to.hash))) throw new Error(`the files of its build ${labelOf(to)} are gone from this host.`);
        if (to) listed.set(app, to.hash);
        problem(app, undefined, undefined);
      } catch (e) {
        if (on) problem(app, undefined, `its files stay on their builds, as its newest one couldn't be taken: ${messageOf(e)}`);
        // A bundle can be kept and then refused (keep).
        await prune(app, listed.get(app));
        continue;
      }
      for (const { id } of to ? files : []) {
        // Asked first, so a file with nothing to do isn't held.
        const file = store.file(id);
        if (!file || !on || store.updateUnderWay(id)) continue;
        const why = waits(file, to!, all);
        if (why !== undefined) {
          problem(app, id, why || undefined);
          continue;
        }
        try {
          const { build } = await o.moves.allow(to!, true);
          await alone.run(id, () => moveFile(id, build, all));
        } catch (e) {
          problem(app, id, e instanceof Withdrawn ? `it isn't updated. ${e.message}` : `its update failed: ${messageOf(e)}`);
        }
      }
      await prune(app, to?.hash);
    }
  }

  /** Whether the copy from before an update that went well stays for its time. */
  function keepsCopy(id: string): boolean {
    const file = store.file(id);
    try {
      return !file || (o.keepsCopy?.(file.did) ?? true);
    } catch (e) {
      o.log(`keepsUpdateCopy failed: ${messageOf(e)}`);
      return true;
    }
  }

  /** What fails is tried again in the next round, as the note of the update stays. */
  async function dropCopy(id: string) {
    if (store.updateUnderWay(id)) return;
    try {
      await removeFolder(copyDir(dataDir, id));
      store.dropCopyNote(id);
    } catch (e) {
      o.log(`${id}: could not remove the copy from before its last update: ${messageOf(e)}`);
    }
  }

  const prune = (app: string, listed: string | undefined) =>
    pruneBuilds({ store, dataDir }, app, listed, o.buildIdleMs ?? BUILD_IDLE_MS).catch((e: unknown) => o.log(`${app}: could not remove a build no file needs: ${messageOf(e)}`));

  function next(ms: number) {
    if (on) timer = setTimeout(() => (round = follow().catch((e: unknown) => o.log(`could not look for updates: ${messageOf(e)}`)).then(() => next(everyMs))), ms).unref();
  }

  return {
    runBuild,
    /** Before the host serves: an update that altod's end cut off is undone, and tried again in the next round. */
    async settle() {
      const kept = join(dataDir, "updates");
      for (const id of store.oldUnderWay()) {
        if (!existsSync(undoDir(dataDir, id)) && existsSync(copyDir(dataDir, id))) await rename(copyDir(dataDir, id), undoDir(dataDir, id));
        store.takeOldUnderWay(id);
      }
      for (const id of store.updatesEnded()) await moveCopy(id);
      // A copy that was being made, or that no update names: of no use to anyone.
      const named = new Set([...store.updatesDone(), ...[...store.updatesUnderWay(), ...store.updatesEnded()].flatMap((id) => [id, basename(undoDir(dataDir, id))])]);
      for (const name of existsSync(kept) ? await readdir(kept) : []) if (!named.has(name)) await removeFolder(join(kept, name));
      for (const id of store.updatesUnderWay()) {
        try {
          await putBack(id);
        } catch (e) {
          o.log(`${id}: its update was cut off and couldn't be undone: ${messageOf(e)}`);
        }
      }
    },
    start() {
      on = true;
      stopping = new AbortController();
      next(0);
    },
    async stop() {
      on = false;
      clearTimeout(timer);
      stopping.abort(new Error("altod is stopping."));
      await round;
    },
    finish,
    /** What an update kept of a file that is going. */
    async forget(id: string) {
      said.delete(id);
      waitsFor.delete(id);
      await removeFolder(copyDir(dataDir, id));
      await removeFolder(undoDir(dataDir, id));
      await removeFolder(copyDir(dataDir, id) + MAKING);
    },
  };
}
