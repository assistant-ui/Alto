import type { HostFile, LiveWorkerEntry } from "../../runtime/live-workers/hosts";
import { hostsToList } from "../../runtime/live-workers/saved-hosts";
import { CLOUD } from "../../../../../packages/protocol/src/live-workers";
import { type CloudFolder, type CloudTrashed, type Enough, cloudAppFiles, cloudFile, cloudFolders, cloudTree } from "./cloud-tree";
import { loadAccount, personChanges } from "../../account/session";
import type { BackendApp } from "../../runtime/backend/app";
import { listingCurrent } from "../../runtime/live-workers/cache";
import { asTheyCome } from "./partial-results";
import { cloudWorkers, liveWorkersByHost } from "../../runtime/live-workers/listing";

async function ownListing<T>(load: (user: string) => Promise<T>) {
  const acct = await loadAccount().catch(() => ({ status: "unavailable" as const, unreachable: true }));
  if (acct.status !== "signed-in") return { signedIn: false, unread: acct.status === "unavailable" && !!acct.unreachable, value: undefined };
  try {
    return { signedIn: true, unread: false, value: await load(acct.user.id) };
  } catch {
    return { signedIn: true, unread: true, value: undefined };
  }
}

export async function ownCloudFile(id: string) {
  const { value: file, unread } = await ownListing((user) => cloudFile(user, id));
  return { file, unread };
}

const hostFolders = (folders: readonly CloudFolder[]): (CloudFolder & { host: typeof CLOUD })[] => folders.map((f) => ({ ...f, host: CLOUD }));

export async function ownCloudFolders() {
  const { value, unread } = await ownListing(cloudFolders);
  return { hostFolders: hostFolders(value ?? []), unread };
}

/**
 * The signed-in person's cloud tree, or an empty one (signed out, or when it can't be read just now: a lookup that must
 * tell "not there" from "not reached" reads cloudTree instead), with each file's
 * name, folder and address there by id, and its folders as a host's. `enough`: as cloudTree has it.
 */
export async function ownCloudTree(enough: Enough): Promise<{
  signedIn: boolean;
  /** The sign-in or the tree couldn't be read: empty says nothing of what is there. */
  unread: boolean;
  files: HostFile[];
  folders: CloudFolder[];
  named: Map<string, Pick<HostFile, "title" | "folder" | "path" | "draft" | "link" | "named">>;
  hostFolders: (CloudFolder & { host: typeof CLOUD })[];
  trash: CloudTrashed[];
}> {
  const { signedIn, unread, value } = await ownListing((user) => cloudTree(user, enough));
  const { files = [], folders = [], trash = [] } = value ?? {};
  return { signedIn, unread, files, folders, trash, ...placement(files, folders) };
}

function placement(files: HostFile[], folders: CloudFolder[]) {
  return {
    named: new Map(files.map((f) => [f.id, { title: f.title, folder: f.folder, path: f.path, ...(f.draft ? { draft: true as const } : {}), ...(f.link ? { link: true as const } : {}), ...(f.named ? { named: true as const } : {}) }])),
    hostFolders: hostFolders(folders),
  };
}

/** The file list and its placement must belong to the same person and survive the same writes. */
async function ownCloudApp(app: BackendApp, changes: number) {
  const { signedIn, unread, value } = await ownListing(async (user) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const current = listingCurrent(user, app.did);
      if (changes !== personChanges() || !current()) return;
      // The app can still list its files for Open without their names, folders or draft marks.
      const tree = await cloudAppFiles(user, app.did).catch(() => undefined);
      if (!current()) continue;
      const entries = await cloudWorkers(app, user, tree?.actors);
      if (!current()) continue;
      return { entries, current, tree: tree && { signedIn: true, folders: tree.folders, ...placement(tree.files, tree.folders) } };
    }
  });
  if (signedIn || unread) return value;
  return { entries: [], current: () => true, tree: { signedIn: false, folders: [], ...placement([], []) } };
}

type CloudApp = Awaited<ReturnType<typeof ownCloudApp>>;

export interface AppListing {
  hosts: string[];
  answered: ReadonlyMap<string, LiveWorkerEntry[] | undefined>;
  /** May be unread even when the app itself answered. */
  tree: NonNullable<CloudApp>["tree"];
}

/** The picker and the app see the same hosts. A missing key is still loading, an undefined answer is unread. */
export async function appListing(app: BackendApp, got?: (part: AppListing) => void): Promise<AppListing> {
  const lists = liveWorkersByHost(app, (await hostsToList()).map((h) => h.id));
  const hosts = [CLOUD, ...lists.map((l) => l.host)];
  const answered = new Map<string, LiveWorkerEntry[] | undefined>();
  const changes = personChanges();
  let cloud: CloudApp;
  const read = async () => {
    cloud = await ownCloudApp(app, changes);
    answered.set(CLOUD, cloud?.entries);
  };
  const now = () => ({ hosts, answered: new Map(answered), tree: cloud?.tree });
  const stale = () => cloud && !cloud.current();
  let again: Promise<void> | undefined;
  const tell = got && (() => {
    if (stale()) {
      // A write overtook the cloud's answer: it is asked again beside the other hosts, and its files stay as they were
      // meanwhile, unless they are another person's.
      if (changes !== personChanges()) {
        cloud = undefined;
        answered.delete(CLOUD);
      }
      again ??= read().then(() => {
        again = undefined;
        got(now());
      });
    }
    got(now());
  });
  await asTheyCome([
    read(),
    ...lists.map((l) => l.entries.then((entries) => void answered.set(l.host, entries))),
  ], tell);
  // The last host's files don't wait for the cloud's second answer.
  if (again || stale()) tell?.();
  await again;
  if (stale()) await read();
  return now();
}
