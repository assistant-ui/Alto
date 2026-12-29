// What Alto's shell gives the Files app and Browse alone (alto.files.all() and the calls that change what it lists), for
// scripts/app-stub/client.ts: a small index in memory, so their hosts, folders, menus and Trash can be seen under
// app:stub. The calls change it as the shell would (workers/dashboard/src/files/library.ts), and a reload starts it
// over. It holds this device, the Alto cloud with two folders and a file in Trash, a file shared with the person as
// editor, one of theirs shared with five people, one shared by link, and one of theirs whose app isn't here (install); with them the apps here, two drafts, what of it all is on Home, and New app. Open in its app, Share and New are the shell's own windows:
// they stay refused, as outside Alto.
import { alto, CloudError, type IndexedFile, type IndexedFolder, type FileIndex, type TrashedFile } from "../../packages/sdk/src/index.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** ?guest: signed in nowhere, so the cloud keeps no Trash. */
const guest = new URLSearchParams(location.search).has("guest");
const now = Date.now();
const app = (name: string) => ({ did: `did:web:alto-os.com:apps:${name.toLowerCase()}`, name });
const cloud = { host: "cloud", hostLabel: "Alto cloud", location: "Alto cloud" };
/** Who is in a shared file, as the shell says it: its owner first, and how many (in no SDK type yet). Simon is the person here. With no pictures, they show as initials. */
const sharedWith = (...names: string[]) => ({
  people: names.map((name, i) => ({ name, role: i === 0 ? "owner" : i % 3 === 0 ? "viewer" : "editor", ...(name === "Simon Reed" ? { you: true } : {}) })),
  peopleCount: names.length,
});
/** One of theirs with a share link that works (in no SDK type yet). */
const linked = { link: true };

/** When a file last changed (in no SDK type yet). */
const changed = (updated: number) => ({ updated });
/** On Home (in no SDK type yet). */
const onHome = { onHome: true };
/** What takes a thing away where that isn't Delete (in no SDK type yet). */
const leave = { drop: "leave" };
const remove = { drop: "remove" };
/** The apps here, all but Slides on Home (in no SDK type yet). */
const listed = (name: string, description: string, days: number, version: string) => ({ key: `app:${name.toLowerCase()}`, ...app(name), by: name === "Board" ? "by example.com" : name === "Notes" ? "Made on this device" : "by alto-os.com ✓", ...(name === "Board" || name === "Notes" ? {} : { verified: true as const }), description, version, ...(name === "Notes" ? {} : { servedBy: "bundles.cdn.auiusercontent.com" }), category: name === "Notes" ? null : name === "Board" ? "Planning" : "Write", from: name === "Notes" ? "file" : name === "Slides" ? "draft" : "catalog", source: name === "Notes" ? "Uploaded file" : `did:web:alto-os.com:apps:${name.toLowerCase()}`, added: now - days * DAY, startPage: name !== "Notes", ...remove, forkable: true as const, ...(name === "Board" ? { noExport: true as const } : {}), sandbox: true as const, ...(name === "Slides" ? {} : onHome) });

