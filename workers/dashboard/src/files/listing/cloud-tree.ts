import type { EndedWhy } from "../../../../cloud/agents/sessions/protocol";
import { noAnswer } from "../../platform/cloud/refusal";
import type { AppRef, HostFile } from "../../runtime/live-workers/hosts";
import type { Role } from "../../../../../packages/protocol/src/live-workers";
import { signedInFetch, CloudError, cloudJson, cloudAnswer } from "../../platform/cloud/request";
import { noteUploaded } from "../../apps/install/cloud-bundles";
import { filesUnread } from "./unread";
import { CLOUD_TREE_TTL_MS, cloudTreeDrops, cachedTree, recentTree } from "./cloud-cache";
import { MAX_UNSHARED_BYTES, UNSHARED_APPS } from "../../../../../packages/protocol/src/cloud-headers";

/** A folder in the person's cloud files (workers/cloud/files/drive/tree.ts). `parent` is "" at the top. */
export interface CloudFolder {
  id: string;
  name: string;
  parent: string;
  /** How its picture looks (alto-ui/folder). */
  color?: string;
  icon?: string;
}
/** A file in the person's cloud Trash, of any app (GET /actors' `trash`): `app`, where to get it on a device without it. */
export interface CloudTrashed {
  id: string;
  title?: string;
  deleted: number;
  app: AppRef;
  people?: number;
  link?: true;
  othersWork?: true;
}

/** An agent session in the person's Trash (GET /actors' `trashedSessions`): it is no app's. */
export type TrashedSession = { id: string; name: string; deleted: number; why?: EndedWhy; /** Whether its agent ran on one of the person's hosts; none for one put in Trash before Alto kept that (Dec 29, 2026): unknown. */ onHost?: boolean };

type CloudTree = { files: HostFile[]; folders: CloudFolder[]; trash: CloudTrashed[]; /** Null: they couldn't be read. */ sessions: TrashedSession[] | null };

/** The tree as far as it is read: the folders and trashed sessions at once, then each app's files as its store answers. */
export interface CloudTreeSoFar extends CloudTree {
  /** The apps the person has files of, by DID. */
  apps: ReadonlySet<string>;
  /** Each DID those have had, to the one in `apps`: an app in none has no files here. Unset where the cloud didn't say. */
  dids?: ReadonlyMap<string, string>;
  /** The files arrived, but some shared titles or addresses may be missing. */
  namesUnread?: boolean;
  /** The ones still being asked. */
  waiting: ReadonlySet<string>;
  /** The ones whose store didn't answer: what is there isn't known. */
  silent: ReadonlySet<string>;
}

/** One reading of the tree, which every caller of its time joins. */
export interface TreeRead {
  user: string;
  /** Undefined until the folders are in. */
  now?: CloudTreeSoFar;
  byId?: Map<string, HostFile>;
  byApp: Map<string, HostFile[]>;
  /** Every app's. Throws when the tree, or an app's store, didn't answer. */
  whole: Promise<CloudTree>;
  /** When it ended, whole. */
  at?: number;
  /** Who hears of each part. */
  heard: Set<() => void>;
}

/** A line of GET /actors?parts (workers/cloud/files/drive/list.ts): the first has the folders, the agent sessions in Trash (null: unread) and the apps, each other one an app's files. */
type TreeLine = { folders: CloudFolder[]; trashedSessions: TrashedSession[] | null; apps: string[]; dids?: Record<string, string[]> } | { app: string; files: HostFile[]; trash: CloudTrashed[]; actors?: true; namesUnread?: true } | { app: string; silent: true };
/** The cloud gives up on a store before this: with nothing heard for so long, the connection is gone. */
const TREE_QUIET_MS = 20_000;

