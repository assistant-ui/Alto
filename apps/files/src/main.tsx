// Files: the user's hosts, then a host's folders and files, as a
// file manager shows them. Double-click a host to open it, a folder to go in, a file to open it in its app. Search
// finds a file by name on every host and in every folder; "/" goes to it.
// The owner renames, moves, shares and deletes a file; Delete moves it to its host's Trash where it has one.
// It reads only what alto.files.*() gives, which the shell gives this app alone, and never a file's data.
// Drawn with alto-ui, as nomOS and the Board are.
import "./styles.css";
import { alto, CloudError, type FileIndex, type IndexedFile, type IndexedFolder, type TrashedFile } from "@alto-os/sdk";
import {
  copyText,
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Input,
  SEGMENT,
  SEGMENT_ON,
  SEGMENTS,
  Select,
} from "alto-ui";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { ArrowUpDown, Cloud, Ellipsis, FilePlus, Folder, FolderPlus, LayoutGrid, List, Monitor, Search as SearchIcon, Server, Trash2, Users } from "lucide-react";
import { memo, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { nameParts } from "alto-ui/file-kinds";
import { canMove, canShare, daysLeft, dropMoves, fileKind, formatSize, goesForGood, isDraft, ownsFile, pathTo, sharesAgain, type BackTo } from "alto-ui/files";
import { fileMeta, fileSearch, hostMeta, hostTiles, itemsIn, moveTargets, where, type SortBy } from "./group";
import { ago } from "alto-ui/ago";

type View = { level: "hosts" } | { level: "host"; host: string; folder: string } | { level: "trash"; host: string };
/** Search's results, with where each file is. */
type Found = ReturnType<ReturnType<typeof fileSearch>>;
type Item = { label: string; run: () => void; danger?: boolean };
/** A question in the dialog: a name to type, a folder to pick, or a yes (Cancel first). */
type Ask = { title: string; text?: string; name?: string; targets?: { id: string; path: string }[]; action: string; danger?: boolean };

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
let status = "";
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
const snapshot = () => ({ index, trash, view, layout, sort, selected, status, menu, asking, over, query });
let shown = snapshot();
const redraws = new Set<() => void>();
function redraw() {
  // A host or folder that went away: up to what's still there.
  if (view.level !== "hosts" && index && !hostOf(view.host)) view = { level: "hosts" };
  if (view.level === "host" && index && view.folder) {
    const { host, folder } = view;
    if (!index.folders.some((f) => f.host === host && f.id === folder)) view = { level: "host", host, folder: "" };
  }
  shown = snapshot();
  for (const r of redraws) r();
}

const hostOf = (id: string) => index?.hosts.find((h) => h.id === id);
const say = (text: string) => ((status = text), redraw());
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

// --- The dialog: one at a time, Cancel first.

function ask(a: Ask): Promise<string | null> {
  return new Promise((answer) => {
    // Asked from a menu: focus goes back to what the menu was for.
    const active = document.activeElement as HTMLElement | null;
    asking = { ...a, answer, back: (active?.closest("[role=menu]") ? menu?.back : active) ?? undefined };
    redraw();
  });
}
function answer(value: string | null) {
  const a = asking;
  asking = undefined;
  redraw();
  a?.answer(value);
}

const askName = async (title: string, value: string, action: string) => (await ask({ title, name: value, action }))?.trim() || null;
const confirmIt = async (title: string, text: string, action: string) => (await ask({ title, text, action, danger: true })) !== null;
const moveDialog = (host: string, name: string, except?: string) => (index ? ask({ title: `Move ${name}`, targets: moveTargets(index, host, except), action: "Move" }) : Promise.resolve(null));

// --- The menu.

function openMenu(x: number, y: number, items: Item[], back?: HTMLElement) {
  menu = { n: (menu?.n ?? 0) + 1, open: true, x: Math.max(8, x), y: Math.max(8, y), items, back };
  redraw();
}
function closeMenu() {
  if (!menu?.open) return;
  menu = { ...menu, open: false };
  redraw();
}

// --- What each thing does.

async function run(fn: () => Promise<unknown>, failing: string) {
  try {
    await fn();
    say("");
  } catch (e) {
    // A no to Alto's own question is not a failure.
    say(e instanceof CloudError && e.code === "cancelled" ? "" : `${failing}: ${why(e)}`);
  }
  await load();
}

/** The files on their way open: another tap on one meanwhile is the same one's. */
const opening = new Set<string>();
function openFile(f: IndexedFile) {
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

/** Deletes a file. Alto asks first, saying what Delete does to it (Trash, for good, or only off this view); a no changes nothing. */
async function deleteFile(f: IndexedFile) {
  try {
    await alto.files.delete(f.key, { from: f.title });
    say("");
  } catch (e) {
    if (e instanceof CloudError && e.code === "cancelled") return;
    say(`Couldn't delete ${f.title}: ${why(e)}`);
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

/** Duplicate, or Fork into a fork of the file's app: a copy; the file stays as it is. */
async function forkFile(f: IndexedFile, into?: string) {
  try {
    const title = await alto.files.fork(f.key, { from: f.title, ...(into ? { into } : {}) });
    await load();
    say(into ? `${title} is in your fork of ${f.forks?.find((x) => x.did === into)?.name ?? f.app.name}.` : `Made ${title}.`);
  } catch (e) {
    await load();
    say(e instanceof CloudError && e.code === "cancelled" ? "" : `Couldn't ${into ? "fork" : "duplicate"} ${f.title}: ${why(e)}`);
  }
}

function fileItems(f: IndexedFile): Item[] {
  if (!index) return [];
  const owner = ownsFile(index, f);
  return [
    { label: `Open in ${f.app.name}`, run: () => openFile(f) },
    ...(owner || (f.host === "device" && !f.workspace) ? [{ label: "Rename…", run: () => void renameFile(f) }] : []),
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
    { label: "Delete", danger: true, run: () => void run(() => alto.files.folders.delete(host, d.id), `Couldn't delete ${d.name}`) },
  ];
}

async function newFolder(host: string, parent: string) {
  const name = await askName("New folder", "untitled folder", "Create");
  if (name) await run(() => alto.files.folders.create(host, name, parent), "Couldn't make the folder");
}

async function emptyTrash() {
  // Only what the person was shown goes.
  const shown = trash;
  const { title, text, action } = goesForGood(shown, true);
  if (!(await confirmIt(title, text, action))) return;
  await run(() => alto.files.emptyTrash(shown), "Couldn't empty Trash");
  await loadTrash();
}

function go(next: View) {
  view = next;
  selected = "";
  query = "";
  if (menu?.open) menu = { ...menu, open: false };
  if (next.level === "trash") void loadTrash();
  redraw();
}

function up() {
  if (view.level === "trash") go({ level: "host", host: view.host, folder: "" });
  else if (view.level === "host" && view.folder) {
    const folder = view.folder;
    go({ level: "host", host: view.host, folder: index?.folders.find((f) => f.id === folder)?.parent ?? "" });
  } else if (view.level === "host") go({ level: "hosts" });
}

function find(q: string) {
  query = q;
  selected = "";
  redraw();
}

/** Search's pick: the one the user moved to, else the top one, which Enter opens. */
const pickIn = (found: Found, key: string) => Math.max(0, found.findIndex((r) => r.file.key === key));

/** "Show in folder": out of the search, to the file in its folder, selected. */
function reveal(f: IndexedFile) {
  const folder = f.folder && index?.folders.some((d) => d.host === f.host && d.id === f.folder) ? f.folder : "";
  go({ level: "host", host: f.host, folder });
  selected = f.key;
  redraw();
  requestAnimationFrame(() => document.querySelector<HTMLElement>("[role=option][data-selected=true]")?.focus());
}

function setLayout(l: "grid" | "list") {
  layout = l;
  keep("layout", l);
  redraw();
}

function setSort(s: SortBy) {
  sort = s;
  keep("sort", s);
  redraw();
}

// --- Dragging a file or folder onto a folder (or a crumb, or the open folder's empty space).

const DRAG = "application/x-alto-file";

/** What makes `node` take a dragged file or folder into `folder`; `id` names it while one is over it. */
function dropProps(id: string, host: string, folder: string) {
  return {
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG)) return;
      e.preventDefault();
      e.stopPropagation();
      if (over !== id) ((over = id), redraw());
    },
    onDragLeave: (e: React.DragEvent) => {
      if (over === id && !e.currentTarget.contains(e.relatedTarget as Node | null)) ((over = ""), redraw());
    },
    onDrop: (e: React.DragEvent) => {
      over = "";
      redraw();
      const raw = e.dataTransfer.getData(DRAG);
      if (!raw) return;
      e.preventDefault();
      e.stopPropagation();
      const { kind, key } = JSON.parse(raw) as { kind: "file" | "folder"; key: string };
      if (!index || !dropMoves(index, { kind, key }, host, folder)) return;
      if (kind === "file") void run(() => alto.files.move(key, folder), "Couldn't move it");
      else void run(() => alto.files.folders.move(host, key, folder), "Couldn't move the folder");
    },
  };
}
const dragProps = (kind: "file" | "folder", key: string) => ({
  draggable: true,
  onDragStart: (e: React.DragEvent) => e.dataTransfer.setData(DRAG, JSON.stringify({ kind, key })),
});
const DROP = "ring-2 ring-inset ring-brand/60";

// --- Drawing

/** An icon: big on a tile, small on a list row. */
const ICON = "size-6 group-data-[layout=grid]/pane:size-11";

function AppIcon({ name, icon }: { name: string; icon?: string }) {
  if (icon) return <img className={cn(ICON, "rounded-md object-cover group-data-[layout=grid]/pane:rounded-surface")} src={icon} alt="" />;
  return (
    <span aria-hidden className={cn(ICON, "grid place-items-center rounded-md bg-muted-foreground text-11 text-background group-data-[layout=grid]/pane:rounded-surface group-data-[layout=grid]/pane:text-xl")}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function HostIcon({ id }: { id: string }) {
  const Icon = id === "device" ? Monitor : id === "cloud" ? Cloud : Server;
  return <Icon aria-hidden strokeWidth={1.25} className={cn(ICON, "text-muted-foreground")} />;
}

const FolderIcon = () => <Folder aria-hidden strokeWidth={1.25} className={cn(ICON, "fill-brand/10 text-brand")} />;

function SharedMark({ f }: { f: IndexedFile }) {
  if (!f.shared) return null;
  const label = f.role && f.role !== "owner" ? "Shared with you" : where(f) === "shared by link" ? "Shared by link" : "Shared";
  return (
    <span role="img" aria-label={label} title={label} className="inline-grid shrink-0 text-muted-foreground">
      <Users className="size-3.5" />
    </span>
  );
}

/** Where a menu hangs from: a point on the page, as the menu's trigger takes it. */
function MenuPoint({ x, y, ref, ...props }: { x: number; y: number; ref?: React.Ref<HTMLSpanElement> } & React.HTMLAttributes<HTMLSpanElement>) {
  return createPortal(<span ref={ref} {...props} aria-hidden className="pointer-events-none fixed size-0" style={{ left: x, top: y }} />, document.body);
}

/** The one option in the tab order (a roving tabindex): the selected one, else the first. */
const lead = (ids: string[], selected: string) => (ids.includes(selected) ? selected : ids[0]);

/** The option an arrow, Home or End goes to from `from`, as the pane lays them out: on tiles, up and down go a row. */
function optionFrom(from: HTMLElement, key: string): HTMLElement | undefined {
  if (!key.startsWith("Arrow") && key !== "Home" && key !== "End") return;
  const pane = from.closest<HTMLElement>("[role=listbox]");
  if (!pane) return;
  const all = [...pane.querySelectorAll<HTMLElement>("[role=option]")];
  const at = all.indexOf(from);
  const row = (key === "ArrowDown" || key === "ArrowUp") && pane.dataset.layout === "grid" ? getComputedStyle(pane).gridTemplateColumns.split(" ").length : 1;
  const to: Record<string, number> = { ArrowLeft: at - 1, ArrowRight: at + 1, ArrowUp: at - row, ArrowDown: at + row, Home: 0, End: all.length - 1 };
  return key in to ? all[to[key]!] : undefined;
}

/**
 * One thing in the pane: selects on click or focus, opens on double-click (a tap on touch), menu on right-click or "…".
 * Arrows, Home and End move through the pane; only the one that's `tabbable` is in the tab order.
 */
function Entry(p: { id: string; optionId?: string; label: string; icon: ReactNode; meta: string; cols: string[]; open: () => void; items: () => Item[]; extra?: ReactNode; app?: IndexedFile["app"]; selected: boolean; tabbable: boolean; className?: string } & React.HTMLAttributes<HTMLDivElement>) {
  const { id, optionId, label, icon, meta, cols, open, items, extra, app, selected: on, tabbable, className, ...rest } = p;
  const { stem, ending, ext } = nameParts(app ?? {}, label);
  const menuAt = (x: number, y: number, back: HTMLElement) => openMenu(x, y, items(), back);
  return (
    <div
      {...rest}
      id={optionId}
      role="option"
      tabIndex={tabbable ? 0 : -1}
      // Its own name, so the "…" inside doesn't run on into it.
      aria-label={meta ? `${label}, ${meta}` : label}
      aria-selected={on}
      data-selected={on}
      className={cn(
        "group/item relative cursor-default rounded-surface outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/50 hover:bg-foreground/[0.04] data-[selected=true]:bg-foreground/[0.07]",
        "group-data-[layout=grid]/pane:grid group-data-[layout=grid]/pane:content-start group-data-[layout=grid]/pane:justify-items-center group-data-[layout=grid]/pane:gap-2 group-data-[layout=grid]/pane:px-2 group-data-[layout=grid]/pane:pt-4 group-data-[layout=grid]/pane:pb-3 group-data-[layout=grid]/pane:text-center",
        "group-data-[layout=list]/pane:grid group-data-[layout=list]/pane:min-h-row group-data-[layout=list]/pane:grid-cols-subgrid group-data-[layout=list]/pane:col-span-full group-data-[layout=list]/pane:items-center group-data-[layout=list]/pane:rounded-control group-data-[layout=list]/pane:px-2 group-data-[layout=list]/pane:py-1",
        className,
      )}
      onClick={(e) => {
        if (touch) return open();
        selected = id;
        redraw();
        e.currentTarget.focus();
      }}
      onFocus={(e) => {
        if (e.target !== e.currentTarget || selected === id) return;
        selected = id;
        redraw();
      }}
      // On a touch screen its two taps did already.
      onDoubleClick={touch ? undefined : open}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        const to = e.metaKey || e.ctrlKey || e.altKey ? undefined : optionFrom(e.currentTarget, e.key);
        if (to) {
          e.preventDefault();
          to.focus();
        } else if (e.key === "Enter") open();
        else if (e.key === "Delete" || (e.key === "Backspace" && e.metaKey)) items().find((i) => i.danger)?.run();
        else if (e.key === "F2") items().find((i) => i.label === "Rename…")?.run();
        else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
          e.preventDefault();
          const r = e.currentTarget.getBoundingClientRect();
          menuAt(r.left + 16, r.top + 16, e.currentTarget);
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        menuAt(e.clientX, e.clientY, e.currentTarget);
      }}
    >
      <span className="grid shrink-0 place-items-center">{icon}</span>
      <span className="grid w-full min-w-0 group-data-[layout=grid]/pane:justify-items-center">
        <span className="flex max-w-full min-w-0 items-center gap-1 group-data-[layout=grid]/pane:justify-center">
          {/* The extension is the app's, for show: dimmed, never part of the name. */}
          <span className="truncate text-13 font-medium group-data-[layout=grid]/pane:line-clamp-2 group-data-[layout=grid]/pane:whitespace-normal group-data-[layout=grid]/pane:break-words">
            {stem}
            {/* A list's row is one line, and a browser would break there all the same. */}
            <wbr className="group-data-[layout=list]/pane:hidden" />
            {ext ? <span className="font-normal text-muted-foreground">{ending}</span> : ending}
          </span>
          {extra}
        </span>
        {meta && <span className="max-w-full truncate text-meta text-muted-foreground group-data-[layout=list]/pane:hidden max-sm:group-data-[layout=list]/pane:block">{meta}</span>}
      </span>
      {cols.map((c, i) => (
        <span key={i} className="hidden truncate text-meta text-muted-foreground group-data-[layout=list]/pane:block max-sm:group-data-[layout=list]/pane:hidden">
          {c}
        </span>
      ))}
      {/* Out of the tab order: the menu key and Shift+F10 open the same menu. */}
      <Button
        variant="ghost"
        size="icon-sm"
        tabIndex={-1}
        aria-label={`More for ${label}`}
        className="text-muted-foreground opacity-0 group-hover/item:opacity-100 group-focus-within/item:opacity-100 group-data-[selected=true]/item:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 group-data-[layout=grid]/pane:absolute group-data-[layout=grid]/pane:top-1 group-data-[layout=grid]/pane:right-1"
        onClick={(e) => {
          e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect();
          menuAt(r.left, r.bottom, e.currentTarget);
        }}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <Ellipsis />
      </Button>
    </div>
  );
}

function Crumbs({ v }: { v: typeof shown }) {
  const crumb = (label: string, to: View | undefined, drop?: { host: string; folder: string }) => {
    if (!to)
      return (
        <span key={`here:${label}`} aria-current="page" className="truncate px-1.5 font-semibold">
          {label}
        </span>
      );
    const id = drop ? `crumb:${drop.folder}` : "";
    return (
      <Button key={`${label}:${JSON.stringify(to)}`} variant="ghost" size="sm" className={cn("min-w-0 px-1.5 text-body text-muted-foreground", v.over === id && id && DROP)} onClick={() => go(to)} {...(drop && dropProps(id, drop.host, drop.folder))}>
        <span className="truncate">{label}</span>
      </Button>
    );
  };
  const sep = (i: number) => (
    <span key={`sep${i}`} aria-hidden className="text-muted-foreground/70">
      ›
    </span>
  );
  const parts: ReactNode[] = [];
  const view = v.view;
  if (view.level === "hosts") parts.push(crumb("Files", undefined));
  else {
    const host = hostOf(view.host);
    parts.push(crumb("Files", { level: "hosts" }), sep(0));
    if (view.level === "trash") parts.push(crumb(host?.label ?? view.host, { level: "host", host: view.host, folder: "" }), sep(1), crumb("Trash", undefined));
    else {
      const at = view.host;
      const path = v.index ? pathTo(v.index, at, view.folder) : [];
      parts.push(crumb(host?.label ?? at, path.length ? { level: "host", host: at, folder: "" } : undefined, { host: at, folder: "" }));
      path.forEach((p, i) => parts.push(sep(i + 1), crumb(p.name, i < path.length - 1 ? { level: "host", host: at, folder: p.id } : undefined, { host: at, folder: p.id })));
    }
  }
  return (
    <nav aria-label="Where you are" className="flex min-w-0 flex-1 items-center gap-0.5 text-body max-sm:min-h-bar max-sm:basis-full">
      {parts}
    </nav>
  );
}

/** A tool in the bar: its icon, and its name beside it on a wide screen. */
function Tool({ label, icon, onClick }: { label: string; icon: ReactNode; onClick: () => void }) {
  return (
    <Button variant="ghost" size="sm" aria-label={label} title={label} onClick={onClick} className="max-sm:size-control max-sm:px-0">
      {icon}
      <span className="max-sm:hidden">{label}</span>
    </Button>
  );
}

/** The bar's tools for what the pane shows: a host's, a folder's or Trash's; while searching, only Sort and the view. */
function Tools({ v, finding }: { v: typeof shown; finding: boolean }) {
  const view = v.view;
  const out: ReactNode[] = [];
  if (!finding && view.level === "host") {
    const host = hostOf(view.host);
    // New file: the shell's New dialog, here; the user picks the app, and it opens there.
    if (view.host !== "device") out.push(<Tool key="new" label="New file" icon={<FilePlus />} onClick={() => void run(() => alto.files.newFile(view.host, view.folder), "Couldn't make the file")} />);
    if (host?.folders) out.push(<Tool key="folder" label="New folder" icon={<FolderPlus />} onClick={() => void newFolder(view.host, view.folder)} />);
    if (host?.trash)
      out.push(
        <Button key="trash" variant="ghost" size="icon-sm" aria-label="Trash" title="Trash" onClick={() => go({ level: "trash", host: view.host })}>
          <Trash2 />
        </Button>,
      );
  }
  if (finding || view.level === "host")
    out.push(
      <DropdownMenu key="sort">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Sort by" title="Sort by">
            <ArrowUpDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto">
          <DropdownMenuRadioGroup value={v.sort} onValueChange={(s) => setSort(s === "date" ? "date" : "name")}>
            <DropdownMenuRadioItem value="name">Name</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="date">Date opened</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
  if (!finding && view.level === "trash" && v.trash.length)
    out.push(
      <Button key="empty" variant="ghost" size="sm" onClick={() => void emptyTrash()}>
        Empty Trash
      </Button>,
    );
  if (finding || view.level !== "trash")
    out.push(
      <div key="view" role="group" aria-label="View" className={cn(SEGMENTS, "ml-1")}>
        {(
          [
            ["grid", "Icons", LayoutGrid],
            ["list", "List", List],
          ] as const
        ).map(([l, label, Icon]) => (
          <button key={l} type="button" aria-label={label} title={label} aria-pressed={v.layout === l} className={cn(SEGMENT, "px-1.5 pointer-coarse:px-2", v.layout === l && SEGMENT_ON)} onClick={() => setLayout(l)}>
            <Icon className="size-4" />
          </button>
        ))}
      </div>,
    );
  return <div className="flex shrink-0 items-center gap-0.5 max-sm:pb-1.5">{out}</div>;
}

/**
 * Search: every host's files by name, as the user types. ↑ and ↓ pick a result, Enter opens the picked one (the top
 * one until another is picked), Escape clears it.
 */
function Search({ v, found }: { v: typeof shown; found?: Found }) {
  const at = found ? pickIn(found, v.selected) : 0;
  const pick = (i: number) => {
    if (!found?.[i]) return;
    selected = found[i].file.key;
    redraw();
    document.getElementById(`found-${i}`)?.scrollIntoView({ block: "nearest" });
  };
  return (
    // Last in the bar on a wide screen, so it stays put as the tools beside it change; first under the path on a phone.
    <div role="search" className="w-60 shrink-0 sm:order-last max-sm:w-auto max-sm:min-w-0 max-sm:flex-1 max-sm:pb-1.5">
      <div className="relative">
        <SearchIcon aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={(el) => void (searchBox = el)}
          type="search"
          role="combobox"
          aria-label="Search files by name"
          aria-autocomplete="list"
          aria-expanded={!!found?.length}
          aria-controls="pane"
          aria-activedescendant={found?.length ? `found-${at}` : undefined}
          placeholder="Search files"
          autoComplete="off"
          spellCheck={false}
          value={v.query}
          className="h-control pl-8"
          onChange={(e) => find(e.currentTarget.value)}
          onKeyDown={(e) => {
            // While an input method (Japanese, Chinese…) is choosing a word, its keys are its own: Enter takes the word.
            if (composing(e)) return;
            // A search field empties itself at Esc, which here only ends what is being composed.
            if (e.key === "Escape" && !escapes(e)) return e.preventDefault();
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (found) pick(Math.min(found.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1))));
            } else if (e.key === "Enter") {
              if (commitFirst(e)) return;
              e.preventDefault();
              const r = found?.[at];
              if (r) openFile(r.file);
            } else if (escapes(e)) {
              e.preventDefault();
              if (v.query) find("");
              else e.currentTarget.blur();
            }
          }}
        />
      </div>
    </div>
  );
}

