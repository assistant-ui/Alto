// Files (01-spec/01-app-files.md, "The Files app"): the user's hosts, then a host's folders and files, as a
// file manager shows them. Double-click a host to open it, a folder to go in, a file to open it in its app.
// The owner renames, moves, shares and deletes a file; Delete moves it to its host's Trash where it has one.
// It reads only what appos.files.*() gives, which the shell gives this app alone, and never a file's data.
import { appos, CloudError, type FileIndex, type IndexedFile, type IndexedFolder, type TrashedFile } from "appos-client";
import { daysLeft, fileMeta, formatSize, hostMeta, hostTiles, itemsIn, moveTargets, ownsFile, pathTo, where, ago, type SortBy } from "./group";
import "./styles.css";

type View = { level: "hosts" } | { level: "host"; host: string; folder: string } | { level: "trash"; host: string };

const status = document.querySelector<HTMLElement>(".status")!;
const crumbs = document.querySelector<HTMLElement>(".crumbs")!;
const tools = document.querySelector<HTMLElement>(".tools")!;
const pane = document.querySelector<HTMLElement>(".pane")!;
const ask = document.querySelector<HTMLDialogElement>("dialog.ask")!;
const menu = document.querySelector<HTMLElement>(".menu")!;

const touch = matchMedia("(hover: none)").matches;
const pref = (k: string, d: string) => {
  try {
    return localStorage.getItem(`files:${k}`) ?? d;
  } catch {
    return d;
  }
};
const keep = (k: string, v: string) => {
  try {
    localStorage.setItem(`files:${k}`, v);
  } catch {
    // Private window: not kept.
  }
};

let index: FileIndex | undefined;
let trash: TrashedFile[] = [];
let view: View = { level: "hosts" };
let layout: "grid" | "list" = pref("layout", "grid") === "list" ? "list" : "grid";
let sort: SortBy = pref("sort", "name") === "date" ? "date" : "name";
let selected = "";

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {}, ...kids: (Node | string | false | undefined)[]) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids.filter((k): k is Node | string => !!k));
  return node;
}

const svg = (body: string, className = "glyph") => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  s.setAttribute("class", className);
  s.innerHTML = body;
  return s;
};
const ICONS = {
  device: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M1 20h22"/>',
  cloud: '<path d="M7 18a5 5 0 0 1-.6-9.96A6 6 0 0 1 18 8.5a4.5 4.5 0 0 1-.5 9.5z"/>',
  host: '<rect x="3" y="3" width="18" height="8" rx="2"/><rect x="3" y="13" width="18" height="8" rx="2"/><path d="M7 7h.01M7 17h.01"/>',
  folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/>',
  shared: '<circle cx="9" cy="8" r="3"/><path d="M3 19a6 6 0 0 1 12 0"/><path d="M16 5.5a3 3 0 0 1 0 5M18 19a6 6 0 0 0-2.5-4.9"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
  list: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
};

function appIcon(name: string, icon?: string, big = false) {
  const cls = big ? "icon big" : "icon";
  if (icon) return el("img", { className: cls, src: icon, alt: "" });
  return el("span", { className: `${cls} monogram`, ariaHidden: "true" }, name.slice(0, 1).toUpperCase());
}
const hostIcon = (id: string) => svg(ICONS[id === "device" ? "device" : id === "cloud" ? "cloud" : "host"], "glyph big");
const hostOf = (id: string) => index?.hosts.find((h) => h.id === id);
const say = (text: string) => (status.textContent = text);
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

// --- Dialogs: one <dialog>, Cancel first.

function dialog<T>(title: string, body: (form: HTMLFormElement) => Node[], action: string, read: (form: HTMLFormElement) => T, danger = false): Promise<T | null> {
  return new Promise((resolve) => {
    const form = el("form", { method: "dialog" });
    const go = el("button", { type: "submit", value: "go", className: danger ? "danger" : "primary" }, action);
    form.append(el("h2", {}, title), ...body(form), el("div", { className: "actions" }, el("button", { type: "submit", value: "cancel" }, "Cancel"), go));
    ask.replaceChildren(form);
    ask.onclose = () => resolve(ask.returnValue === "go" ? read(form) : null);
    ask.returnValue = "";
    ask.showModal();
    (form.querySelector("input, select") as HTMLElement | null)?.focus();
    form.querySelector<HTMLInputElement>("input")?.select();
  });
}

