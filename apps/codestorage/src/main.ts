// CodeStorage on appOS: each file is one git repository. On the server (a
// file in the appOS cloud), the file's LiveWorker holds it and is its git
// server (backend/); this page reads and writes it there (server.ts). A file
// from before, on this device, keeps its repository here (git.ts over
// IndexedDB) until Move to server. Code shows a branch's tree and files;
// edits, new files, uploads and deletes collect as changes until Commit
// writes them as one commit. History shows commits and their diffs, Branches
// makes, switches and deletes branches, Clone gives the git address and
// tokens, Repositories lists this app's files opened here.
import "./buffer";
import { appos, CloudError, type LiveWorker } from "appos-client";
import { ago, asText, formatSize, imageType, lineDiff, type DiffLine } from "./content";
import type { RepoFs } from "./fs";
import { cleanPath, DEFAULT_BRANCH, Repo, type Author, type Commit, type Entry, type FileChange } from "./git";
import { highlight } from "./highlight";
import { filesFromPick, filesFromZip, nameFrom } from "./importer";
import { ServerRepo, type GitToken } from "./server";
import { channel, deleteRepo, getMeta, listRepos, loadDraft, loadFiles, openFs, putMeta, putMove, saveDraft, takeMove, type RepoMeta } from "./store";
import "./styles.css";

appos.setName("CodeStorage");

type View = "code" | "history" | "branches" | "clone" | "repos";
/** What the person changed and hasn't committed: each path's new bytes, or null to delete it. */
type Staged = Map<string, Uint8Array | null>;
type Status = "added" | "modified" | "deleted";

const NEW_NAME = "New repository";
const AUTHOR_KEY = "codestorage:author";
const SHOW_MAX = 2 * 1024 * 1024;
const HIGHLIGHT_MAX = 512 * 1024;
const DIFF_MAX = 1024 * 1024;
const MARK: Record<Status, string> = { added: "A", modified: "M", deleted: "D" };

const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel)!;
const nameButton = $<HTMLButtonElement>(".name");
const branchSelect = $<HTMLSelectElement>(".branch");
const main = $<HTMLElement>(".main");
const bar = $<HTMLElement>(".commit-bar");
const status = $<HTMLElement>(".status");

type Kid = Node | string | false | null | undefined;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...kids.filter((k): k is Node | string => k !== false && k !== null && k !== undefined));
  return node;
}
const button = (label: string, onclick: () => void, props: Partial<HTMLButtonElement> = {}) => el("button", { type: "button", onclick, ...props }, label);
const enc = (s: string) => new TextEncoder().encode(s);

let id = "dev";
let repo: Repo<RepoFs> | ServerRepo;
/** The repository on this device (a file from before Move to server), or undefined on the server. */
let local: Repo<RepoFs> | undefined;
/** The repository on the server: the file's LiveWorker. */
let server: ServerRepo | undefined;
let worker: LiveWorker | undefined;
/** The file is open to the web: git reaches it at this address. */
let openWeb: { url: string; since: number } | null = null;
/** A token just made, shown once. */
let freshToken: string | undefined;
let meta: RepoMeta;
let branch = DEFAULT_BRANCH;
let head: string | undefined;
let view: View = "code";
let changes: Staged = new Map();
let message = "";
/** The open file, in Code. */
let selected: string | undefined;
/** Where New file and uploads go: the folder last opened, or the open file's. */
let folder = "";
const expanded = new Set<string>();
let editing = false;
let naming = false;
let editingAuthor = false;
/** The commit History shows, if one. */
let shownCommit: string | undefined;
let statusTimer: ReturnType<typeof setTimeout> | undefined;
let draftTimer: ReturnType<typeof setTimeout> | undefined;
let seq = 0;

function say(text: string, ms = 2400) {
  status.textContent = text;
  clearTimeout(statusTimer);
  if (ms) statusTimer = setTimeout(() => (status.textContent = ""), ms);
}
const fail = (e: unknown) => say(e instanceof Error ? e.message : String(e), 6000);

// --- The committed tree, by folder, for the head being shown

let folders = new Map<string, Promise<Map<string, Entry>>>();
function committed(dir: string): Promise<Map<string, Entry>> {
  let got = folders.get(dir);
  if (!got) {
    got = head ? repo.list(head, dir).then((es) => new Map(es.map((e) => [e.name, e]))) : Promise.resolve(new Map());
    folders.set(dir, got);
  }
  return got;
}
const parentDir = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

async function isCommitted(path: string) {
  return (await committed(parentDir(path))).get(baseName(path))?.type === "blob";
}

async function statusOf(path: string): Promise<Status | undefined> {
  if (!changes.has(path)) return undefined;
  if (changes.get(path) === null) return "deleted";
  return (await isCommitted(path)) ? "modified" : "added";
}

/** Shows `next` (a branch's head commit, or none before its first). */
function moveTo(next: string | undefined) {
  head = next;
  folders = new Map();
}

// --- Changes

function draftSoon() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => void saveDraft({ id, changes: [...changes], message }).catch(fail), 300);
}

