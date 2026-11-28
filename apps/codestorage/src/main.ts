// CodeStorage on appOS: each file is one git repository. On the server (a
// file in the appOS cloud), the file's LiveWorker holds it and is its git
// server (backend/); this page reads and writes it there (server.ts). A file
// from before, on this device, keeps its repository here (git.ts over
// IndexedDB) until Move to server.
//
// The pages are a code host's: Code is the repository's home (its files, each
// with the commit that last changed it, the README under them, and About on
// the side), its folders and files; Commits lists history by day and shows a
// commit's diff; Branches makes, switches and deletes branches; Insights
// shows commits over time, the people and the languages; Clone gives the git
// address and tokens; Repositories lists your repositories and the ones you opened lately (appos.files.list(),
// recent()).
// Edits, new files, uploads and deletes collect as changes until Commit
// writes them as one commit.
import "./buffer";
import { appos, CloudError, type AppFile, type LiveWorker } from "appos-client";
import { asText, formatSize, imageType, lineDiff, type DiffLine } from "./content";
import type { RepoFs } from "./fs";
import { cleanPath, DEFAULT_BRANCH, Repo, type Author, type Commit, type Entry, type FileChange } from "./git";
import { highlight } from "./highlight";
import { filesFromPick, filesFromZip, nameFrom } from "./importer";
import { commitsChart, contributorsList, languageBar } from "./insights";
import { renderMarkdown } from "./markdown";
import { ServerRepo, type GitToken } from "./server";
import { channel, deleteRepo, getMeta, loadDraft, loadFiles, openFs, putMeta, putMove, saveDraft, takeMove, type RepoMeta } from "./store";
import { ago, avatar, button, el, fullDate, icon, iconButton, plural, when, type IconName, type Kid } from "./ui";
import "./styles.css";

appos.setName("CodeStorage");

type View = "code" | "history" | "branches" | "insights" | "clone" | "repos";
/** What the person changed and hasn't committed: each path's new bytes, or null to delete it. */
type Staged = Map<string, Uint8Array | null>;
type Status = "added" | "modified" | "deleted";

const NEW_NAME = "New repository";
/** The name a file was given in New, if it was: not the shell's own default (the app's name, maybe numbered). */
const typedName = (title?: string) => {
  const name = title?.replace(/\s+/g, " ").trim().slice(0, 80);
  return name && !/^CodeStorage( \d+)?$/.test(name) ? name : undefined;
};
const AUTHOR_KEY = "codestorage:author";
const SHOW_MAX = 2 * 1024 * 1024;
const HIGHLIGHT_MAX = 512 * 1024;
const DIFF_MAX = 1024 * 1024;
const MARK: Record<Status, string> = { added: "A", modified: "M", deleted: "D" };
const README = /^readme(\.(md|markdown|mdown|txt|rst))?$/i;
const isMarkdown = (path: string) => /\.(md|markdown|mdown)$/i.test(path);

const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel)!;
const nameButton = $<HTMLButtonElement>(".name");
const main = $<HTMLElement>(".main");
const bar = $<HTMLElement>(".commit-bar");
const status = $<HTMLElement>(".status");
const where = $<HTMLElement>(".where");
const tabs = [...document.querySelectorAll<HTMLButtonElement>(".tabs [data-view]")];

const enc = (s: string) => new TextEncoder().encode(s);

let id = "dev";
let repo: Repo<RepoFs> | ServerRepo;
/** The repository on this device (a file from before Move to server), or undefined on the server. */
let local: Repo<RepoFs> | undefined;
/** The repository on the server: the file's LiveWorker. */
let server: ServerRepo | undefined;
let worker: LiveWorker | undefined;
/** The file is open to the web: git reaches it at its address plus .git (`url`; none while the file has no address). */
let openWeb: { url?: string; since: number } | null = null;
/** The file is on a host other than the appOS cloud: no address and no open web there yet. */
let otherHost = false;
/** A token just made, shown once. */
let freshToken: string | undefined;
let meta: RepoMeta;
let branch = DEFAULT_BRANCH;
let branchNames: string[] = [];
let defaultBranch = DEFAULT_BRANCH;
let head: string | undefined;
/** Viewers of a repository on the server read it; owners and editors change it. */
let canWrite = true;
let view: View = "code";
let changes: Staged = new Map();
let message = "";
/** Where Code is: "" (the root), a folder or a file. */
let path = "";
let isFile = false;
/** A new file being named, in this folder. */
let creating: string | undefined;
let editing = false;
/** The open file as plain text, and a Markdown file as its source rather than rendered. */
let raw = false;
let source = false;
let naming = false;
let editingAuthor = false;
let editingDescription = false;
/** The commit Commits shows, if one. */
let shownCommit: string | undefined;
/** Commits shows only those that changed this path, if one. */
let historyPath: string | undefined;
let historyIsFile = false;
let statusTimer: ReturnType<typeof setTimeout> | undefined;
let draftTimer: ReturnType<typeof setTimeout> | undefined;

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
const parentDir = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf("/")));
const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);

async function isCommitted(p: string) {
  return (await committed(parentDir(p))).get(baseName(p))?.type === "blob";
}

async function statusOf(p: string): Promise<Status | undefined> {
  if (!changes.has(p)) return undefined;
  if (changes.get(p) === null) return "deleted";
  return (await isCommitted(p)) ? "modified" : "added";
}

/** Shows `next` (a branch's head commit, or none before its first). */
function moveTo(next: string | undefined) {
  head = next;
  folders = new Map();
}

// --- Going places

/** Changes where the page is, then shows it from the top. */
async function go(change: () => void) {
  change();
  await render();
  main.scrollTop = 0;
}

function openPath(p: string, file: boolean) {
  void go(() => {
    view = "code";
    path = p;
    isFile = file;
    creating = undefined;
    editing = false;
    raw = false;
    source = false;
  });
}

/** A path from a link: a folder or a file, whichever the repository has there. */
async function openLinked(p: string) {
  if (!p) return openPath("", false);
  const rows = await listing(parentDir(p));
  const row = rows.find((r) => r.name === baseName(p));
  if (!row) return say(`There is no ${p} on ${branch}.`);
  openPath(p, !row.folder);
}

const openCommit = (oid: string) => void go(() => ((view = "history"), (shownCommit = oid)));

function openHistory(p?: string, file = false) {
  void go(() => {
    view = "history";
    shownCommit = undefined;
    historyPath = p || undefined;
    historyIsFile = file;
  });
}

async function switchBranch(next: string) {
  branch = next;
  try {
    localStorage.setItem(`codestorage:branch:${id}`, branch);
  } catch {
    /* remembered for this visit only */
  }
  shownCommit = undefined;
  editing = false;
  moveTo(await repo.head(branch));
  await render();
}

// --- Changes

function draftSoon() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => void saveDraft({ id, changes: [...changes], message }).catch(fail), 300);
}

async function stage(p: string, data: Uint8Array | null) {
  const committedFile = await isCommitted(p);
  if (data === null && !committedFile) changes.delete(p);
  else changes.set(p, data);
  draftSoon();
}

async function stageText(p: string, text: string) {
  const base = head && (await isCommitted(p)) ? await repo.read(head, p) : undefined;
  if (base && asText(base) === text) changes.delete(p);
  else changes.set(p, enc(text));
  draftSoon();
}