/** A field by attributes (the DOM's autocomplete type is too big for el()'s props). */
function field(tag: "input" | "select", attrs: Record<string, string>, ...kids: Node[]) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...kids);
  return node;
}

const askName = (title: string, value: string, action: string) =>
  dialog(
    title,
    () => [field("input", { name: "name", value, "aria-label": "Name", maxlength: "120", required: "", autocomplete: "off" })],
    action,
    (f) => (f.elements.namedItem("name") as HTMLInputElement).value.trim(),
  );

const confirmIt = (title: string, text: string, action: string) => dialog(title, () => [el("p", {}, text)], action, () => true, true);

async function moveDialog(host: string, name: string, except?: string): Promise<string | null> {
  if (!index) return null;
  const targets = moveTargets(index, host, except);
  return dialog(
    `Move ${name}`,
    () => [field("select", { name: "to", "aria-label": "Move to" }, ...targets.map((t) => el("option", { value: t.id }, t.path)))],
    "Move",
    (f) => (f.elements.namedItem("to") as HTMLSelectElement).value,
  );
}

// --- The context menu.

type Item = { label: string; run: () => void; danger?: boolean };

function openMenu(x: number, y: number, items: Item[]) {
  menu.replaceChildren(
    ...items.map((i) => {
      const b = el("button", { type: "button", role: "menuitem", className: i.danger ? "danger" : "" }, i.label);
      b.addEventListener("click", () => {
        closeMenu();
        i.run();
      });
      return b;
    }),
  );
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`;
  menu.querySelector("button")?.focus();
}
const closeMenu = () => (menu.hidden = true);
window.addEventListener("pointerdown", (e) => !menu.contains(e.target as Node) && closeMenu());
window.addEventListener("keydown", (e) => e.key === "Escape" && closeMenu());
window.addEventListener("blur", closeMenu);

// --- What each thing does.

async function run(fn: () => Promise<unknown>, failing: string) {
  try {
    await fn();
    say("");
  } catch (e) {
    say(`${failing}: ${why(e)}`);
  }
  await load();
}

function openFile(f: IndexedFile) {
  appos.files.openInApp(f.key).catch((e: Error) => say(`Couldn't open ${f.title}: ${e.message}`));
}

async function renameFile(f: IndexedFile) {
  const name = await askName(`Rename ${f.title}`, f.title, "Rename");
  if (name && name !== f.title) await run(() => appos.files.rename(f.key, name), `Couldn't rename ${f.title}`);
}

async function moveFile(f: IndexedFile) {
  const to = await moveDialog(f.host, f.title);
  if (to !== null && to !== (f.folder ?? "")) await run(() => appos.files.move(f.key, to), `Couldn't move ${f.title}`);
}

async function deleteFile(f: IndexedFile) {
  const host = hostOf(f.host);
  const mine = f.role === "owner" || (!f.role && f.host === "device");
  if (!mine && f.role) {
    // Someone else's: it leaves this view, and stays theirs.
    return run(() => appos.files.delete(f.key), `Couldn't remove ${f.title}`);
  }
  const ok = host?.trash
    ? await confirmIt(`Move ${f.title} to Trash?`, `It's deleted for good after 30 days. Until then it's in Trash on ${host.label}, and nobody can open it.`, "Move to Trash")
    : await confirmIt(`Delete ${f.title}?`, f.host === "device" ? "Its data on this device is deleted. This can't be undone." : `It's deleted from ${host?.label ?? f.hostLabel} for everyone who has access. This can't be undone.`, "Delete");
  if (ok) await run(() => appos.files.delete(f.key), `Couldn't delete ${f.title}`);
}

/** Copies a file's address; it opens for whoever the file is shared with. Where the clipboard is refused, it shows it. */
async function copyLink(f: IndexedFile) {
  try {
    await navigator.clipboard.writeText(f.url!);
    say(`Link to ${f.title} copied. It opens for people the file is shared with.`);
  } catch {
    say(f.url!);
  }
}