async function stage(path: string, data: Uint8Array | null) {
  const committedFile = await isCommitted(path);
  if (data === null && !committedFile) changes.delete(path);
  else changes.set(path, data);
  draftSoon();
}

async function stageText(path: string, text: string) {
  const base = head && (await isCommitted(path)) ? await repo.read(head, path) : undefined;
  if (base && asText(base) === text) changes.delete(path);
  else changes.set(path, enc(text));
  draftSoon();
}

function undo(path: string) {
  changes.delete(path);
  if (selected === path) editing = false;
  draftSoon();
  void render();
}

function discard() {
  changes = new Map();
  message = "";
  editing = false;
  draftSoon();
  void render();
}

function readAuthor(): Author | undefined {
  try {
    const a = JSON.parse(localStorage.getItem(AUTHOR_KEY) ?? "null") as Author | null;
    return a?.name && a.email ? a : undefined;
  } catch {
    return undefined;
  }
}

function writeAuthor(a: Author) {
  try {
    localStorage.setItem(AUTHOR_KEY, JSON.stringify(a));
  } catch {
    /* storage blocked: asked again next time */
  }
}

let committing = false;
async function commit(nameInput?: HTMLInputElement, emailInput?: HTMLInputElement) {
  if (committing) return;
  const author = nameInput && emailInput ? { name: nameInput.value.trim(), email: emailInput.value.trim() } : readAuthor();
  if (!author?.name || !author.email) {
    (author?.name ? emailInput : nameInput)?.focus();
    return say("Add your name and email: git records them with each commit.");
  }
  if (!message.trim()) {
    bar.querySelector<HTMLInputElement>(".message")?.focus();
    return say("Write a commit message.");
  }
  committing = true;
  try {
    const oid = await repo.commit({ branch, message, author, changes });
    writeAuthor(author);
    editingAuthor = false;
    changes = new Map();
    message = "";
    editing = false;
    await saveDraft({ id, changes: [], message: "" });
    moveTo(oid);
    say(`Committed ${oid.slice(0, 7)} to ${branch}.`);
    await render();
  } catch (e) {
    fail(e);
  } finally {
    committing = false;
  }
}

// --- Files in and out

function pick({ accept = "", multiple = false, folder: dir = false } = {}): Promise<File[]> {
  return new Promise((resolve) => {
    const input = el("input", { type: "file", hidden: true, accept, multiple });
    input.webkitdirectory = dir;
    const done = () => {
      resolve([...(input.files ?? [])]);
      input.remove();
    };
    input.addEventListener("change", done);
    input.addEventListener("cancel", done);
    document.body.append(input);
    input.click();
  });
}

function download(name: string, bytes: Uint8Array, type = "application/octet-stream") {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
  el("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function stageFiles(files: Map<string, Uint8Array>, into: string, label: string) {
  if (!files.size) return say("There were no files to add.");
  for (const [path, data] of files) changes.set(into ? `${into}/${path}` : path, data);
  if (!message) message = label;
  if (into) expanded.add(into);
  draftSoon();
  say(`${files.size} ${files.size === 1 ? "file" : "files"} ready to commit.`);
  await render();
}

/** A repository named "New repository" takes the name of what was imported into it. */
async function nameAfter(fileName: string) {
  const name = nameFrom(fileName);
  if (meta.name === NEW_NAME && name) await rename(name);
}

const imports = {
  async zip(into = "") {
    const [file] = await pick({ accept: ".zip,application/zip" });
    if (!file) return;
    try {
      await stageFiles(filesFromZip(new Uint8Array(await file.arrayBuffer())), into, `Import ${file.name}`);
      await nameAfter(file.name);
    } catch (e) {
      fail(e);
    }
  },
  async folder(into = "") {
    const files = await pick({ folder: true, multiple: true });
    if (!files.length) return;
    const top = (files[0].webkitRelativePath || files[0].name).split("/")[0];
    try {
      // Into an empty repository the folder is the project; into a folder of one, it keeps its name.
      await stageFiles(await filesFromPick(files, { keepTop: !!head }), into, `Import ${top}`);
      if (!head) await nameAfter(top);
    } catch (e) {
      fail(e);
    }
  },
  async files(into = "") {
    const files = await pick({ multiple: true });
    if (!files.length) return;
    try {
      await stageFiles(await filesFromPick(files, { keepTop: true }), into, files.length === 1 ? `Add ${files[0].name}` : `Add ${files.length} files`);
    } catch (e) {
      fail(e);
    }
  },
  async bundle() {
    const [file] = await pick({ accept: ".bundle,.git" });
    if (!file) return;
    try {
      await repo.importBundle(new Uint8Array(await file.arrayBuffer()));
      branch = await repo.defaultBranch();
      moveTo(await repo.head(branch));
      await nameAfter(file.name);
      const n = (await repo.branches()).length;
      say(`Imported ${n} ${n === 1 ? "branch" : "branches"} with their history.`);
      await render();
    } catch (e) {
      fail(e);
    }
  },
};

async function downloadBundle() {
  try {
    const bytes = await repo.exportBundle();
    if (!bytes) return say("Commit something first.");
    const file = `${meta.name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "repository"}.bundle`;
    download(file, bytes);
    say(`Saved ${file}. Clone it with: git clone ${file}`, 6000);
  } catch (e) {
    fail(e);
  }
}

// --- Header

function nameFile() {
  nameButton.textContent = meta.name;
  document.title = meta.name;
  void appos.setTitle(meta.name).catch(() => {});
}

async function rename(name: string) {
  const next = name.replace(/\s+/g, " ").trim().slice(0, 80);
  if (!next || next === meta.name) return;
  // On the server the name is the repository's (its file's title everywhere).
  if (server) await server.setName(next);
  meta = { ...meta, name: next };
  await putMeta(meta);
  nameFile();
  await render();
}

nameButton.addEventListener("click", () => {
  if (naming) return;
  naming = true;
  const input = el("input", { className: "name-input", value: meta.name, ariaLabel: "Repository name", maxLength: 80 });
  const finish = async (save: boolean) => {
    if (!naming) return;
    naming = false;
    input.replaceWith(nameButton);
    if (save) await rename(input.value).catch(fail);
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void finish(true);
    else if (e.key === "Escape") void finish(false);
  });
  input.addEventListener("blur", () => void finish(true));
  nameButton.replaceWith(input);
  input.select();
});