async function undo(p: string) {
  changes.delete(p);
  draftSoon();
  if (path === p) {
    editing = false;
    // An added file is gone with its change: show its folder.
    if (isFile && !(await isCommitted(p))) return openPath(parentDir(p), false);
  }
  await render();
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
  for (const [p, data] of files) changes.set(into ? `${into}/${p}` : p, data);
  if (!message) message = label;
  draftSoon();
  say(`${files.size} ${files.size === 1 ? "file" : "files"} ready to commit.`);
  await go(() => {
    view = "code";
    path = into;
    isFile = false;
    creating = undefined;
    editing = false;
  });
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

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    say(`Copied the ${what}.`);
  } catch {
    say(`Select the ${what} and copy it.`);
  }
}

// --- Header

function nameFile(): Promise<void> {
  nameButton.textContent = meta.name;
  document.title = meta.name;
  return appos.setTitle(meta.name).catch(() => {});
}

/** The clone address again: renaming or moving the file changes it. */
async function readOpenWeb() {
  const info = worker && !otherHost ? await worker.info().catch(() => null) : null;
  if (info) openWeb = info.openWeb ?? null;
  if (openWeb && !openWeb.url) {
    // Open but no address yet (no handle until Home claims one): asking again claims the caller's, with no prompt.
    const again = await appos.requestOpenWeb().catch(() => null);
    if (again?.url) openWeb = { ...openWeb, url: again.url };
  }
}

async function rename(name: string) {
  const next = name.replace(/\s+/g, " ").trim().slice(0, 80);
  if (!next || next === meta.name) return;
  // On the server the name is the repository's (its file's title everywhere).
  if (server) await server.setName(next);
  meta = { ...meta, name: next };
  await putMeta(meta);
  // The file's name is in its address: the clone URL follows it.
  await nameFile();
  if (openWeb) await readOpenWeb();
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

const TAB_ICONS: Record<View, IconName> = { code: "code", history: "history", branches: "branch", insights: "chart", clone: "terminal", repos: "repo" };
const branchCount = el("span", { className: "count" });
$(".repo-mark").append(icon("repo", 18));
for (const b of tabs) {
  const v = b.dataset.view as View;
  b.prepend(icon(TAB_ICONS[v]));
  if (v === "branches") b.append(branchCount);
}
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-view]")) {
  b.addEventListener("click", () => {
    const v = b.dataset.view as View;
    void go(() => {
      view = v;
      shownCommit = undefined;
      if (v === "history") historyPath = undefined;
      // Code goes to the repository's top, as its name does.
      if (v === "code") {
        path = "";
        isFile = false;
        creating = undefined;
        editing = false;
      }
    });
  });
}

// Menus close on a click elsewhere or Escape.
document.addEventListener("click", (e) => {
  for (const d of document.querySelectorAll<HTMLDetailsElement>("details.menu[open]")) if (!d.contains(e.target as Node)) d.open = false;
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") for (const d of document.querySelectorAll<HTMLDetailsElement>("details.menu[open]")) d.open = false;
});

async function renderHeader() {
  nameButton.textContent = meta.name;
  const names = await repo.branches();
  defaultBranch = await repo.defaultBranch();
  if (!names.includes(branch)) names.push(branch);
  branchNames = names.sort();
  branchCount.textContent = String(branchNames.length);
  where.hidden = false;
  where.replaceChildren(icon(server ? "cloud" : "device", 14), server ? "On the server" : "On this device");
  for (const b of tabs) b.ariaPressed = String(b.dataset.view === view);
}

// --- Shared pieces

const page = (...kids: Kid[]) => el("div", { className: "page" }, ...kids);
const toolbar = (...kids: Kid[]) => el("div", { className: "toolbar" }, ...kids);
const grow = () => el("span", { className: "grow" });
const summary = (c: Commit) => c.commit.message.trim().split("\n")[0] || "(no message)";

function menu(className: string, label: Kid[], items: Kid[], { primary = false, align = "left", title = "" } = {}): HTMLDetailsElement {
  const d = el("details", { className: `menu ${className}` });
  d.append(el("summary", { className: primary ? "btn primary" : "btn", title }, ...label, icon("caret", 14)), el("div", { className: `menu-items ${align}` }, ...items));
  return d;
}

function branchPicker(): HTMLElement {
  const filter = el("input", { className: "filter", placeholder: "Find a branch", ariaLabel: "Find a branch", spellcheck: false });
  const list = el("div", { className: "menu-list" });
  const picker = menu("branch-menu", [icon("branch"), el("span", { className: "bname" }, branch)], [el("div", { className: "menu-title" }, "Switch branches"), filter, list], { title: "Switch branches" });
  const fill = () => {
    const q = filter.value.trim().toLowerCase();
    const shown = branchNames.filter((b) => b.toLowerCase().includes(q));
    list.replaceChildren(
      ...shown.map((b) =>
        button(
          [b === branch ? icon("check") : el("span", { className: "icon-gap" }), el("span", { className: "bname" }, b), b === defaultBranch && el("span", { className: "badge" }, "default")],
          () => {
            picker.open = false;
            void switchBranch(b);
          },
          { className: b === branch ? "current" : "" },
        ),
      ),
      shown.length ? "" : el("p", { className: "muted small none" }, "No branch matches."),
      el(
        "div",
        { className: "menu-foot" },
        button("View all branches", () => {
          picker.open = false;
          void go(() => (view = "branches"));
        }),
      ),
    );
  };
  filter.addEventListener("input", fill);
  filter.addEventListener("keydown", (e) => {
    if (e.key === "Enter") list.querySelector<HTMLButtonElement>("button")?.click();
  });
  picker.addEventListener("toggle", () => {
    if (!picker.open) return;
    filter.value = "";
    fill();
    filter.focus();
  });
  fill();
  return picker;
}

/** The repository's name, then each folder of `p` as a link; `tail` (an input) after them. */
function crumbs(p: string, file: boolean, tail?: Node): HTMLElement {
  const segs = p ? p.split("/") : [];
  const nav = el("nav", { className: "crumbs", ariaLabel: "Path" }, button(meta.name, () => openPath("", false), { className: "link crumb-repo" }));
  segs.forEach((s, i) => {
    nav.append(el("span", { className: "slash" }, "/"));
    const at = segs.slice(0, i + 1).join("/");
    const last = i === segs.length - 1 && !tail;
    nav.append(last ? el("strong", { className: file ? "file-name" : "" }, s) : button(s, () => openPath(at, false), { className: "link" }));
  });
  if (tail) nav.append(el("span", { className: "slash" }, "/"), tail);
  return nav;
}