function fileItems(f: IndexedFile): Item[] {
  if (!index) return [];
  const owner = ownsFile(index, f);
  return [
    { label: `Open in ${f.app.name}`, run: () => openFile(f) },
    ...(owner || (f.host === "device" && !f.workspace) ? [{ label: "Rename…", run: () => void renameFile(f) }] : []),
    ...(owner && index.folders.some((x) => x.host === f.host) ? [{ label: "Move to…", run: () => void moveFile(f) }] : []),
    ...(f.host === "cloud" && !f.install && !f.workspace ? [{ label: "Share…", run: () => void appos.files.share(f.key).catch((e: Error) => say(e.message)) }] : []),
    ...(f.url ? [{ label: "Copy link", run: () => void copyLink(f) }] : []),
    ...(f.openWeb ? [{ label: "Close to the web", run: () => void run(() => appos.files.closeOpenWeb(f.key), `Couldn't close ${f.title}`) }] : []),
    {
      label: f.role && f.role !== "owner" ? "Remove from Files" : hostOf(f.host)?.trash && !f.install ? "Move to Trash" : f.install ? "Remove from Files" : "Delete…",
      danger: true,
      run: () => void deleteFile(f),
    },
  ];
}

function folderItems(host: string, d: IndexedFolder): Item[] {
  return [
    { label: "Open", run: () => go({ level: "host", host, folder: d.id }) },
    {
      label: "Rename…",
      run: async () => {
        const name = await askName(`Rename ${d.name}`, d.name, "Rename");
        if (name && name !== d.name) await run(() => appos.files.folders.rename(host, d.id, name), `Couldn't rename ${d.name}`);
      },
    },
    {
      label: "Move to…",
      run: async () => {
        const to = await moveDialog(host, d.name, d.id);
        if (to !== null && to !== d.parent) await run(() => appos.files.folders.move(host, d.id, to), `Couldn't move ${d.name}`);
      },
    },
    { label: "Delete", danger: true, run: () => void run(() => appos.files.folders.delete(host, d.id), `Couldn't delete ${d.name}`) },
  ];
}

async function newFolder(host: string, parent: string) {
  const name = await askName("New folder", "untitled folder", "Create");
  if (name) await run(() => appos.files.folders.create(host, name, parent), "Couldn't make the folder");
}

// --- Rendering

function go(next: View) {
  view = next;
  selected = "";
  if (next.level === "trash") void loadTrash();
  render();
}

function crumb(label: string, to: View | undefined, drop?: { host: string; folder: string }) {
  if (!to) return el("span", { className: "crumb here", ariaCurrent: "page" }, label);
  const b = el("button", { type: "button", className: "crumb" }, label);
  b.addEventListener("click", () => go(to));
  if (drop) dropTarget(b, drop.host, drop.folder);
  return b;
}

function renderCrumbs() {
  const sep = () => el("span", { className: "sep", ariaHidden: "true" }, "›");
  const parts: Node[] = [];
  if (view.level === "hosts") parts.push(crumb("Files", undefined));
  else {
    const host = hostOf(view.host);
    parts.push(crumb("Files", { level: "hosts" }), sep());
    if (view.level === "trash") parts.push(crumb(host?.label ?? view.host, { level: "host", host: view.host, folder: "" }), sep(), crumb("Trash", undefined));
    else {
      const at = view.host;
      const path = index ? pathTo(index, at, view.folder) : [];
      parts.push(crumb(host?.label ?? at, path.length ? { level: "host", host: at, folder: "" } : undefined, { host: at, folder: "" }));
      path.forEach((p, i) => parts.push(sep(), crumb(p.name, i < path.length - 1 ? { level: "host", host: at, folder: p.id } : undefined, { host: at, folder: p.id })));
    }
  }
  crumbs.replaceChildren(...parts);
}

function toolButton(label: string, icon: string | undefined, onClick: () => void, pressed?: boolean) {
  const b = el("button", { type: "button", className: icon ? "tool icon-only" : "tool", ariaLabel: label, title: label }, icon ? svg(icon) : label);
  if (pressed !== undefined) b.setAttribute("aria-pressed", String(pressed));
  b.addEventListener("click", onClick);
  return b;
}