const index: FileIndex & { apps: ReturnType<typeof listed>[]; newApp: true; newLocation: true; offHome: true; tools: true; updates: true; permissions: true; connections: true; dependencies: true; publisher: true; uploads: true; downloads: true; opensHere: true; previews: true; pictures: true; several: true; appsHome: true; drafts: { key: string; name: string; edited: number; added?: true }[]; favorites: string[]; account: { name: string; host: string } | null } = {
  newApp: true,
  newLocation: true,
  offHome: true,
  tools: true,
  updates: true,
  permissions: true,
  connections: true,
  dependencies: true,
  publisher: true,
  uploads: true,
  downloads: true,
  opensHere: true,
  previews: true,
  pictures: true,
  several: true,
  appsHome: true,
  drafts: [
    { key: "draft:dev-budget", name: "Budget", edited: now - 2 * HOUR },
    { key: "draft:dev-slides", name: "Slides", edited: now - 4 * DAY, added: true },
  ],
  favorites: ["folder:cloud:work", "file:cloud-roadmap"],
  // With ?guest in the address, nobody is signed in.
  ...(guest ? { account: null } : { account: { name: "Simon Reed", host: "cloud" } }),
  apps: [
    listed("Board", "A board of cards in columns, live for everyone on it.", 40, "0.0.31"),
    listed("Docs", "Documents people and their agents write together.", 12, "0.0.18"),
    listed("Markdown", "Plain Markdown files, with a preview beside the text.", 12, "0.0.9"),
    listed("Notes", "Short notes kept on this device.", 3, "0.0.4"),
    listed("Slides", "Decks written as text and shown as slides.", 0.1, "0.0.22"),
  ],
  hosts: [
    { id: "device", label: "This device" },
    // `looks`: it keeps a folder's color and icon (in no SDK type yet).
    { id: "cloud", label: "Alto cloud", folders: true, ...(guest ? {} : { trash: true as const }), ...{ looks: true } },
  ],
  folders: [
    { id: "work", host: "cloud", name: "Work", parent: "", ...onHome },
    { id: "plans", host: "cloud", name: "Plans", parent: "work", color: "purple", icon: "launch" },
  ],
  files: [
    { key: "device-groceries", title: "Groceries", app: app("Notes"), host: "device", hostLabel: "This device", location: "This device", size: 2_400, at: now - 2 * HOUR },
    { key: "cloud-roadmap", ...changed(now - 3 * HOUR), title: "Roadmap", app: app("Slides"), ...cloud, role: "owner", folder: "plans", ...onHome, size: 48_000, at: now - DAY, openWeb: true, url: `${location.origin}/simon/Work/Plans/Roadmap` },
    { key: "cloud-board", ...changed(now - DAY), title: "Team board", app: app("Board"), ...cloud, location: "Alto cloud · shared with you", role: "editor", shared: true, ...sharedWith("Ana Sousa", "Simon Reed"), ...leave, at: now - 3 * DAY },
    { key: "cloud-launch", ...changed(now - 26 * HOUR), title: "Launch notes", app: app("Docs"), ...cloud, role: "owner", shared: true, ...sharedWith("Simon Reed", "Theo Park", "Mina Cole", "Jun Ito", "Lea Roy", "Sam Diaz"), ...linked, size: 12_000, at: now - 5 * HOUR },
    { key: "cloud-packing", title: "Packing list", app: app("Markdown"), ...cloud, location: "Alto cloud · shared by link", shared: true, size: 1_200, at: now - 2 * DAY },
    { key: "cloud-recipes", ...changed(now - 9 * DAY), title: "Recipes", app: app("Recipes"), ...cloud, role: "owner", install: true, ...remove },
  ],
};
// `people`, `link` and `othersWork`: who gets in again, and that others have work in it (in no SDK type).
let trash: TrashedFile[] = guest ? [] : [
  { key: "cloud-old-plan", title: "Old plan", app: app("Docs"), host: "cloud", deleted: now - 2 * DAY, purgeAt: now + 28 * DAY, ...{ people: 2, link: true, othersWork: true } },
  { key: "cloud-old-draft", title: "Old draft", app: app("Slides"), host: "cloud", deleted: now - 3 * DAY, purgeAt: now + 27 * DAY },
];
let made = 0;

