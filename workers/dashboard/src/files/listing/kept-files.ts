// The person's files as they were last listed, so that what shows them has them at once: the sidebar each time it opens,
// and as Alto starts. The hosts are asked all the same, and what they say takes its place. In memory, and what is on
// hosts on this device too, while they are signed in (account/person-here.ts personStore).
import { CLOUD } from "../../../../../packages/protocol/src/live-workers";
import { onPersonHere, personHere, personStore } from "../../account/person-here";
import { listApps } from "../../apps/records/store";
import { listLiveFiles } from "../livefile/records";
import { wentFromHere } from "../livefile/remove";
import type { HomeFile, HostFolder } from "./entries";
import type { FileTree, ListingState } from "./tree";
import type { FileHost } from "../location";

/** A file without what this device has of it anyway: its app is here by its id, or whole where it isn't here. */
type KeptFile = Omit<HomeFile, "app" | "liveFile" | "at"> & { app: string | HomeFile["app"] };
interface Kept {
  files: KeptFile[];
  folders: HostFolder[];
}
/** The most that are kept: the ones opened last. */
const MOST = 500;

const device = personStore<Kept>("alto:files", (kept) => {
  const { files, folders } = (kept ?? {}) as Partial<Kept>;
  return Array.isArray(files) && Array.isArray(folders) ? { files, folders } : undefined;
});
let last: FileTree | undefined;
onPersonHere(() => (last = undefined));

/** A listing from before, with every host in it still to be asked. */
function before(files: HomeFile[], folders: HostFolder[]): FileTree {
  const hosts = new Set<FileHost>([CLOUD, ...files.map((f) => f.host), ...folders.map((d) => d.host)]);
  return { files: files.filter((f) => !wentFromHere(f.liveWorker)), folders, trash: [], states: new Map([...hosts].map((h): [FileHost, ListingState] => [h, "loading"])) };
}

/** The files as this page last had them. */
export const filesNow = (): FileTree | undefined => last && before(last.files, last.folders);

/** Whether this device kept files of who is here: then they come in a moment, before any host answers. */
export const hasKept = (): boolean => device.read() !== undefined;

/** The same, or as this device kept them from an earlier visit; undefined where it has none of who is here. */
export async function keptFiles(): Promise<FileTree | undefined> {
  if (last) return filesNow();
  const kept = device.read();
  if (!kept) return undefined;
  const user = personHere();
  const [apps, liveFiles] = await Promise.all([listApps(), listLiveFiles()]);
  if (user !== personHere()) return;
  const byId = new Map(apps.map((app) => [app.id, app]));
  const byActor = new Map<string, (typeof liveFiles)[number]>();
  for (const file of liveFiles) if (file.actor && !byActor.has(file.actor)) byActor.set(file.actor, file);
  const files = kept.files.flatMap((f): HomeFile[] => {
    const app = typeof f.app === "string" ? byId.get(f.app) : f.app;
    const liveFile = f.liveWorker ? byActor.get(f.liveWorker) : undefined;
    return app ? [{ ...f, app, ...(liveFile ? { liveFile, at: liveFile.openedAt ?? liveFile.createdAt } : {}) }] : [];
  });
  const tree = before(files, kept.folders);
  last ??= tree;
  return tree;
}

/** How long the first picture waits for this device's own word at most. */
const FIRST_MS = 150;
/** Until the files kept here are in memory, for the first picture to have them. */
export const keptReady = (): Promise<unknown> => Promise.race([keptFiles().catch(() => {}), new Promise((r) => setTimeout(r, FIRST_MS))]);

/** Notes `tree` as the files there are, of `user`, who was here as they were asked for; on this device once no host is still being asked. One that is out of reach has the files it had (keepingFiles). */
export function keepFiles(tree: FileTree, user: string | null | undefined): void {
  if (user !== personHere()) return;
  last = tree;
  if (!user || [...tree.states.values()].includes("loading")) return;
  const files: KeptFile[] = [];
  for (const file of tree.files) {
    if (!file.liveWorker) continue;
    const { liveFile: _, at: __, app, ...f } = file;
    files.push({ ...f, app: f.install ? app : app.id });
    if (files.length === MOST) break;
  }
  device.keep(user, { files, folders: tree.folders });
}
