// What is in the place Browse is at, four ways: icons, a list, columns that go a folder deeper to the right, and a gallery,
// one thing large over a strip of them all. A press selects, and shows a file in the Info panel; a double press opens (one
// press on a touch screen), and a right press or a long one opens what can be done.
// The arrow keys move through them; only one is in the tab order.
import {
  ArrowUpRight01Icon,
  Clock01Icon,
  Copy01Icon,
  Delete02Icon,
  Edit02Icon,
  FileAddIcon,
  Folder01Icon,
  FolderAddIcon,
  FolderExportIcon,
  GitForkIcon,
  HistoryIcon,
  Home01Icon,
  InformationCircleIcon,
  Link01Icon,
  SortByDown02Icon,
  SquareLock02Icon,
  Undo02Icon,
  UserAdd01Icon,
  UserMultipleIcon,
} from "@hugeicons/core-free-icons";
import { alto, type FileIndex, type IndexedFile, type TrashedFile } from "@alto-os/sdk";
import { Menu as MenuRoot, MenuContent, MenuContextTrigger } from "@ui-sdk/react/menu";
import { ago } from "alto-ui/ago";
import { Avatar, AvatarGroup, cx, Icon, Item, Line, ScrollFade, Skeleton, SkeletonReveal, Sub, useNarrow } from "alto-ui/kit";
import { CopyButton } from "alto-ui/kit/code";
import { usePanels } from "alto-ui/kit/panels";
import { createContext, useContext, useEffect, useRef, useState, type DragEvent, type HTMLAttributes, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { canMove, daysLeft, fileKind, formatSize, ownsFile, pathTo } from "alto-ui/files";
import { countIn, entryOf, folderEntries, hasLink, hostLabel, items, liveUrl, missingFrom, peopleIn, placeName, placeOf, samePlace, sharing, whereFile, whereIs, type Entry, type Place, type SortBy } from "./files";

export type View = "icons" | "list" | "columns" | "gallery";
export const SORTS: { value: SortBy; label: string }[] = [
  { value: "name", label: "Name" },
  { value: "kind", label: "Kind" },
  { value: "date", label: "Date opened" },
  { value: "size", label: "Size" },
];

/** A tap opens on a touch screen, where there is no double press. */
export const touch = matchMedia("(hover: none)").matches;

/** What the page is showing, and what can be done with it. */
export interface Browse {
  index: FileIndex | undefined;
  trash: TrashedFile[];
  /** False while Trash is still being read. */
  trashRead: boolean;
  /** Trash couldn't be read. */
  trashFailed: boolean;
  /** Why the files couldn't be listed. */
  failed: string | undefined;
  place: Place;
  /** What is typed in Search. While there is any, `entries` are the files it finds, on every host. */
  query: string;
  entries: Entry[];
  /** Searches for what was typed. */
  find: (query: string) => void;
  selected: string;
  /** The selected thing, when it is one of `entries`. */
  picked: Entry | undefined;
  /** The view in use: columns only on a page wide enough. */
  view: View;
  sort: SortBy;
  /** The folder, crumb or column something is being dragged over. */
  over: string;
  load: () => void;
  /** To a place, with `select` selected there. */
  go: (place: Place, select?: string) => void;
  /** To the folder this one is in, with it selected. */
  up: () => void;
  select: (id: string) => void;
  /** The keyboard's focus goes to what is selected once the page has drawn, or to the first thing. */
  focusSoon: () => void;
  setSort: (sort: SortBy) => void;
  open: (entry: Entry) => void;
  canRename: (entry: Entry) => boolean;
  rename: (entry: Entry) => void;
  move: (entry: Entry) => void;
  remove: (entry: Entry) => void;
  share: (file: IndexedFile) => void;
  history: (file: IndexedFile) => void;
  copyLink: (file: IndexedFile) => void;
  fork: (file: IndexedFile, into?: string) => void;
  closeWeb: (file: IndexedFile) => void;
  putBack: (file: TrashedFile) => void;
  /** Puts a file or a folder on Alto's Home, as an icon among the apps' that opens it. */
  addToHome: (entry: Entry) => void;
  emptyTrash: () => void;
  /** New folder and New file, where this place takes them. */
  newFolder: (() => void) | undefined;
  newFile: (() => void) | undefined;
  dragOf: (entry: Entry) => HTMLAttributes<HTMLElement>;
  dropOn: (id: string, host: string, folder: string) => HTMLAttributes<HTMLElement>;
}

export const BrowseContext = createContext<Browse | null>(null);
export function useBrowse() {
  const browse = useContext(BrowseContext);
  if (!browse) throw new Error("useBrowse is for what is inside Browse");
  return browse;
}

// --- What a thing looks like and says

/** A folder, or a file as its app's icon: the app's first letter when it has none. */
export function Glyph({ entry, size }: { entry: Entry; size: number }) {
  if (entry.kind === "folder")
    return (
      <span className="glyph" style={{ width: size, height: size }}>
        <Icon name={Folder01Icon} size={Math.round(size * 0.84)} />
      </span>
    );
  const { name, icon } = entry.file.app;
  if (icon) return <img className="glyph" src={icon} alt="" width={size} height={size} draggable={false} />;
  return (
    <span className="glyph is-letter" style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.44)), borderRadius: Math.round(size * 0.26) }} aria-hidden>
      {[...name][0]?.toUpperCase()}
    </span>
  );
}