/** The newest commit on the branch, or the newest that changed `target`: who, what and when, and a way to the history. */
function latestLine(target: string, file = false): HTMLElement {
  const line = el("div", { className: "latest" });
  const at = head;
  if (!at) {
    line.append(el("span", { className: "muted" }, "No commits yet"));
    return line;
  }
  const count = el("span", {}, target ? "History" : "Commits");
  const history = button([icon("history"), count], () => openHistory(target, file), { className: "history-link", title: target ? `Commits that changed ${target}` : "Every commit on this branch" });
  if (!target) {
    void repo
      .activity(at)
      .then((a) => count.replaceChildren(el("strong", {}, `${a.commits.toLocaleString("en")}${a.more ? "+" : ""}`), a.commits === 1 ? " Commit" : " Commits"))
      .catch(() => {});
  }
  line.append(el("span", { className: "grow" }), history);
  void repo
    .log(branch, 1, target || undefined)
    .then(([c]) => {
      if (!c) return;
      const a = c.commit.author;
      line.replaceChildren(
        avatar(a.name, a.email),
        el("span", { className: "who" }, a.name),
        button(summary(c), () => openCommit(c.oid), { className: "link subject", title: c.commit.message.trim() }),
        el("span", { className: "grow" }),
        el("span", { className: "latest-meta" }, button(c.oid.slice(0, 7), () => openCommit(c.oid), { className: "link sha", title: "Open this commit" }), el("span", { className: "dot-sep" }, "·"), when(a.timestamp * 1000)),
        history,
      );
    })
    .catch(() => {});
  return line;
}

// --- Code: a folder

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
  for (const [p, data] of changes) {
    if (!p.startsWith(prefix)) continue;
    const rest = p.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash >= 0) {
      const name = rest.slice(0, slash);
      if (!rows.has(name)) rows.set(name, { name, path: prefix + name, folder: true, status: "added" });
    } else {
      rows.set(rest, { name: rest, path: p, folder: false, status: data === null ? "deleted" : rows.has(rest) ? "modified" : "added" });
    }
  }
  return [...rows.values()].sort((a, b) => (a.folder === b.folder ? a.name.localeCompare(b.name) : a.folder ? -1 : 1));
}

function addMenu(dir: string): Kid {
  if (!canWrite) return "";
  const into = dir ? ` into ${dir}/` : "";
  const item = (ic: IconName, label: string, run: () => void) =>
    button([icon(ic), label], (e) => {
      (e.currentTarget as HTMLElement).closest("details")!.open = false;
      run();
    });
  return menu(
    "add-menu",
    [icon("plus"), el("span", { className: "label" }, "Add file")],
    [
      item("file", "Create new file", () => void go(() => (creating = dir))),
      item("upload", `Upload files${into}`, () => void imports.files(dir)),
      item("folder", `Upload a folder${into}`, () => void imports.folder(dir)),
      item("download", `Upload a .zip${into}`, () => void imports.zip(dir)),
    ],
    { align: "right" },
  );
}

const slugOf = (name: string) => name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || "repository";
/** The file's address plus .git (the platform's; its name and folders percent-encoded). */
const cloneUrl = () => openWeb?.url;

/** `git clone <url>`, naming the folder when git would keep a name's %20s in it. */
function cloneCommand(url: string) {
  const last = url.slice(url.lastIndexOf("/") + 1).replace(/\.git$/, "");
  if (!last.includes("%")) return `git clone ${url}`;
  let name = last;
  try {
    name = decodeURIComponent(last);
  } catch {
    /* as it is */
  }
  return `git clone ${url} ${slugOf(name)}`;
}

/** Why there is no clone URL, when the repository is on the server. */
function noCloneUrl(): string {
  if (otherHost) return "Git reaches repositories in the appOS cloud by their address. This one is on another host, which has no addresses yet.";
  if (openWeb) return "It gets its address when its owner next opens appOS Home.";
  return "Not open to git from the web yet.";
}

function cloneMenu(): HTMLElement {
  const url = cloneUrl();
  const close = (e: MouseEvent) => ((e.currentTarget as HTMLElement).closest("details")!.open = false);
  return menu(
    "clone-menu",
    [icon("code"), el("span", { className: "label" }, "Clone")],
    [
      el("div", { className: "menu-title" }, icon("terminal"), "Clone with git"),
      url
        ? el(
            "div",
            { className: "copy-field" },
            el("input", { readOnly: true, value: url, ariaLabel: "Clone address", spellcheck: false, onfocus: (e: FocusEvent) => (e.target as HTMLInputElement).select() }),
            iconButton("copy", "Copy the clone address", () => void copy(url, "clone address")),
          )
        : el("p", { className: "muted small" }, server ? noCloneUrl() : "This repository is only on this device."),
      url && el("p", { className: "muted small" }, "Git asks for a password: use a git access token."),
      !otherHost && button(server ? "Clone settings and tokens" : "Move it to the server to clone it", (e) => (close(e), void go(() => (view = "clone"))), { className: "link menu-link" }),
      el("hr"),
      button([icon("download"), "Download bundle"], (e) => (close(e), void downloadBundle()), { title: "Every branch as a git bundle: git clone it anywhere" }),
    ],
    { primary: true, align: "right" },
  );
}

async function folderView(dir: string): Promise<HTMLElement> {
  const rows = await listing(dir);
  const root = !dir;
  if (!rows.length && dir) return page(toolbar(branchPicker(), crumbs(dir, false)), notHere(dir));
  const list = el("ul", { className: "rows", ariaLabel: dir ? `Files in ${dir}` : "Files" });
  if (dir) {
    const up = el("li", { className: "row up" }, el("span", { className: "row-name" }, icon("folder"), button("..", () => openPath(parentDir(dir), false), { className: "link", ariaLabel: "Up to the parent folder" })));
    up.addEventListener("click", (e) => !(e.target as Element).closest("button") && openPath(parentDir(dir), false));
    list.append(up);
  }
  const cells = new Map<string, { msg: HTMLElement; time: HTMLElement }>();
  for (const r of rows) {
    const msg = el("span", { className: "msg" });
    const time = el("span", { className: "time" });
    if (r.status) msg.append(el("span", { className: `mark ${r.status}` }, r.status === "added" ? "Added" : r.status === "modified" ? "Modified" : "Deleted"), el("span", { className: "muted" }, ", not committed"));
    else cells.set(r.name, { msg, time });
    const li = el(
      "li",
      { className: ["row", r.folder ? "folder" : "file", r.status].filter(Boolean).join(" ") },
      el("span", { className: "row-name" }, icon(r.folder ? "folder" : "file"), button(r.name, () => openPath(r.path, !r.folder), { className: "link", title: r.path })),
      msg,
      time,
    );
    li.addEventListener("click", (e) => !(e.target as Element).closest("button") && openPath(r.path, !r.folder));
    list.append(li);
  }
  if (head && cells.size) {
    void repo
      .lastCommits(head, dir)
      .then((last) => {
        for (const [name, c] of cells) {
          const info = last[name];
          if (!info) continue;
          c.msg.replaceChildren(button(info.subject || "(no message)", () => openCommit(info.oid), { className: "link quiet-link", title: info.subject }));
          c.time.replaceChildren(when(info.time));
        }
      })
      .catch(() => {});
  }
  const readme = rows.find((r) => !r.folder && r.status !== "deleted" && README.test(r.name));
  const content = el(
    "div",
    { className: "repo-main" },
    toolbar(
      branchPicker(),
      root
        ? button([icon("branch"), el("strong", {}, String(branchNames.length)), branchNames.length === 1 ? " Branch" : " Branches"], () => void go(() => (view = "branches")), { className: "quiet stat-link" })
        : crumbs(dir, false),
      grow(),
      addMenu(dir),
      root && cloneMenu(),
    ),
    el("div", { className: "box files-box" }, el("div", { className: "box-head" }, latestLine(dir)), list),
    readme ? await readmeBox(readme.path) : root && canWrite && addReadme(),
  );
  if (!root) return page(content);
  return page(el("div", { className: "repo-grid" }, content, aboutView(readme?.path)));
}

