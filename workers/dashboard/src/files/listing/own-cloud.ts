import type { HostFile } from "../../runtime/live-workers/hosts";
import { CLOUD } from "../../lib/live-workers/model";
import { type CloudFolder, type CloudTrashed, type Enough, cloudFile, cloudFolders, cloudTree } from "./cloud-tree";
import { loadAccount } from "../../account/session";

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
  return {
    signedIn,
    unread,
    files,
    folders,
    trash,
    named: new Map(files.map((f) => [f.id, { title: f.title, folder: f.folder, path: f.path, ...(f.draft ? { draft: true as const } : {}), ...(f.link ? { link: true as const } : {}), ...(f.named ? { named: true as const } : {}) }])),
    hostFolders: hostFolders(folders),
  };
}