/** Search's results: each file with where it is, under its name on a tile or a phone, in Where in the list. */
function Results({ v, found }: { v: typeof shown; found: Found }) {
  if (!found.length) return <Empty>{`No files match “${v.query.trim()}”. Search looks at names, not what's in files.`}</Empty>;
  const at = pickIn(found, v.selected);
  return found.map((result, i) => (
    <Result key={result.file.key} result={result} i={i} active={i === at} opened={v.layout === "list" && result.file.at !== undefined ? ago(result.file.at) : ""} />
  ));
}

const Result = memo(function Result({ result: { file: f, place }, i, active, opened }: { result: Found[number]; i: number; active: boolean; opened: string }) {
  return (
    <Entry
      id={f.key}
      optionId={`found-${i}`}
      label={f.title}
      app={f.app}
      icon={<AppIcon name={f.app.name} icon={f.app.icon} />}
      meta={place}
      cols={[place, fileKind(f), opened]}
      extra={<SharedMark f={f} />}
      title={place}
      selected={active}
      tabbable={active}
      open={() => openFile(f)}
      items={() => {
        const items = fileItems(f);
        items.splice(1, 0, { label: "Show in folder", run: () => reveal(f) });
        return items;
      }}
      className="scroll-mt-32"
    />
  );
});