function notHere(p: string): HTMLElement {
  return el("div", { className: "box empty-box" }, el("p", {}, `There is no ${p} on ${branch}.`), button("Go to the top of the repository", () => openPath("", false), { className: "link" }));
}

/** A file's bytes: the change waiting for a commit, else the commit's. */
async function bytesOf(p: string): Promise<Uint8Array | null | undefined> {
  if (changes.has(p)) return changes.get(p);
  return head ? repo.read(head, p) : undefined;
}

function markdownHooks(dir: string) {
  return {
    dir,
    open: (p: string) => void openLinked(p),
    async image(p: string) {
      const type = imageType(p);
      const data = type ? await bytesOf(p).catch(() => undefined) : undefined;
      return data && type ? URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type })) : undefined;
    },
  };
}

function markdownBody(text: string, p: string): HTMLElement {
  const body = el("div", { className: "markdown" });
  body.append(renderMarkdown(text, markdownHooks(parentDir(p))));
  return body;
}

async function readmeBox(p: string): Promise<Kid> {
  const data = await bytesOf(p);
  const text = data ? asText(data) : undefined;
  if (text === undefined) return "";
  return el(
    "section",
    { className: "box readme", ariaLabel: "README" },
    el(
      "div",
      { className: "box-head tabbed" },
      el("span", { className: "tab-label" }, icon("book"), "README"),
      grow(),
      canWrite &&
        iconButton("pencil", `Edit ${baseName(p)}`, () =>
          void go(() => {
            path = p;
            isFile = true;
            editing = true;
          }),
        ),
    ),
    isMarkdown(p) ? markdownBody(text, p) : el("pre", { className: "plain-readme" }, text),
  );
}

function addReadme(): HTMLElement {
  return el(
    "section",
    { className: "box readme empty-readme" },
    el("p", {}, "Add a README to say what this repository is for and how to use it."),
    button("Add a README", () => {
      changes.set("README.md", enc(`# ${meta.name}\n`));
      draftSoon();
      void go(() => {
        path = "README.md";
        isFile = true;
        editing = true;
      });
    }),
  );
}

// --- Code: About, beside the root

function aboutView(readmePath?: string): HTMLElement {
  const at = head;
  const desc = el("p", { className: "desc" });
  const showDesc = () => {
    if (editingDescription) return editDescription();
    void repo.description().then((d) => desc.replaceChildren(d || el("span", { className: "muted" }, canWrite ? "No description yet." : "No description.")));
  };
  const editDescription = () => {
    const input = el("textarea", { className: "desc-input", ariaLabel: "Description", maxLength: 350, rows: 3, placeholder: "What this repository is" });
    void repo.description().then((d) => {
      input.value = d;
      input.focus();
    });
    const save = async () => {
      try {
        await repo.setDescription(input.value);
        editingDescription = false;
        await render();
      } catch (e) {
        fail(e);
      }
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        void save();
      } else if (e.key === "Escape") void go(() => (editingDescription = false));
    });
    desc.replaceChildren(
      el("span", { className: "desc-form" }, input, el("span", { className: "actions" }, button("Cancel", () => void go(() => (editingDescription = false))), button("Save", () => void save(), { className: "primary" }))),
    );
  };
  const commits = el("span", {}, "Commits");
  const people = el("span", {}, "Contributors");
  const facts = el(
    "ul",
    { className: "facts" },
    readmePath && el("li", {}, button([icon("book"), "Readme"], () => document.querySelector(".readme")?.scrollIntoView({ block: "start" }), { className: "quiet" })),
    el("li", {}, button([icon("history"), commits], () => openHistory(), { className: "quiet" })),
    el("li", {}, button([icon("branch"), plural(branchNames.length, "branch", "branches")], () => void go(() => (view = "branches")), { className: "quiet" })),
    el("li", {}, button([icon("users"), people], () => void go(() => (view = "insights")), { className: "quiet" })),
    el("li", {}, el("span", { className: "fact" }, icon(server ? "cloud" : "device"), server ? "On the server: git clones and pushes it" : "On this device only")),
  );
  const langs = el("div", {}, el("p", { className: "muted small" }, "Counting…"));
  const contributors = el("div", {}, el("p", { className: "muted small" }, "Counting…"));
  const peopleHead = el("h2", {}, "Contributors");
  if (at) {
    void repo
      .activity(at)
      .then((a) => {
        commits.textContent = `${a.commits.toLocaleString("en")}${a.more ? "+" : ""} ${a.commits === 1 ? "commit" : "commits"}`;
        people.textContent = plural(a.contributors.length, "contributor");
        peopleHead.append(" ", el("span", { className: "count" }, String(a.contributors.length)));
        contributors.replaceChildren(
          contributorsList(a.contributors, a.commits, { limit: 8 }),
          a.contributors.length > 8 ? button(`and ${a.contributors.length - 8} more`, () => void go(() => (view = "insights")), { className: "link small" }) : "",
        );
      })
      .catch(() => contributors.replaceChildren(el("p", { className: "muted small" }, "Couldn't count them.")));
    void repo
      .languages(at)
      .then((l) => langs.replaceChildren(languageBar(l)))
      .catch(() => langs.replaceChildren(el("p", { className: "muted small" }, "Couldn't count them.")));
  } else {
    langs.replaceChildren(el("p", { className: "muted small" }, "Counted from the first commit."));
    contributors.replaceChildren(el("p", { className: "muted small" }, "Counted from the first commit."));
  }
  showDesc();
  return el(
    "aside",
    { className: "about", ariaLabel: "About" },
    el(
      "section",
      {},
      el("div", { className: "side-head" }, el("h2", {}, "About"), canWrite && iconButton("pencil", "Edit the description", () => ((editingDescription = true), editDescription()), { className: "quiet" })),
      desc,
      facts,
    ),
    el("section", {}, el("h2", {}, "Languages"), langs),
    el("section", {}, peopleHead, contributors),
  );
}

// --- Code: a file

function codeBlock(text: string, html?: string) {
  const lines = (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
  const code = el("code");
  if (html !== undefined) code.innerHTML = html;
  else code.textContent = text;
  return el("div", { className: "source" }, el("pre", { className: "gutter", ariaHidden: "true" }, lines.map((_, i) => i + 1).join("\n")), el("pre", { className: "lines" }, code));
}

function editor(p: string, text: string, onDone: (text: string) => Promise<void>, label = `Edit ${p}`) {
  const area = el("textarea", { className: "editor", value: text, spellcheck: false, ariaLabel: label });
  area.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void onDone(area.value);
    } else if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      area.setRangeText("\t", area.selectionStart, area.selectionEnd, "end");
    }
  });
  return area;
}

async function fileView(p: string): Promise<HTMLElement> {
  const st = await statusOf(p);
  const data = await bytesOf(p);
  const top = toolbar(branchPicker(), crumbs(p, true), iconButton("copy", "Copy the path", () => void copy(p, "path"), { className: "quiet" }));
  if (data === undefined) return page(top, notHere(p));
  return page(top, st !== "added" && el("div", { className: "box" }, el("div", { className: "box-head" }, latestLine(p, true))), await fileBox(p, data, st));
}