/** A file's name, with its app's extension after it: for show, never part of the name. */
function Name({ entry }: { entry: Entry }) {
  const ext = entry.kind === "file" ? entry.file.app.ext : undefined;
  return (
    <>
      {entry.name}
      {ext && <span className="ext">.{ext}</span>}
    </>
  );
}

/** Who a shared file is shared with, and a link when one opens it; only that it is shared, where its host says neither. */
function SharedMark({ entry }: { entry: Entry }) {
  if (entry.kind !== "file" || !entry.file.shared) return null;
  const shared = peopleIn(entry.file);
  const link = hasLink(entry.file);
  return (
    <>
      {shared && <AvatarGroup label={`Shared, ${shared.count} ${shared.count === 1 ? "person" : "people"}`} people={shared.people} count={shared.count} max={4} size={20} />}
      {(link || !shared) && (
        <span className={cx("shared-mark", link && "is-link")} role="img" aria-label={link ? "Shared by link" : "Shared"}>
          <Icon name={link ? Link01Icon : UserMultipleIcon} size={14} />
        </span>
      )}
    </>
  );
}

const kindOf = (entry: Entry) => (entry.kind === "folder" ? "Folder" : entry.kind === "file" ? fileKind(entry.file) : entry.file.app.name);
const openedOf = (entry: Entry) => (entry.kind === "file" && entry.file.at !== undefined ? ago(entry.file.at) : "");
const sizeOf = (index: FileIndex, entry: Entry) => (entry.kind === "folder" ? items(countIn(index, entry.folder)) : entry.kind === "file" && entry.file.size !== undefined ? formatSize(entry.file.size) : "");
const leftOf = (file: TrashedFile) => {
  const days = daysLeft(file.purgeAt);
  return `${days} ${days === 1 ? "day" : "days"}`;
};

/** The line under a name where there are no columns: on a tile, and in a list on a narrow page. */
function metaOf(b: Browse, entry: Entry, short: boolean): string {
  const index = b.index!;
  if (entry.kind === "trashed") return short ? entry.file.app.name : `Deleted ${ago(entry.file.deleted)}, ${leftOf(entry.file)} left`;
  if (entry.kind === "folder") return sizeOf(index, entry);
  if (b.query) return whereFile(index, entry.file);
  return short ? fileKind(entry.file) : [fileKind(entry.file), sizeOf(index, entry), openedOf(entry)].filter(Boolean).join(" · ");
}

// --- What can be done with a thing: the same rows in the menu of a right press and in the bar's More.

export function SortItems() {
  const b = useBrowse();
  return SORTS.map((s) => (
    <Item key={s.value} checked={b.sort === s.value} onSelect={() => b.setSort(s.value)}>
      {s.label}
    </Item>
  ));
}

/** Shows the Info panel about what is selected. */
function InfoItem({ select }: { select: string }) {
  const b = useBrowse();
  const panels = usePanels();
  return (
    <Item
      icon={InformationCircleIcon}
      onSelect={() => {
        b.select(select);
        if (!panels.isOpen("right")) panels.toggle("right");
      }}
    >
      Get info
    </Item>
  );
}