function Hosts({ v }: { v: typeof shown }) {
  const tiles = hostTiles(v.index!);
  const at = lead(tiles.map((h) => `host:${h.id}`), v.selected);
  return tiles.map((h) => {
    const open = () => go({ level: "host", host: h.id, folder: "" });
    return (
      <Entry
        key={h.id}
        id={`host:${h.id}`}
        label={h.label}
        icon={<HostIcon id={h.id} />}
        meta={hostMeta(h)}
        cols={[String(h.count), h.size !== undefined ? formatSize(h.size) : ""]}
        selected={v.selected === `host:${h.id}`}
        tabbable={at === `host:${h.id}`}
        open={open}
        items={() => [{ label: "Open", run: open }, ...(h.trash ? [{ label: "Open Trash", run: () => go({ level: "trash", host: h.id }) }] : [])]}
      />
    );
  });
}

function Host({ v, view }: { v: typeof shown; view: Extract<View, { level: "host" }> }) {
  const index = v.index!;
  const { folders, files } = useMemo(() => itemsIn(index, view.host, view.folder, v.sort), [index, view.host, view.folder, v.sort]);
  if (!folders.length && !files.length) {
    const host = hostOf(view.host);
    return <Empty>{view.folder ? "This folder is empty." : host?.id === "device" ? "No files on this device." : `No files on ${host?.label ?? view.host} yet.`}</Empty>;
  }
  const at = lead([...folders.map((d) => `folder:${d.id}`), ...files.map((f) => f.key)], v.selected);
  return (
    <>
      {folders.map((d) => (
        <Entry
          key={d.id}
          id={`folder:${d.id}`}
          label={d.name}
          icon={<FolderIcon />}
          meta="Folder"
          cols={["Folder", "", ""]}
          selected={v.selected === `folder:${d.id}`}
          tabbable={at === `folder:${d.id}`}
          open={() => go({ level: "host", host: view.host, folder: d.id })}
          items={() => folderItems(view.host, d)}
          className={cn(v.over === `folder:${d.id}` && DROP)}
          {...dragProps("folder", d.id)}
          {...dropProps(`folder:${d.id}`, view.host, d.id)}
        />
      ))}
      {files.map((f) => (
        <Entry
          key={f.key}
          id={f.key}
          label={f.title}
          app={f.app}
          icon={<AppIcon name={f.app.name} icon={f.app.icon} />}
          meta={fileMeta(f)}
          cols={[fileKind(f), f.size !== undefined ? formatSize(f.size) : "", f.at !== undefined ? ago(f.at) : ""]}
          extra={<SharedMark f={f} />}
          selected={v.selected === f.key}
          tabbable={at === f.key}
          open={() => openFile(f)}
          items={() => fileItems(f)}
          {...(canMove(index, f) && dragProps("file", f.key))}
        />
      ))}
    </>
  );
}