/** Browse's New › Location: in Alto it goes to that server's sign-in; here the server is just there, with nothing on it. */
const { openInApp } = alto.files;
/** What the apps here give agents to do, as their builds list it. Notes gives them nothing. */
const TOOLS: Record<string, { name: string; description: string; does?: "reads" | "destroys" }[]> = {
  "app:docs": [
    { name: "read", description: "The document's title and its blocks, in order.", does: "reads" },
    { name: "edit", description: "Changes the document. put: blocks that are new or changed, whole." },
    { name: "wait_for_events", description: "Waits until one of this server's events happens." },
  ],
  "app:slides": [
    { name: "read", description: "The deck's Markdown, its revision, each slide's number (1 is the first) and first heading.", does: "reads" },
    { name: "write", description: "Replaces the whole deck, up to 200000 characters.", does: "destroys" },
    { name: "set_slide", description: "Replaces one slide's Markdown, by its number (1 is the first) and the rev read answered for that slide." },
    { name: "add_slide", description: "Adds a slide after slide `after` (0 puts it first; left out, it goes last)." },
    { name: "move_slide", description: "Moves a slide to another place, by its number." },
    { name: "set_theme", description: "Changes how every slide looks." },
    { name: "remove_slide", description: "Removes a slide, by its number (1 is the first) and the rev read answered for that slide.", does: "destroys" },
  ],
};
/** How each app gets its updates: Docs has one to install, Board's last check failed, Notes was made here and gets none. */
const updates: Record<string, { mode?: string; status?: string; error?: string; available?: string; lastCheck?: number; updated?: { to: string; from?: string; at: number }; feed?: string; channel?: string; channels?: string[] }> = Object.fromEntries(
  index.apps.map((a) => [a.key, a.name === "Notes" ? {} : { mode: a.name === "Docs" ? "ask" : "auto", lastCheck: now - 2 * HOUR, channel: "stable", channels: a.name === "Docs" ? ["stable", "beta"] : ["stable"], feed: `https://alto-os.com/apps/${a.name.toLowerCase()}/feed.json`, ...(a.name === "Docs" ? { available: "0.0.19 (19)", status: "Update available: 0.0.19 (19)." } : { updated: { from: "0.0.8 (8)", to: `${a.version}`, at: now - 3 * DAY } }) }]),
);
updates["app:board"] = { ...updates["app:board"], status: "Couldn't reach example.com.", error: "Couldn't reach example.com." };
const LIMITS: { limit: number | null; label: string }[] = [...[1, 5, 20].map((limit) => ({ limit, label: `$${limit}/day` })), { limit: null, label: "No limit" }];
/** What each app may use: Docs was allowed AI up to $20 a day, Slides refused it, Board asks for GitHub, and the others ask for nothing. */
const AI = { cap: "ai", name: "AI", detail: "It can send text and files to the AI model set up in Settings. Calls use your key, up to about the daily limit you set. Alto estimates the cost, and each app has its own limit." };
const permissions: Record<string, { cap?: string; name: string; detail: string; state: string; spend?: { limit: number | null; label: string; spent?: string; choices: typeof LIMITS } }[]> = {
  "app:docs": [
    { ...AI, state: "granted", spend: { limit: 20, label: "$20/day", spent: "$0.42", choices: LIMITS } },
    { cap: "notifications", name: "Notifications", detail: "Its notices reach the devices where you turned notifications on, even with Alto closed, under its name.", state: "asks" },
  ],
  "app:slides": [{ ...AI, state: "denied" }],
  "app:board": [
    { cap: "github", name: "GitHub", detail: "Alto makes GitHub calls for it as you: it can read the repositories, pull requests and issues your GitHub account can see. It never sees your GitHub sign-in.", state: "unread" },
  ],
};
/** What each app uses outside itself: Docs shows Board, and Board has an account, a server and a website. */
const connections: Record<string, { kind: string; name: string; detail: string; key?: string }[]> = {
  "app:docs": [{ kind: "app", name: "Board", detail: "Shown inside it", key: "app:board" }],
  "app:board": [
    { kind: "github", name: "GitHub", detail: "@simon" },
    { kind: "server", name: "Team tracker", detail: "mcp.example.com" },
    { kind: "site", name: "api.example.com", detail: "Website" },
  ],
};
/** What each app is built with: Notes has no list, as a build from before they had one. */
const dependencies: Record<string, { name: string; version: string }[]> = {
  "app:docs": [
    { name: "@alto-os/sdk", version: "0.0.9" },
    { name: "alto-ui", version: "0.0.1" },
    { name: "react", version: "19.3.1" },
    { name: "react-dom", version: "19.3.1" },
  ],
  "app:board": [{ name: "react", version: "19.3.1" }],
  "app:markdown": [],
};
/** The build of an app here, as its sandbox shows it. Docs keeps its files in the cloud, so its copy is a file there, for someone signed in; Board has none to try. */
const codeOf = (key: string) => {
  const { name, description, version } = index.apps.find((a) => a.key === key)!;
  const texts = {
    "index.html": `<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8" />\n    <title>${name}</title>\n    <link rel="stylesheet" href="/assets/main.css" />\n  </head>\n  <body>\n    <div id="root"></div>\n    <script type="module" src="/assets/main.js"></script>\n  </body>\n</html>\n`,
    "manifest.json": `${JSON.stringify({ name, description, version, display: "standalone" }, null, 2)}\n`,
    "assets/main.js": `import { board } from "./chunks/board.js";\n\nconst root = document.getElementById("root");\n\n// Draws ${name} again each time its file changes.\nexport function draw(items) {\n  root.replaceChildren(\n    ...items.map((item) => {\n      const row = document.createElement("p");\n      row.textContent = item.text ?? "Untitled";\n      return row;\n    }),\n  );\n}\n\nboard.subscribe(draw);\n`,
    "icon.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">\n  <rect width="24" height="24" rx="6" fill="#4f7cff" />\n  <path d="M7 8h10M7 12h10M7 16h6" stroke="#fff" stroke-width="2" stroke-linecap="round" />\n</svg>\n`,
    "assets/main.css": ":root {\n  color-scheme: light dark;\n}\n\nbody {\n  margin: 0;\n  font: 14px/20px system-ui, sans-serif;\n}\n",
    "assets/chunks/board.js": "const heard = new Set();\n\nexport const board = {\n  subscribe(fn) {\n    heard.add(fn);\n    return () => heard.delete(fn);\n  },\n};\n",
  };
  return { files: [...Object.entries(texts).map(([path, text]) => ({ path, size: text.length, text })), { path: "assets/Geist.woff2", size: 58_340 }] };
};
/** Files on their way here, and how much of each is. They stay in this page: only their names are kept. */
const going = new Map<string, { share: number; stopped?: true }>();
async function take({ upload, file, host, folder }: { upload: string; file: File; host: string; folder: string }) {
  const now: { share: number; stopped?: true } = { share: 0 };
  going.set(upload, now);
  if (!file.size) throw new CloudError("empty", `${file.name} is empty.`);
  for (; now.share < 1; now.share += 0.1) {
    await new Promise((r) => setTimeout(r, Math.min(400, 40 + file.size / 50_000)));
    if (now.stopped) throw new CloudError("cancelled", "Stopped.");
  }
  const markdown = /\.(md|markdown)$/i.test(file.name);
  const [, base, ext = ""] = /^(.+?)(\.[^.]+)?$/.exec(markdown ? file.name.replace(/\.[^.]+$/, "") : file.name)!;
  let title = base + ext;
  for (let n = 2; index.files.some((f) => f.host === host && (f.folder ?? "") === folder && f.title === title); n++) title = `${base} (${n})${ext}`;
  const key = `upload-${++made}`;
  index.files.push({ key, title, app: { ...app(markdown ? "Markdown" : "Preview"), ext: markdown ? "md" : "preview" }, ...cloud, role: "owner", at: Date.now(), size: file.size, ...(folder ? { folder } : {}) } as IndexedFile);
  return { key };
}
alto.files.openInApp = async (key) => {
  if (typeof key === "object") return (await take(key)) as unknown as void;
  if (key.startsWith("uploading:")) return { share: going.get(key.slice("uploading:".length))?.share ?? 0 } as unknown as void;
  if (key.startsWith("stop-upload:")) return void (going.get(key.slice("stop-upload:".length))!.stopped = true);
  if (key.startsWith("sandbox:")) return (key === "sandbox:app:board" ? { preview: false } : key !== "sandbox:app:docs" ? { preview: true } : index.account ? { preview: true, cloud: true } : { preview: false, signIn: true }) as unknown as void;
  if (key.startsWith("code:")) {
    await new Promise((r) => setTimeout(r, 300));
    return codeOf(key.slice("code:".length)) as unknown as void;
  }
  // Mail's doesn't check out.
  if (key.startsWith("publisher:")) {
    await new Promise((r) => setTimeout(r, 300));
    return { verified: !key.endsWith("mail") } as unknown as void;
  }
  if (key.startsWith("dependencies:")) {
    await new Promise((r) => setTimeout(r, 300));
    return { dependencies: dependencies[key.slice("dependencies:".length)] } as unknown as void;
  }
  if (key.startsWith("connections:")) {
    await new Promise((r) => setTimeout(r, 300));
    return { connections: connections[key.slice("connections:".length)] ?? [] } as unknown as void;
  }
  const permission = /^permissions:(?:read|brief|(off|ask|limit)=([^:]+)):(.+)$/.exec(key);
  if (permission) {
    const [, op, cap, of] = permission;
    await new Promise((r) => setTimeout(r, 300));
    const had = (permissions[of!] ??= []);
    const limit = cap === "none" ? null : Number(cap);
    if (op === "limit" && limit !== null && !(limit >= 0.01 && limit <= 10_000)) throw new Error("Enter an amount from $0.01 to $10,000.");
    if (op === "limit") permissions[of!] = had.map((p) => (p.spend ? { ...p, spend: { ...p.spend, limit, label: limit === null ? "No limit" : `$${Number.isInteger(limit) ? limit : limit.toFixed(2)}/day` } } : p));
    else if (op) permissions[of!] = had.map((p) => (p.cap === cap ? { ...p, state: op === "off" ? "denied" : "asks", spend: undefined } : p));
    return { permissions: permissions[of!] } as unknown as void;
  }
  const update = /^updates:([^:]+):(.+)$/.exec(key);
  if (update) {
    const [, op, of] = update as unknown as [string, string, string];
    await new Promise((r) => setTimeout(r, op === "read" ? 300 : 900));
    const had = updates[of]!;
    // Docs' update doesn't go in the first time.
    if (op === "install" && !had.error) Object.assign(had, { error: "The bundle does not match the published hash.", lastCheck: Date.now() });
    else if (op === "check") updates[of] = { ...had, error: undefined, status: had.available && had.status, lastCheck: Date.now() };
    else if (op === "install") updates[of] = { ...had, available: undefined, status: undefined, error: undefined, lastCheck: Date.now(), updated: { from: index.apps.find((a) => a.key === of)!.version, to: had.available!, at: Date.now() } };
    else if (op.startsWith("feed=")) {
      const url = decodeURIComponent(op.slice("feed=".length));
      if (!url.startsWith("https://")) throw new Error("That feed URL is not allowed: it must be https.");
      Object.assign(had, { channel: "custom", feed: url });
    } else if (op.startsWith("channel=")) {
      const name = decodeURIComponent(op.slice("channel=".length));
      Object.assign(had, { channel: name, feed: `https://alto-os.com/apps/docs/${name === "stable" ? "feed" : name}.json` });
    } else if (op !== "read") had.mode = op;
    return { updates: { ...updates[of] } } as unknown as void;
  }
  if (key.startsWith("tools:")) {
    await new Promise((r) => setTimeout(r, 300));
    return { tools: TOOLS[key.slice("tools:".length)] ?? [], events: key === "tools:app:slides" ? [{ name: "deckChanged", description: "The deck was written, on the page or by an agent." }] : [] } as unknown as void;
  }
  const favorite = /^(un)?favorite:(.+)$/.exec(key);
  if (favorite) {
    index.favorites = [...index.favorites.filter((id) => id !== favorite[2]), ...(favorite[1] ? [] : [favorite[2]!])];
    return;
  }
  // Alto asks first; here it is a yes.
  if (key.startsWith("leave:")) {
    const f = fileOf(key.slice("leave:".length));
    index.files = index.files.filter((x) => x !== f);
    return;
  }
  if (key.startsWith("remove:")) {
    index.apps = index.apps.filter((a) => a.key !== key.slice("remove:".length));
    return;
  }
  // Alto saves it and says so; here nothing is saved.
  if (key.startsWith("download:")) return;
  if (key.startsWith("drop:")) {
    const keys = JSON.parse(key.slice("drop:".length)) as string[];
    index.apps = index.apps.filter((a) => !keys.includes(a.key));
    for (const f of index.files.filter((x) => keys.includes(x.key))) await alto.files.delete(f.key);
    return;
  }
  if (key.startsWith("fork:")) {
    const of = index.apps.find((a) => a.key === key.slice("fork:".length))!;
    index.apps.push({ ...of, key: `${of.key}-fork-${++made}`, did: `did:key:zStubFork${made}`, name: `${of.name} fork`, by: "Made on this device", added: Date.now() });
    return;
  }
  const appHome = /^app-(on|off)-home:(.+)$/.exec(key);
  if (appHome) {
    const of = index.apps.find((a) => a.key === appHome[2]) as { onHome?: true };
    if (appHome[1] === "on") of.onHome = true;
    else delete of.onHome;
    return;
  }
  if (key.startsWith("off-home:")) {
    // Remove from Home, of a file by its key or a folder by its host and id.
    const [, kind, ...of] = key.split(":");
    const thing = kind === "file" ? fileOf(of.join(":")) : folderOf(of[0]!, of[1]!);
    delete (thing as { onHome?: true }).onHome;
    return;
  }
  if (!key.startsWith("location:")) return openInApp(key);
  await new Promise((r) => setTimeout(r, 400));
  const id = key.slice("location:".length);
  if (!/^[\w-]+(\.[\w-]+)+(:\d+)?$/.test(id)) throw new Error("Type the server's address, like home.example.com.");
  if (index.hosts.some((h) => h.id === id)) throw new Error(`${id} is already one of your locations.`);
  index.hosts.push({ id, label: id });
};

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
alto.files.folders.create = async (host, name, parent = "", { color, icon } = {}) => {
  keepsFolders(host);
  if (parent) folderOf(host, parent);
  const d: IndexedFolder = { id: `folder-${++made}`, host, name, parent, ...(color ? { color } : {}), ...(icon ? { icon } : {}) };
  index.folders.push(d);
  return { ...d };
};
alto.files.folders.rename = async (host, id, name, look = {}) => {
  const d = folderOf(host, id);
  d.name = name;
  if (look.color !== undefined) d.color = look.color || undefined;
  if (look.icon !== undefined) d.icon = look.icon || undefined;
  return { ...d };
};
alto.files.folders.move = async (host, id, parent) => {
  const d = folderOf(host, id);
  if (parent) folderOf(host, parent);
  d.parent = parent;
  return { ...d };
};
alto.files.folders.delete = async (host, id) => {
  // As the shell does after a yes with every file ticked. It asks nothing here.
  const going = new Set([folderOf(host, id).id]);
  for (const at of going) for (const d of index.folders) if (d.host === host && d.parent === at) going.add(d.id);
  for (const f of index.files.filter((f) => f.host === host && f.folder && going.has(f.folder))) await alto.files.delete(f.key);
  index.folders = index.folders.filter((d) => !(d.host === host && going.has(d.id)));
};