export function EntryItems({ entry }: { entry: Entry }) {
  const b = useBrowse();
  const index = b.index!;
  if (entry.kind === "trashed")
    return (
      <>
        <Item icon={Undo02Icon} onSelect={() => b.putBack(entry.file)}>Put back</Item>
        <InfoItem select={entry.id} />
        <Line />
        <Item icon={Delete02Icon} danger shortcut="mod+delete" onSelect={() => b.remove(entry)}>Delete forever…</Item>
      </>
    );
  if (entry.kind === "folder")
    return (
      <>
        <Item icon={ArrowUpRight01Icon} shortcut="enter" onSelect={() => b.open(entry)}>Open</Item>
        <InfoItem select={entry.id} />
        <Item icon={Home01Icon} onSelect={() => b.addToHome(entry)}>Add to Home</Item>
        <Line />
        <Item icon={Edit02Icon} shortcut="f2" onSelect={() => b.rename(entry)}>Rename…</Item>
        <Item icon={FolderExportIcon} onSelect={() => b.move(entry)}>Move to…</Item>
        <Line />
        <Item icon={Delete02Icon} danger shortcut="mod+delete" onSelect={() => b.remove(entry)}>Delete</Item>
      </>
    );
  const f = entry.file;
  const owner = ownsFile(index, f);
  const inCloud = f.host === "cloud" && !f.install && !f.workspace;
  const elsewhere = !samePlace(b.place, placeOf(index, f)) || !!b.query;
  return (
    <>
      <Item icon={ArrowUpRight01Icon} shortcut="enter" onSelect={() => b.open(entry)}>Open in {f.app.name}</Item>
      {elsewhere && <Item icon={Folder01Icon} onSelect={() => b.go(placeOf(index, f), entry.id)}>Show in folder</Item>}
      <InfoItem select={entry.id} />
      <Item icon={Home01Icon} onSelect={() => b.addToHome(entry)}>Add to Home</Item>
      <Line />
      {b.canRename(entry) && <Item icon={Edit02Icon} shortcut="f2" onSelect={() => b.rename(entry)}>Rename…</Item>}
      {canMove(index, f) && <Item icon={FolderExportIcon} onSelect={() => b.move(entry)}>Move to…</Item>}
      {/* A copy on its host: a duplicate, or into a fork of its app on this device (Alto asks before that one). */}
      {owner && inCloud && <Item icon={Copy01Icon} onSelect={() => b.fork(f)}>Duplicate</Item>}
      {f.history && <Item icon={HistoryIcon} onSelect={() => b.history(f)}>History…</Item>}
      {f.forks?.map((fork) => (
        <Item key={fork.did} icon={GitForkIcon} onSelect={() => b.fork(f, fork.did)}>Fork into {fork.name}…</Item>
      ))}
      {(inCloud || f.url || f.openWeb) && <Line />}
      {inCloud && <Item icon={UserAdd01Icon} onSelect={() => b.share(f)}>Share…</Item>}
      {f.url && <Item icon={Link01Icon} onSelect={() => b.copyLink(f)}>Copy link</Item>}
      {f.openWeb && <Item icon={SquareLock02Icon} onSelect={() => b.closeWeb(f)}>Close to the web</Item>}
      <Line />
      {/* Alto asks first, saying what Delete does to this file: Trash, for good, or only off this view. */}
      <Item icon={Delete02Icon} danger shortcut="mod+delete" onSelect={() => b.remove(entry)}>Delete…</Item>
    </>
  );
}

/** A right press on the place itself, between its things. */
function PlaceItems() {
  const b = useBrowse();
  return (
    <>
      {b.newFolder && <Item icon={FolderAddIcon} onSelect={b.newFolder}>New folder</Item>}
      {b.newFile && <Item icon={FileAddIcon} onSelect={b.newFile}>New file…</Item>}
      {(b.newFolder || b.newFile) && <Line />}
      {(b.query || (b.place.at !== "recents" && b.place.at !== "trash")) && (
        <Sub icon={SortByDown02Icon} label="Sort by" width={180}>
          <SortItems />
        </Sub>
      )}
      <InfoItem select="" />
      {b.place.at === "trash" && b.trash.length > 0 && (
        <>
          <Line />
          <Item icon={Delete02Icon} danger onSelect={b.emptyTrash}>Empty Trash…</Item>
        </>
      )}
    </>
  );
}

// --- One thing in a view

/**
 * What makes an element one of the pane's things. `column`: in the columns, the folder its column lists: a press on a
 * row of another column goes to that column's folder, with the row selected. `tapPicks`: a tap selects on a touch screen
 * too, where the view has another way to open.
 */
function useOption(entry: Entry, lead: boolean, { column, tapPicks }: { column?: string; tapPicks?: boolean } = {}) {
  const b = useBrowse();
  const panels = usePanels();
  const narrow = useNarrow();
  const on = b.selected === entry.id;
  const pick = () => {
    if (on) return;
    if (column === undefined || b.place.at !== "folder" || column === b.place.folder) b.select(entry.id);
    else b.go({ at: "folder", host: b.place.host, folder: column }, entry.id);
  };
  return {
    role: "option",
    "data-id": entry.id,
    tabIndex: lead ? 0 : -1,
    "aria-selected": on,
    "data-over": b.over === entry.id || undefined,
    onClick: (e: MouseEvent<HTMLElement>) => {
      if (touch && !tapPicks && entry.kind !== "trashed") return b.open(entry);
      pick();
      e.currentTarget.focus({ preventScroll: true });
      // On a narrow page the panel is a sheet, over the gallery's own large one.
      if (entry.kind !== "folder" && !panels.isOpen("right") && !(narrow && b.view === "gallery")) panels.toggle("right");
    },
    onFocus: (e: { target: EventTarget; currentTarget: EventTarget }) => void (e.target === e.currentTarget && pick()),
    ...b.dragOf(entry),
    ...(entry.kind === "folder" ? b.dropOn(entry.id, entry.folder.host, entry.folder.id) : {}),
  } as const;
}