function Trash({ v }: { v: typeof shown }) {
  if (!v.trash.length) return trashStatus ? null : <Empty>Trash is empty.</Empty>;
  return v.trash.map((t) => {
    // The shell says who gets in again, in no SDK type.
    const again = sharesAgain([t as BackTo]);
    return (
      <div key={t.key} className="grid min-h-row grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-control px-2 py-1.5 max-sm:grid-cols-[1.5rem_minmax(0,1fr)]">
        <AppIcon name={t.app.name} icon={t.app.icon} />
        <span className="grid min-w-0">
          <span className="truncate text-13 font-medium">{t.title}</span>
          <span className="truncate text-meta text-muted-foreground">{`${t.app.name} · deleted ${ago(t.deleted)} · gone for good in ${daysLeft(t.purgeAt)}`}</span>
          {again && <span className="text-meta text-pretty text-muted-foreground">{again}</span>}
        </span>
        <span className="flex gap-1.5 max-sm:col-start-2">
          <Button variant="outline" size="sm" onClick={() => void run(() => alto.files.restore(t.key), `Couldn't put ${t.title} back`).then(loadTrash)}>
            Put back
          </Button>
          <Button
            variant="destructive"
            size="sm"
            onClick={async () => {
              const { title, text, action } = goesForGood([t]);
              if (!(await confirmIt(title, text, action))) return;
              // As it was shown: put back and deleted again meanwhile, it stays.
              await run(() => alto.files.emptyTrash([t]), `Couldn't delete ${t.title}`);
              await loadTrash();
            }}
          >
            Delete forever
          </Button>
        </span>
      </div>
    );
  });
}