async function readTree(byApp: TreeRead["byApp"], got: (tree: CloudTreeSoFar) => void): Promise<void> {
  const abs = <T extends { app: AppRef }>(f: T): T => {
    const src = new URL(f.app.src, location.origin).href;
    // The newest build the cloud holds of the file's app: it needn't be asked whether it holds it (ensureUploaded).
    noteUploaded(f.app.did, src.split("/").pop()!);
    return { ...f, app: { ...f.app, src } };
  };
  // It goes with the sign-in, which it may renew: given up on only as signedInFetch does.
  const res = await signedInFetch("/api/cloud/actors?parts", { cache: "no-store" });
  if (!res.ok || !res.body || !res.headers.get("content-type")?.includes("ndjson")) {
    // A refusal, or a cloud from before the parts, for the minutes a deploy takes.
    const { files, folders, trash, trashedSessions } = await cloudAnswer<{ files: HostFile[]; folders?: CloudFolder[]; trash?: CloudTrashed[]; trashedSessions?: TrashedSession[] | null }>(res, false);
    return got({ files: files.map(abs), folders: folders ?? [], trash: (trash ?? []).map(abs), sessions: trashedSessions ?? null, apps: new Set(files.map((f) => f.app.did)), waiting: new Set(), silent: new Set() });
  }
  let tree: CloudTreeSoFar | undefined;
  const take = (line: TreeLine) => {
    if ("folders" in line) tree = { files: [], folders: line.folders, trash: [], sessions: line.trashedSessions, apps: new Set(line.apps), ...(line.dids ? { dids: new Map(Object.entries(line.dids).flatMap(([app, all]) => all.map((did) => [did, app] as const))) } : {}), waiting: new Set(line.apps), silent: new Set() };
    else if (tree) {
      const waiting = new Set(tree.waiting);
      waiting.delete(line.app);
      if ("silent" in line) tree = { ...tree, waiting, silent: new Set([...tree.silent, line.app]) };
      else {
        const files = line.files.map(abs);
        if (line.actors && tree.dids && tree.waiting.has(line.app)) byApp.set(line.app, files);
        tree = { ...tree, waiting, namesUnread: tree.namesUnread || line.namesUnread, files: [...tree.files, ...files], trash: [...tree.trash, ...line.trash.map(abs)] };
      }
    }
  };
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const quiet = new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new CloudError("unreachable", noAnswer())), TREE_QUIET_MS)));
    const { value, done } = await Promise.race([reader.read(), quiet])
      .catch((e: unknown) => {
        void reader.cancel().catch(() => {});
        throw e;
      })
      .finally(() => clearTimeout(timer));
    if (done) break;
    const lines = (rest + value).split("\n");
    rest = lines.pop()!;
    for (const line of lines) if (line) take(JSON.parse(line) as TreeLine);
    if (tree) got(tree);
  }
  // Cut off on its way.
  if (!tree || tree.waiting.size) throw new CloudError("unreachable", noAnswer());
}

function startTree(user: string): TreeRead {
  const heard = new Set<() => void>();
  const byApp = new Map<string, HostFile[]>();
  const read: TreeRead = {
    user,
    heard,
    byApp,
    whole: readTree(byApp, (now) => {
      // Each part appends files. Only single file lookups need the index.
      if (read.byId) {
        for (let i = read.now?.files.length ?? 0; i < now.files.length; i++) {
          const file = now.files[i]!;
          if (!read.byId.has(file.id)) read.byId.set(file.id, file);
        }
      }
      read.now = now;
      for (const hear of [...heard]) hear();
    }).then(
      () => {
        if (read.now!.silent.size) throw filesUnread();
        read.at = Date.now();
        return read.now!;
      },
    ),
  };
  return read;
}

/** The person's tree as it comes: `now()` is undefined until the folders are in, `got` hears of each part, `enough` settles once it has that, and `whole` settles once every app is in. */
export function cloudTreeSoFar(user: string, got?: () => void): { now(): CloudTreeSoFar | undefined; whole: Promise<unknown>; enough(enough: Enough): Promise<unknown> } {
  const read = cachedTree(user, startTree);
  if (got && read.at === undefined) read.heard.add(got);
  return { now: () => read.now, whole: read.whole, enough: (enough) => waitForTree(read, enough) };
}

/** What of the tree a caller needs, so that it doesn't wait for the other apps' stores. */
export type Enough = (tree: CloudTreeSoFar) => boolean;
const FOLDERS: Enough = () => true;
/** Every app's: for a caller that shows them all. */
export const WHOLE: Enough = () => false;
/** The DID the tree has an app by, whichever of its own this device runs it as: null when the person has no files of it, undefined where the cloud didn't say. */
export const appIn = (t: CloudTreeSoFar, did: string): string | null | undefined => (t.apps.has(did) ? did : t.dids ? (t.dids.get(did) ?? null) : undefined);
/** One app's files. */
export const filesOfApp = (did: string): Enough => (t) => {
  const app = appIn(t, did);
  return app === null || (app !== undefined && !t.waiting.has(app) && !t.silent.has(app));
};

function waitForTree(read: TreeRead, enough: Enough): Promise<CloudTree> {
  if (read.at !== undefined || enough === WHOLE) return read.whole;
  if (read.now && enough(read.now)) return Promise.resolve(read.now);
  return new Promise<CloudTree>((resolve, reject) => {
    const look = () => {
      if (!read.now || !enough(read.now)) return;
      read.heard.delete(look);
      resolve(read.now);
    };
    read.heard.add(look);
    read.whole.then(resolve, reject);
  });
}

/** Only an app's own complete list can replace its /actors call. Older servers still supply names. */
export async function cloudAppFiles(user: string, did: string) {
  const read = cachedTree(user, startTree);
  const tree = await waitForTree(read, filesOfApp(did));
  const app = read.now && appIn(read.now, did);
  const actors = app ? read.byApp.get(app) : undefined;
  return { folders: tree.folders, files: actors ?? tree.files, actors };
}