/**
 * A double press opens the thing its first press was on. The first one opens the Info panel, which can move something
 * else, or a sheet, under the second.
 */
function useDoublePress() {
  const b = useBrowse();
  const now = useRef(b);
  now.current = b;
  useEffect(() => {
    let first: { entry: Entry; x: number; y: number; at: number } | undefined;
    let opened = false;
    // As it goes down, before a sheet's backdrop takes it: there it is never a click, or a second one.
    const down = (e: PointerEvent) => {
      opened = !!first && e.button === 0 && e.timeStamp - first.at < 500 && Math.hypot(e.clientX - first.x, e.clientY - first.y) < 6;
      if (!opened) return;
      e.preventDefault();
      e.stopPropagation();
      now.current.open(first!.entry);
      first = undefined;
    };
    const press = (e: globalThis.MouseEvent) => {
      if (opened) return e.preventDefault(), e.stopPropagation();
      const at = e.target as Element;
      const id = !at.closest("button, a") && at.closest<HTMLElement>(".pane [data-id]")?.dataset.id;
      const { entries, index } = now.current;
      const entry = id ? (entries.find((one) => one.id === id) ?? (index && entryOf(index, id))) : undefined;
      first = entry && { entry, x: e.clientX, y: e.clientY, at: e.timeStamp };
    };
    addEventListener("pointerdown", down, true);
    addEventListener("click", press, true);
    return () => (removeEventListener("pointerdown", down, true), removeEventListener("click", press, true));
  }, []);
}

/** The one thing in the tab order: the selected one when it is among these, else the first. */
const leadOf = (entries: Entry[], selected: string) => (entries.some((e) => e.id === selected) ? selected : entries[0]?.id);

function Tile({ entry, lead }: { entry: Entry; lead: boolean }) {
  const b = useBrowse();
  return (
    <div className="tile" {...useOption(entry, lead)}>
      <Glyph entry={entry} size={48} />
      <span className="tile-name">
        <Name entry={entry} />
      </span>
      <span className="tile-meta">{metaOf(b, entry, true)}</span>
    </div>
  );
}

function Tiles() {
  const b = useBrowse();
  const lead = leadOf(b.entries, b.selected);
  return (
    <ScrollFade className="pane-scroll">
      <div className="tiles" role="listbox" aria-label={b.query ? "Files found" : placeName(b.index, b.place)}>
        {b.entries.map((entry) => (
          <Tile key={entry.id} entry={entry} lead={entry.id === lead} />
        ))}
      </div>
    </ScrollFade>
  );
}

function Row({ entry, lead }: { entry: Entry; lead: boolean }) {
  const b = useBrowse();
  const index = b.index!;
  const cells = entry.kind === "trashed" ? [entry.file.app.name, ago(entry.file.deleted), leftOf(entry.file)] : [b.query && entry.kind === "file" ? whereFile(index, entry.file) : kindOf(entry), sizeOf(index, entry), openedOf(entry)];
  return (
    <div className="row" {...useOption(entry, lead)}>
      <span className="row-name">
        <Glyph entry={entry} size={20} />
        <span className="row-words">
          <span className="row-title">
            <span>
              <Name entry={entry} />
            </span>
            <SharedMark entry={entry} />
          </span>
          <span className="row-meta">{metaOf(b, entry, false)}</span>
        </span>
      </span>
      {cells.map((cell, i) => (
        <span key={i} className="row-cell">
          {cell}
        </span>
      ))}
    </div>
  );
}

function Rows() {
  const b = useBrowse();
  const lead = leadOf(b.entries, b.selected);
  const trash = b.place.at === "trash" && !b.query;
  // Recents are newest first whatever the order chosen, and Trash is newest first too.
  const sorted = trash ? undefined : b.place.at === "recents" && !b.query ? "date" : b.sort;
  const heads: [string, SortBy | undefined][] = trash
    ? [["Name", undefined], ["Kind", undefined], ["Deleted", undefined], ["Gone for good in", undefined]]
    : [["Name", "name"], b.query ? ["Where", undefined] : ["Kind", "kind"], ["Size", "size"], ["Opened", "date"]];
  const fixed = trash || (b.place.at === "recents" && !b.query);
  return (
    <div className="rows" data-found={!!b.query || undefined}>
      <div className="rows-head">
        {heads.map(([label, by]) =>
          by && !fixed ? (
            <button key={label} type="button" aria-pressed={sorted === by} onClick={() => b.setSort(by)}>
              {label}
              {sorted === by && <Icon name="chevron-down" size={14} />}
            </button>
          ) : (
            <span key={label} data-on={(by && sorted === by) || undefined}>
              {label}
            </span>
          ),
        )}
      </div>
      <ScrollFade className="pane-scroll">
        <div className="rows-body" role="listbox" aria-label={b.query ? "Files found" : placeName(b.index, b.place)}>
          {b.entries.map((entry) => (
            <Row key={entry.id} entry={entry} lead={entry.id === lead} />
          ))}
        </div>
      </ScrollFade>
    </div>
  );
}