const Empty = ({ children }: { children: ReactNode }) => <p className="col-span-full pt-6 text-center text-muted-foreground">{children}</p>;

function Pane({ v, found }: { v: typeof shown; found?: Found }) {
  if (!v.index) return null;
  const view = v.view;
  const level = found ? "found" : view.level;
  const listView = v.layout === "list" && level !== "trash";
  const heads = level === "hosts" ? ["Files", "Size"] : level === "found" ? ["Where", "Kind", "Opened"] : ["Kind", "Size", "Opened"];
  // The list's columns: icon, name, then each column, then "…" (the name alone between them on a phone).
  const cols =
    level === "hosts"
      ? "grid-cols-[1.5rem_minmax(0,1fr)_5rem_5rem_auto]"
      : level === "found"
        ? "grid-cols-[1.5rem_minmax(0,1fr)_minmax(0,1fr)_8.75rem_5rem_auto]"
        : "grid-cols-[1.5rem_minmax(0,1fr)_8.75rem_5rem_5rem_auto]";
  const newFolderMenu = (e: React.MouseEvent) => {
    if (found || view.level !== "host" || !hostOf(view.host)?.folders) return;
    e.preventDefault();
    const { host, folder } = view;
    openMenu(e.clientX, e.clientY, [{ label: "New folder", run: () => void newFolder(host, folder) }]);
  };
  return (
    <div
      id="pane"
      // Trash's rows are not options: they have buttons of their own.
      {...(level !== "trash" && { role: "listbox", "aria-label": level === "hosts" ? "Hosts" : level === "found" ? "Files found" : "Files" })}
      data-layout={level === "trash" ? "trash" : v.layout}
      className={cn(
        "group/pane min-h-50 content-start rounded-surface",
        listView ? cn("grid gap-x-3", cols, "max-sm:grid-cols-[1.5rem_minmax(0,1fr)_auto]") : level === "trash" ? "grid gap-0.5" : "grid grid-cols-[repeat(auto-fill,minmax(8.25rem,1fr))] gap-2 max-sm:grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))]",
        v.over === "pane" && DROP,
      )}
      // Right-click on the empty part of a folder: New folder.
      onContextMenu={newFolderMenu}
      {...(!found && view.level === "host" && dropProps("pane", view.host, view.folder))}
    >
      {listView && (
        <div aria-hidden className="col-span-full grid h-subbar grid-cols-subgrid items-center border-b px-2 text-meta text-muted-foreground">
          <span />
          <span>Name</span>
          {heads.map((c) => (
            <span key={c} className="max-sm:hidden">
              {c}
            </span>
          ))}
        </div>
      )}
      {found ? <Results v={v} found={found} /> : view.level === "hosts" ? <Hosts v={v} /> : view.level === "trash" ? <Trash v={v} /> : <Host v={v} view={view} />}
    </div>
  );
}

