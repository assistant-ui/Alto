// Files app state, navigation, dialog/menu coordination, and alto.files.* actions.
import { alto, CloudError, type FileIndex, type IndexedFile, type IndexedFolder, type TrashedFile } from "@alto-os/sdk";
import { copyText } from "alto-ui";
import { errorText } from "alto-ui/error-text";
import { canMove, canRename, canShare, goesForGood, isDraft, ownsFile, stateOf, withoutTrashed } from "alto-ui/files";
import { fileSearch, moveTargets, type SortBy } from "./group";

export type View = { level: "hosts" } | { level: "host"; host: string; folder: string } | { level: "trash"; host: string };
/** Search's results, with where each file is. */
export type Found = ReturnType<ReturnType<typeof fileSearch>>;
export type Item = { label: string; run: () => void; danger?: boolean };
/** A question in the dialog: a name to type, a folder to pick, or a yes (Cancel first). */
export type Ask = { title: string; action: string } & (
  | { kind: "name"; value: string }
  | { kind: "move"; targets: { id: string; path: string }[] }
  | { kind: "confirm"; text: string; danger?: boolean }
);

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
/** Trash is being read, so an empty list says nothing yet. */
let trashReading = false;
/** What the last Trash read said it couldn't read. Shown over Trash until a read works: no other action clears it. */
let trashStatus: string | undefined;
let view: View = { level: "hosts" };
let layout: "grid" | "list" = pref("layout", "grid") === "list" ? "list" : "grid";
let sort: SortBy = pref("sort", "name") === "date" ? "date" : "name";
let selected = "";
let status = "";
/** What the last listing that failed said. Shown beside `status` until a listing works: no other action clears it. */
let listStatus: string | undefined;
/** What's typed in Search. While there's any, the pane shows the files it finds instead of the view. */
let query = "";
let searchBox: HTMLInputElement | null = null;
/**
 * The last menu: where it hangs, its items, and what takes focus back when it closes; `n` makes each one a menu of its
 * own, opened where it was asked for. Kept while it closes, so it fades out where it was.
 */
let menu: { n: number; open: boolean; x: number; y: number; items: Item[]; back?: HTMLElement } | undefined;
/** The question in the dialog, and what takes focus back when it's answered. */
let asking: (Ask & { answer: (value: string | null) => void; back?: HTMLElement }) | undefined;
/** The folder (or crumb, or pane) a dragged file is over. */
let over = "";

/** What the page shows. A new object on every change, which redraws it. */
const snapshot = () => ({ index, trash, trashReading, trashStatus, view, layout, sort, selected, status, listStatus, menu, asking, over, query });
export type Snapshot = ReturnType<typeof snapshot>;

let shown = snapshot();
const redraws = new Set<() => void>();
function redraw() {
  // A host or folder that went away: up to what's still there.
  if (view.level !== "hosts" && index && !hostOf(view.host)) view = { level: "hosts" };
  if (view.level === "host" && index && view.folder) {
    const { host, folder } = view;
    const folders = index.folders.filter((f) => f.host === host);
    // No folders from a host that didn't answer says nothing of this one: it stays open, for when the host is back.
    const unknown = !folders.length && !!stateOf(index, host);
    if (!unknown && !folders.some((f) => f.id === folder)) view = { level: "host", host, folder: "" };
  }
  if (place?.row?.isConnected) place.i = rows().indexOf(place.row);
  shown = snapshot();
  for (const r of redraws) r();
  if (place) requestAnimationFrame(keepPlace);
}

// --- The keyboard's place in the pane. Every row that goes, goes with a redraw, so that is where it is kept.

/** A thing in the pane, or one in Trash, which has buttons of its own. */
const rows = () => [...document.querySelectorAll<HTMLElement>("#pane [role=option], #pane [data-trashed]")];
/** Where the keyboard last stood: the row, the how manieth it is, and which of a trashed one's buttons. None while it, or a mouse, is elsewhere. */
let place: { row?: HTMLElement; i: number; button: number; view: string } | undefined;

function notePlace() {
  const at = document.activeElement as HTMLElement | null;
  // A dialog or a menu has it for a while, and a row that went leaves it nowhere.
  if (!at || at === document.body || at.closest("[role=dialog], [role=menu]")) return;
  const row = at.closest<HTMLElement>("#pane [role=option], #pane [data-trashed]") ?? undefined;
  // Not for a mouse: it would draw a ring nobody asked for.
  place = at.matches(":focus-visible") && (row || at.id === "pane") ? { row, i: row ? rows().indexOf(row) : 0, button: row ? [...row.querySelectorAll("button")].indexOf(at as HTMLButtonElement) : 0, view: JSON.stringify(view) } : undefined;
}
window.addEventListener("focusin", notePlace);
window.addEventListener("keydown", notePlace, true);
window.addEventListener("pointerdown", () => void (place = undefined), true);