branchSelect.addEventListener("change", async () => {
  branch = branchSelect.value;
  try {
    localStorage.setItem(`codestorage:branch:${id}`, branch);
  } catch {
    /* remembered for this visit only */
  }
  shownCommit = undefined;
  editing = false;
  moveTo(await repo.head(branch));
  await render();
});

for (const b of document.querySelectorAll<HTMLButtonElement>("[data-view]")) {
  b.addEventListener("click", () => {
    view = b.dataset.view as View;
    shownCommit = undefined;
    void render();
  });
}

async function renderHeader() {
  nameButton.textContent = meta.name;
  const names = await repo.branches();
  if (!names.includes(branch)) names.push(branch);
  branchSelect.replaceChildren(...names.sort().map((b) => el("option", { value: b, textContent: b, selected: b === branch })));
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-view]")) b.ariaPressed = String(b.dataset.view === view);
}

// --- Code

const side = el("aside", { className: "files", ariaLabel: "Files" });
const viewer = el("section", { className: "viewer", ariaLabel: "File" });

interface Row {
  name: string;
  path: string;
  folder: boolean;
  status?: Status;
}

/** A folder's rows: the committed tree with the changes laid over it, folders first. */
async function listing(dir: string): Promise<Row[]> {
  const rows = new Map<string, Row>();
  for (const e of (await committed(dir)).values()) {
    if (e.type !== "commit") rows.set(e.name, { name: e.name, path: e.path, folder: e.type === "tree" });
  }
  const prefix = dir ? `${dir}/` : "";
  for (const [path, data] of changes) {
    if (!path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash >= 0) {
      const name = rest.slice(0, slash);
      if (!rows.has(name)) rows.set(name, { name, path: prefix + name, folder: true, status: "added" });
    } else {
      rows.set(rest, { name: rest, path, folder: false, status: data === null ? "deleted" : rows.has(rest) ? "modified" : "added" });
    }
  }
  return [...rows.values()].sort((a, b) => (a.folder === b.folder ? a.name.localeCompare(b.name) : a.folder ? -1 : 1));
}

async function treeRows(dir: string, depth: number): Promise<HTMLElement[]> {
  const out: HTMLElement[] = [];
  for (const row of await listing(dir)) {
    const open = row.folder && expanded.has(row.path);
    const classes = ["row", row.folder ? "folder" : "file", open && "open", row.path === selected && "selected", row.status].filter(Boolean).join(" ");
    const item = el(
      "button",
      { type: "button", className: classes, title: row.path, onclick: () => (row.folder ? toggle(row.path) : void openFile(row.path)) },
      el("span", { className: "chev", ariaHidden: "true" }),
      el("span", { className: "label" }, row.name),
      !row.folder && row.status && el("span", { className: `mark ${row.status}`, title: row.status }, MARK[row.status]),
    );
    item.style.paddingLeft = `${10 + depth * 14}px`;
    const li = el("li", { role: "treeitem" }, item);
    if (row.folder) li.ariaExpanded = String(open);
    if (open) li.append(el("ul", { role: "group" }, ...(await treeRows(row.path, depth + 1))));
    out.push(li);
  }
  return out;
}

function toggle(path: string) {
  if (expanded.has(path)) expanded.delete(path);
  else expanded.add(path);
  folder = path;
  void renderTree();
}

async function openFile(path: string) {
  selected = path;
  folder = parentDir(path);
  editing = false;
  if (view !== "code") view = "code";
  await render();
}

let addingFile = false;