function AskDialog({ a }: { a: NonNullable<typeof shown.asking> | undefined }) {
  return (
    <Dialog open={!!a} onOpenChange={(open) => !open && answer(null)}>
      {a && (
        <DialogContent
          showCloseButton={false}
          {...(!a.text && { "aria-describedby": undefined })}
          // Back to what it was asked from (an item, a tool), so the keyboard carries on from there.
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (a.back?.isConnected) a.back.focus();
          }}
        >
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              const field = e.currentTarget.elements.namedItem("value") as HTMLInputElement | HTMLSelectElement | null;
              answer(field ? field.value : "");
            }}
          >
            <DialogHeader>
              {/* A long name without spaces wraps, so the buttons stay in the dialog. */}
              <DialogTitle className="[overflow-wrap:anywhere]">{a.title}</DialogTitle>
              {a.text && <DialogDescription>{a.text}</DialogDescription>}
            </DialogHeader>
            {a.name !== undefined && <Input name="value" onFocus={(e) => e.currentTarget.select()} defaultValue={a.name} aria-label="Name" maxLength={120} required autoComplete="off" className="h-control-lg" />}
            {a.targets && (
              <Select name="value" aria-label="Move to" className="h-control-lg w-full">
                {a.targets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.path}
                  </option>
                ))}
              </Select>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => answer(null)}>
                Cancel
              </Button>
              <Button type="submit" variant={a.danger ? "destructive" : "default"}>
                {a.action}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      )}
    </Dialog>
  );
}