async function fileBox(p: string, data: Uint8Array | null, st: Status | undefined): Promise<HTMLElement> {
  const box = el("section", { className: "box viewer", ariaLabel: p });
  const head = (...kids: Kid[]) => el("div", { className: "box-head file-head" }, ...kids);
  if (data === null) {
    box.append(head(el("span", { className: "badge deleted" }, "deleted"), grow(), button("Restore", () => void undo(p))), el("p", { className: "hint" }, "Deleted in your changes. Commit to delete it, or restore it."));
    return box;
  }
  const text = asText(data);
  if (text !== undefined && editing) {
    const done = async (value: string) => {
      await stageText(p, value);
      editing = false;
      await render();
    };
    const area = editor(p, text, done);
    queueMicrotask(() => area.focus());
    box.append(
      head(
        el("span", { className: "editing" }, icon("pencil"), "Editing ", el("strong", {}, baseName(p))),
        grow(),
        button("Cancel", () => ((editing = false), void render())),
        button("Done", () => void done(area.value), { className: "primary", title: "Keep this edit with your changes (⌘S)" }),
      ),
      area,
    );
    return box;
  }
  const shown = text !== undefined && data.length <= SHOW_MAX;
  const md = shown && isMarkdown(p) && !!text;
  const lines = text ? (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n") : [];
  const loc = lines.filter((l) => l.trim()).length;
  const info = el(
    "span",
    { className: "file-info" },
    shown ? `${plural(lines.length, "line")} (${loc.toLocaleString("en")} loc)` : "",
    shown ? el("span", { className: "dot-sep" }, "·") : "",
    formatSize(data.length),
  );
  const toggle = (label: string, pressed: boolean, run: () => void) => button(label, run, { ariaPressed: String(pressed) });
  const remove = async () => {
    await stage(p, null);
    if (st === "added") return openPath(parentDir(p), false);
    await render();
  };
  box.append(
    head(
      md &&
        el(
          "span",
          { className: "segmented", role: "group", ariaLabel: "Show as" },
          toggle("Preview", !source, () => ((source = false), void render())),
          toggle("Code", source, () => ((source = true), void render())),
        ),
      info,
      st && el("span", { className: `badge ${st}` }, st),
      grow(),
      el(
        "span",
        { className: "file-actions" },
        shown && (!md || source) && button("Raw", () => ((raw = !raw), void render()), { ariaPressed: String(raw), title: "Show it as plain text" }),
        shown && iconButton("copy", "Copy the file", () => void copy(text!, "file")),
        iconButton("download", "Download", () => download(baseName(p), data, imageType(p) ?? "application/octet-stream")),
        canWrite && shown && iconButton("pencil", "Edit this file", () => ((editing = true), void render())),
        canWrite && iconButton("trash", "Delete this file", () => void remove(), { className: "danger" }),
      ),
    ),
  );
  if (shown && !text) box.append(el("p", { className: "hint" }, "This file is empty."));
  else if (md && !source) box.append(markdownBody(text!, p));
  else if (shown && raw) box.append(el("pre", { className: "raw" }, text));
  else if (shown) {
    const html = data.length <= HIGHLIGHT_MAX ? await highlight(text!, p).catch(() => undefined) : undefined;
    box.append(codeBlock(text!, html));
  } else if (imageType(p)) {
    const url = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type: imageType(p) }));
    const img = el("img", { className: "preview", src: url, alt: p });
    img.addEventListener("load", () => URL.revokeObjectURL(url), { once: true });
    box.append(el("div", { className: "image" }, img));
  } else box.append(el("p", { className: "hint" }, text === undefined ? "A binary file." : "Too large to show here."));
  return box;
}

function newFileView(dir: string): HTMLElement {
  const name = el("input", { className: "new-name", placeholder: "Name your file…", ariaLabel: "New file name", spellcheck: false });
  const create = async (text: string) => {
    const p = cleanPath(dir ? `${dir}/${name.value}` : name.value);
    if (!p) {
      name.focus();
      return say("Name the file (no .. or .git in the path).");
    }
    if ((changes.has(p) && changes.get(p) !== null) || (await isCommitted(p))) return say(`${p} is there already.`);
    changes.set(p, enc(text));
    draftSoon();
    await go(() => {
      creating = undefined;
      path = p;
      isFile = true;
    });
  };
  const area = editor("", "", create, "New file contents");
  area.placeholder = "What goes in it";
  name.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      area.focus();
    }
  });
  queueMicrotask(() => name.focus());
  return page(
    toolbar(crumbs(dir, false, name)),
    el(
      "section",
      { className: "box viewer" },
      el(
        "div",
        { className: "box-head file-head" },
        el("span", { className: "editing" }, icon("file"), "New file", dir ? ` in ${dir}/` : ""),
        grow(),
        button("Cancel", () => void go(() => (creating = undefined))),
        button("Done", () => void create(area.value), { className: "primary", title: "Keep it with your changes (⌘S)" }),
      ),
      area,
    ),
  );
}

function startView(): HTMLElement {
  const empty = async () => (await repo.branches()).length === 0;
  const bundle = button("Import a git bundle", () => void imports.bundle());
  void empty().then((yes) => (bundle.hidden = !yes));
  const url = cloneUrl();
  return el(
    "section",
    { className: "start" },
    el("h2", {}, `${meta.name} is empty`),
    el("p", {}, head === undefined && branch !== DEFAULT_BRANCH ? `${branch} has no commits yet.` : "Start it with files. They're ready to commit once you add them."),
    canWrite &&
      el(
        "div",
        { className: "actions" },
        button(
          "Start with a README",
          () => {
            changes.set("README.md", enc(`# ${meta.name}\n`));
            draftSoon();
            void go(() => {
              path = "README.md";
              isFile = true;
              editing = true;
            });
          },
          { className: "primary" },
        ),
        button("Import a .zip", () => void imports.zip()),
        button("Import a folder", () => void imports.folder()),
        bundle,
      ),
    el("p", { className: "hint" }, "A bundle keeps every branch and commit. Make one from a clone with ", el("code", {}, "git bundle create repo.bundle --all"), "."),
    url &&
      el(
        "div",
        { className: "box quick" },
        el("div", { className: "box-head" }, el("strong", {}, "Or push a repository you have")),
        el("pre", { className: "commands" }, `git remote add origin ${url}\ngit push -u origin ${branch}`),
        el("p", { className: "hint" }, "Git asks for a password: use a git access token from Clone."),
      ),
  );
}

async function codeView(): Promise<HTMLElement> {
  if (!head && !changes.size && creating === undefined) return startView();
  if (creating !== undefined) return newFileView(creating);
  return isFile ? fileView(path) : folderView(path);
}

// --- Commits

function diffRows(lines: DiffLine[]) {
  const box = el("div", { className: "diff-lines" });
  for (const l of lines) {
    if (l.kind === "hunk") box.append(el("div", { className: "dl hunk" }, el("span", { className: "tx" }, l.text)));
    else box.append(el("div", { className: `dl ${l.kind}` }, el("span", { className: "ln" }, String(l.old ?? "")), el("span", { className: "ln" }, String(l.new ?? "")), el("span", { className: "tx" }, l.text || " ")));
  }
  return box;
}