function newFileRow(): HTMLElement {
  const input = el("input", { className: "new-path", value: folder ? `${folder}/` : "", placeholder: "path/to/file.txt", ariaLabel: "New file path", spellcheck: false });
  const create = async () => {
    const path = cleanPath(input.value);
    if (!path) return say("Name the file (no .. or .git in the path).");
    addingFile = false;
    if (!(changes.has(path) && changes.get(path) !== null) && !(await isCommitted(path))) changes.set(path, new Uint8Array());
    else if (changes.get(path) === null) changes.delete(path);
    for (let d = parentDir(path); d; d = parentDir(d)) expanded.add(d);
    selected = path;
    folder = parentDir(path);
    editing = true;
    draftSoon();
    await render();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void create();
    else if (e.key === "Escape") {
      addingFile = false;
      void renderTree();
    }
  });
  queueMicrotask(() => {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
  return el("form", { className: "new-file", onsubmit: (e: SubmitEvent) => (e.preventDefault(), void create()) }, input, el("button", { type: "submit" }, "Create"));
}

function addMenu(): HTMLElement {
  const menu = el("details", { className: "menu" });
  const where = folder ? ` into ${folder}/` : "";
  const item = (label: string, run: () => void) =>
    button(label, () => {
      menu.open = false;
      run();
    });
  menu.append(
    el("summary", {}, "Add"),
    el(
      "div",
      { className: "menu-items" },
      item("New file", () => {
        addingFile = true;
        void renderTree();
      }),
      item(`Upload files${where}`, () => void imports.files(folder)),
      item(`Upload a folder${where}`, () => void imports.folder(folder)),
      item(`Upload a .zip${where}`, () => void imports.zip(folder)),
    ),
  );
  return menu;
}

async function renderTree() {
  const mine = ++seq;
  const rows = await treeRows("", 0);
  if (mine !== seq) return;
  side.replaceChildren(
    el("div", { className: "files-head" }, addMenu(), button("Download bundle", () => void downloadBundle(), { title: "Every branch as a git bundle: git clone it anywhere" })),
    addingFile ? newFileRow() : "",
    el("ul", { className: "tree", role: "tree", ariaLabel: "Files" }, ...rows),
  );
}

function codeBlock(text: string, html?: string) {
  const lines = (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
  const code = el("code");
  if (html !== undefined) code.innerHTML = html;
  else code.textContent = text;
  return el("div", { className: "source" }, el("pre", { className: "gutter", ariaHidden: "true" }, lines.map((_, i) => i + 1).join("\n")), el("pre", { className: "lines" }, code));
}

let fileSeq = 0;
async function renderFile() {
  const mine = ++fileSeq;
  const show = (...kids: Kid[]) => {
    if (mine === fileSeq) viewer.replaceChildren(...kids.filter((k): k is Node | string => !!k));
  };
  if (!selected) {
    const readme = [...(await committed("")).values()].find((e) => e.type === "blob" && /^readme(\.(md|markdown|txt))?$/i.test(e.name));
    if (readme && !changes.has(readme.path)) {
      selected = readme.path;
      void renderTree();
    } else return show(el("p", { className: "hint" }, "Pick a file to see it."));
  }
  const path = selected!;
  const st = await statusOf(path);
  const data = changes.has(path) ? changes.get(path) : head ? await repo.read(head, path) : undefined;
  const headRow = (...actions: Kid[]) =>
    el(
      "div",
      { className: "file-head" },
      el("span", { className: "path" }, path),
      st && el("span", { className: `badge ${st}` }, st),
      data && el("span", { className: "size" }, formatSize(data.length)),
      el("span", { className: "spacer" }),
      ...actions,
    );
  if (data === null) {
    return show(headRow(button("Restore", () => undo(path))), el("p", { className: "hint" }, "Deleted in your changes. Commit to delete it, or restore it."));
  }
  if (!data) {
    selected = undefined;
    return show(el("p", { className: "hint" }, `There is no ${path} on ${branch}.`));
  }
  const text = asText(data);
  const remove = button("Delete", async () => {
    await stage(path, null);
    if (st === "added") selected = undefined;
    await render();
  });
  const save = button("Download", () => download(baseName(path), data, imageType(path) ?? "application/octet-stream"));
  if (text !== undefined && editing) {
    const area = el("textarea", { className: "editor", value: text, spellcheck: false, ariaLabel: `Edit ${path}` });
    const done = async () => {
      await stageText(path, area.value);
      editing = false;
      await render();
    };
    area.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void done();
      } else if (e.key === "Tab" && !e.shiftKey) {
        e.preventDefault();
        area.setRangeText("\t", area.selectionStart, area.selectionEnd, "end");
      }
    });
    queueMicrotask(() => area.focus());
    return show(
      headRow(
        button("Cancel", () => {
          editing = false;
          void renderFile();
        }),
        button("Done", () => void done(), { className: "primary", title: "Keep this edit with your changes (⌘S)" }),
      ),
      area,
    );
  }
  const edit = text !== undefined && data.length <= SHOW_MAX && button("Edit", () => ((editing = true), void renderFile()));
  if (text !== undefined && data.length <= SHOW_MAX) {
    const html = data.length <= HIGHLIGHT_MAX ? await highlight(text, path).catch(() => undefined) : undefined;
    return show(headRow(edit, save, remove), text ? codeBlock(text, html) : el("p", { className: "hint" }, "This file is empty."));
  }
  const type = imageType(path);
  if (type) {
    const url = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type }));
    const img = el("img", { className: "preview", src: url, alt: path });
    img.addEventListener("load", () => URL.revokeObjectURL(url), { once: true });
    return show(headRow(save, remove), el("div", { className: "image" }, img));
  }
  return show(headRow(save, remove), el("p", { className: "hint" }, text === undefined ? "A binary file." : "Too large to show here."));
}

