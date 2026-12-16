// What appOS's shell gives the Files app alone (appos.files.all() and the calls that change what it lists), for
// scripts/app-stub-client.ts: a small index in memory, so Files' hosts, folders, menus and Trash can be seen under
// app:stub. The calls change it as the shell would (workers/dashboard/src/lib/files-app.ts), and a reload starts it
// over. It holds this device, the appOS cloud with two folders and a file in Trash, a file shared with the person as
// editor, and one of theirs whose app isn't here (install). Open in its app, Share and New are the shell's own windows:
// they stay refused, as outside appOS.
import { appos, CloudError, type IndexedFile, type IndexedFolder, type FileIndex, type TrashedFile } from "../packages/appos/src/index.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = Date.now();
const app = (name: string) => ({ did: `did:web:appos.assistant-ui.workers.dev:apps:${name.toLowerCase()}`, name });
const cloud = { host: "cloud", hostLabel: "appOS cloud", location: "appOS cloud" };

const index: FileIndex = {
  hosts: [
    { id: "device", label: "This device" },
    { id: "cloud", label: "appOS cloud", folders: true, trash: true },
  ],
  folders: [
    { id: "work", host: "cloud", name: "Work", parent: "" },
    { id: "plans", host: "cloud", name: "Plans", parent: "work" },
  ],
  files: [
    { key: "device-groceries", title: "Groceries", app: app("Notes"), host: "device", hostLabel: "This device", location: "This device", size: 2_400, at: now - 2 * HOUR },
    { key: "cloud-roadmap", title: "Roadmap", app: app("Slides"), ...cloud, role: "owner", folder: "plans", size: 48_000, at: now - DAY, openWeb: true, url: `${location.origin}/simon/Work/Plans/Roadmap` },
    { key: "cloud-board", title: "Team board", app: app("Board"), ...cloud, location: "appOS cloud · shared with you", role: "editor", shared: true, at: now - 3 * DAY },
    { key: "cloud-recipes", title: "Recipes", app: app("Recipes"), ...cloud, role: "owner", install: true },
  ],
};
let trash: TrashedFile[] = [{ key: "cloud-old-draft", title: "Old draft", app: app("Slides"), host: "cloud", deleted: now - 3 * DAY, purgeAt: now + 27 * DAY }];
let made = 0;

const fileOf = (key: string, from?: string): IndexedFile => {
  const f = index.files.find((x) => x.key === key);
  if (!f) throw new CloudError("no-file", "That file is gone.");
  if (from !== undefined && from !== f.title) throw new CloudError("changed", `That file is called ${f.title} now. Nothing was done.`);
  return f;
};
const trashed = (key: string): TrashedFile => {
  const t = trash.find((x) => x.key === key);
  if (!t) throw new CloudError("no-file", "That file is gone.");
  return t;
};
const keepsFolders = (host: string) => {
  if (!index.hosts.find((h) => h.id === host)?.folders) throw new CloudError("unsupported", "Only the appOS cloud keeps folders yet.");
};
const folderOf = (host: string, id: string): IndexedFolder => {
  keepsFolders(host);
  const d = index.folders.find((x) => x.host === host && x.id === id);
  if (!d) throw new CloudError("no-folder", "That folder is gone.");
  return d;
};
const nameFree = (f: IndexedFile, name: string, folder = f.folder) => {
  if (index.files.some((x) => x !== f && x.host === f.host && x.folder === folder && x.title === name)) throw new CloudError("name-taken", `There's already "${name}" here.`);
};

appos.files.all = async () => structuredClone(index);
appos.files.trash = async () => structuredClone(trash);
appos.files.rename = async (key, name, { from } = {}) => {
  const f = fileOf(key, from);
  nameFree(f, name);
  f.title = name;
  return name;
};
appos.files.move = async (key, folder, { from } = {}) => {
  const f = fileOf(key, from);
  if (folder) folderOf(f.host, folder);
  nameFree(f, f.title, folder || undefined);
  if (folder) f.folder = folder;
  else delete f.folder;
};
appos.files.delete = async (key, { expect, from } = {}) => {
  const f = fileOf(key, from);
  // As the shell decides it: someone else's, or one whose app isn't here, leaves this view only.
  const kind = f.install || (f.role && f.role !== "owner") ? "remove" : index.hosts.find((h) => h.id === f.host)?.trash ? "trash" : "delete";
  if (expect && expect !== kind) throw new CloudError("changed", "Delete does something else now.", 0, { kind });
  index.files = index.files.filter((x) => x !== f);
  if (kind === "trash") trash.unshift({ key, title: f.title, app: f.app, host: f.host, deleted: Date.now(), purgeAt: Date.now() + 30 * DAY });
  return kind;
};
appos.files.restore = async (key) => {
  const t = trashed(key);
  trash = trash.filter((x) => x !== t);
  index.files.push({ key, title: t.title, app: t.app, ...cloud, role: "owner", at: Date.now() });
};
appos.files.purge = async (key) => {
  const t = trashed(key);
  trash = trash.filter((x) => x !== t);
};
appos.files.emptyTrash = async (shown) => {
  if (shown?.some((s) => !trash.some((t) => t.key === s.key && t.deleted === s.deleted))) throw new CloudError("changed", "Trash changed since it was listed. Nothing was deleted.");
  trash = shown ? trash.filter((t) => !shown.some((s) => s.key === t.key)) : [];
};
appos.files.fork = async (key, { into, from } = {}) => {
  const f = fileOf(key, from);
  if (into) throw new CloudError("unsupported", "The stub has no forks of apps.");
  const title = `${f.title} copy`;
  nameFree(f, title);
  index.files.push({ ...structuredClone(f), key: `${key}-copy-${++made}`, title, at: Date.now() });
  return title;
};
appos.files.closeOpenWeb = async (key) => {
  delete fileOf(key).openWeb;
};
appos.files.folders.create = async (host, name, parent = "") => {
  keepsFolders(host);
  if (parent) folderOf(host, parent);
  const d = { id: `folder-${++made}`, host, name, parent };
  index.folders.push(d);
  return { ...d };
};
appos.files.folders.rename = async (host, id, name) => {
  const d = folderOf(host, id);
  d.name = name;
  return { ...d };
};
appos.files.folders.move = async (host, id, parent) => {
  const d = folderOf(host, id);
  if (parent) folderOf(host, parent);
  d.parent = parent;
  return { ...d };
};
appos.files.folders.delete = async (host, id) => {
  folderOf(host, id);
  if (index.files.some((f) => f.host === host && f.folder === id) || index.folders.some((d) => d.host === host && d.parent === id)) throw new CloudError("not-empty", "That folder isn't empty.");
  index.folders = index.folders.filter((d) => !(d.host === host && d.id === id));
};