/** Five squares, green for added lines and red for deleted, as a quick read of how big a change is. */
function diffBlocks(add: number, del: number) {
  const total = add + del;
  const green = total ? Math.round((add / total) * 5) : 0;
  const red = total ? Math.min(5 - green, Math.max(del ? 1 : 0, Math.round((del / total) * 5))) : 0;
  return el("span", { className: "blocks", ariaHidden: "true" }, ...Array.from({ length: 5 }, (_, i) => el("span", { className: i < green ? "add" : i < green + red ? "del" : "" })));
}

async function fileDiff(f: FileChange, commit: string): Promise<{ node: HTMLElement; add: number; del: number }> {
  // A file past what the server makes whole (a push may bring one) is too large to show, not a page that fails.
  let tooBig = false;
  const read = (oid?: string) =>
    oid
      ? repo.readBlob(oid, commit).catch((e: unknown) => {
          if (!(e instanceof CloudError && e.code === "too-big")) throw e;
          tooBig = true;
          return new Uint8Array();
        })
      : Promise.resolve(new Uint8Array());
  const [a, b] = await Promise.all([read(f.before), read(f.after)]);
  const ta = asText(a);
  const tb = asText(b);
  let body: HTMLElement;
  let add = 0;
  let del = 0;
  if (tooBig) body = el("p", { className: "hint" }, "Too large to show here.");
  else if ((!f.before && f.status !== "added") || (!f.after && f.status !== "deleted")) body = el("p", { className: "hint" }, "A submodule.");
  else if (ta === undefined || tb === undefined) body = el("p", { className: "hint" }, "A binary file.");
  else if (a.length + b.length > DIFF_MAX) body = el("p", { className: "hint" }, "Too large to show here.");
  else {
    const lines = lineDiff(ta, tb);
    add = lines.filter((l) => l.kind === "add").length;
    del = lines.filter((l) => l.kind === "del").length;
    body = lines.length ? diffRows(lines) : el("p", { className: "hint" }, "Only the file mode changed.");
  }
  const st = f.status;
  const node = el(
    "details",
    { className: "diff", open: true },
    el(
      "summary",
      {},
      icon("chevron", 14),
      el("span", { className: "counts" }, el("span", { className: "plus" }, `+${add}`), el("span", { className: "minus" }, `−${del}`)),
      diffBlocks(add, del),
      el("span", { className: "path" }, f.path),
      el("span", { className: `mark ${st}`, title: st }, MARK[st]),
    ),
    body,
  );
  return { node, add, del };
}

async function commitView(oid: string): Promise<HTMLElement> {
  const c = await repo.readCommit(oid);
  const files = await repo.changesIn(oid);
  const diffs = await Promise.all(files.map((f) => fileDiff(f, oid)));
  const [subject, ...rest] = c.commit.message.trim().split("\n");
  const body = rest.join("\n").trim();
  const a = c.commit.author;
  const parents = c.commit.parent;
  const adds = diffs.reduce((n, d) => n + d.add, 0);
  const dels = diffs.reduce((n, d) => n + d.del, 0);
  return el(
    "section",
    { className: "page commit" },
    toolbar(button([icon("chevron", 14), "Commits"], () => void go(() => (shownCommit = undefined)), { className: "back quiet" })),
    el(
      "div",
      { className: "box commit-box" },
      el("div", { className: "commit-title" }, el("h2", {}, subject || "(no message)"), body && el("pre", { className: "message-body" }, body)),
      el(
        "div",
        { className: "box-foot" },
        avatar(a.name, a.email),
        el("span", { className: "who", title: a.email }, a.name),
        el("span", { className: "muted" }, " committed ", when(a.timestamp * 1000)),
        grow(),
        el(
          "span",
          { className: "muted parents" },
          parents.length ? `${plural(parents.length, "parent")} ` : "No parent",
          ...parents.flatMap((p) => [button(p.slice(0, 7), () => openCommit(p), { className: "link sha" }), " "]),
        ),
        el("span", { className: "muted" }, "commit ", el("code", { className: "full-oid" }, oid), iconButton("copy", "Copy the full commit id", () => void copy(oid, "commit id"), { className: "quiet" })),
      ),
    ),
    el(
      "p",
      { className: "diff-summary" },
      "Showing ",
      el("strong", {}, plural(files.length, "changed file")),
      " with ",
      el("strong", {}, plural(adds, "addition")),
      " and ",
      el("strong", {}, plural(dels, "deletion")),
      ".",
    ),
    ...diffs.map((d) => d.node),
  );
}

const dayOf = (ms: number) => new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

async function historyView(): Promise<HTMLElement> {
  if (shownCommit) return commitView(shownCommit);
  const log = await repo.log(branch, 300, historyPath);
  const top = toolbar(
    branchPicker(),
    historyPath
      ? el("div", { className: "history-for" }, el("span", { className: "muted" }, "History for"), crumbs(historyPath, historyIsFile), iconButton("close", "Show every commit", () => openHistory(), { className: "quiet" }))
      : el("h2", { className: "page-title" }, "Commits"),
  );
  if (!log.length) return page(top, el("div", { className: "box empty-box" }, el("p", {}, historyPath ? `No commits on ${branch} changed ${historyPath}.` : `No commits on ${branch} yet.`)));
  const days: { day: string; commits: Commit[] }[] = [];
  for (const c of log) {
    const day = dayOf(c.commit.author.timestamp * 1000);
    if (days.at(-1)?.day !== day) days.push({ day, commits: [] });
    days.at(-1)!.commits.push(c);
  }
  return el(
    "section",
    { className: "page history" },
    top,
    ...days.map(({ day, commits }) =>
      el(
        "div",
        { className: "day" },
        el("h3", { className: "day-head" }, icon("commit"), `Commits on ${day}`),
        el(
          "ol",
          { className: "box list" },
          ...commits.map((c) => {
            const a = c.commit.author;
            const body = c.commit.message.trim().split("\n").slice(1).join("\n").trim();
            const li = el(
              "li",
              { className: "item" },
              el(
                "span",
                { className: "item-text" },
                el("span", { className: "title-row" }, button(summary(c), () => openCommit(c.oid), { className: "title link", title: body || summary(c) }), body && el("span", { className: "more", title: body }, "…")),
                el("span", { className: "meta" }, avatar(a.name, a.email, 16), el("strong", {}, a.name), " committed ", when(a.timestamp * 1000)),
              ),
              el(
                "span",
                { className: "item-actions" },
                button(c.oid.slice(0, 7), () => openCommit(c.oid), { className: "sha-btn", title: "Open this commit" }),
                iconButton("copy", "Copy the full commit id", () => void copy(c.oid, "commit id"), { className: "quiet" }),
              ),
            );
            li.addEventListener("click", (e) => !(e.target as Element).closest("button") && openCommit(c.oid));
            return li;
          }),
        ),
      ),
    ),
    log.length >= 300 && el("p", { className: "hint" }, "The newest 300 commits."),
  );
}

// --- Branches