function startView(): HTMLElement {
  const empty = async () => (await repo.branches()).length === 0;
  const bundle = button("Import a git bundle", () => void imports.bundle());
  void empty().then((yes) => (bundle.hidden = !yes));
  return el(
    "section",
    { className: "start" },
    el("h2", {}, `${meta.name} is empty`),
    el("p", {}, head === undefined && branch !== DEFAULT_BRANCH ? `${branch} has no commits yet.` : "Start it with files. They're ready to commit once you add them."),
    el(
      "div",
      { className: "actions" },
      button("Start with a README", () => {
        changes.set("README.md", enc(`# ${meta.name}\n`));
        selected = "README.md";
        editing = true;
        draftSoon();
        void render();
      }),
      button("Import a .zip", () => void imports.zip()),
      button("Import a folder", () => void imports.folder()),
      bundle,
    ),
    el("p", { className: "hint" }, "A bundle keeps every branch and commit. Make one from a clone with ", el("code", {}, "git bundle create repo.bundle --all"), "."),
  );
}

async function showCode() {
  if (!head && !changes.size) return main.replaceChildren(startView());
  if (main.firstElementChild?.className !== "code") main.replaceChildren(el("div", { className: "code" }, side, viewer));
  await Promise.all([renderTree(), renderFile()]);
}

// --- History

const summary = (c: Commit) => c.commit.message.trim().split("\n")[0] || "(no message)";

function diffRows(lines: DiffLine[]) {
  const box = el("div", { className: "diff-lines" });
  for (const l of lines) {
    if (l.kind === "hunk") box.append(el("div", { className: "dl hunk" }, el("span", { className: "tx" }, l.text)));
    else box.append(el("div", { className: `dl ${l.kind}` }, el("span", { className: "ln" }, String(l.old ?? "")), el("span", { className: "ln" }, String(l.new ?? "")), el("span", { className: "tx" }, l.text || " ")));
  }
  return box;
}

async function fileDiff(f: FileChange): Promise<HTMLElement> {
  const read = (oid?: string) => (oid ? repo.readBlob(oid) : Promise.resolve(new Uint8Array()));
  const [a, b] = await Promise.all([read(f.before), read(f.after)]);
  const ta = asText(a);
  const tb = asText(b);
  let body: HTMLElement;
  let counts = "";
  if (!f.before && f.status !== "added") body = el("p", { className: "hint" }, "A submodule.");
  else if (!f.after && f.status !== "deleted") body = el("p", { className: "hint" }, "A submodule.");
  else if (ta === undefined || tb === undefined) body = el("p", { className: "hint" }, "A binary file.");
  else if (a.length + b.length > DIFF_MAX) body = el("p", { className: "hint" }, "Too large to show here.");
  else {
    const lines = lineDiff(ta, tb);
    counts = `+${lines.filter((l) => l.kind === "add").length} −${lines.filter((l) => l.kind === "del").length}`;
    body = lines.length ? diffRows(lines) : el("p", { className: "hint" }, "Only the file mode changed.");
  }
  const st = f.status;
  return el(
    "details",
    { className: "diff", open: true },
    el("summary", {}, el("span", { className: `mark ${st}`, title: st }, MARK[st]), el("span", { className: "path" }, f.path), counts && el("span", { className: "counts" }, counts)),
    body,
  );
}

async function commitView(oid: string): Promise<HTMLElement> {
  const c = await repo.readCommit(oid);
  const files = await repo.changesIn(oid);
  const [subject, ...rest] = c.commit.message.trim().split("\n");
  const body = rest.join("\n").trim();
  const a = c.commit.author;
  const parent = c.commit.parent[0];
  return el(
    "section",
    { className: "commit" },
    button("← History", () => ((shownCommit = undefined), void render()), { className: "back" }),
    el("h2", {}, subject || "(no message)"),
    body && el("pre", { className: "message-body" }, body),
    el(
      "p",
      { className: "meta" },
      `${a.name} <${a.email}> · ${new Date(a.timestamp * 1000).toLocaleString()} · `,
      el("code", {}, oid.slice(0, 7)),
      parent && " · parent ",
      parent && button(parent.slice(0, 7), () => ((shownCommit = parent), void render()), { className: "link" }),
    ),
    el("p", { className: "meta" }, files.length === 1 ? "1 file changed" : `${files.length} files changed`),
    ...(await Promise.all(files.map(fileDiff))),
  );
}

async function historyView(): Promise<HTMLElement> {
  if (shownCommit) return commitView(shownCommit);
  const log = await repo.log(branch);
  if (!log.length) return el("p", { className: "hint" }, `No commits on ${branch} yet.`);
  return el(
    "section",
    { className: "history" },
    el(
      "ol",
      { className: "list" },
      ...log.map((c) =>
        el(
          "li",
          {},
          el(
            "button",
            { type: "button", className: "item", onclick: () => ((shownCommit = c.oid), void render()) },
            el("span", { className: "item-text" }, el("span", { className: "title" }, summary(c)), el("span", { className: "meta" }, `${c.commit.author.name} · ${ago(c.commit.author.timestamp * 1000)}`)),
            el("code", { className: "oid" }, c.oid.slice(0, 7)),
          ),
        ),
      ),
    ),
    log.length >= 300 && el("p", { className: "hint" }, "The newest 300 commits."),
  );
}