/**
 * Puts the keyboard back once its row is gone: on the selected row, else the one now in its place, in another folder the
 * first, and with no rows the pane, from where Backspace still goes up.
 */
function keepPlace() {
  // Unless the person has gone on to something else, here or in Alto's page. A menu that's closing has it a moment yet.
  const left = document.activeElement;
  if (!place || !document.hasFocus() || (left !== document.body && left?.id !== "pane" && !left?.closest("[role=menu][data-state=closed]"))) return;
  const now = rows();
  // "Show in folder" goes with its file selected already. A search marks its top result, whatever was picked.
  const picked = !query && now.find((r) => r.dataset.selected === "true");
  const row = picked || (JSON.stringify(view) === place.view ? now[Math.min(place.i, now.length - 1)] : now[0]);
  if (row) return (row.dataset.trashed === undefined ? row : row.querySelectorAll("button")[Math.max(0, place.button)])?.focus();
  const pane = document.getElementById("pane");
  if (!pane || left === pane) return;
  // Only now: a click on its blank part is no place.
  pane.tabIndex = -1;
  pane.addEventListener("blur", () => pane.removeAttribute("tabindex"), { once: true });
  pane.focus();
}

export const getShown = () => shown;
export const subscribe = (r: () => void) => (redraws.add(r), () => void redraws.delete(r));

export const hostOf = (id: string) => index?.hosts.find((h) => h.id === id);
export const say = (text: string) => ((status = text), redraw());

export function selectEntry(id: string) {
  selected = id;
  redraw();
}

export function setOver(id: string) {
  over = id;
  redraw();
}

export function setSearchBox(el: HTMLInputElement | null) {
  searchBox = el;
}

export function focusSearch(select = false) {
  searchBox?.focus();
  if (select) searchBox?.select();
}

// --- The dialog: one at a time, Cancel first.

function ask(a: Ask): Promise<string | null> {
  return new Promise((answer) => {
    // Asked from a menu: focus goes back to what the menu was for.
    const active = document.activeElement as HTMLElement | null;
    asking = { ...a, answer, back: (active?.closest("[role=menu]") ? menu?.back : active) ?? undefined };
    redraw();
  });
}
export function answer(value: string | null) {
  const a = asking;
  asking = undefined;
  redraw();
  a?.answer(value);
}

const askName = async (title: string, value: string, action: string) => (await ask({ kind: "name", title, value, action }))?.trim() || null;
export const confirmIt = async (title: string, text: string, action: string) => (await ask({ kind: "confirm", title, text, action, danger: true })) !== null;
const moveDialog = (host: string, name: string, except?: string) => (index ? ask({ kind: "move", title: `Move ${name}`, targets: moveTargets(index, host, except), action: "Move" }) : Promise.resolve(null));

// --- The menu.

export function openMenu(x: number, y: number, items: Item[], back?: HTMLElement) {
  menu = { n: (menu?.n ?? 0) + 1, open: true, x: Math.max(8, x), y: Math.max(8, y), items, back };
  redraw();
}
export function closeMenu() {
  if (!menu?.open) return;
  menu = { ...menu, open: false };
  redraw();
}

// --- What each thing does.

export async function run(fn: () => Promise<unknown>, failing: string) {
  try {
    await fn();
    say("");
  } catch (e) {
    // A no to Alto's own question is not a failure.
    say(e instanceof CloudError && e.code === "cancelled" ? "" : `${failing}: ${errorText(e)}`);
  }
  await load();
}

/** The files on their way open: another tap on one meanwhile is the same one's. */
const opening = new Set<string>();
export function openFile(f: IndexedFile) {
  if (opening.has(f.key)) return;
  opening.add(f.key);
  alto.files
    .openInApp(f.key)
    .catch((e: Error) => say(`Couldn't open ${f.title}: ${e.message}`))
    .finally(() => opening.delete(f.key));
}

async function renameFile(f: IndexedFile) {
  const name = await askName(`Rename ${f.title}`, f.title, "Rename");
  if (name && name !== f.title) await run(() => alto.files.rename(f.key, name, { from: f.title }), `Couldn't rename ${f.title}`);
}