/** A button that asks once more before it runs. */
function confirmButton(label: string, ask: string, run: () => Promise<void>, className = "") {
  let armed = false;
  const b = button(
    label,
    async () => {
      if (!armed) {
        armed = true;
        b.textContent = ask;
        setTimeout(() => ((armed = false), (b.textContent = label)), 3000);
        return;
      }
      await run().catch(fail);
    },
    { className },
  );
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
    el("button", { type: "submit", disabled: !head, className: "primary" }, icon("branch"), `New branch from ${branch}`),
  );
  const row = async (b: string) => {
    const [top] = await repo.log(b, 1);
    const a = top?.commit.author;
    return el(
      "li",
      { className: "item" },
      el(
        "span",
        { className: "item-text" },
        el(
          "span",
          { className: "title-row" },
          button(
            b,
            async () => {
              branch = b;
              moveTo(await repo.head(b));
              await go(() => ((view = "code"), (path = ""), (isFile = false)));
            },
            { className: "branch-pill", title: `Show ${b}` },
          ),
          b === branch && el("span", { className: "badge" }, "showing"),
        ),
        top && a
          ? el("span", { className: "meta" }, avatar(a.name, a.email, 16), "Updated ", when(a.timestamp * 1000), ` by ${a.name}`, el("span", { className: "dot-sep" }, "·"), summary(top))
          : el("span", { className: "meta" }, "No commits"),
      ),
      el(
        "span",
        { className: "item-actions" },
        canWrite &&
          b !== def &&
          button("Make default", async () => {
            await repo.setDefaultBranch(b).catch(fail);
            say(`${b} is the default branch: clones check it out.`);
            await render();
          }),
        canWrite &&
          b !== def &&
          confirmButton(
            "Delete",
            "Delete?",
            async () => {
              await repo.deleteBranch(b);
              if (branch === b) {
                branch = def;
                moveTo(await repo.head(def));
              }
              say(`Deleted ${b}.`);
              await render();
            },
            "danger",
          ),
      ),
    );
  };
  const others = names.filter((b) => b !== def);
  const group = async (title: string, list: string[]) =>
    list.length ? el("div", { className: "box" }, el("div", { className: "box-head" }, el("strong", {}, title)), el("ul", { className: "list" }, ...(await Promise.all(list.map(row))))) : "";
  return el(
    "section",
    { className: "page branches" },
    toolbar(el("h2", { className: "page-title" }, "Branches"), grow(), canWrite && form),
    names.length ? await group("Default", names.includes(def) ? [def] : []) : el("div", { className: "box empty-box" }, el("p", {}, "Branches start with the first commit.")),
    await group("Other branches", others),
  );
}

// --- Insights

async function insightsView(): Promise<HTMLElement> {
  const top = toolbar(branchPicker(), el("h2", { className: "page-title" }, "Insights"));
  if (!head) return page(top, el("div", { className: "box empty-box" }, el("p", {}, `Insights start with the first commit on ${branch}.`)));
  const [act, langs] = await Promise.all([repo.activity(head), repo.languages(head)]);
  const first = act.contributors.reduce((m, p) => Math.min(m, p.first), Infinity);
  const last = act.contributors.reduce((m, p) => Math.max(m, p.last), 0);
  const tile = (label: string, value: string, note?: Kid) => el("div", { className: "tile" }, el("span", { className: "tile-label" }, label), el("span", { className: "tile-value" }, value), note && el("span", { className: "muted small" }, note));
  return page(
    top,
    el(
      "div",
      { className: "tiles" },
      tile("Commits", `${act.commits.toLocaleString("en")}${act.more ? "+" : ""}`, `on ${branch}`),
      tile("Contributors", act.contributors.length.toLocaleString("en"), "by email"),
      tile("First commit", Number.isFinite(first) ? new Date(first).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "–", Number.isFinite(first) ? ago(first) : ""),
      tile("Latest commit", last ? ago(last) : "–", last ? fullDate(last) : ""),
    ),
    el("section", { className: "box" }, el("div", { className: "box-head" }, el("strong", {}, "Commits over time")), el("div", { className: "box-body" }, commitsChart(act))),
    el(
      "section",
      { className: "box" },
      el("div", { className: "box-head" }, el("strong", {}, "Top contributors"), grow(), el("span", { className: "muted small" }, "by commits")),
      contributorsList(act.contributors, act.commits, { limit: 50, detailed: true }),
    ),
    el("section", { className: "box" }, el("div", { className: "box-head" }, el("strong", {}, "Languages"), grow(), el("span", { className: "muted small" }, "by bytes of code")), el("div", { className: "box-body" }, languageBar(langs, { top: 10, bytes: true }))),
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

/** One repository in the lists: its name and where it is; a click opens it in its own tab, through appOS. */
function repoRow(f: AppFile, kind: "changed" | "opened"): HTMLElement {
  const at = kind === "changed" ? f.updatedAt : f.openedAt;
  const open = async () => {
    try {
      await appos.files.open(f.address);
    } catch {
      say(`${f.name} isn't there any more, or isn't shared with you now.`, 4000);
      await render();
    }
  };
  return el(
    "li",
    { className: "item repo-item", onclick: () => void open() },
    el(
      "span",
      { className: "item-text" },
      el("span", { className: "title-row" }, icon("repo"), button(f.name, (e) => (e.stopPropagation(), void open()), { className: "link title" }), f.shared && el("span", { className: "badge" }, "Shared")),
      el("span", { className: "meta" }, [f.host, f.folder].filter(Boolean).join(" · "), at !== undefined && " · ", at !== undefined && (kind === "changed" ? "Changed " : "Opened "), at !== undefined && when(at)),
    ),
  );
}

/** Your repositories (every one you own or that is shared with you) and the ones opened here lately. */
async function reposView(): Promise<HTMLElement> {
  // Its own toolbar: a repository may be named "New repository" too, as every new one is at first.
  const head = el(
    "div",
    { className: "toolbar", role: "toolbar", ariaLabel: "Repositories" },
    el("h2", { className: "page-title" }, "Repositories"),
    grow(),
    button([icon("plus"), "New repository"], () => void newRepo(), { className: "primary" }),
  );
  let all: AppFile[];
  let recent: AppFile[];
  try {
    [all, recent] = await Promise.all([appos.files.list(), appos.files.recent({ limit: 5 })]);
  } catch {
    return el("section", { className: "page narrow repos" }, head, el("div", { className: "box empty-box" }, el("p", {}, "Open CodeStorage from appOS to see your repositories.")));
  }
  const yours = [...all].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.name.localeCompare(b.name));
  return el(
    "section",
    { className: "page narrow repos" },
    head,
    recent.length > 0 && el("h3", {}, "Recent"),
    recent.length > 0 && el("ul", { className: "box list", ariaLabel: "Recent" }, ...recent.map((f) => repoRow(f, "opened"))),
    el("h3", {}, "Your repositories"),
    yours.length
      ? el("ul", { className: "box list", ariaLabel: "Your repositories" }, ...yours.map((f) => repoRow(f, "changed")))
      : el("div", { className: "box empty-box" }, el("p", {}, "No repositories yet."), button("New repository", () => void newRepo(), { className: "link" })),
    el("p", { className: "hint" }, "Each repository is a file in appOS. Rename, move, share or delete one in Files."),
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
        button(p, () => openPath(p, true), { className: "link path" }),
        button("Undo", () => void undo(p), { className: "quiet", title: "Undo this change" }),
      );
    }),
  );
  const input = el("input", { className: "message", value: message, placeholder: "Commit message", ariaLabel: "Commit message" });
  input.addEventListener("input", () => {
    message = input.value;
    draftSoon();
  });
  const author = readAuthor();
  const nameInput = el("input", { className: "who-input", placeholder: "Your name", ariaLabel: "Author name", value: author?.name ?? "", autocomplete: "name" });
  const emailInput = el("input", { className: "who-input", placeholder: "Email", ariaLabel: "Author email", type: "email", value: author?.email ?? "", autocomplete: "email" });
  const asking = !author || editingAuthor;
  const run = () => void (asking ? commit(nameInput, emailInput) : commit());
  for (const i of [input, nameInput, emailInput]) {
    i.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        run();
      }
    });
  }
  bar.replaceChildren(
    el(
      "details",
      { className: "changes" },
      el("summary", {}, `${changes.size} ${changes.size === 1 ? "change" : "changes"} not committed`),
      el("ul", {}, ...items),
      paths.length > shown.length && el("p", { className: "hint" }, `and ${paths.length - shown.length} more`),
    ),
    el(
      "div",
      { className: "commit-row" },
      input,
      asking
        ? el("span", { className: "author" }, nameInput, emailInput)
        : el("span", { className: "author" }, avatar(author.name, author.email), `as ${author.name}`, button("Change", () => ((editingAuthor = true), void renderBar()), { className: "link" })),
      button("Discard", discard, { title: "Drop every change" }),
      button(`Commit to ${branch}`, run, { className: "primary" }),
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
  let node: HTMLElement;
  try {
    node = await (view === "code"
      ? codeView()
      : view === "history"
        ? historyView()
        : view === "branches"
          ? branchesView()
          : view === "insights"
            ? insightsView()
            : view === "clone"
              ? cloneView()
              : reposView());
  } catch (e) {
    node = page(el("div", { className: "box empty-box" }, el("p", {}, "This page couldn't be shown."), el("p", { className: "muted small" }, e instanceof Error ? e.message : String(e))));
  }
  if (mine === renderSeq) main.replaceChildren(node);
}

// --- Start

appos.onLiveFileRemoved(async (ids) => {
  for (const gone of ids) await deleteRepo(gone).catch(() => {});
});

// Another tab of this origin saved: this repository (reload it), or named one (the list).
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
  } else if (view === "repos" && e.data?.type === "meta") await render();
});