function renderTools() {
  const out: Node[] = [];
  if (view.level === "host") {
    const v = view;
    const host = hostOf(v.host);
    // New file: the shell's New dialog, here; the user picks the app, and it opens there.
    if (v.host !== "device") out.push(toolButton("New file", undefined, () => void run(() => appos.files.newFile(v.host, v.folder), "Couldn't make the file")));
    if (host?.folders) out.push(toolButton("New folder", undefined, () => void newFolder(v.host, v.folder)));
    if (host?.trash) out.push(toolButton("Trash", ICONS.trash, () => go({ level: "trash", host: v.host })));
  }
  if (view.level === "trash" && trash.length) {
    out.push(
      toolButton("Empty Trash", undefined, async () => {
        const n = trash.length;
        if (!(await confirmIt("Empty Trash?", `${n} ${n === 1 ? "file is" : "files are"} deleted for good, for everyone who had access. This can't be undone.`, "Empty Trash"))) return;
        await run(() => appos.files.emptyTrash(), "Couldn't empty Trash");
        await loadTrash();
      }),
    );
  }
  if (view.level === "host") {
    const s = field("select", { class: "tool", "aria-label": "Sort by" }, el("option", { value: "name" }, "Name"), el("option", { value: "date" }, "Date opened")) as HTMLSelectElement;
    s.value = sort;
    s.addEventListener("change", () => {
      sort = s.value === "date" ? "date" : "name";
      keep("sort", sort);
      render();
    });
    out.push(s);
  }
  if (view.level !== "trash") {
    out.push(
      el(
        "div",
        { className: "segmented", role: "group", ariaLabel: "View" },
        toolButton("Icons", ICONS.grid, () => setLayout("grid"), layout === "grid"),
        toolButton("List", ICONS.list, () => setLayout("list"), layout === "list"),
      ),
    );
  }
  tools.replaceChildren(...out);
}

function setLayout(l: "grid" | "list") {
  layout = l;
  keep("layout", l);
  render();
}

/** One thing in the pane: selects on click, opens on double-click (a tap on touch), menu on right-click or "…". */
function item(key: string, label: string, icon: Node, meta: string, cols: string[], open: () => void, items: () => Item[], extra: Node[] = [], ext?: string) {
  const node = el(
    "div",
    { className: `item${selected === key ? " selected" : ""}`, role: "option", tabIndex: 0, ariaSelected: String(selected === key) },
    el("span", { className: "item-icon" }, icon),
    el(
      "span",
      { className: "item-text" },
      // The extension is the app's, for show: dimmed, never part of the name.
      el("span", { className: "item-name" }, el("span", { className: "name" }, label, ext && el("span", { className: "ext" }, `.${ext}`)), ...extra),
      meta && el("span", { className: "item-meta" }, meta),
    ),
    ...cols.map((c) => el("span", { className: "col" }, c)),
  );
  node.dataset.key = key;
  const more = el("button", { type: "button", className: "more", ariaLabel: `More for ${label}` }, svg(ICONS.more));
  more.addEventListener("click", (e) => {
    e.stopPropagation();
    const r = more.getBoundingClientRect();
    openMenu(r.left, r.bottom + 4, items());
  });
  node.append(more);
  node.addEventListener("click", () => {
    if (touch) return open();
    selected = key;
    for (const n of pane.querySelectorAll(".item.selected")) n.classList.remove("selected"), n.setAttribute("aria-selected", "false");
    node.classList.add("selected");
    node.setAttribute("aria-selected", "true");
  });
  node.addEventListener("dblclick", open);
  node.addEventListener("keydown", (e) => {
    if (e.key === "Enter") open();
    else if (e.key === "Delete" || (e.key === "Backspace" && e.metaKey)) items().find((i) => i.danger)?.run();
    else if (e.key === "F2") items().find((i) => i.label === "Rename…")?.run();
    else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      e.preventDefault();
      const r = node.getBoundingClientRect();
      openMenu(r.left + 16, r.top + 16, items());
    }
  });
  node.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    openMenu(e.clientX, e.clientY, items());
  });
  return node;
}