async function moveFile(f: IndexedFile) {
  const to = await moveDialog(f.host, f.title);
  if (to !== null && (isDraft(f) || to !== (f.folder ?? ""))) await run(() => alto.files.move(f.key, to, { from: f.title }), `Couldn't move ${f.title}`);
}

/** A deleted row can still take another press until the list is read again. */
const deleting = new Set<string>();
async function deleteOnce(id: string, work: () => Promise<void>) {
  if (deleting.has(id)) return;
  deleting.add(id);
  try {
    await work();
  } finally {
    deleting.delete(id);
  }
}

/** Deletes a file. Alto asks first, saying what Delete does to it (Trash, for good, or only off this view); a no changes nothing. */
async function deleteFile(f: IndexedFile) {
  try {
    await alto.files.delete(f.key, { from: f.title });
    say("");
  } catch (e) {
    if (e instanceof CloudError && e.code === "cancelled") return redraw();
    say(`Couldn't delete ${f.title}: ${errorText(e)}`);
  }
  await load();
}

/** Copies a file's address; it opens for whoever the file is shared with. Where the clipboard is refused, it shows it. */
async function copyLink(listed: IndexedFile) {
  // Its address now: the list may have changed under an open menu (a folder renamed).
  const f = index?.files.find((x) => x.key === listed.key);
  if (!f?.url) return say(`${listed.title} has no address now.`);
  try {
    await copyText(f.url);
    say(`File address of ${f.title} copied. It opens for people the file is shared with.`);
  } catch {
    say(f.url);
  }
}

/** The copies being made, by file and the app it goes into: the same press again meanwhile makes no second one. */
const copying = new Set<string>();
/** Duplicate, or Fork into a fork of the file's app: a copy; the file stays as it is. */
async function forkFile(f: IndexedFile, into?: string) {
  say(`Copying ${f.title}…`);
  const copy = `${into ?? ""} ${f.key}`;
  if (copying.has(copy)) return;
  copying.add(copy);
  try {
    const title = await alto.files.fork(f.key, { from: f.title, ...(into ? { into } : {}) });
    await load();
    say(into ? `${title} is in your fork of ${f.forks?.find((x) => x.did === into)?.name ?? f.app.name}.` : `Made ${title}.`);
  } catch (e) {
    await load();
    say(e instanceof CloudError && e.code === "cancelled" ? "" : `Couldn't ${into ? "fork" : "duplicate"} ${f.title}: ${errorText(e)}`);
  } finally {
    copying.delete(copy);
  }
}

export function fileItems(f: IndexedFile): Item[] {
  if (!index) return [];
  const owner = ownsFile(index, f);
  return [
    { label: `Open in ${f.app.name}`, run: () => openFile(f) },
    ...(canRename(index, f) ? [{ label: "Rename…", run: () => void renameFile(f) }] : []),
    ...(canMove(index, f) ? [{ label: "Move to…", run: () => void moveFile(f) }] : []),
    ...(canShare(index, f) ? [{ label: "Share…", run: () => void alto.files.share(f.key).catch((e: Error) => say(e.message)) }] : []),
    ...(f.url ? [{ label: "Copy file address", run: () => void copyLink(f) }] : []),
    // A copy on its host: a duplicate, or into a fork of its app on this device (Alto asks before that one).
    ...(owner && canShare(index, f) ? [{ label: "Duplicate", run: () => void forkFile(f) }] : []),
    ...(f.forks ?? []).map((fork) => ({ label: `Fork into ${fork.name}…`, run: () => void forkFile(f, fork.did) })),
    ...(f.openWeb ? [{ label: "Close to the web", run: () => void run(() => alto.files.closeOpenWeb(f.key), `Couldn't close ${f.title}`) }] : []),
    {
      label: "Delete…",
      danger: true,
      run: () => void deleteOnce(`file:${f.key}`, () => deleteFile(f)),
    },
  ];
}