function ColumnRow({ entry, lead, column, open }: { entry: Entry; lead: boolean; column?: string; open?: boolean }) {
  return (
    <div className="column-row" data-open={open || undefined} {...useOption(entry, lead, { column })}>
      <Glyph entry={entry} size={20} />
      <span>
        <Name entry={entry} />
      </span>
      {entry.kind === "folder" && <Icon name="chevron-right" size={14} />}
    </div>
  );
}

/**
 * Columns: the host's top, then each folder on the way down to this one, then what the selected thing holds: a folder's
 * things. A place with no folders to go down (Recents, Shared, Trash, what Search
 * found) is one column of its things.
 */
function Columns() {
  const b = useBrowse();
  const index = b.index!;
  const place = b.place.at === "folder" && !b.query ? b.place : undefined;
  const levels = place ? ["", ...pathTo(index, place.host, place.folder).map((d) => d.id)] : [];
  const picked = b.picked;
  const next = place && picked?.kind === "folder" && picked.folder.host === place.host && picked.folder.parent === place.folder ? picked.folder.id : undefined;
  const all = next === undefined ? levels : [...levels, next];
  const here = place ? folderEntries(index, place.host, place.folder, b.sort) : b.entries;
  const lead = leadOf(here, b.selected);
  // Its right end is where the person is: it comes into view as they go deeper.
  const node = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scroller = node.current?.firstElementChild;
    scroller?.scrollTo({ left: scroller.scrollWidth, behavior: "smooth" });
  }, [all.length, picked?.id]);
  // And stays there as the Info panel takes its room.
  useEffect(() => {
    const scroller = node.current?.firstElementChild;
    if (!scroller) return;
    const sizes = new ResizeObserver(() => scroller.scrollTo({ left: scroller.scrollWidth }));
    sizes.observe(scroller);
    return () => sizes.disconnect();
  }, []);
  return (
    <div className="columns" ref={node}>
      <ScrollFade x>
        {!place && (
          <div className="column" role="listbox" aria-label={b.query ? "Files found" : placeName(index, b.place)}>
            {here.map((entry) => (
              <ColumnRow key={entry.id} entry={entry} lead={entry.id === lead} />
            ))}
          </div>
        )}
        {place && all.map((folder, i) => {
          const list = folder === place.folder ? here : folderEntries(index, place.host, folder, b.sort);
          const id = `column:${folder}`;
          return (
            <div key={i} className="column" role="listbox" aria-label={folder ? (index.folders.find((d) => d.host === place.host && d.id === folder)?.name ?? "") : hostLabel(index, place.host)} data-over={b.over === id || undefined} {...b.dropOn(id, place.host, folder)}>
              {list.map((entry) => (
                <ColumnRow key={entry.id} entry={entry} lead={entry.id === lead} column={folder} open={entry.kind === "folder" && entry.folder.id === all[i + 1]} />
              ))}
              {!list.length && <p className="column-none">Empty</p>}
            </div>
          );
        })}
      </ScrollFade>
    </div>
  );
}

function Thumb({ entry, lead, shown }: { entry: Entry; lead: boolean; shown: boolean }) {
  return (
    <div className="thumb" data-open={shown || undefined} {...useOption(entry, lead, { tapPicks: true })}>
      <Glyph entry={entry} size={40} />
      <span>
        <Name entry={entry} />
      </span>
    </div>
  );
}