// --- Branches

/** A button that asks once more before it runs. */
function confirmButton(label: string, ask: string, run: () => Promise<void>) {
  let armed = false;
  const b = button(label, async () => {
    if (!armed) {
      armed = true;
      b.textContent = ask;
      setTimeout(() => ((armed = false), (b.textContent = label)), 3000);
      return;
    }
    await run().catch(fail);
  });
  return b;
}

async function branchesView(): Promise<HTMLElement> {
  const def = await repo.defaultBranch();
  const names = await repo.branches();
  const input = el("input", { placeholder: "new-branch", ariaLabel: "New branch name", spellcheck: false });
  const form = el(
    "form",
    {
      className: "new-branch",
      onsubmit: async (e: SubmitEvent) => {
        e.preventDefault();
        const name = input.value.trim();
        if (!name || !head) return;
        try {
          await repo.createBranch(name, head);
          say(`Made ${name} from ${branch}.`);
          branch = name;
          moveTo(head);
          await render();
        } catch {
          say(`"${name}" can't be a branch name, or it exists.`);
        }
      },
    },
    input,
    el("button", { type: "submit", disabled: !head }, `New branch from ${branch}`),
  );
  const rows = await Promise.all(
    names.map(async (b) => {
      const [top] = await repo.log(b, 1);
      return el(
        "li",
        { className: "item" },
        el(
          "span",
          { className: "item-text" },
          el("span", { className: "title" }, b, b === def && el("span", { className: "badge" }, "default"), b === branch && el("span", { className: "badge" }, "showing")),
          el("span", { className: "meta" }, top ? `${summary(top)} · ${ago(top.commit.author.timestamp * 1000)}` : "No commits"),
        ),
        el(
          "span",
          { className: "item-actions" },
          b !== branch &&
            button("Show", async () => {
              branch = b;
              moveTo(await repo.head(b));
              view = "code";
              await render();
            }),
          b !== def &&
            button("Make default", async () => {
              await repo.setDefaultBranch(b).catch(fail);
              say(`${b} is the default branch: clones check it out.`);
              await render();
            }),
          b !== def &&
            confirmButton("Delete", "Delete?", async () => {
              await repo.deleteBranch(b);
              if (branch === b) {
                branch = def;
                moveTo(await repo.head(def));
              }
              say(`Deleted ${b}.`);
              await render();
            }),
        ),
      );
    }),
  );
  return el(
    "section",
    { className: "branches" },
    form,
    names.length ? el("ul", { className: "list" }, ...rows) : el("p", { className: "hint" }, "Branches start with the first commit."),
  );
}

// --- Repositories

async function newRepo() {
  try {
    await appos.newLiveFile();
  } catch {
    say("Open CodeStorage from appOS to make new repositories.");
  }
}

async function reposView(): Promise<HTMLElement> {
  const all = (await listRepos()).filter((r) => !r.movedTo);
  return el(
    "section",
    { className: "repos" },
    el("div", { className: "section-head" }, el("h2", {}, "Repositories"), button("New repository", () => void newRepo(), { className: "primary" })),
    el(
      "ul",
      { className: "list" },
      ...all.map((r) =>
        el(
          "li",
          { className: "item" },
          el("span", { className: "item-text" }, el("span", { className: "title" }, r.name), el("span", { className: "meta" }, `${r.server ? "on the server" : "on this device"} · changed ${ago(r.updatedAt)}`)),
          r.id === id
            ? el("span", { className: "badge" }, "open here")
            : button("Open", async () => {
                try {
                  await appos.openLiveFile(r.id);
                } catch (e) {
                  if ((e as { code?: string }).code === "no-file") {
                    await deleteRepo(r.id);
                    say("That repository was deleted in appOS.");
                    return void render();
                  }
                  say("Open it from Home or App info in appOS.");
                }
              }),
        ),
      ),
    ),
    el("p", { className: "hint" }, "Each repository is its own file in appOS; these are the ones opened here. Delete one from Home or App info."),
  );
}

// --- The commit bar