/** A folder (or the top, in the path) that takes a dragged file or folder. */
function dropTarget(node: HTMLElement, host: string, folder: string) {
  node.addEventListener("dragover", (e) => {
    if (!e.dataTransfer?.types.includes("application/x-appos-file")) return;
    e.preventDefault();
    node.classList.add("drop");
  });
  node.addEventListener("dragleave", () => node.classList.remove("drop"));
  node.addEventListener("drop", (e) => {
    node.classList.remove("drop");
    const raw = e.dataTransfer?.getData("application/x-appos-file");
    if (!raw) return;
    e.preventDefault();
    const { kind, key } = JSON.parse(raw) as { kind: "file" | "folder"; key: string };
    if (kind === "file") void run(() => appos.files.move(key, folder), "Couldn't move it");
    else if (key !== folder) void run(() => appos.files.folders.move(host, key, folder), "Couldn't move the folder");
  });
}

function draggable(node: HTMLElement, kind: "file" | "folder", key: string) {
  node.draggable = true;
  node.addEventListener("dragstart", (e) => e.dataTransfer?.setData("application/x-appos-file", JSON.stringify({ kind, key })));
}

function sharedMark(f: IndexedFile) {
  if (!f.shared) return undefined;
  const label = f.role && f.role !== "owner" ? "Shared with you" : where(f) === "shared by link" ? "Shared by link" : "Shared";
  const mark = el("span", { className: "shared", title: label, role: "img", ariaLabel: label });
  mark.append(svg(ICONS.shared));
  return mark;
}

function renderHosts() {
  const tiles = hostTiles(index!);
  return tiles.map((h) =>
    item(`host:${h.id}`, h.label, hostIcon(h.id), hostMeta(h), [String(h.count), h.size !== undefined ? formatSize(h.size) : ""], () => go({ level: "host", host: h.id, folder: "" }), () => [
      { label: "Open", run: () => go({ level: "host", host: h.id, folder: "" }) },
      ...(h.trash ? [{ label: "Open Trash", run: () => go({ level: "trash", host: h.id }) }] : []),
    ]),
  );
}

function renderHost(v: Extract<View, { level: "host" }>) {
  const { folders, files } = itemsIn(index!, v.host, v.folder, sort);
  const out: HTMLElement[] = [];
  for (const d of folders) {
    const n = item(`folder:${d.id}`, d.name, svg(ICONS.folder, "glyph big folder"), "Folder", ["Folder", "", ""], () => go({ level: "host", host: v.host, folder: d.id }), () => folderItems(v.host, d));
    draggable(n, "folder", d.id);
    dropTarget(n, v.host, d.id);
    out.push(n);
  }
  for (const f of files) {
    const n = item(
      f.key,
      f.title,
      appIcon(f.app.name, f.app.icon, true),
      fileMeta(f),
      [f.app.name, f.size !== undefined ? formatSize(f.size) : "", f.at !== undefined ? ago(f.at) : ""],
      () => openFile(f),
      () => fileItems(f),
      [sharedMark(f)].filter((x): x is HTMLElement => !!x),
      f.app.ext,
    );
    if (ownsFile(index!, f)) draggable(n, "file", f.key);
    out.push(n);
  }
  if (!out.length) {
    const host = hostOf(v.host);
    return [el("p", { className: "empty" }, v.folder ? "This folder is empty." : host?.id === "device" ? "No files on this device." : `No files on ${host?.label ?? v.host} yet.`)];
  }
  return out;
}