export async function cloudFolders(user: string): Promise<readonly CloudFolder[]> {
  return (await waitForTree(cachedTree(user, startTree), FOLDERS)).folders;
}

/** A hit can return before other stores answer. A miss needs the whole tree. */
export async function cloudFile(user: string, id: string): Promise<HostFile | undefined> {
  const read = cachedTree(user, startTree);
  if (!read.byId) {
    read.byId = new Map();
    for (const file of read.now?.files ?? []) if (!read.byId.has(file.id)) read.byId.set(file.id, file);
  }
  const files = read.byId;
  await waitForTree(read, () => files.has(id));
  return files.get(id);
}

/**
 * The signed-in person's cloud LiveWorkers of every app, each with its app (src: its newest build here), its name
 * and folder, and their folders, as soon as it has `enough`. Throws when it can't be read (ownCloudTree's
 * empty tree is no answer to a lookup).
 */
export async function cloudTree(user: string, enough: Enough): Promise<CloudTree> {
  const tree = await waitForTree(cachedTree(user, startTree), enough);
  return { files: tree.files.slice(), folders: tree.folders.slice(), trash: tree.trash.slice(), sessions: tree.sessions && tree.sessions.slice() };
}

/** Who is in a shared cloud file, its owner first: the first few, of `peopleCount` (GET /api/cloud/actors/people). */
export interface FilePeople {
  people: { name: string; image?: string; role: Role; you?: true }[];
  peopleCount: number;
}
/** What is known of the people in the person's shared cloud files, by the file's id. */
export interface PeopleRead {
  user: string;
  drops: number;
  listedAt?: number;
  began: number;
  ended?: number;
  /** The last answer's until this one comes, and still when it fails. */
  files: Record<string, FilePeople>;
}
let peopleRead: PeopleRead | undefined;
/** After this long (the cloud answers in 2 s) the people aren't said to be on their way any more: the next listing has them. */
const PEOPLE_WAIT_MS = 3_000;

function unsharedApps(tree: CloudTreeSoFar | undefined): string | undefined {
  if (!tree?.dids || tree.silent.size || tree.waiting.size) return;
  const shared = new Set(tree.files.filter((f) => f.shared).map((f) => f.app.did));
  const skip = [...tree.dids].flatMap(([did, app]) => (tree.apps.has(app) && !shared.has(app) ? [did] : []));
  if (!skip.length) return;
  const value = JSON.stringify(skip);
  return value.length <= MAX_UNSHARED_BYTES && /^[ -~]+$/.test(value) ? value : undefined;
}

/**
 * Who is in the signed-in person's shared cloud files, as far as it is known now; asks when it isn't, or no longer is.
 * Never waited for (`peopleComing`): a listing goes on without it. One that failed, or a cloud without the route, keeps the
 * last answer's names, and names nobody only where there was none.
 */
export function cloudPeople(user: string): PeopleRead {
  const drops = cloudTreeDrops();
  const tree = recentTree(user);
  const had = peopleRead?.user === user ? peopleRead : undefined;
  if (had && had.drops === drops && (had.listedAt === undefined || had.listedAt === tree?.at) && (had.ended === undefined || Date.now() - had.ended < CLOUD_TREE_TTL_MS)) return had;
  const skip = tree?.at !== undefined && unsharedApps(tree.now);
  const read: PeopleRead = { user, drops, listedAt: skip ? tree?.at : undefined, began: Date.now(), files: had?.files ?? {} };
  void (async () => {
    const headers = skip ? { [UNSHARED_APPS]: skip } : undefined;
    read.files = (await cloudAnswer<{ files: PeopleRead["files"] }>(await signedInFetch("/api/cloud/actors/people", { cache: "no-store", headers }), false)).files;
  })()
    .catch(() => {})
    .finally(() => (read.ended = Date.now()));
  return (peopleRead = read);
}
export const peopleComing = (read: PeopleRead): boolean => read.ended === undefined && Date.now() - read.began < PEOPLE_WAIT_MS;

/**
 * The file a path names (/<handle>/<folders>/<name>), for someone who may open it. Throws CloudError "not-found".
 * `hash`: the newest build of its app the cloud holds, as latestCloudBundle says it: so it needn't be asked whether it
 * holds that one (ensureUploaded). `under`: the path may go on past the file, and `page` is that rest: the app's page.
 */
export async function resolvePath(path: string, under = false): Promise<{ app: string; id: string; role: string; hash?: string; page?: string }> {
  const at = await cloudJson<{ app: string; id: string; role: string; hash?: string; page?: string }>(`/path?p=${encodeURIComponent(path)}${under ? "&under=1" : ""}`);
  if (at.hash) noteUploaded(at.app, at.hash);
  return at;
}