async function renderBar() {
  bar.hidden = changes.size === 0;
  if (bar.hidden) return bar.replaceChildren();
  const paths = [...changes.keys()].sort();
  const shown = paths.slice(0, 50);
  const items = await Promise.all(
    shown.map(async (p) => {
      const st = (await statusOf(p))!;
      return el(
        "li",
        {},
        el("span", { className: `mark ${st}`, title: st }, MARK[st]),
        button(p, () => void openFile(p), { className: "link path" }),
        button("Undo", () => undo(p), { className: "quiet", title: "Undo this change" }),
      );
    }),
  );
  const input = el("input", { className: "message", value: message, placeholder: "Commit message", ariaLabel: "Commit message" });
  input.addEventListener("input", () => {
    message = input.value;
    draftSoon();
  });
  const author = readAuthor();
  const nameInput = el("input", { className: "who", placeholder: "Your name", ariaLabel: "Author name", value: author?.name ?? "", autocomplete: "name" });
  const emailInput = el("input", { className: "who", placeholder: "Email", ariaLabel: "Author email", type: "email", value: author?.email ?? "", autocomplete: "email" });
  const asking = !author || editingAuthor;
  const go = () => void (asking ? commit(nameInput, emailInput) : commit());
  for (const i of [input, nameInput, emailInput]) {
    i.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        go();
      }
    });
  }
  bar.replaceChildren(
    el(
      "details",
      { className: "changes" },
      el("summary", {}, `${changes.size} ${changes.size === 1 ? "change" : "changes"}`),
      el("ul", {}, ...items),
      paths.length > shown.length && el("p", { className: "hint" }, `and ${paths.length - shown.length} more`),
    ),
    el(
      "div",
      { className: "commit-row" },
      input,
      asking
        ? el("span", { className: "author" }, nameInput, emailInput)
        : el("span", { className: "author" }, `as ${author.name}`, button("Change", () => ((editingAuthor = true), void renderBar()), { className: "link" })),
      button("Discard", discard, { title: "Drop every change" }),
      button(`Commit to ${branch}`, go, { className: "primary" }),
    ),
  );
}

// --- Rendering

let renderSeq = 0;
async function render() {
  const mine = ++renderSeq;
  renderNotice();
  if (meta.movedTo) return main.replaceChildren(movedView());
  await Promise.all([renderHeader(), renderBar()]);
  if (view === "code") return showCode();
  const node = await (view === "history" ? historyView() : view === "branches" ? branchesView() : view === "clone" ? cloneView() : reposView());
  if (mine === renderSeq) main.replaceChildren(node);
}

// --- Start

appos.onLiveFileRemoved(async (ids) => {
  for (const gone of ids) await deleteRepo(gone).catch(() => {});
});

// Another tab of this origin saved: this repository (reload it) or another (the list).
channel.addEventListener("message", async (e: MessageEvent<{ type: string; id: string }>) => {
  if (!repo) return;
  if (e.data?.id === id && e.data.type === "saved" && local) {
    local.fs.load(await loadFiles(id));
    local.reset();
    moveTo(await local.head(branch));
    await render();
  } else if (e.data?.id === id && e.data.type === "meta") {
    meta = (await getMeta(id)) ?? meta;
    nameFile();
    if (meta.movedTo) await render();
  } else if (view === "repos") await render();
});

// Back to a repository on the server: git pushes and other people may have moved it.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !server) return;
  server.reset();
  void (async () => {
    moveTo(await server.head(branch));
    await render();
  })().catch(() => {});
});

// --- On the server, or on this device

/** Under the header: a repository on this device can move to the server. */
function renderNotice() {
  document.querySelector(".notice")?.remove();
  if (!local || meta.movedTo) return;
  const notice = el(
    "div",
    { className: "notice", role: "note" },
    el("span", {}, "This repository is only on this device. On the server, git clones and pushes it, and your other devices open it."),
    button("Move to server", () => void moveToServer(), { className: "primary" }),
  );
  document.querySelector(".bar")!.after(notice);
}

/** Starts Move to server: a new file of this app in the cloud takes this repository in (adopt()), then this one empties. */
async function moveToServer() {
  try {
    await appos.liveWorkers.list();
  } catch (e) {
    if (e instanceof CloudError && e.code === "signed-out") return say("Sign in to the appOS cloud first: appOS menu → Manage accounts.", 6000);
  }
  await saveDraft({ id, changes: [...changes], message });
  await putMove(id);
  try {
    await appos.newLiveFile();
    say("Moving to the server: it opens as a new repository.", 6000);
  } catch {
    say("Open CodeStorage from appOS to move repositories.");
  }
}

/** A new, empty repository on the server takes in the one waiting to move here: its history, name and draft. */
async function adopt(from: string) {
  const old = await Repo.open(await openFs(from));
  const bundle = await old.exportBundle();
  if (bundle) await server!.importBundle(bundle);
  const was = await getMeta(from);
  if (was && was.name !== NEW_NAME) await rename(was.name);
  const draft = await loadDraft(from);
  if (draft) await saveDraft({ ...draft, id });
  // Nothing of it stays on this device; its file says where it went.
  await deleteRepo(from);
  await putMeta({ id: from, name: was?.name ?? NEW_NAME, createdAt: was?.createdAt ?? Date.now(), updatedAt: Date.now(), movedTo: id });
  say(`Moved ${was?.name ?? "the repository"} to the server.`, 4000);
}

function movedView(): HTMLElement {
  return el(
    "section",
    { className: "start" },
    el("h2", {}, `${meta.name} moved to the server`),
    el("p", {}, "Its history and branches are in a repository on the server now. Nothing of it is left in this file: delete it from Home."),
    el("div", { className: "actions" }, button("Open it", () => void appos.openLiveFile(meta.movedTo!).catch(() => say("Open it from Home.")), { className: "primary" })),
  );
}

