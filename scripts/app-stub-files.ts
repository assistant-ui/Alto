// What Alto's shell gives the Files app and Browse alone (alto.files.all() and the calls that change what it lists), for
// scripts/app-stub-client.ts: a small index in memory, so their hosts, folders, menus and Trash can be seen under
// app:stub. The calls change it as the shell would (workers/dashboard/src/lib/files-app.ts), and a reload starts it
// over. It holds this device, the Alto cloud with two folders and a file in Trash, a file shared with the person as
// editor, one of theirs shared with five people, one shared by link, and one of theirs whose app isn't here (install); with them the apps here, what of it all is on Home, and the App Store. Open in its app, Share and New are the shell's own windows:
// they stay refused, as outside Alto.
import { alto, CloudError, type IndexedFile, type IndexedFolder, type FileIndex, type TrashedFile } from "../packages/sdk/src/index.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = Date.now();
const app = (name: string) => ({ did: `did:web:alto-os.com:apps:${name.toLowerCase()}`, name });
const cloud = { host: "cloud", hostLabel: "Alto cloud", location: "Alto cloud" };
/** Who is in a shared file, as the shell says it: its owner first, and how many (in no SDK type yet). Simon is the person here. With no pictures, they show as initials. */
const sharedWith = (...names: string[]) => ({
  people: names.map((name, i) => ({ name, role: i === 0 ? "owner" : i % 3 === 0 ? "viewer" : "editor", ...(name === "Simon Reed" ? { you: true } : {}) })),
  peopleCount: names.length,
});
/** One whose app lets other apps show its files (in no SDK type yet): inside <url>/__alto/shell, the stub the CLI's address=url names. */
const embeds = { embeds: true };
/** One of theirs with a share link that works (in no SDK type yet). */
const linked = { link: true };

/** On Home (in no SDK type yet). */
const onHome = { onHome: true };
/** The apps here, all but Slides on Home (in no SDK type yet). */
const listed = (name: string, description: string, days: number, version: string) => ({ key: `app:${name.toLowerCase()}`, ...app(name), description, version, added: now - days * DAY, ...(name === "Slides" ? {} : onHome) });

const index: FileIndex & { apps: ReturnType<typeof listed>[]; store: true } = {
  store: true,
  apps: [
    listed("Board", "A board of cards in columns, live for everyone on it.", 40, "0.0.31"),
    listed("Docs", "Documents people and their agents write together.", 12, "0.0.18"),
    listed("Markdown", "Plain Markdown files, with a preview beside the text.", 12, "0.0.9"),
    listed("Notes", "Short notes kept on this device.", 3, "0.0.4"),
    listed("Slides", "Decks written as text and shown as slides.", 0.1, "0.0.22"),
  ],
  hosts: [
    { id: "device", label: "This device" },
    { id: "cloud", label: "Alto cloud", folders: true, trash: true },
  ],
  folders: [
    { id: "work", host: "cloud", name: "Work", parent: "", ...onHome },
    { id: "plans", host: "cloud", name: "Plans", parent: "work" },
  ],
  files: [
    { key: "device-groceries", title: "Groceries", app: app("Notes"), host: "device", hostLabel: "This device", location: "This device", size: 2_400, at: now - 2 * HOUR },
    { key: "cloud-roadmap", title: "Roadmap", app: app("Slides"), ...cloud, role: "owner", folder: "plans", ...onHome, size: 48_000, at: now - DAY, openWeb: true, ...embeds, url: `${location.origin}/simon/Work/Plans/Roadmap` },
    { key: "cloud-board", title: "Team board", app: app("Board"), ...cloud, location: "Alto cloud · shared with you", role: "editor", shared: true, ...sharedWith("Ana Sousa", "Simon Reed"), at: now - 3 * DAY },
    { key: "cloud-launch", title: "Launch notes", app: app("Docs"), ...cloud, role: "owner", shared: true, ...sharedWith("Simon Reed", "Theo Park", "Mina Cole", "Jun Ito", "Lea Roy", "Sam Diaz"), ...linked, size: 12_000, at: now - 5 * HOUR },
    { key: "cloud-packing", title: "Packing list", app: app("Markdown"), ...cloud, location: "Alto cloud · shared by link", shared: true, size: 1_200, at: now - 2 * DAY },
    { key: "cloud-recipes", title: "Recipes", app: app("Recipes"), ...cloud, role: "owner", install: true },
  ],
};
// As the shell says it: the person's own files in the cloud have a History sheet (alto.files.history).
for (const f of index.files) if (f.host === "cloud" && f.role === "owner" && !f.install) f.history = true;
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
  if (!index.hosts.find((h) => h.id === host)?.folders) throw new CloudError("unsupported", "Only the Alto cloud keeps folders yet.");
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