/** A gallery: the selected thing large, the first one until there is one, over a strip of everything here. */
function Gallery() {
  const b = useBrowse();
  const lead = leadOf(b.entries, b.selected);
  const shown = b.entries.find((e) => e.id === lead)!;
  // The strip keeps what is shown in sight.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector("[data-open]")?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
  }, [lead]);
  return (
    <div className="gallery">
      <div className="gallery-stage" data-id={shown.id}>
        <Glyph entry={shown} size={144} />
        <h3>
          <Name entry={shown} />
        </h3>
        <p>{metaOf(b, shown, false)}</p>
        <SharedMark entry={shown} />
        <button type="button" className="outline-btn" onClick={() => (shown.kind === "trashed" ? b.putBack(shown.file) : b.open(shown))}>
          {shown.kind === "trashed" ? "Put back" : "Open"}
        </button>
      </div>
      <div className="gallery-strip" ref={strip}>
        <ScrollFade x>
          <div className="thumbs" role="listbox" aria-orientation="horizontal" aria-label={b.query ? "Files found" : placeName(b.index, b.place)}>
            {b.entries.map((entry) => (
              <Thumb key={entry.id} entry={entry} lead={entry.id === lead} shown={entry.id === lead} />
            ))}
          </div>
        </ScrollFade>
      </div>
    </div>
  );
}

// --- The Info panel: what a thing looks like, then what there is to say about it.

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);
const sentence = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1);
const ROLES = { owner: "Owner", editor: "Can edit", viewer: "Can view" };

/** Whether a menu or a dialog that `slot` isn't in is open. */
function useCovered(slot: RefObject<HTMLElement | null>) {
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    const look = () => setCovered([...document.querySelectorAll(".menu:popover-open, dialog[open]")].some((over) => !over.contains(slot.current)));
    // One taken out of the page while it is open says nothing as it goes.
    const gone = new MutationObserver(look);
    gone.observe(document.body, { childList: true, subtree: true, attributeFilter: ["open"] });
    document.addEventListener("toggle", look, true);
    look();
    return () => (gone.disconnect(), document.removeEventListener("toggle", look, true));
  }, [slot]);
  return covered;
}

/**
 * The file itself, live and read-only, in its own app. Alto lays that app's page over this one, so it steps aside for a
 * menu or a dialog, and it starts once the panel is still and the person has stopped on the file.
 */
function LiveFile({ url }: { url: string }) {
  const slot = useRef<HTMLDivElement>(null);
  const covered = useCovered(slot);
  useEffect(() => {
    let shown: { remove(): void } | undefined;
    const start = setTimeout(() => (shown = alto.embedFile(slot.current!, url)), 350);
    return () => (clearTimeout(start), shown?.remove());
  }, [url]);
  return <div ref={slot} className="preview-live" hidden={covered} />;
}

/** The Info panel. The preview stays at its top, and what there is to say scrolls under it. */
export function Info() {
  const b = useBrowse();
  const open = usePanels().isOpen("right");
  const entry = b.picked;
  const url = entry?.kind === "file" ? liveUrl(entry.file) : undefined;
  return (
    <div className="info">
      {entry && (
        <div className="preview">
          <Glyph entry={entry} size={72} />
          {open && url && <LiveFile key={url} url={url} />}
        </div>
      )}
      <ScrollFade className="info-about">
        <About entry={entry} />
      </ScrollFade>
    </div>
  );
}

