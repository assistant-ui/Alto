import { forksOf, mayFork } from "../file-fork";
import { CLOUD } from "../../../../../packages/protocol/src/live-workers";
import type { AppSummary } from "../../apps/records/model";
import type { FilePeople } from "./cloud-tree";
import { personHere } from "../../account/person-here";
import type { FileIndex } from "../../../../../packages/sdk/src/index.ts";
import { type FileHost, DEVICE, hostLabel, fileLocation } from "../location";
import type { HomeFile, HostFolder } from "./entries";
import type { ListingState } from "./tree";

/** A file's address: its host's path for it, with its app's extension (for show; the path is the same without). */
export function fileUrl(f: Pick<HomeFile, "path" | "host" | "app">, origin: string): string | undefined {
  if (!f.path || f.host !== CLOUD) return undefined;
  const ext = f.app.extension;
  return `${origin}${f.path}${ext && !f.path.toLowerCase().endsWith(`.${ext}`) ? `.${ext}` : ""}`;
}

/** Whether anyone but the person can open a file: people on it, a link that works, or it is someone else's. Another host's word on links isn't taken. */
export const isShared = (f: HomeFile): boolean => !!(f.liveFile?.live || f.shared || (f.host === CLOUD && f.link) || (f.role && f.role !== "owner"));

/**
 * What alto.files.all() answers: every file, read-only, and every host, this device first. `states`: the hosts whose
 * files aren't all in it, which Browse and Files read (`state` on the host; packages/ui/src/files/files.ts), so it is in no SDK type;
 * nor is `looks`: the host keeps a folder's color and icon.
 * `people`: who is in the shared cloud files, by id, for Browse alone. The cloud keeps a Trash only for somebody with an
 * account, so for a guest it has none; while who is here isn't known yet, it has.
 */
export function fileIndex(
  files: HomeFile[],
  savedHosts: string[],
  folders: HostFolder[],
  apps: Pick<AppSummary, "bundleId" | "name" | "source" | "signedHere" | "heritage">[] = [],
  states: ReadonlyMap<FileHost, ListingState> = new Map(),
  people: Record<string, FilePeople> = {},
): FileIndex {
  const ids = [DEVICE, CLOUD, ...savedHosts];
  for (const f of files) if (!ids.includes(f.host)) ids.push(f.host);
  return {
    hosts: ids.map((id) => ({ id, label: hostLabel(id), ...(id === CLOUD ? { folders: true as const, ...(personHere() !== null ? { trash: true as const } : {}), looks: true } : {}), ...(states.has(id) ? { state: states.get(id) === "loading" ? "loading" : "unreachable" } : {}) })),
    folders: folders.map(({ id, host, name, parent, color, icon }) => ({ id, host, name, parent, ...(color ? { color } : {}), ...(icon ? { icon } : {}) })),
    files: files.map((f) => {
      const url = fileUrl(f, location.origin);
      const forks = mayFork(f) && !f.liveFile?.guest ? forksOf(f.app, apps) : [];
      return {
        key: f.key,
        title: f.title,
        app: { did: f.app.bundleId, name: f.app.name, ...(f.app.icon ? { icon: f.app.icon } : {}), ...(f.app.extension ? { ext: f.app.extension } : {}) },
        host: f.host,
        hostLabel: hostLabel(f.host),
        location: fileLocation(f),
        // When it last changed: read by Browse (changedAt), in no SDK type yet.
        ...(f.updated !== undefined ? { updated: f.updated } : {}),
        // Read by alto-ui/files (isDraft), in no SDK type yet.
        ...(f.draft ? { draft: true } : {}),
        // A draft made without an account. Read by alto-ui/files (ownsFile), in no SDK type yet.
        ...(f.liveFile?.guest ? { guest: true } : {}),
        ...(f.size !== undefined ? { size: f.size } : {}),
        ...(f.at !== undefined ? { at: f.at } : {}),
        ...(isShared(f) ? { shared: true as const } : {}),
        // Read by Browse (apps/browse/src/files.ts peopleIn, hasLink), in no SDK type yet. The cloud's word alone, not another host's.
        ...(f.host === CLOUD && f.shared ? people[f.key] : {}),
        ...(f.host === CLOUD && f.link ? { link: true } : {}),
        ...(f.workspace ? { workspace: f.workspace.length } : {}),
        ...(f.install ? { install: true as const } : {}),
        ...(f.openWeb ? { openWeb: true as const } : {}),
        ...(f.role ? { role: f.role } : {}),
        ...(f.folder ? { folder: f.folder } : {}),
        ...(url ? { url } : {}),
        ...(forks?.length ? { forks: forks.map((a) => ({ did: a.bundleId, name: a.name })) } : {}),
      };
    }),
  };
}
