// Files: the user's hosts, then a host's folders and files, as a
// file manager shows them. Double-click a host to open it, a folder to go in, a file to open it in its app. Search
// finds a file by name on every host and in every folder; "/" goes to it.
// The owner renames, moves, shares and deletes a file; Delete moves it to its host's Trash where it has one.
// It reads only what alto.files.*() gives, which the shell gives this app alone, and never a file's data.
// Drawn with alto-ui, as nomOS and the Board are.
import "./styles.css";
import { alto, type IndexedFile } from "@alto-os/sdk";
import { Button, cn } from "alto-ui";
import { ago } from "alto-ui/ago";
import { canMove, daysLeft, fileKind, formatSize, goesForGood, sharesAgain, unlisted, type BackTo } from "alto-ui/files";
import { onPageBack } from "alto-ui/on-page-away";
import { useMinute } from "alto-ui/use-minute";
import { memo, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Crumbs, Search, Tools } from "./bar";
import { AskDialog, Menu } from "./dialogs";
import { AppIcon, dragProps, DROP, dropProps, Entry, FolderIcon, HostIcon, lead, SharedMark } from "./entry";
import { fileMeta, fileSearch, hostMeta, hostTiles, itemsIn } from "./group";
import { confirmIt, fileItems, find, focusSearch, folderItems, getShown, go, hostOf, load, loadTrash, newFolder, openFile, openMenu, pickIn, putBack, reveal, run, say, subscribe, up, type Found, type Snapshot, type View } from "./state";

/** Search's results: each file with where it is, under its name on a tile or a phone, in Where in the list. */
function Results({ v, found }: { v: Snapshot; found: Found }) {
  useMinute();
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
    />
  );
});

function Hosts({ v }: { v: Snapshot }) {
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
        meta={h.short ? "Not all listed" : hostMeta(h)}
        cols={h.short ? ["Not all listed", ""] : [String(h.count), h.size !== undefined ? formatSize(h.size) : ""]}
        selected={v.selected === `host:${h.id}`}
        tabbable={at === `host:${h.id}`}
        open={open}
        items={() => [{ label: "Open", run: open }, ...(h.trash ? [{ label: "Open Trash", run: () => go({ level: "trash", host: h.id }) }] : [])]}
      />
    );
  });
}

function Host({ v, view }: { v: Snapshot; view: Extract<View, { level: "host" }> }) {
  useMinute();
  const index = v.index!;
  const { folders, files } = useMemo(() => itemsIn(index, view.host, view.folder, v.sort), [index, view.host, view.folder, v.sort]);
  if (!folders.length && !files.length) {
    // The line over the pane says why.
    if (unlisted(index, (host) => host === view.host)) return null;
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
        <HostFile key={f.key} f={f} movable={canMove(index, f)} meta={fileMeta(f)} opened={f.at !== undefined ? ago(f.at) : ""} selected={v.selected === f.key} tabbable={at === f.key} />
      ))}
    </>
  );
}

/** A file in its folder. Drawn again only when something about it changed: each selection redraws the page, with all there is in the folder. */
const HostFile = memo(function HostFile({ f, movable, meta, opened, selected, tabbable }: { f: IndexedFile; movable: boolean; meta: string; opened: string; selected: boolean; tabbable: boolean }) {
  return (
    <Entry
      id={f.key}
      label={f.title}
      app={f.app}
      icon={<AppIcon name={f.app.name} icon={f.app.icon} />}
      meta={meta}
      cols={[fileKind(f), f.size !== undefined ? formatSize(f.size) : "", opened]}
      extra={<SharedMark f={f} />}
      selected={selected}
      tabbable={tabbable}
      open={() => openFile(f)}
      items={() => fileItems(f)}
      {...(movable && dragProps("file", f.key))}
    />
  );
});

function Trash({ v }: { v: Snapshot }) {
  useMinute();
  if (!v.trash.length) return v.trashReading ? <Empty>Loading…</Empty> : v.trashStatus ? null : <Empty>Trash is empty.</Empty>;
  return v.trash.map((t) => {
    // The shell says who gets in again, in no SDK type.
    const again = sharesAgain([t as BackTo]);
    return (
      // A held Enter doesn't go on to the next one's button.
      <div key={t.key} data-trashed="" onKeyDown={(e) => e.repeat && e.key === "Enter" && e.preventDefault()} className="grid min-h-row grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-control px-2 py-1.5 max-sm:grid-cols-[1.5rem_minmax(0,1fr)]">
        <AppIcon name={t.app.name} icon={t.app.icon} />
        <span className="grid min-w-0">
          <span className="truncate text-13 font-medium">{t.title}</span>
          <span className="truncate text-meta text-muted-foreground">{`${t.app.name} · deleted ${ago(t.deleted)} · gone for good in ${daysLeft(t.purgeAt)}`}</span>
          {again && <span className="text-meta text-pretty text-muted-foreground">{again}</span>}
        </span>
        <span className="flex gap-1.5 max-sm:col-start-2">
          <Button variant="outline" size="sm" onClick={() => void putBack(t)}>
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

function Pane({ v, found }: { v: Snapshot; found?: Found }) {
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
        "group/pane min-h-50 content-start rounded-surface outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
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

function Files() {
  const v = useSyncExternalStore(subscribe, getShown);
  const searching = !!v.query.trim();
  const search = useMemo(() => (v.index && searching ? fileSearch(v.index, v.sort) : undefined), [v.index, searching, v.sort]);
  const found = useMemo(() => search?.(v.query), [search, v.query]);
  // Under the status and a failed listing's line: what Trash couldn't read over Trash, else what isn't listed.
  const missing = !found && v.view.level === "trash" ? v.trashStatus : v.index && unlisted(v.index, (host) => !!found || v.view.level !== "host" || host === v.view.host);
  return (
    <div className="min-h-dvh text-body">
      <header className="sticky top-0 z-10 border-b bg-background pt-[env(safe-area-inset-top)]">
        {/* Where one row has no room for both, the tools go under the path, so the path reads in full. */}
        <div className="mx-auto flex h-bar max-w-5xl items-center gap-2 px-gutter max-lg:h-auto max-lg:flex-wrap">
          <Crumbs v={v} />
          <Search v={v} found={found} />
          <Tools v={v} finding={!!found} />
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-gutter pt-3 pb-12">
        <p role="status" aria-live="polite" className="mb-3 text-meta text-muted-foreground empty:hidden">
          {[v.status, v.listStatus, missing].filter(Boolean).map((line, i) => (
            <span key={i} className="block">
              {line}
            </span>
          ))}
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
  const now = getShown();
  // Not while typing, in the dialog or in a menu (the sort menu too).
  if (now.asking || (e.target as HTMLElement).closest("input, select, textarea, [role=menu]")) return;
  const back = (e.key === "ArrowUp" && e.metaKey) || (e.key === "Backspace" && !e.metaKey);
  if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    focusSearch(true);
  } else if (now.query && (back || e.key === "Escape")) {
    find("");
    focusSearch();
  } else if (back) up();
});

// Back from another app, or from a window beside this one: what changed there.
onPageBack(() => void load().then(() => (getShown().view.level === "trash" ? loadTrash() : undefined)));
createRoot(document.getElementById("root")!).render(<Files />);
say("Loading…");
void load();