/** With no entry it is about the place. */
function About({ entry }: { entry: Entry | undefined }) {
  const b = useBrowse();
  const index = b.index;
  if (!index) return null;
  if (!entry) {
    const place = b.place;
    const above = place.at === "folder" && place.folder ? whereIs(index, place.host, index.folders.find((d) => d.host === place.host && d.id === place.folder)?.parent ?? "") : undefined;
    return (
      <div className="about">
        <span className="glyph" style={{ width: 64, height: 64 }}>
          <Icon name={place.at === "recents" ? Clock01Icon : place.at === "shared" ? UserMultipleIcon : place.at === "trash" ? Delete02Icon : Folder01Icon} size={54} />
        </span>
        <h3>{b.query ? "Search" : placeName(index, place)}</h3>
        <p>{b.query ? `${b.entries.length} found` : items(b.entries.length)}</p>
        {above && !b.query && (
          <dl>
            <Fact name="Where">{above}</Fact>
          </dl>
        )}
      </div>
    );
  }
  const head = (
    <h3>
      <Name entry={entry} />
    </h3>
  );
  if (entry.kind === "trashed") {
    const t = entry.file;
    return (
      <div className="about">
        {head}
        <p>{t.app.name}</p>
        <button type="button" className="outline-btn" onClick={() => b.putBack(t)}>
          Put back
        </button>
        <dl>
          <Fact name="Where">Trash, from {hostLabel(index, t.host)}</Fact>
          <Fact name="Deleted">{sentence(ago(t.deleted))}</Fact>
          <Fact name="Gone for good">In {leftOf(t)}</Fact>
        </dl>
      </div>
    );
  }
  if (entry.kind === "folder") {
    const d = entry.folder;
    return (
      <div className="about">
        {head}
        <p>Folder · {items(countIn(index, d))}</p>
        <button type="button" className="solid-btn" onClick={() => b.open(entry)}>
          Open
        </button>
        <dl>
          <Fact name="Where">{whereIs(index, d.host, d.parent)}</Fact>
        </dl>
      </div>
    );
  }
  const f = entry.file;
  const shared = sharing(f);
  const within = peopleIn(f);
  return (
    <div className="about">
      {head}
      <p>{[f.app.name, f.size !== undefined && formatSize(f.size)].filter(Boolean).join(" · ")}</p>
      <button type="button" className="solid-btn" onClick={() => b.open(entry)}>
        Open
      </button>
      <dl>
        <Fact name="Where">{whereFile(index, f)}</Fact>
        {f.at !== undefined && <Fact name="Opened">{sentence(ago(f.at))}</Fact>}
        {shared && <Fact name="Sharing">{sentence(shared)}</Fact>}
        {f.role && !within?.people.some((p) => p.you) && <Fact name="You">{ROLES[f.role]}</Fact>}
        {f.workspace !== undefined && <Fact name="Holds">{f.workspace} {f.workspace === 1 ? "file" : "files"}</Fact>}
        {f.install && <Fact name="App">{f.app.name} isn't on this device yet. Opening the file gets it.</Fact>}
        {f.url && (
          <Fact name="Link">
            <span className="about-link">
              <span>{f.url}</span>
              <CopyButton text={f.url} label="Copy link" />
            </span>
          </Fact>
        )}
      </dl>
      {within && (
        <section className="about-people">
          <h4>People</h4>
          <ul aria-label="People">
            {within.people.map((p, i) => (
              <li key={i}>
                <Avatar name={p.name} image={p.image} size={24} />
                <span>
                  {p.name}
                  {p.you && <small> (you)</small>}
                </span>
                <small>{ROLES[p.role]}</small>
              </li>
            ))}
          </ul>
          {within.count > within.people.length && <p>And {within.count - within.people.length} more</p>}
        </section>
      )}
    </div>
  );
}

// --- The pane

/** The thing an arrow, Home or End goes to from `from`, as its view lays them out: on tiles, up and down go a row; a gallery's strip is one row. */
function optionFrom(from: HTMLElement, key: string): HTMLElement | undefined {
  const list = from.closest<HTMLElement>("[role=listbox]");
  if (!list) return;
  const all = [...list.querySelectorAll<HTMLElement>("[role=option]")];
  const at = all.indexOf(from);
  if (list.classList.contains("thumbs")) return { ArrowLeft: all[at - 1], ArrowRight: all[at + 1], Home: all[0], End: all.at(-1) }[key];
  const across = list.classList.contains("tiles") ? getComputedStyle(list).gridTemplateColumns.split(" ").length : 1;
  const to: Record<string, number> = { ArrowUp: at - across, ArrowDown: at + across, Home: 0, End: all.length - 1, ...(across > 1 ? { ArrowLeft: at - 1, ArrowRight: at + 1 } : {}) };
  return key in to ? all[to[key]!] : undefined;
}

function PaneSkeleton({ view }: { view: View }) {
  const n = Array.from({ length: 8 }, (_, i) => i);
  if (view === "icons")
    return (
      <div className="tiles">
        {n.map((i) => (
          <div key={i} className="tile">
            <Skeleton width={48} height={48} radius={12} />
            <Skeleton width={56 + (i % 3) * 12} />
          </div>
        ))}
      </div>
    );
  if (view === "gallery")
    return (
      <div className="gallery">
        <div className="gallery-stage">
          <Skeleton width={144} height={144} radius={36} />
          <Skeleton width={120} />
        </div>
        <div className="gallery-strip">
          <div className="thumbs">
            {n.map((i) => (
              <div key={i} className="thumb">
                <Skeleton width={40} height={40} radius={10} />
                <Skeleton width={48} />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  return (
    <div className="rows">
      <div className="rows-body">
        {n.map((i) => (
          <div key={i} className="row">
            <span className="row-name">
              <Skeleton width={20} height={20} radius={6} />
              <Skeleton width={96 + (i % 3) * 40} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** A place with nothing in it: one line on what goes there, beside what adds it. */
function Nothing() {
  const b = useBrowse();
  const place = b.place;
  const index = b.index!;
  // A host still being asked, or out of reach, isn't empty.
  if ((place.at === "trash" && !b.query && !b.trashRead) || missingFrom(index, place, b.query, "loading").length) return <p>Loading…</p>;
  const unreachable = missingFrom(index, place, b.query, "unreachable").map((h) => h.label);
  if (place.at === "trash" && !b.query && b.trashFailed && !unreachable.length) unreachable.push(hostLabel(index, "cloud"));
  if (unreachable.length)
    return (
      <>
        <p>
          {b.query && `Nothing found so far for “${b.query}”. `}Couldn't list the files on {new Intl.ListFormat("en").format(unreachable)}.
        </p>
        <button type="button" className="outline-btn" onClick={b.load}>
          Try again
        </button>
      </>
    );
  if (b.query) return <p>No files match “{b.query.trim()}”. Search looks at names, not at what is in files.</p>;
  if (place.at === "recents") return <p>Files you open show up here.</p>;
  if (place.at === "shared") return <p>Files shared with you, and the ones you share, show up here.</p>;
  if (place.at === "trash") return <p>Trash is empty.</p>;
  return (
    <>
      <p>{place.folder ? "This folder is empty." : `No files on ${placeName(b.index, place)} yet.`}</p>
      {b.newFile && (
        <button type="button" className="outline-btn" onClick={b.newFile}>
          New file
        </button>
      )}
    </>
  );
}

export function Pane({ skeleton }: { skeleton: View }) {
  const b = useBrowse();
  useDoublePress();
  /** A right press selects the thing it was on, as a press does, or none: the menu is about what is selected. */
  const pick = (target: EventTarget | null | undefined) => {
    if (!(target instanceof Element)) return;
    const on = target.closest<HTMLElement>("[data-id]");
    if (on?.dataset.id === b.selected) return;
    // Its focus selects it, and in the columns goes to its column's folder.
    flushSync(() => {
      // The gallery's large one takes no focus.
      if (on?.role !== "option") b.select(on?.dataset.id ?? "");
      else on.focus({ preventScroll: true });
    });
  };
  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    const from = e.target as HTMLElement;
    if (from.getAttribute("role") !== "option") return;
    const mod = e.metaKey || e.ctrlKey;
    const entry = b.picked;
    const done = () => (e.preventDefault(), e.stopPropagation());
    if (e.key === "Enter" || (mod && e.key === "ArrowDown")) return entry && (done(), b.open(entry), entry.kind === "folder" && b.focusSoon());
    if (e.key === "F2") return entry && b.canRename(entry) && (done(), b.rename(entry));
    if (e.key === "Delete" || (mod && e.key === "Backspace")) return entry && (done(), b.remove(entry));
    if (mod || e.altKey) return;
    const to = optionFrom(from, e.key);
    if (to) return done(), to.focus();
    if (b.view !== "columns") return;
    // In the columns, right goes into the selected folder and left goes back out of this one.
    if (e.key === "ArrowRight" && entry?.kind === "folder") done(), b.open(entry), b.focusSoon();
    else if (e.key === "ArrowLeft" && !b.query && b.place.at === "folder" && b.place.folder) done(), b.up(), b.focusSoon();
  }
  const here = b.place.at === "folder" && !b.query ? b.place : undefined;
  return (
    <div className="pane-frame">
      {b.failed ? (
        <div className="alone" role="alert">
          <p>{b.failed}</p>
          <button type="button" className="outline-btn" onClick={b.load}>
            Try again
          </button>
        </div>
      ) : (
        <SkeletonReveal loading={!b.index} skeleton={<PaneSkeleton view={skeleton} />}>
          {b.index && (
            <MenuRoot onOpenChange={(open, { event }) => void (open && pick(event?.target))}>
              <MenuContextTrigger
                className="pane"
                data-over={(here && b.over === "pane") || undefined}
                onContextMenuCapture={(e) => pick(e.target)}
                onKeyDown={onKeyDown}
                // A press between the things selects none.
                onClick={(e: MouseEvent) => void ((e.target as Element).closest("[data-id], button, a") || b.select(""))}
                {...(here && b.view !== "columns" ? b.dropOn("pane", here.host, here.folder) : {})}
              >
                {!b.entries.length && !(here && b.view === "columns") ? (
                  <div className="alone">
                    <Nothing />
                  </div>
                ) : b.view === "icons" ? (
                  <Tiles />
                ) : b.view === "list" ? (
                  <Rows />
                ) : b.view === "gallery" ? (
                  <Gallery />
                ) : (
                  <Columns />
                )}
              </MenuContextTrigger>
              <MenuContent className="menu" aria-label={b.picked?.name ?? placeName(b.index, b.place)} style={{ width: 220 }}>
                {b.picked ? <EntryItems entry={b.picked} /> : <PlaceItems />}
              </MenuContent>
            </MenuRoot>
          )}
        </SkeletonReveal>
      )}
    </div>
  );
}

/** What a drag carries: a file or a folder, by what its host calls it. */
export const DRAG = "application/x-alto-file";
export type Dragged = { kind: "file" | "folder"; key: string; host: string };
export const dragged = (e: DragEvent): Dragged | undefined => {
  const raw = e.dataTransfer.getData(DRAG);
  return raw ? (JSON.parse(raw) as Dragged) : undefined;
};