// Back to a repository on the server: git pushes and other people may have moved it.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && view === "repos") return void render();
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
    icon("device"),
    el("span", {}, "This repository is only on this device. On the server, git clones and pushes it, and your other devices open it."),
    button("Move to server", () => void moveToServer(), { className: "primary" }),
  );
  document.querySelector(".top")!.after(notice);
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

/** A new, empty repository on the server takes in the one waiting to move here: its history, name, description and draft. */
async function adopt(from: string) {
  const old = await Repo.open(await openFs(from));
  const bundle = await old.exportBundle();
  if (bundle) await server!.importBundle(bundle);
  const description = await old.description();
  if (description) await server!.setDescription(description);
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
    openWeb = { ...(answer.url ? { url: answer.url } : {}), since: Date.now() };
    await render();
  } catch (e) {
    fail(e);
  }
}

async function cloneView(): Promise<HTMLElement> {
  if (otherHost) {
    return el(
      "section",
      { className: "page narrow clone" },
      el("h2", { className: "page-title" }, "Clone with git"),
      el(
        "div",
        { className: "box box-body" },
        el("p", {}, noCloneUrl()),
        el("p", { className: "hint" }, "Download it as a git bundle (Code → Clone → Download bundle) and ", el("code", {}, "git clone"), " the file."),
      ),
    );
  }
  if (!server) {
    return el(
      "section",
      { className: "page narrow clone" },
      el("h2", { className: "page-title" }, "Clone with git"),
      el(
        "div",
        { className: "box box-body" },
        el("p", {}, "This repository is only on this device. Move it to the server to clone and push it with git from any computer."),
        el("div", { className: "actions" }, button("Move to server", () => void moveToServer(), { className: "primary" })),
        el("p", { className: "hint" }, "Or download it as a git bundle (Code → Clone → Download bundle) and ", el("code", {}, "git clone"), " the file."),
      ),
    );
  }
  const [refs, tokens] = await Promise.all([server.refs(), server.tokens().catch(() => [] as GitToken[]), readOpenWeb()]);
  const url = cloneUrl();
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
    el("button", { type: "submit" }, icon("key"), "Create token"),
  );
  return el(
    "section",
    { className: "page narrow clone" },
    el("h2", { className: "page-title" }, "Clone with git"),
    el(
      "div",
      { className: "box box-body" },
      url
        ? el("div", { className: "clone-url" }, el("code", { ariaLabel: "Clone URL" }, url), button([icon("copy"), "Copy"], () => void copy(url, "clone URL")))
        : openWeb
          ? el("p", {}, noCloneUrl())
          : el("p", {}, "Only you and the people you share it with in appOS reach this repository. To clone and push it with git from any computer, open it to the web."),
      url && el("p", { className: "hint" }, el("code", {}, cloneCommand(url)), " asks for a password: give it a token from below. Any user name works."),
      url && el("p", { className: "hint" }, "It is the file's address. Rename or move the file and it changes: then run ", el("code", {}, "git remote set-url origin <new URL>"), " in your clones."),
      !url && !openWeb && (refs.role === "owner" ? el("div", { className: "actions" }, button("Make clonable", () => void makeClonable(), { className: "primary" })) : el("p", { className: "hint" }, "Ask its owner to make it clonable.")),
    ),
    el("h3", {}, "Git access tokens"),
    el("p", { className: "hint" }, `Yours, for this repository. A token can ${refs.role === "viewer" ? "fetch" : "fetch and push"} until you revoke it or lose access to the file.`),
    form,
    freshToken &&
      el(
        "div",
        { className: "new-token" },
        el("code", { ariaLabel: "New token" }, freshToken),
        button([icon("copy"), "Copy"], () => void copy(freshToken!, "token")),
        el("p", { className: "hint" }, "Copy it now: it isn't shown again."),
      ),
    tokens.length
      ? el(
          "ul",
          { className: "box list" },
          ...tokens.map((t) =>
            el(
              "li",
              { className: "item" },
              el("span", { className: "item-text" }, el("span", { className: "title-row" }, icon("key"), el("span", { className: "title" }, t.name)), el("span", { className: "meta" }, `Made ${ago(t.created)} · ${t.used ? `used ${ago(t.used)}` : "not used yet"}`)),
              confirmButton(
                "Revoke",
                "Revoke?",
                async () => {
                  await server!.revokeToken(t.id);
                  if (freshToken) freshToken = undefined;
                  await render();
                },
                "danger",
              ),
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
    otherHost = !file.actor.startsWith("cloud-");
    await readOpenWeb();
    const refs = await server.refs();
    canWrite = refs.role !== "viewer";
    const typed = typedName(file.title);
    if (refs.name) meta = { ...meta, name: refs.name };
    else if (typed && meta.name === NEW_NAME) {
      // Made through New with a name: the repository takes it, rather than renaming the file "New repository".
      meta = { ...meta, name: typed };
      if (canWrite) await server.setName(typed).catch(() => {});
    }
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