// --- Clone

async function makeClonable() {
  try {
    const answer = await appos.requestOpenWeb();
    if (!answer.open) return say("It stays closed to git from the web.");
    openWeb = { url: answer.url!, since: Date.now() };
    await render();
  } catch (e) {
    fail(e);
  }
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    say(`Copied the ${what}.`);
  } catch {
    say(`Select the ${what} and copy it.`);
  }
}

const slug = () => meta.name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || "repository";

async function cloneView(): Promise<HTMLElement> {
  if (!server) {
    return el(
      "section",
      { className: "clone" },
      el("h2", {}, "Clone with git"),
      el("p", {}, "This repository is only on this device. Move it to the server to clone and push it with git from any computer."),
      el("div", { className: "actions" }, button("Move to server", () => void moveToServer(), { className: "primary" })),
      el("p", { className: "hint" }, "Or download it as a git bundle (Code → Download bundle) and ", el("code", {}, "git clone"), " the file."),
    );
  }
  const refs = await server.refs();
  const tokens = await server.tokens().catch(() => [] as GitToken[]);
  const url = openWeb && `${openWeb.url}/${slug()}.git`;
  const input = el("input", { placeholder: "Name it, like laptop", ariaLabel: "Token name", maxLength: 60 });
  const form = el(
    "form",
    {
      className: "new-token-form",
      onsubmit: async (e: SubmitEvent) => {
        e.preventDefault();
        try {
          freshToken = (await server!.createToken(input.value.trim() || "git")).token;
          await render();
        } catch (err) {
          fail(err);
        }
      },
    },
    input,
    el("button", { type: "submit" }, "Create token"),
  );
  return el(
    "section",
    { className: "clone" },
    el("h2", {}, "Clone with git"),
    url
      ? el("div", { className: "clone-url" }, el("code", { ariaLabel: "Clone URL" }, url), button("Copy", () => void copy(url, "clone URL")))
      : el("p", {}, "Only you and the people you share it with in appOS reach this repository. To clone and push it with git from any computer, open it to the web."),
    url
      ? el("p", { className: "hint" }, el("code", {}, `git clone ${url}`), " asks for a password: give it a token from below. Any user name works.")
      : refs.role === "owner"
        ? el("div", { className: "actions" }, button("Make clonable", () => void makeClonable(), { className: "primary" }))
        : el("p", { className: "hint" }, "Ask its owner to make it clonable."),
    el("h3", {}, "Git access tokens"),
    el("p", { className: "hint" }, `Yours, for this repository. A token can ${refs.role === "viewer" ? "fetch" : "fetch and push"} until you revoke it or lose access to the file.`),
    form,
    freshToken &&
      el(
        "div",
        { className: "new-token" },
        el("code", { ariaLabel: "New token" }, freshToken),
        button("Copy", () => void copy(freshToken!, "token")),
        el("p", { className: "hint" }, "Copy it now: it isn't shown again."),
      ),
    tokens.length
      ? el(
          "ul",
          { className: "list" },
          ...tokens.map((t) =>
            el(
              "li",
              { className: "item" },
              el("span", { className: "item-text" }, el("span", { className: "title" }, t.name), el("span", { className: "meta" }, `made ${ago(t.created)} · ${t.used ? `used ${ago(t.used)}` : "not used yet"}`)),
              confirmButton("Revoke", "Revoke?", async () => {
                await server!.revokeToken(t.id);
                if (freshToken) freshToken = undefined;
                await render();
              }),
            ),
          ),
        )
      : el("p", { className: "hint" }, "No tokens yet."),
  );
}

async function start() {
  let file: Awaited<ReturnType<typeof appos.liveFile>>;
  try {
    file = await appos.liveFile();
    id = file?.id ?? "primary";
  } catch {
    id = "dev";
  }
  const had = await getMeta(id);
  meta = had ?? { id, name: NEW_NAME, createdAt: Date.now(), updatedAt: Date.now() };
  // A file in the appOS cloud: its LiveWorker holds the repository. Anything else keeps it on this device.
  if (file?.kind === "cloud" && file.actor) {
    worker = await appos.liveWorkers.open(file.actor);
    server = new ServerRepo(worker);
    repo = server;
    openWeb = (await worker.info()).openWeb ?? null;
    const refs = await server.refs();
    if (refs.name) meta = { ...meta, name: refs.name };
    meta = { ...meta, server: true };
    await putMeta(meta);
    if (!Object.keys(refs.branches).length) {
      const from = await takeMove();
      if (from) await adopt(from);
    }
  } else {
    if (!had) await putMeta(meta);
    local = await Repo.open(await openFs(id));
    repo = local;
  }
  const names = await repo.branches();
  let remembered: string | null = null;
  try {
    remembered = localStorage.getItem(`codestorage:branch:${id}`);
  } catch {
    /* none */
  }
  branch = remembered && names.includes(remembered) ? remembered : await repo.defaultBranch();
  moveTo(await repo.head(branch));
  const draft = await loadDraft(id);
  if (draft) {
    changes = new Map(draft.changes);
    message = draft.message;
  }
  nameFile();
  await render();
}

void start().catch(fail);