/**
 * The menu for an item or the pane. Not modal: a right-click or a "…" elsewhere opens that one's menu at once, where it
 * was asked for (each is its own menu, by `n`), and the menu stands just below the pointer, so letting go of the
 * button picks nothing.
 */
function Menu({ m }: { m: typeof shown.menu }) {
  if (!m) return null;
  return (
    <DropdownMenu key={m.n} modal={false} open={m.open} onOpenChange={(open) => !open && closeMenu()}>
      <DropdownMenuTrigger asChild>
        <MenuPoint x={m.x} y={m.y} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="w-auto min-w-44"
        // Back to the thing the menu was for, unless an item opened the dialog (which takes focus itself) or another
        // menu took its place (focus there would close it).
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (!asking && menu?.n === m.n && m.back?.isConnected) m.back.focus();
        }}
      >
        {m.items.map((i) => (
          <DropdownMenuItem key={i.label} variant={i.danger ? "destructive" : "default"} onSelect={() => i.run()}>
            {i.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const subscribe = (r: () => void) => (redraws.add(r), () => void redraws.delete(r));

function Files() {
  const v = useSyncExternalStore(subscribe, () => shown);
  const searching = !!v.query.trim();
  const search = useMemo(() => v.index && searching ? fileSearch(v.index, v.sort) : undefined, [v.index, searching, v.sort]);
  const found = useMemo(() => search?.(v.query), [search, v.query]);
  return (
    <div className="min-h-dvh text-body">
      <header className="sticky top-0 z-10 border-b bg-background pt-[env(safe-area-inset-top)]">
        {/* On a phone the tools go under the path, so the path reads in full. */}
        <div className="mx-auto flex h-bar max-w-5xl items-center gap-2 px-gutter max-sm:h-auto max-sm:flex-wrap">
          <Crumbs v={v} />
          <Search v={v} found={found} />
          <Tools v={v} finding={!!found} />
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-gutter pt-3 pb-12">
        <p role="status" aria-live="polite" className="mb-3 text-meta text-muted-foreground empty:hidden">
          {v.status}
        </p>
        <p aria-live="polite" className="sr-only">
          {found && (found.length ? `${found.length} ${found.length === 1 ? "file" : "files"} found` : "No files found")}
        </p>
        <Pane v={v} found={found} />
      </main>
      <Menu m={v.menu} />
      <AskDialog a={v.asking} />
    </div>
  );
}

// "/": Search. Backspace or ⌘↑: up one level, or out of a search, as Escape is.
window.addEventListener("keydown", (e) => {
  // Not while typing, in the dialog or in a menu (the sort menu too).
  if (asking || (e.target as HTMLElement).closest("input, select, textarea, [role=menu]")) return;
  const back = (e.key === "ArrowUp" && e.metaKey) || (e.key === "Backspace" && !e.metaKey);
  if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    searchBox?.focus();
    searchBox?.select();
  } else if (query && (back || e.key === "Escape")) {
    find("");
    searchBox?.focus();
  } else if (back) up();
});

let loading: Promise<void> | undefined;
async function load() {
  // One listing at a time; a call meanwhile waits for it, then lists again.
  while (loading) await loading;
  loading = (async () => {
    try {
      index = await alto.files.all();
      if (status === "Loading…") status = "";
    } catch (e) {
      index = undefined;
      status = e instanceof CloudError && e.code === "forbidden" ? "Only the Files app from the App Store can list your files." : `Couldn't list your files: ${why(e)}`;
    }
    redraw();
  })();
  await loading;
  loading = undefined;
}

/** Trash reads started: only the newest one's answer shows (an older one may answer after a restore). */
let trashReads = 0;
/** What the last read said it couldn't read. */
let trashStatus: string | undefined;
async function loadTrash() {
  const n = ++trashReads;
  try {
    const listed = await alto.files.trash();
    if (n !== trashReads) return;
    trash = listed;
    // What the shell couldn't read of it (on the array itself, in no SDK type yet): the files show all the same.
    const unread = (listed as { sessionsUnread?: string }).sessionsUnread;
    if (unread) status = unread;
    else if (status === trashStatus) status = "";
    trashStatus = unread;
    // What is in Trash isn't in its folder any more, though the list was read before.
    const gone = new Set(trash.map((t) => t.key));
    if (index) index = { ...index, files: index.files.filter((f) => !gone.has(f.key)) };
  } catch (e) {
    if (n !== trashReads) return;
    trash = [];
    status = `Couldn't read Trash: ${why(e)}`;
  }
  redraw();
}

// Back from another app: what changed there.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void load().then(() => (view.level === "trash" ? loadTrash() : undefined));
});
status = "Loading…";
createRoot(document.getElementById("root")!).render(<Files />);
redraw();
void load();