alto.files.all = async () => structuredClone(index);
alto.files.trash = async () => structuredClone(trash);
alto.files.rename = async (key, name, { from } = {}) => {
  const f = fileOf(key, from);
  nameFree(f, name);
  f.title = name;
  return name;
};
alto.files.move = async (key, folder, { from } = {}) => {
  const f = fileOf(key, from);
  if (folder) folderOf(f.host, folder);
  nameFree(f, f.title, folder || undefined);
  if (folder) f.folder = folder;
  else delete f.folder;
};
alto.files.delete = async (key, { from } = {}) => {
  const f = fileOf(key, from);
  // As the shell decides it: someone else's, or one whose app isn't here, leaves this view only.
  const kind = f.install || (f.role && f.role !== "owner") ? "remove" : index.hosts.find((h) => h.id === f.host)?.trash ? "trash" : "delete";
  index.files = index.files.filter((x) => x !== f);
  if (kind === "trash") trash.unshift({ key, title: f.title, app: f.app, host: f.host, deleted: Date.now(), purgeAt: Date.now() + 30 * DAY });
  return kind;
};
alto.files.restore = async (key) => {
  const t = trashed(key);
  trash = trash.filter((x) => x !== t);
  index.files.push({ key, title: t.title, app: t.app, ...cloud, role: "owner", at: Date.now() });
};
alto.files.purge = async (key) => {
  const t = trashed(key);
  trash = trash.filter((x) => x !== t);
};
alto.files.emptyTrash = async (shown) => {
  if (shown?.some((s) => !trash.some((t) => t.key === s.key && t.deleted === s.deleted))) throw new CloudError("changed", "Trash changed since it was listed. Nothing was deleted.");
  trash = shown ? trash.filter((t) => !shown.some((s) => s.key === t.key)) : [];
};
/** The first Add to Home of a file or folder answers true, the next false. */
const addHome = (thing: object) => !("onHome" in thing) && !!Object.assign(thing, onHome);
alto.files.addToHome = async (key) => addHome(fileOf(key));
alto.files.folders.addToHome = async (host, id) => addHome(folderOf(host, id));
alto.files.fork = async (key, { into, from } = {}) => {
  const f = fileOf(key, from);
  if (into) throw new CloudError("unsupported", "The stub has no forks of apps.");
  const title = `${f.title} copy`;
  nameFree(f, title);
  index.files.push({ ...structuredClone(f), key: `${key}-copy-${++made}`, title, at: Date.now() });
  return title;
};
alto.files.closeOpenWeb = async (key) => {
  delete fileOf(key).openWeb;
};
alto.files.folders.create = async (host, name, parent = "") => {
  keepsFolders(host);
  if (parent) folderOf(host, parent);
  const d = { id: `folder-${++made}`, host, name, parent };
  index.folders.push(d);
  return { ...d };
};
alto.files.folders.rename = async (host, id, name) => {
  const d = folderOf(host, id);
  d.name = name;
  return { ...d };
};
alto.files.folders.move = async (host, id, parent) => {
  const d = folderOf(host, id);
  if (parent) folderOf(host, parent);
  d.parent = parent;
  return { ...d };
};
alto.files.folders.delete = async (host, id) => {
  folderOf(host, id);
  if (index.files.some((f) => f.host === host && f.folder === id) || index.folders.some((d) => d.host === host && d.parent === id)) throw new CloudError("not-empty", "That folder isn't empty.");
  index.folders = index.folders.filter((d) => !(d.host === host && d.id === id));
};