function renderTrash() {
  if (!trash.length) return [el("p", { className: "empty" }, "Trash is empty.")];
  return trash.map((t) => {
    const restore = el("button", { type: "button" }, "Restore");
    restore.addEventListener("click", () => void run(() => appos.files.restore(t.key), `Couldn't restore ${t.title}`).then(loadTrash));
    const purge = el("button", { type: "button", className: "danger" }, "Delete forever");
    purge.addEventListener("click", async () => {
      if (await confirmIt(`Delete ${t.title} forever?`, "It's deleted for good, for everyone who had access. This can't be undone.", "Delete forever")) {
        await run(() => appos.files.purge(t.key), `Couldn't delete ${t.title}`);
        await loadTrash();
      }
    });
    const left = daysLeft(t.purgeAt);
    return el(
      "div",
      { className: "item trashed" },
      el("span", { className: "item-icon" }, appIcon(t.app.name, t.app.icon, true)),
      el("span", { className: "item-text" }, el("span", { className: "item-name" }, el("span", { className: "name" }, t.title)), el("span", { className: "item-meta" }, `${t.app.name} · deleted ${ago(t.deleted)} · gone for good in ${left} ${left === 1 ? "day" : "days"}`)),
      el("span", { className: "trash-actions" }, restore, purge),
    );
  });
}

function render() {
  closeMenu();
  if (view.level !== "hosts" && index && !hostOf(view.host)) view = { level: "hosts" };
  if (view.level === "host" && index && view.folder) {
    const { host, folder } = view;
    if (!index.folders.some((f) => f.host === host && f.id === folder)) view = { level: "host", host, folder: "" };
  }
  renderCrumbs();
  renderTools();
  if (!index) return;
  const listView = layout === "list" && view.level !== "trash";
  pane.className = `pane ${listView ? "list" : view.level === "trash" ? "list trash" : "grid"}`;
  pane.setAttribute("role", "listbox");
  pane.setAttribute("aria-label", view.level === "hosts" ? "Hosts" : view.level === "trash" ? "Trash" : "Files");
  const head =
    listView &&
    el(
      "div",
      { className: "list-head", ariaHidden: "true" },
      el("span", {}, "Name"),
      ...(view.level === "hosts" ? ["Files", "Size"] : ["Kind", "Size", "Opened"]).map((c) => el("span", { className: "col" }, c)),
    );
  const items = view.level === "hosts" ? renderHosts() : view.level === "trash" ? renderTrash() : renderHost(view);
  pane.replaceChildren(...(head ? [head] : []), ...items);
  if (view.level === "host") dropTarget(pane, view.host, view.folder);
}

// Right-click on the empty part of a folder: New folder.
pane.addEventListener("contextmenu", (e) => {
  if ((e.target as HTMLElement).closest(".item") || view.level !== "host" || !hostOf(view.host)?.folders) return;
  e.preventDefault();
  const v = view;
  openMenu(e.clientX, e.clientY, [{ label: "New folder", run: () => void newFolder(v.host, v.folder) }]);
});
// Backspace or ⌘↑: up one level.
window.addEventListener("keydown", (e) => {
  if (ask.open || (e.target as HTMLElement).closest("input, select")) return;
  if (!((e.key === "ArrowUp" && e.metaKey) || (e.key === "Backspace" && !e.metaKey))) return;
  if (view.level === "trash") go({ level: "host", host: view.host, folder: "" });
  else if (view.level === "host" && view.folder) go({ level: "host", host: view.host, folder: index?.folders.find((f) => f.id === (view as { folder: string }).folder)?.parent ?? "" });
  else if (view.level === "host") go({ level: "hosts" });
});

let loading: Promise<void> | undefined;
async function load() {
  // One listing at a time; a call meanwhile waits for it, then lists again.
  while (loading) await loading;
  loading = (async () => {
    try {
      const all = await appos.files.all();
      // A shell from before folders lists none.
      index = { ...all, folders: all.folders ?? [] };
      if (status.textContent === "Loading…") say("");
    } catch (e) {
      index = undefined;
      pane.replaceChildren();
      say(e instanceof CloudError && e.code === "forbidden" ? "Only the Files app from the App Store can list your files." : `Couldn't list your files: ${why(e)}`);
    }
    render();
  })();
  await loading;
  loading = undefined;
}

async function loadTrash() {
  try {
    trash = await appos.files.trash();
  } catch (e) {
    trash = [];
    say(`Couldn't read Trash: ${why(e)}`);
  }
  render();
}

// Back from another app: what changed there.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void load().then(() => (view.level === "trash" ? loadTrash() : undefined));
});
say("Loading…");
render();
void load();