export function folderItems(host: string, d: IndexedFolder): Item[] {
  return [
    { label: "Open", run: () => go({ level: "host", host, folder: d.id }) },
    {
      label: "Rename…",
      run: async () => {
        const name = await askName(`Rename ${d.name}`, d.name, "Rename");
        if (name && name !== d.name) await run(() => alto.files.folders.rename(host, d.id, name), `Couldn't rename ${d.name}`);
      },
    },
    {
      label: "Move to…",
      run: async () => {
        const to = await moveDialog(host, d.name, d.id);
        if (to !== null && to !== d.parent) await run(() => alto.files.folders.move(host, d.id, to), `Couldn't move ${d.name}`);
      },
    },
    {
      label: "Delete",
      danger: true,
      run: () => void deleteOnce(`folder:${host}:${d.id}`, () => run(() => alto.files.folders.delete(host, d.id), `Couldn't delete ${d.name}`)),
    },
  ];
}

export async function newFolder(host: string, parent: string) {
  const name = await askName("New folder", "untitled folder", "Create");
  if (name) await run(() => alto.files.folders.create(host, name, parent), "Couldn't make the folder");
}

/** The files on their way back from Trash: another press meanwhile is the same one's. */
const restoring = new Set<string>();
export async function putBack(t: TrashedFile) {
  if (restoring.has(t.key)) return;
  restoring.add(t.key);
  await run(async () => {
    try {
      await alto.files.restore(t.key);
      // The row goes now, and a Trash read begun before this, which may still list it, doesn't show.
      trashReads++;
      trash = trash.filter((x) => x.key !== t.key);
    } finally {
      restoring.delete(t.key);
    }
  }, `Couldn't put ${t.title} back`);
  await loadTrash();
}

export async function emptyTrash() {
  // Only what the person was shown goes.
  const shown = trash;
  const { title, text, action } = goesForGood(shown, true);
  if (!(await confirmIt(title, text, action))) return;
  await run(() => alto.files.emptyTrash(shown), "Couldn't empty Trash");
  await loadTrash();
}

export function go(next: View) {
  view = next;
  selected = "";
  query = "";
  if (menu?.open) menu = { ...menu, open: false };
  if (next.level === "trash") void loadTrash();
  redraw();
}

export function up() {
  if (view.level === "trash") go({ level: "host", host: view.host, folder: "" });
  else if (view.level === "host" && view.folder) {
    const folder = view.folder;
    go({ level: "host", host: view.host, folder: index?.folders.find((f) => f.id === folder)?.parent ?? "" });
  } else if (view.level === "host") go({ level: "hosts" });
}

export function find(q: string) {
  query = q;
  selected = "";
  redraw();
}

/** Search's pick: the one the user moved to, else the top one, which Enter opens. */
export const pickIn = (found: Found, key: string) => Math.max(0, found.findIndex((r) => r.file.key === key));

/** "Show in folder": out of the search, to the file in its folder, selected. */
export function reveal(f: IndexedFile) {
  const folder = f.folder && index?.folders.some((d) => d.host === f.host && d.id === f.folder) ? f.folder : "";
  go({ level: "host", host: f.host, folder });
  selected = f.key;
  redraw();
  requestAnimationFrame(() => document.querySelector<HTMLElement>("[role=option][data-selected=true]")?.focus());
}

export function setLayout(l: "grid" | "list") {
  layout = l;
  keep("layout", l);
  redraw();
}

export function setSort(s: SortBy) {
  sort = s;
  keep("sort", s);
  redraw();
}

let loading: Promise<void> | undefined;
export async function load() {
  // One listing at a time; a call meanwhile waits for it, then lists again.
  while (loading) await loading;
  loading = (async () => {
    try {
      index = await alto.files.all();
      listStatus = undefined;
    } catch (e) {
      index = undefined;
      listStatus = e instanceof CloudError && e.code === "forbidden" ? "Only the Files app from the App Store can list your files." : `Couldn't list your files: ${errorText(e)}`;
    }
    if (status === "Loading…") status = "";
    redraw();
  })();
  await loading;
  loading = undefined;
}

/** Trash reads started: only the newest one's answer shows (an older one may answer after a restore). */
let trashReads = 0;

export async function loadTrash() {
  const n = ++trashReads;
  trashReading = true;
  try {
    const listed = await alto.files.trash();
    if (n !== trashReads) return;
    trashReading = false;
    trash = listed;
    // What the shell couldn't read of it (on the array itself, in no SDK type yet): the files show all the same.
    trashStatus = (listed as { sessionsUnread?: string }).sessionsUnread;
    // What is in Trash isn't in its folder any more, though the list was read before.
    if (index) index = withoutTrashed(index, trash);
  } catch (e) {
    if (n !== trashReads) return;
    trashReading = false;
    trash = [];
    trashStatus = `Couldn't read Trash: ${errorText(e)}`;
  }
  redraw();
}
