// What is in the place Browse is at, five ways: icons, a list, a table, columns that go a folder deeper to the right, and a
// gallery, one thing large over a strip of them all. A press selects, and shows a file in the Info panel; a double press opens (one
// press on a touch screen), and a right press or a long one opens what can be done.
// The arrow keys move through them; only one is in the tab order.
import {
  ArrowDown02Icon,
  ArrowLeft02Icon,
  ArrowRight02Icon,
  ArrowUp02Icon,
  ArrowUpRight01Icon,
  Cancel01Icon,
  CloudIcon,
  Copy01Icon,
  CursorRectangleSelection01Icon,
  DashboardSquareAddIcon,
  Delete02Icon,
  Download01Icon,
  Edit02Icon,
  PinIcon,
  FileAddIcon,
  Files01Icon,
  FilterIcon,
  Folder01Icon,
  FolderAddIcon,
  FolderExportIcon,
  GalleryThumbnailsIcon,
  GitForkIcon,
  LayoutTopIcon,
  GridViewIcon,
  HardDriveIcon,
  Home01Icon,
  InformationCircleIcon,
  LaptopIcon,
  LayoutTable01Icon,
  LayoutThreeColumnIcon,
  LibraryIcon,
  Link01Icon,
  ListViewIcon,
  Logout03Icon,
  MoreHorizontalIcon,
  Search01Icon,
  ServerStack01Icon,
  SmartPhone01Icon,
  SortByDown02Icon,
  SquareLock02Icon,
  TableIcon,
  Undo02Icon,
  UserAdd01Icon,
  UserMultipleIcon,
  ViewOffIcon,
  PackageIcon,
  Upload04Icon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { alto, type FileIndex, type IndexedFile, type IndexedFolder, type TrashedFile } from "@alto-os/sdk";
import { Menu as MenuRoot, MenuContent, MenuContextTrigger } from "@ui-sdk/react/menu";
import { ago } from "alto-ui/ago";
import { channelName, AppInfo, AppInfoSkeleton, AppPicture, DOES, Fact, Facts, Part, PartSkeleton, Picture, Plate, STATES, SandboxSkeleton, Source, type Thing, Things, Tools, Verified, When, Words, connectsBy, mayIcon, sentence } from "alto-ui/app-info";
import { logoOf } from "alto-ui/app-info/logos";
import { startsOn, toolCount, toolName, toolsKnown, eventsKnown, canSay, saidOf, isVerified, type AppConnection, type AppPermission, type ListedApp, type Told } from "alto-ui/app-info/says";
import { eventIcon, toolIcon } from "alto-ui/app-info/tool-icons";
import { Avatar, AvatarGroup, Checkbox, cx, Icon, IconButton, Item, LikeButton, LikeIcon, Line, ScrollFade, Menu, MODAL, Skeleton, SkeletonReveal, Sub, Switch, Tip, useNarrow, type AnyIcon, type Face } from "alto-ui/kit";
import { drivePicture, folderPicture } from "alto-ui/folder";
import { chooses, useMarquee } from "alto-ui/marquee";
import { usePanels } from "alto-ui/kit/panels";
import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type HTMLAttributes, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type RefObject, type WheelEvent } from "react";
import { createPortal, flushSync } from "react-dom";
import { radioKeys } from "alto-ui/keys";
import { nameParts, shownExtension } from "alto-ui/file-kinds";
import { canMove, canShare, daysLeft, fileKind, formatSize, isDraft, ownsFile, pathTo } from "alto-ui/files";
import { byShape, byTab, tabsIn, tabsOf, appAwaited, appFiles, appsOf, appUnlisted, authorOf, awaited, backTo, changedAt, hasTrash, opensInTrash, trashUnread, fromOf, countIn, countOf, downloadsFiles, exportable, dropsNot, dropWord, dropWordOf, entryOf, pinsIn, filesOf, filters, folderId, folderInOrder, groupsOf, hasLink, hostLabel, hostOf, isCounted, items, keepsLooks, seenAt, makesApps, homeable, movesAppsHome, saysFrom, movesNot, moveTargets, onHome, takesOffHome, NO_FILTER, peopleIn, placeName, holderOf, placeOf, roleOf, ROLES, samePlace, sharedTargets, sharingOf, sharingUnknown, type sortsOf, whereIs, accountOn, saysTools, unlisted, says, authorIn, updateWord, type Choices, type Entry, type FileEntry, type Filter, type FilterBy, type Order, type Place, type Shape, type SortBy, listsApps, picturedAt } from "./files";
import { FilePreview } from "./file-preview";

/** `cards`: the Default view, with a tab for each kind of thing. */
export type View = "cards" | "icons" | "list" | "table" | "columns" | "gallery";
/** What needs a page wide enough: on a narrower one they are the list. */
export const WIDE: View[] = ["table", "columns"];
export const VIEWS: { value: View; label: string; icon: AnyIcon }[] = [
  { value: "cards", label: "Default", icon: LayoutTopIcon },
  { value: "icons", label: "Icons", icon: GridViewIcon },
  { value: "list", label: "List", icon: ListViewIcon },
  { value: "table", label: "Table", icon: TableIcon },
  { value: "columns", label: "Columns", icon: LayoutThreeColumnIcon },
  { value: "gallery", label: "Gallery", icon: GalleryThumbnailsIcon },
];

/** A tap opens on a touch screen, where there is no double press. */
export const touch = matchMedia("(hover: none)").matches;

/** What a place is: Library, its Trash, or a host (the device in the person's hands, the cloud, a computer of someone's) and its folders. */
export function placeIcon(place: Place): AnyIcon {
  if (place.at !== "folder") return place.at === "trash" ? Delete02Icon : LibraryIcon;
  if (place.folder) return Folder01Icon;
  return place.host === "device" ? (touch ? SmartPhone01Icon : LaptopIcon) : place.host === "cloud" ? CloudIcon : ServerStack01Icon;
}

/** How many there are of what loads (Browse `had`). `kinds`: of each kind in the Default view, and how it draws them. `preview` and `sandbox`: whether what was selected had one. */
export type Had = { here: number; kinds?: { as: Shape; n: number }[]; preview: boolean; sandbox?: boolean };

/** What the page is showing, and what can be done with it. */
export interface Browse {
  index: FileIndex | undefined;
  trash: TrashedFile[];
  /** Trash couldn't be read. */
  trashFailed: boolean;
  /** Why the files couldn't be listed. */
  failed: string | undefined;
  place: Place;
  /** What is typed in Search. While there is any, `entries` are the apps, folders and files it finds, on every host. */
  query: string;
  /** What is shown: what the filter lets through, in order. */
  entries: Entry[];
  /** Where the found ones are that share a name with another, by id (files.ts namesakes). */
  namesakes: ReadonlyMap<string, string> | undefined;
  /** How many there are without the filter. */
  total: number;
  /** Why `total` isn't all there is: some of it is still on its way, or couldn't be read. */
  short: "waiting" | "unread" | undefined;
  /** Searches for what was typed. */
  find: (query: string) => void;
  selected: string;
  /** The selected thing, when it is one of `entries`. */
  picked: Entry | undefined;
  /** The selected things, when there are two or more: `selected` is "" then. */
  several: Entry[];
  /** The ids of all that is selected, one or several. */
  marked: string[];
  markedIds: ReadonlySet<string>;
  mark: (ids: string[]) => void;
  /** The view in use: a table and columns only on a page wide enough. */
  view: View;
  setView: (view: View) => void;
  /** What the things are in order of. What Search found is best match first. */
  order: Order;
  /** What it can be ordered by here. */
  sorts: ReturnType<typeof sortsOf>;
  setOrder: (order: Order) => void;
  /** A table's columns, as the person likes them. */
  columns: TableColumns;
  setColumns: (columns: TableColumns) => void;
  /** The page a table is on, from 0, how many it has and how many things are on one. */
  page: { at: number; of: number; size: number };
  turnTo: (page: number) => void;
  perPage: PageSize;
  setPerPage: (size: PageSize) => void;
  filter: Filter;
  setFilter: (filter: Filter) => void;
  /** What there is to filter by here. */
  choices: Choices[];
  /** What is here comes from folders everywhere, so each file says where it is instead of what. */
  gathered: boolean;
  /** The folder, crumb or column something is being dragged over. */
  over: string;
  load: () => void;
  /** To a place, with `select` selected there. */
  go: (place: Place, select?: string) => void;
  /** Library with one kind of thing, or with any (""), also from Trash. */
  showKind: (kind: string) => void;
  /** To the folder this one is in, with it selected. */
  up: () => void;
  select: (id: string) => void;
  /** The keyboard's focus goes to what is selected once the page has drawn, or to the first thing. */
  focusSoon: () => void;
  /** Done once what isn't opened here (a file, an app) is open, or has said why not. */
  open: (entry: Entry) => unknown;
  canRename: (entry: Entry) => boolean;
  rename: (entry: Entry) => void;
  move: (entry: Entry) => void;
  /** Into a folder on its host, by the folder's id. */
  moveTo: (entry: Entry, folder: string) => void;
  remove: (entry: Entry) => void;
  /** The same for several at once. */
  moveAll: (entries: Entry[]) => void;
  removeAll: (entries: Entry[]) => void;
  putBack: (files: TrashedFile[]) => void;
  emptyTrash: () => void;
  /** Puts them all on Home, or takes them off it. */
  homeAll: (entries: Entry[], on: boolean) => void;
  forkAll: (files: IndexedFile[]) => void;
  downloadAll: (files: IndexedFile[]) => void;
  copyLinks: (files: IndexedFile[]) => void;
  /** Makes an app the person's own, as another one: Alto asks first, and opens it. */
  forkApp: (app: ListedApp) => void;
  share: (file: IndexedFile) => void;
  copyLink: (file: IndexedFile) => void;
  fork: (file: IndexedFile, into?: string) => void;
  download: (file: IndexedFile) => void;
  closeWeb: (file: IndexedFile) => void;
  /** Puts a file or a folder on Alto's Home, as an icon among the apps' that opens it. */
  addToHome: (entry: Entry) => void;
  /** Takes it off: it stays where it is. */
  offHome: (entry: Entry) => void;
  /** Puts it in the Pinned of Alto's sidebar, or takes it out. */
  pin: (entry: Entry, on: boolean) => void;
  /** How many there were here when the page was last whole: for the shape of what is on its way. */
  had: Had;
  /** The files that were open in the right panel before a reload, by their ids, until they are listed. */
  coming: string[];
  /** The files open to use in the right panel, each a tab beside Info. */
  tabs: FileEntry[];
  /** The right panel's tabs by their ids, the one shown first, then by when each last was. Info is "". */
  shown: string[];
  showTab: (id: string) => void;
  openHere: (entry: FileEntry) => void;
  closeTab: (id: string) => void;
  /** Asks for a feed of the person's own for an app's updates. `done` throws why it can't be. */
  askFeed: (app: ListedApp, value: string, done: (url: string) => Promise<void>) => void;
  /** Asks for the dollars a day it may spend on AI. */
  askLimit: (app: ListedApp, value: string, done: (dollars: number) => Promise<void>) => void;
  /** New, on every page: in this folder, or at the top of the host that keeps folders. Undefined with no such host here. */
  newFolder: (() => void) | undefined;
  newFile: (() => void) | undefined;
  /** Asks for files from the person's computer, to put here. */
  pickFiles: (() => void) | undefined;
  /** Alto's New app dialog. */
  newApp: () => void;
  /** Library's alone, as it has every location's things. */
  newLocation: (() => void) | undefined;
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

/** A location's drive, a folder, or an app's icon, which its files have too. */
export function Glyph({ entry, size }: { entry: Entry; size: number }) {
  if (entry.kind === "folder") return <Picture src={folderPicture(entry.folder, undefined, size < 32)} size={size} />;
  if (entry.kind === "location") return <Picture src={drivePicture(size < 32 ? undefined : (placeIcon({ at: "folder", host: entry.folder.host, folder: "" }) as IconSvgElement))} size={size} />;
  if (entry.kind === "app") return <AppPicture app={entry.app} size={size} />;
  if (entry.kind === "draft") return <AppPicture app={entry.draft} size={size} />;
  return <AppPicture app={entry.file.app} size={size} />;
}

const extensionOf = (entry: Entry) => (entry.kind === "file" ? shownExtension(entry.file.app, entry.name) : undefined);
/** A file's name, with its app's extension after it: for show, never part of the name. */
function Name({ entry }: { entry: Entry }) {
  if (entry.kind !== "file") return entry.name;
  const { stem, ending, ext } = nameParts(entry.file.app, entry.name);
  return (
    <>
      {stem}
      <wbr />
      {ext ? <span className="ext">{ending}</span> : ending}
    </>
  );
}

/** A press on how many more there are, or in the list that opens, is none on the row. One on a face is. */
const ofRest = (e: MouseEvent) => void ((e.target as Element).closest("button, .pop") && e.stopPropagation());
/** Who a shared file is shared with, or only that it is, where its host doesn't say who. */
function SharedWith({ entry, lead }: { entry: Entry; lead?: boolean }) {
  if (entry.kind !== "file" || !entry.file.shared) return null;
  const shared = peopleIn(entry.file);
  if (shared)
    return (
      <span className="shared-with" onClick={ofRest} onPointerDown={ofRest} onContextMenu={ofRest}>
        <AvatarGroup label={`Shared, ${shared.count} ${shared.count === 1 ? "person" : "people"}`} people={shared.people.map((p) => ({ name: p.name, image: p.image, note: p.you ? "You" : ROLES[p.role] }))} count={shared.count} max={4} size={20} tabIndex={lead ? 0 : -1} />
      </span>
    );
  return hasLink(entry.file) ? null : "Shared";
}

const NONE = "None";
const counted = (n: number, what: string) => (n ? `${n} ${n === 1 ? what : `${what}s`}` : NONE);
/** The tools an app gives agents: the page reads them while its table shows (main.tsx). */
function ToolGroup({ app, lead }: { app: ListedApp; lead?: boolean }) {
  // One with no build has nothing to read.
  const n = app.soon ? null : toolCount(app);
  const all = (typeof n === "number" && toolsKnown(app)) || [];
  const faces = all.map((t): Face => ({ name: toolName(t), icon: toolIcon(t), note: t.does && DOES[t.does] }));
  return (
    <SkeletonReveal loading={n === undefined} skeleton={<GroupWait />}>
      {typeof n === "number" ? <IconGroup label={counted(n, "tool")} first={onceEach(faces)} all={faces} lead={lead} /> : null}
    </SkeletonReveal>
  );
}

/** The events it tells agents of, read with its tools. */
function EventGroup({ app, lead }: { app: ListedApp; lead?: boolean }) {
  const n = app.soon ? null : toolCount(app);
  const faces = eventsKnown(app).map((e): Face => ({ name: toolName(e), icon: eventIcon(e) }));
  return (
    <SkeletonReveal loading={n === undefined} skeleton={<GroupWait />}>
      {typeof n === "number" ? <IconGroup label={counted(faces.length, "event")} first={onceEach(faces)} all={faces} lead={lead} /> : null}
    </SkeletonReveal>
  );
}

/** Whether an app has a start page. */
function StartPage({ app }: { app: ListedApp }) {
  const has = startsOn(app);
  return has === undefined ? null : has ? "Yes" : "No";
}
/** A few faces or icons, on their way. */
const GroupWait = () => <Skeleton width={54} height={20} radius={10} />;
/** What is said of an app once it is asked (main.tsx), in a cell: nothing where it can't be said, or couldn't be read. */
function Says<W extends Told>({ what, app, width = 40, group, children }: { what: W; app: ListedApp; width?: number; group?: boolean; children: (now: NonNullable<ReturnType<typeof saidOf<W>>>) => ReactNode }) {
  const now = canSay(what, app) ? saidOf(what, app) : null;
  return (
    <SkeletonReveal loading={now === undefined} skeleton={group ? <GroupWait /> : <Words width={width} />}>
      {now ? children(now) : null}
    </SkeletonReveal>
  );
}
/** What an app is built with, or uses, as people are: a few of their icons, and a press opens them all. */
function IconGroup({ label, first, all, lead }: { label: string; first: Face[]; all: Face[]; lead?: boolean }) {
  if (!all.length)
    return (
      <span className="no-things" role="img" aria-label={NONE}>
        –
      </span>
    );
  return (
    <span className="things" onClick={ofRest} onPointerDown={ofRest} onContextMenu={ofRest}>
      <AvatarGroup label={label} people={first} count={all.length} max={4} size={20} list={all} tabIndex={lead ? 0 : -1} />
    </span>
  );
}
/** Each picture once, then each icon once, and only then the ones that look like one before. */
const onceEach = (faces: Face[]) => {
  const again = (f: Face) => faces.find((o) => (f.image ? o.image === f.image : !o.image && o.icon === f.icon)) !== f;
  const rank = (f: Face) => (again(f) ? 2 : f.image ? 0 : 1);
  return [...faces].sort((a, b) => rank(a) - rank(b));
};
/** The packages an app is built with. */
function Packages({ all, lead }: { all: { name: string; version: string }[]; lead?: boolean }) {
  const faces = all.map(({ name, version }): Face => ({ name, note: version, ...(logoOf(name) ? { image: logoOf(name) } : { icon: PackageIcon }) }));
  return <IconGroup label={counted(all.length, "package")} first={onceEach(faces)} all={faces} lead={lead} />;
}
const Connected = ({ all, lead }: { all: AppConnection[]; lead?: boolean }) => {
  const faces = all.map((c): Face => ({ name: c.name, ...(c.kind === "site" ? {} : { note: c.detail }), ...(c.icon ? { image: c.icon } : c.kind === "app" ? {} : { icon: connectsBy(c) }) }));
  return <IconGroup label={counted(all.length, "connection")} first={faces} all={faces} lead={lead} />;
};
const Permitted = ({ all, lead }: { all: AppPermission[]; lead?: boolean }) => {
  const faces = all.map((p): Face => ({ name: p.name, icon: mayIcon(p), note: STATES[p.state] }));
  return <IconGroup label={counted(all.length, "permission")} first={faces} all={faces} lead={lead} />;
};
/** Who an app is by, with Alto's check where it made sure of them. */
function Author({ entry }: { entry: Entry }) {
  const by = authorIn(entry);
  return by && entry.kind === "app" && isVerified(entry.app) ? <Verified by={by} /> : by;
}

/**
 * Who a shared file is shared with, and a link when one opens it; only that it is shared, where its host says neither.
 * `brief`: an icon alone, where there is no room for people.
 */
function SharedMark({ entry, brief, lead }: { entry: Entry; brief?: boolean; lead?: boolean }) {
  if (entry.kind !== "file" || !entry.file.shared) return null;
  const shared = brief ? undefined : peopleIn(entry.file);
  const link = hasLink(entry.file);
  return (
    <>
      {shared && <SharedWith entry={entry} lead={lead} />}
      {(link || !shared) && (
        <span className={cx("shared-mark", link && "is-link")} role="img" aria-label={link ? "Shared by link" : "Shared"}>
          <Icon name={link ? Link01Icon : UserMultipleIcon} size={14} />
        </span>
      )}
    </>
  );
}

const kindOf = (entry: Entry) => (entry.kind === "location" ? "Location" : entry.kind === "folder" ? "Folder" : entry.kind === "app" ? "Application" : entry.kind === "draft" ? "Draft app" : entry.kind === "file" ? fileKind(entry.file) : entry.file.app.name);
/** The same for Details, where the app a file is of has a row of its own. */
const typeOf = (entry: Entry) => (entry.kind === "file" && isDraft(entry.file) ? "Draft" : "file" in entry && !opensInTrash(entry) ? "File" : kindOf(entry));
const openedOf = (entry: Entry) => (entry.kind === "app" ? (entry.app.added === undefined ? "not added" : `added ${ago(entry.app.added)}`) : entry.kind === "draft" ? `edited ${ago(entry.draft.edited)}` : entry.kind === "trashed" ? `deleted ${ago(entry.file.deleted)}` : entry.kind === "file" && entry.file.at !== undefined ? ago(entry.file.at) : "");
/** A file's size, or how much there is in a folder or of an app: nothing while there may be more. */
function sizeOf(index: FileIndex, entry: Entry): string {
  if ("folder" in entry) return !isCounted(index, entry.folder.host) ? "" : items(countIn(index, entry.folder));
  if (entry.kind === "file") return entry.file.size === undefined ? "" : formatSize(entry.file.size);
  const files = entry.kind === "app" && !appAwaited(index, entry.app.did) && !appUnlisted(index, entry.app.did) ? filesOf(index, entry.app) : 0;
  return files ? `${files} ${files === 1 ? "file" : "files"}` : "";
}
/** What a list in the Info panel says at a thing's end: how large it is and when it last changed, else was opened, as far as that is known, or else where it is. */
function endOf(index: FileIndex, entry: Entry): string {
  if (entry.kind === "app" || entry.kind === "draft" || entry.kind === "trashed") return sentence(openedOf(entry));
  const at = entry.kind === "file" ? (changedAt(entry.file) ?? entry.file.at) : undefined;
  const known = [sizeOf(index, entry), at === undefined ? "" : ago(at)].filter(Boolean).join(" · ");
  if (known) return sentence(known);
  if (entry.kind === "file" && isDraft(entry.file)) return "Draft";
  const holder = holderOf(index, entry);
  return holder ? whereIs(index, holder) : "";
}
const whereOf = (b: Browse, entry: Entry) => {
  const at = b.gathered && holderOf(b.index!, entry);
  return at ? whereIs(b.index!, at) : undefined;
};
/** What a thing is, or where it is in a place that gathers them. */
const whatOf = (b: Browse, entry: Entry) => (b.gathered && entry.kind === "app" ? "Applications" : entry.kind === "draft" && entry.draft.added ? "In your apps" : (whereOf(b, entry) ?? kindOf(entry)));

// --- A table's columns

type ColumnId = "from" | "what" | "about" | "author" | "category" | "people" | "link" | "start" | "tools" | "events" | "permissions" | "limit" | "connections" | "dependencies" | "size" | "date" | "left" | "version" | "updates" | "channel" | "served" | "source" | "did";
/** How the person likes a table's columns: in which order, and without which. The name is always first. */
export type TableColumns = { order: ColumnId[]; off: ColumnId[] };
export const COLUMNS: TableColumns = { order: ["from", "what", "about", "author", "category", "people", "link", "start", "tools", "events", "permissions", "limit", "connections", "dependencies", "size", "date", "left", "version", "updates", "channel", "served", "source", "did"], off: [] };

/** How many things a table may have on a page. "all" is one page of everything. */
export const PAGE_SIZES = ["10", "25", "50", "100", "all"] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

interface Column {
  id: ColumnId | "name";
  label: string;
  /** The order it gives, by the way each end of it runs. */
  sort?: { value: SortBy; ways: [string, string] };
  /** What a filter on it is by: the first of these that tells things apart here. */
  filter?: FilterBy[];
  /** The least it takes, and its track in the grid. */
  least: number;
  track: string;
  /** `lead`: its row is the one in the tab order. */
  cell: (entry: Entry, lead?: boolean) => ReactNode;
}

/** All the columns in the person's order, those another place has too. One that is new since they chose goes after the one it is after here. */
function orderOf({ columns }: Browse): ColumnId[] {
  const order = columns.order.filter((id) => COLUMNS.order.includes(id));
  COLUMNS.order.forEach((id, i) => order.includes(id) || order.splice(i ? order.indexOf(COLUMNS.order[i - 1]!) + 1 : 0, 0, id));
  return order;
}

/** Every column there is to have here, in the person's order, after the name. */
function columnsOf(b: Browse): Column[] {
  const trash = b.place.at === "trash";
  const { sorts } = b;
  const sort = (by: SortBy) => sorts.find((s) => s.value === by);
  const listed = listsApps(b.place, b.query);
  // Once the shell says which have a start page.
  const apps = listed && (!b.index || !!appsOf(b.index)?.some((a) => a.startPage !== undefined));
  /** What Info says of an app, a column each, wherever apps are listed. */
  const ofApp = (id: ColumnId, label: string, least: number, cell: (app: ListedApp, entry: Entry, lead?: boolean) => ReactNode, more?: Partial<Column>): Column => ({ id, label, least, track: `${least}px`, cell: (entry, lead) => entry.kind === "app" && cell(entry.app, entry, lead), ...more });
  const told = (what: Told, ...columns: Column[]) => (!b.index || says(what, b.index) ? columns : []);
  const facts: Column[] =
    !listed
      ? []
      : [
          ofApp("about", "About", 240, (app) => app.description),
          ofApp("author", "Author", 144, () => "", { sort: sort("author"), filter: ["author"], cell: (entry) => <Author entry={entry} /> }),
          ofApp("category", "Category", 112, (app) => app.category, { sort: sort("category"), filter: ["category"] }),
          ...(!b.index || saysTools(b.index) ? [ofApp("events", "Events", 112, (app, _, lead) => <EventGroup app={app} lead={lead} />)] : []),
          ...told(
            "permissions",
            ofApp("permissions", "Permissions", 112, (app, _, lead) => <Says what="permissions" app={app} group>{(all) => <Permitted all={all} lead={lead} />}</Says>, { filter: ["permissions"] }),
            ofApp("limit", "AI limit", 80, (app) => <Says what="permissions" app={app}>{(all) => all.find((p) => p.spend)?.spend?.label}</Says>),
          ),
          ...told("connections", ofApp("connections", "Connections", 112, (app, _, lead) => <Says what="connections" app={app} group>{(all) => <Connected all={all} lead={lead} />}</Says>, { filter: ["connections"] })),
          ...told("dependencies", ofApp("dependencies", "Dependencies", 112, (app, _, lead) => <Says what="dependencies" app={app} group>{(all) => (all === "unlisted" ? null : <Packages all={all} lead={lead} />)}</Says>)),
          ofApp("version", "Version", 80, (app) => app.version ?? (app.soon ? "No build" : "")),
          ...told(
            "updates",
            ofApp("updates", "Updates", 112, (app) => <Says what="updates" app={app} width={64}>{updateWord}</Says>, { filter: ["updates"] }),
            ofApp("channel", "Channel", 88, (app) => <Says what="updates" app={app}>{(u) => u.channel && channelName(u.channel)}</Says>),
          ),
          ofApp("served", "Served by", 208, (app) => app.servedBy ?? (app.source !== undefined ? "This device" : "")),
          ofApp("source", "Source DID", 264, (app) => app.source),
          ofApp("did", "App ID", 264, (app) => app.did),
        ];
  const all: (Column | undefined)[] = [
    ...facts,
    listed && (!b.index || saysFrom(b.index, b.entries)) ? { id: "from", label: "Source", sort: sort("from"), filter: ["from"], least: 80, track: "80px", cell: (entry) => <Source from={fromOf(entry)!} /> } : undefined,
    {
      id: "what",
      label: b.gathered ? "Where" : "Kind",
      sort: sort("kind"),
      filter: b.gathered ? ["host"] : ["kind", "app"],
      least: b.gathered ? 140 : 132,
      track: b.gathered ? "minmax(0, 0.8fr)" : "132px",
      cell: (entry) => whatOf(b, entry),
    },
    trash ? undefined : { id: "people", label: "People", filter: ["people", "sharing"], least: 104, track: "104px", cell: (entry: Entry, lead?: boolean) => <SharedWith entry={entry} lead={lead} /> },
    trash ? undefined : {
      id: "link",
      label: "Link",
      least: 72,
      track: "72px",
      cell: (entry: Entry) =>
        entry.kind === "file" &&
        hasLink(entry.file) && (
          <Tip label="Anyone with the link can open it" side="top">
            <span className="by-link">
              <Icon name={Link01Icon} size={14} />
              Anyone
            </span>
          </Tip>
        ),
    },
    apps ? { id: "start", label: "Start page", filter: ["start"], least: 72, track: "72px", cell: (entry) => entry.kind === "app" && <StartPage app={entry.app} /> } : undefined,
    listed && (!b.index || (saysTools(b.index) && !!appsOf(b.index)?.length)) ? { id: "tools", label: "Tools", filter: ["tools"], least: 112, track: "112px", cell: (entry, lead) => entry.kind === "app" && <ToolGroup app={entry.app} lead={lead} /> } : undefined,
    sort("size") && { id: "size", label: sort("size")!.label, sort: sort("size"), filter: ["size"], least: 72, track: "72px", cell: (entry) => sizeOf(b.index!, entry) },
    {
      id: "date",
      label: sort("date")!.label,
      sort: sort("date"),
      filter: ["date"],
      least: 128,
      track: "128px",
      cell: (entry) => sentence(entry.kind === "trashed" ? ago(entry.file.deleted) : openedOf(entry)),
    },
    trash ? { id: "left", label: "Gone for good in", least: 128, track: "128px", cell: (entry) => entry.kind === "trashed" && daysLeft(entry.file.purgeAt) } : undefined,
  ];
  return orderOf(b).flatMap((id) => all.find((c) => c?.id === id) ?? []);
}

/** What a row takes before its columns: the margins, the checkbox, the picture with some of the name, and the menu. */
const ROW_LEAST = 16 + 10 + 16 + 12 + 180 + 12 + 32;

/** The columns a table has, which scroll sideways past its room. `line`: there is no room for columns, so what they say is a line under the name. */
function useColumns(b: Browse, table: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(Infinity);
  useLayoutEffect(() => {
    const measure = () => setWidth(table.current!.clientWidth || Infinity);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(table.current!);
    return () => watch.disconnect();
  }, [table]);
  const all = columnsOf(b);
  const on = all.filter((c) => c.id === "name" || !b.columns.off.includes(c.id));
  const line = (width < 480 && on.length > 0) || undefined;
  const shown = line ? [] : on;
  const least = shown.reduce((sum, c) => sum + c.least + 12, ROW_LEAST);
  return { all, shown, line, style: { "--cols": ["minmax(0, 1fr)", ...shown.map((c) => c.track), "32px"].join(" "), "--least": line ? undefined : `${least}px` } as CSSProperties };
}

/** The same in one line, where there are no columns: in the list, a table with little room, and the gallery. */
const lineOf = (b: Browse, entry: Entry): string => [whatOf(b, entry), sizeOf(b.index!, entry), openedOf(entry), entry.kind === "trashed" && `${daysLeft(entry.file.purgeAt)} left`].filter(Boolean).join(" · ");

// --- The menus. The bar has New and one Filter menu, of the look, the order and the filter; a right press on the page all of them; a right press on a thing, and the
// "…" at the end of its row, have what can be done with it.

/** The views there is room for. */
function useViews() {
  const narrow = useNarrow();
  return VIEWS.filter((v) => !narrow || !WIDE.includes(v.value));
}

export function ViewItems() {
  const b = useBrowse();
  return useViews().map((v) => (
    <Item key={v.value} icon={v.icon} checked={b.view === v.value} onSelect={() => b.setView(v.value)}>
      {v.label}
    </Item>
  ));
}

/** What to go by, then which way. */
export function SortItems() {
  const b = useBrowse();
  const { by, back } = b.order;
  const { sorts } = b;
  return (
    <>
      {sorts.map((s) => (
        <Item key={s.value} checked={by === s.value} onSelect={() => b.setOrder({ by: s.value, back: by === s.value && back })}>
          {s.label}
        </Item>
      ))}
      <Line />
      {sorts.find((s) => s.value === by)?.ways.map((way, i) => (
        <Item key={way} checked={back === (i === 1)} onSelect={() => b.setOrder({ by, back: i === 1 })}>
          {way}
        </Item>
      ))}
    </>
  );
}

/** What the Filter menu has on: in the Default view the kind is its tabs'. */
export function filterOn({ view, filter }: Browse): Filter {
  if (view !== "cards") return filter;
  const { kind: _, ...rest } = filter;
  return rest;
}
/** Takes off what the Filter menu has on, and the tab too when that is all there is. */
const clearFilter = (b: Browse) => b.setFilter(b.view === "cards" && b.filter.kind && filters(filterOn(b)) ? { kind: b.filter.kind } : NO_FILTER);
/** What the Filter menu has to offer. */
const choicesOf = (b: Browse) => (b.view === "cards" ? b.choices.filter((c) => c.by !== "kind") : b.choices);

/** Whether there is anything to filter by, or a filter to take off. */
export const canFilter = (b: Browse) => choicesOf(b).some((c) => c.tells) || filters(filterOn(b));

/** Whether filtering by it does anything here, or is done. */
const offers = (b: Browse, { by, tells }: Choices) => tells || !!b.filter[by]?.length;

/** What there is to choose of one thing to filter by: any number of them, and the menu stays for the next. */
function ChoiceItems({ of: { by, choices } }: { of: Choices }) {
  const b = useBrowse();
  const chosen = b.filter[by] ?? [];
  return choices.map((c) => (
    <Item
      key={c.value}
      icon={by === "host" ? placeIcon({ at: "folder", host: c.value, folder: "" }) : undefined}
      media={c.person ? <Avatar name={c.person.name} image={c.person.image} size={20} /> : by !== "app" ? undefined : c.icon ? <img src={c.icon} alt="" width={16} height={16} /> : <Plate size={16} letter={[...c.label][0]?.toUpperCase()} />}
      checked={chosen.includes(c.value)}
      keepOpen
      onSelect={() => b.setFilter({ ...b.filter, [by]: chosen.includes(c.value) ? chosen.filter((v) => v !== c.value) : [...chosen, c.value] })}
    >
      {c.label}
    </Item>
  ));
}

/** All there is to filter by, each with its choices beside it. One that says the same of everything here is off. */
export function FilterItems() {
  const b = useBrowse();
  return (
    <>
      {choicesOf(b).map((of) => {
        const { by, label, choices } = of;
        const chosen = b.filter[by] ?? [];
        const [first, ...more] = choices.filter((c) => chosen.includes(c.value));
        return (
          <Fragment key={by}>
            {(by === "role" || by === "date") && <Line />}
            {offers(b, of) ? (
              <Sub label={first ? `${label}: ${first.label}${more.length ? ` +${more.length}` : ""}` : label}>
                <ChoiceItems of={of} />
              </Sub>
            ) : (
              <Item disabled end={<Icon name="chevron-right" size={16} />}>
                {label}
              </Item>
            )}
          </Fragment>
        );
      })}
      <Line />
      <Item disabled={!filters(filterOn(b))} onSelect={() => clearFilter(b)}>
        Clear filter
      </Item>
    </>
  );
}

/** What is shown and how, in one menu: the view and the order, each by the one that is on, then all there is to filter by. */
export function ShowItems() {
  const b = useBrowse();
  const view = VIEWS.find((v) => v.value === b.view)!;
  return (
    <>
      <Sub label={`View: ${view.label}`} width={180}>
        <ViewItems />
      </Sub>
      {/* What Search found is best match first. */}
      {b.query ? (
        <Item disabled end={<Icon name="chevron-right" size={16} />}>
          Sort: Best match
        </Item>
      ) : (
        <Sub label={`Sort: ${b.sorts.find((s) => s.value === b.order.by)?.label ?? "Name"}`} width={180}>
          <SortItems />
        </Sub>
      )}
      {canFilter(b) && (
        <>
          <Line />
          <FilterItems />
        </>
      )}
    </>
  );
}

/** What New makes. `named`: in a menu with other things in it, so each says New itself. */
export function NewItems({ named }: { named?: boolean }) {
  const b = useBrowse();
  const label = (what: string) => (named ? `New ${what}` : what[0]!.toUpperCase() + what.slice(1));
  return (
    <>
      <Item icon={FolderAddIcon} disabled={!b.newFolder} onSelect={b.newFolder}>{label("folder")}</Item>
      <Item icon={FileAddIcon} disabled={!b.newFile} onSelect={b.newFile}>{label("file")}</Item>
      {b.pickFiles && <Item icon={Upload04Icon} onSelect={b.pickFiles}>Upload files</Item>}
      {(!b.index || makesApps(b.index)) && <Item icon={DashboardSquareAddIcon} disabled={!b.index} onSelect={b.newApp}>{label("app")}</Item>}
      {b.newLocation && <Item icon={HardDriveIcon} onSelect={b.newLocation}>{label("location")}</Item>}
    </>
  );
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
        b.showTab("");
        if (!panels.isOpen("right")) panels.toggle("right");
      }}
    >
      Get info
    </Item>
  );
}

function HomeItem({ entry, thing }: { entry: Entry; thing: object }) {
  const b = useBrowse();
  if (entry.kind === "app" && !homeable(b.index!, entry.app)) return null;
  const off = onHome(thing) && takesOffHome(b.index!);
  return (
    <Item icon={Home01Icon} onSelect={() => (off ? b.offHome(entry) : b.addToHome(entry))}>
      {off ? "Remove from Home" : "Add to Home"}
    </Item>
  );
}

/** Whether it can be pinned: a file, a folder or an app, with a shell that keeps them. */
const canPin = (index: FileIndex, entry: Entry) => !!pinsIn(index) && (entry.kind === "file" || entry.kind === "folder" || entry.kind === "app");

/** Pin in a menu, as the kit's LikeButton: the pin fills with a pop and a burst, and the menu stays, so it is seen. */
function PinItem({ entry }: { entry: Entry }) {
  const b = useBrowse();
  const [pops, setPops] = useState(0);
  if (!canPin(b.index!, entry)) return null;
  const on = pinsIn(b.index!)!.includes(entry.id);
  return (
    <Item keepOpen media={<LikeIcon key={pops} icon={PinIcon} on={on} pops={pops} />} onSelect={() => (on || setPops(pops + 1), b.pin(entry, !on))}>
      {on ? "Unpin" : "Pin"}
    </Item>
  );
}

/** Takes it away, in the word for it. Alto asks first, or Library for what is in Trash; an empty folder just goes, and for any other Alto asks. */
function DropItem({ entry }: { entry: Entry }) {
  const b = useBrowse();
  const word = dropWord(entry);
  return (
    word && (
      <>
        <Line />
        <Item icon={dropIcon(word)} danger shortcut="mod+delete" onSelect={() => b.remove(entry)}>{entry.kind === "folder" ? word : `${word}…`}</Item>
      </>
    )
  );
}
const dropIcon = (word: string) => (word === "Leave" ? Logout03Icon : Delete02Icon);

/** Under Put back in a menu: who it lets in again. */
function Back({ entries }: { entries: Entry[] }) {
  const again = backTo(entries);
  return again ? <p className="menu-label">{again}</p> : null;
}

function EntryItems({ entry }: { entry: Entry }) {
  const b = useBrowse();
  const index = b.index!;
  if (entry.kind === "trashed")
    return (
      <>
        {opensInTrash(entry) && <Item icon={ArrowUpRight01Icon} shortcut="enter" onSelect={() => b.open(entry)}>Open</Item>}
        <Item icon={Undo02Icon} onSelect={() => b.putBack([entry.file])}>Put back</Item>
        <Back entries={[entry]} />
        <InfoItem select={entry.id} />
        <DropItem entry={entry} />
      </>
    );
  if (entry.kind === "location")
    return (
      <>
        <Item icon={ArrowUpRight01Icon} shortcut="enter" onSelect={() => b.open(entry)}>Open</Item>
        <InfoItem select={entry.id} />
      </>
    );
  if (entry.kind === "folder")
    return (
      <>
        <Item icon={ArrowUpRight01Icon} shortcut="enter" onSelect={() => b.open(entry)}>Open</Item>
        <InfoItem select={entry.id} />
        <HomeItem entry={entry} thing={entry.folder} />
        <PinItem entry={entry} />
        <Line />
        <Item icon={Edit02Icon} shortcut="f2" onSelect={() => b.rename(entry)}>{keepsLooks(index, entry.folder.host) ? "Edit…" : "Rename…"}</Item>
        <Item icon={FolderExportIcon} onSelect={() => b.move(entry)}>Move to…</Item>
        <DropItem entry={entry} />
      </>
    );
  if (entry.kind === "draft")
    return (
      <>
        <Item icon={ArrowUpRight01Icon} shortcut="enter" onSelect={() => b.open(entry)}>Open</Item>
        <InfoItem select={entry.id} />
      </>
    );
  if (entry.kind === "app")
    return (
      <>
        <Item icon={ArrowUpRight01Icon} shortcut="enter" disabled={entry.app.soon} end={entry.app.soon && "No build yet"} onSelect={() => b.open(entry)}>Open</Item>
        <InfoItem select={entry.id} />
        <HomeItem entry={entry} thing={entry.app} />
        <PinItem entry={entry} />
        {entry.app.forkable && <Item icon={GitForkIcon} onSelect={() => b.forkApp(entry.app)}>Fork…</Item>}
        <DropItem entry={entry} />
      </>
    );
  const f = entry.file;
  const owner = ownsFile(index, f);
  const shares = canShare(index, f);
  const at = placeOf(index, f);
  const elsewhere = !samePlace(b.place, at) || !!b.query;
  return (
    <>
      <Item icon={ArrowUpRight01Icon} shortcut="enter" onSelect={() => b.open(entry)}>Open in {f.app.name}</Item>
      {elsewhere && <Item icon={placeIcon(at)} onSelect={() => b.go(at, entry.id)}>Show in {at.folder ? `“${placeName(index, at)}”` : placeName(index, at)}</Item>}
      <InfoItem select={entry.id} />
      <HomeItem entry={entry} thing={f} />
      <PinItem entry={entry} />
      <Line />
      {b.canRename(entry) && <Item icon={Edit02Icon} shortcut="f2" onSelect={() => b.rename(entry)}>Rename…</Item>}
      {canMove(index, f) && <Item icon={FolderExportIcon} onSelect={() => b.move(entry)}>Move to…</Item>}
      {/* A copy on its host: a duplicate, or into a fork of its app on this device (Alto asks before that one). */}
      {owner && shares && <Item icon={Copy01Icon} onSelect={() => b.fork(f)}>Duplicate</Item>}
      {owner && shares && downloadsFiles(index) && <Item icon={Download01Icon} disabled={!exportable(index, f)} end={!exportable(index, f) && NO_EXPORT} onSelect={() => b.download(f)}>Export data (.zip)</Item>}
      {f.forks?.map((fork) => (
        <Item key={fork.did} icon={GitForkIcon} onSelect={() => b.fork(f, fork.did)}>Fork into {fork.name}…</Item>
      ))}
      {(shares || f.url || f.openWeb) && <Line />}
      {shares && <Item icon={UserAdd01Icon} onSelect={() => b.share(f)}>Share…</Item>}
      {f.url && <Item icon={Link01Icon} onSelect={() => b.copyLink(f)}>Copy file address</Item>}
      {f.openWeb && <Item icon={SquareLock02Icon} onSelect={() => b.closeWeb(f)}>Close to the web</Item>}
      <DropItem entry={entry} />
    </>
  );
}

/** What can be done with the place itself. */
function PlaceItems() {
  const b = useBrowse();
  const narrow = useNarrow();
  return (
    <>
      {b.place.at !== "trash" && (
        <>
          <NewItems named />
          <Line />
        </>
      )}
      <Sub icon={VIEWS.find((v) => v.value === b.view)!.icon} label="View" width={180}>
        <ViewItems />
      </Sub>
      {!b.query && (
        <Sub icon={SortByDown02Icon} label="Sort" width={180}>
          <SortItems />
        </Sub>
      )}
      {/* On a phone the bar's alone: a third menu has nowhere to go there. */}
      {!narrow && canFilter(b) && (
        <Sub icon={FilterIcon} label="Filter">
          <FilterItems />
        </Sub>
      )}
      <Line />
      <InfoItem select="" />
      {b.view !== "gallery" && b.entries.length > 1 && <Item icon={CursorRectangleSelection01Icon} shortcut="mod+a" onSelect={() => b.mark(b.entries.map((e) => e.id))}>Select all</Item>}
      {b.place.at === "trash" && b.trash.length > 0 && (
        <>
          <Line />
          <Item icon={Delete02Icon} danger onSelect={b.emptyTrash}>Empty Trash…</Item>
        </>
      )}
    </>
  );
}

interface Doing {
  icon: AnyIcon;
  label: string;
  /** Its short name, for a button. */
  word: string;
  /** Why it can't be done with these. */
  not?: string;
  danger?: boolean;
  run: () => void;
}
/** The first things to do with what is selected, one or several: always the same ones, and one that can't be done says why. */
function useDoings(entries: Entry[]): Doing[] {
  const b = useBrowse();
  const index = b.index;
  if (!index || !entries.length) return [];
  const [only] = entries.length === 1 ? entries : [];
  // One alone may be left too, and says so as it does in its own menu.
  const drop = only ? dropWord(only) : dropWordOf(index, entries);
  const dropping: Doing = {
    icon: dropIcon(drop ?? ""),
    label: !drop || entries.every((e) => e.kind === "folder") ? (drop ?? "Delete") : `${drop}…`,
    word: drop ?? "Delete",
    not: drop ? undefined : dropsNot(entries),
    danger: true,
    run: () => (only ? b.remove(only) : b.removeAll(entries)),
  };
  const trashed = entries.flatMap((e) => (e.kind === "trashed" ? [e.file] : []));
  if (trashed.length) return [{ icon: Undo02Icon, label: "Put back", word: "Put back", run: () => b.putBack(trashed) }, dropping];
  const kept = pinsIn(index);
  const pinnable = entries.filter((e) => canPin(index, e));
  const on = pinnable.length > 0 && pinnable.every((e) => kept!.includes(e.id));
  return [
    ...(kept
      ? [{ icon: PinIcon, label: on ? "Unpin" : "Pin", word: on ? "Unpin" : "Pin", not: pinnable.length ? undefined : "Only files, folders and apps can be pinned", run: () => pinnable.forEach((e) => kept.includes(e.id) === on && b.pin(e, !on)) }]
      : []),
    { icon: FolderExportIcon, label: "Move to…", word: "Move", not: sharedTargets(index, entries) ? undefined : movesNot(index, entries), run: () => (only ? b.move(only) : b.moveAll(entries)) },
    dropping,
  ];
}

/** Beside Export data, for an app that works with an outside service. */
const NO_EXPORT = "Not for this app yet";

/** What can be done with several things at once. What only some of them can have done says how many it is for. */
function SeveralItems({ entries }: { entries: Entry[] }) {
  const b = useBrowse();
  const panels = usePanels();
  const index = b.index!;
  const doings = useDoings(entries);
  const part = (some: unknown[]) => (some.length < entries.length ? `${some.length} of ${entries.length}` : undefined);
  const homes = entries.filter((e) => e.kind === "file" || e.kind === "folder" || (e.kind === "app" && homeable(index, e.app)));
  const off = takesOffHome(index) && homes.every((e) => onHome(e.kind === "folder" ? e.folder : e.kind === "app" ? e.app : (e as FileEntry).file));
  const files = entries.flatMap((e) => (e.kind === "file" ? [e.file] : []));
  const mine = files.filter((f) => ownsFile(index, f) && canShare(index, f));
  const exported = mine.filter((f) => exportable(index, f));
  const linked = files.filter((f) => f.url);
  return (
    <>
      {!panels.isOpen("right") && <Item icon={InformationCircleIcon} onSelect={() => (b.showTab(""), panels.toggle("right"))}>Get info</Item>}
      {homes.length > 0 && <Item icon={Home01Icon} end={part(homes)} onSelect={() => b.homeAll(homes, !off)}>{off ? "Remove from Home" : "Add to Home"}</Item>}
      {doings.map((d) => !d.danger && !d.not && <Item key={d.label} icon={d.icon} end={d.icon === PinIcon ? part(entries.filter((e) => canPin(index, e))) : undefined} onSelect={d.run}>{d.label}</Item>)}
      <Back entries={entries} />
      {mine.length > 0 && <Item icon={Copy01Icon} end={part(mine)} onSelect={() => b.forkAll(mine)}>Duplicate</Item>}
      {mine.length > 0 && downloadsFiles(index) && <Item icon={Download01Icon} disabled={!exported.length} end={exported.length ? part(exported) : NO_EXPORT} onSelect={() => b.downloadAll(exported)}>Export data (.zip)</Item>}
      {linked.length > 0 && <Item icon={Link01Icon} end={part(linked)} onSelect={() => b.copyLinks(linked)}>{linked.length > 1 ? "Copy file addresses" : "Copy file address"}</Item>}
      <Item icon={Cancel01Icon} shortcut="esc" onSelect={() => b.mark([])}>Deselect</Item>
      {doings.map((d) => d.danger && !d.not && (
        <Fragment key={d.label}>
          <Line />
          <Item icon={d.icon} danger shortcut="mod+delete" onSelect={d.run}>{d.label}</Item>
        </Fragment>
      ))}
    </>
  );
}

/** What can be done with what is selected, else with the page. */
function MenuItems() {
  const { picked, several } = useBrowse();
  if (several.length) return <SeveralItems entries={several} />;
  return picked ? <EntryItems entry={picked} /> : <PlaceItems />;
}

// --- One thing in a view

/** The things a tap is opening: another tap on one meanwhile is the same one's. */
const opening = new Set<string>();

/**
 * What makes an element one of the pane's things. `column`: in the columns, the folder its column lists: a press on a
 * row of another column goes to that column's folder, with the row selected. `tapPicks`: a tap selects on a touch screen
 * too, where the view has another way to open.
 */
function useOption(entry: Entry, lead: boolean, { column, tapPicks }: { column?: string; tapPicks?: boolean } = {}) {
  const b = useBrowse();
  const panels = usePanels();
  const narrow = useNarrow();
  const on = b.markedIds.has(entry.id);
  /** Whether a press opens it at once: a tap, on a touch screen. */
  const taps = touch && !tapPicks && (entry.kind !== "trashed" || opensInTrash(entry));
  /** Whether a press takes it in among the selected, or lets it go: with Shift or ⌘, and not in the gallery, which shows one. */
  const turns = (e: MouseEvent) => chooses(e) && b.view !== "gallery" && b.entries.includes(entry);
  const pick = () => {
    if (b.selected === entry.id) return;
    if (column === undefined || entry.kind === "app" || entry.kind === "draft" || (b.place.at === "folder" && column === b.place.folder)) b.select(entry.id);
    else b.go({ at: "folder", host: "folder" in entry ? entry.folder.host : entry.file.host, folder: column }, entry.id);
  };
  return {
    role: "option",
    "data-id": entry.id,
    "data-taps": taps || undefined,
    tabIndex: lead ? 0 : -1,
    "aria-selected": on,
    "data-over": b.over === entry.id || undefined,
    // Focus selects one alone, so such a press gives it none.
    onMouseDown: (e: MouseEvent) => void (turns(e) && e.preventDefault()),
    onClick: (e: MouseEvent<HTMLElement>) => {
      if (turns(e)) return b.mark(on ? b.marked.filter((id) => id !== entry.id) : [...b.marked, entry.id]);
      if (taps) {
        if (opening.has(entry.id)) return;
        opening.add(entry.id);
        return void Promise.resolve(b.open(entry)).finally(() => opening.delete(entry.id));
      }
      pick();
      e.currentTarget.focus({ preventScroll: true });
      // On a narrow page the panel is a sheet, over the gallery's own large one.
      if (!("folder" in entry) && !panels.isOpen("right") && !(narrow && b.view === "gallery")) panels.toggle("right");
    },
    onFocus: (e: { target: EventTarget; currentTarget: EventTarget }) => void (e.target === e.currentTarget && !on && pick()),
    ...b.dragOf(entry),
    ...("folder" in entry ? b.dropOn(entry.id, entry.folder.host, entry.folder.id) : {}),
  } as const;
}

/**
 * A double press opens the thing its first press was on. The first one opens the Info panel, which can move something
 * else, or a sheet, under the second. A finger's or a pen's second press is one only on the same thing: where the first
 * brought up something else, it is a press on that. It opens nothing a tap opened already (`data-taps`).
 */
function useDoublePress() {
  const b = useBrowse();
  const now = useRef(b);
  now.current = b;
  useEffect(() => {
    let first: { entry: Entry; open?: boolean; x: number; y: number; at: number } | undefined;
    let opened = false;
    /** Whether the thing is still where the press is, a sheet over it or not. */
    const there = (e: globalThis.PointerEvent, id: string) =>
      [...document.querySelectorAll(`.pane [data-id="${CSS.escape(id)}"]`)].some((node) => {
        const r = node.getBoundingClientRect();
        return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      });
    // As it goes down, before a sheet's backdrop takes it: there it is never a click, or a second one.
    const down = (e: globalThis.PointerEvent) => {
      const mouse = e.pointerType === "mouse";
      opened = !!first && e.button === 0 && e.timeStamp - first.at < 500 && Math.hypot(e.clientX - first.x, e.clientY - first.y) < 6 && (mouse || there(e, first.entry.id));
      if (!opened) return;
      e.preventDefault();
      e.stopPropagation();
      if (!first!.open) now.current.open(first!.entry);
      // Another tap on it is still the same one's.
      first = mouse ? undefined : { ...first!, open: true, at: e.timeStamp };
    };
    const press = (e: globalThis.MouseEvent) => {
      // Its second press's own click, which the keyboard's never is (`detail` 0): that one goes through, whatever came before.
      const second = opened && e.detail > 0;
      opened = false;
      if (second) return e.preventDefault(), e.stopPropagation();
      const at = e.target as Element;
      const node = !chooses(e) && !at.closest("button, a") && at.closest<HTMLElement>(".pane [data-id]");
      const id = node && node.dataset.id;
      const { entries, index } = now.current;
      const entry = id ? (entries.find((one) => one.id === id) ?? (index && entryOf(index, id))) : undefined;
      first = entry && { entry, open: !!node && !!node.dataset.taps, x: e.clientX, y: e.clientY, at: e.timeStamp };
    };
    addEventListener("pointerdown", down, true);
    addEventListener("click", press, true);
    return () => (removeEventListener("pointerdown", down, true), removeEventListener("click", press, true));
  }, []);
}

/** The one thing in the tab order: the selected one when it is among these, else the first. */
const leadOf = (entries: Entry[], selected: string) => (entries.some((e) => e.id === selected) ? selected : entries[0]?.id);

/** Things in the groups their order makes, each under its name. What Search found is best match first, so it has none. */
function Grouped({ entries, children }: { entries: Entry[]; children: (entry: Entry) => ReactNode }) {
  const b = useBrowse();
  if (b.query) return entries.map(children);
  return groupsOf(b.index!, entries, b.order.by).map(({ label, entries }) =>
    label ? (
      <div key={label} className="group" role="group" aria-label={label}>
        <p aria-hidden>{label}</p>
        {entries.map(children)}
      </div>
    ) : (
      <Fragment key="">{entries.map(children)}</Fragment>
    ),
  );
}

function Tile({ entry, lead }: { entry: Entry; lead: boolean }) {
  const namesake = useBrowse().namesakes?.get(entry.id);
  const where = entry.kind === "trashed" ? `${daysLeft(entry.file.purgeAt)} left` : namesake;
  return (
    <div className="tile" {...useOption(entry, lead)}>
      <Glyph entry={entry} size={48} />
      <span className="tile-name">
        <Name entry={entry} />
      </span>
      {where && <span className="tile-where">{where}</span>}
      <SharedMark entry={entry} brief />
    </div>
  );
}

/** The last tab, which is a place of its own. */
const TRASH = "trash";
/** The Default view's tabs: everything, or one kind of thing, then Trash, which has them in any view as the way back. None where all there is is of one kind. */
export function KindTabs() {
  const b = useBrowse();
  const row = useRef<HTMLDivElement>(null);
  const inTrash = b.place.at === "trash";
  // The last ones are past a phone's edge.
  useEffect(() => void row.current?.querySelector("[aria-checked=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" }), [inTrash, !b.index]);
  if ((b.view !== "cards" && !inTrash) || (!b.index && (b.failed || b.place.at === "folder"))) return null;
  const chosen = b.filter.kind ?? [];
  const here = inTrash && b.index ? tabsIn(b.index) : tabsOf([...(b.choices.find((c) => c.by === "kind")?.choices.map((c) => c.value) ?? []), ...chosen]);
  const last = b.index && b.place.at !== "folder" && hasTrash(b.index) ? [{ value: TRASH, label: "Trash" }] : [];
  if (b.index && here.length < 2 && !chosen.length && !last.length) return null;
  const tabs = [{ value: "", label: "All" }, ...here, ...last];
  const at = inTrash ? TRASH : chosen.length === 1 ? chosen[0] : "";
  const show = (value: string) => (value === TRASH ? b.go({ at: "trash" }) : b.showKind(value));
  return (
    <ScrollFade x className="kind-tabs">
      {b.index ? (
        <div ref={row} className="kind-row" role="radiogroup" aria-label="Show" onKeyDown={(e) => radioKeys(e, (i) => show(tabs[i]!.value))}>
          {tabs.map(({ value, label }) => (
            <button key={value} type="button" role="radio" aria-checked={value === at && chosen.length < 2} tabIndex={value === at ? 0 : -1} onClick={() => show(value)}>
              {label}
            </button>
          ))}
        </div>
      ) : (
        <div className="kind-row">
          {[22, 60, 32, 30, 46, 36].map((width, i) => (
            <span key={i}>
              <Skeleton width={width} />
            </span>
          ))}
        </div>
      )}
    </ScrollFade>
  );
}
/** The filter with this kind alone, or with any. */
export function kindOnly(filter: Filter, kind: string): Filter {
  const { kind: _, ...rest } = filter;
  return kind ? { ...rest, kind: [kind] } : rest;
}

/** How many cards have the file itself on them at once: Alto shows no more (inline-frames.ts PICTURES). */
const PICTURES = 24;
/** How long a card is near before its file starts: a long way scrolled past in one go starts none. */
const NEAR_MS = 100;
/** The cards that have it, and those that found no room, to look again. `far`: how far each is from what is in sight (px), 0 in sight. */
type Drawn = { far(): number; take(): void };
const drawn = new Set<Drawn>();
const noRoom = new Set<() => void>();
const roomAgain = () => {
  const all = [...noRoom];
  noRoom.clear();
  for (const again of all) again();
};

/** What Alto says of the picture at `address` (its `alto:picture`, in no SDK type yet). */
type PictureState = "waiting" | "shown" | "none";
function usePictureState(address: string | undefined): PictureState {
  const [state, setState] = useState<PictureState>("waiting");
  useEffect(() => {
    setState("waiting");
    if (!address) return;
    const hear = (e: MessageEvent<{ type?: unknown; address?: unknown; state?: PictureState } | null>) => {
      if (e.source === window.parent && e.data?.type === "alto:picture" && e.data.address === address) setState(e.data.state!);
    };
    addEventListener("message", hear);
    return () => removeEventListener("message", hear);
  }, [address]);
  return state;
}

/**
 * The file itself on its card, small. Each is its app running: it starts once its card is a screen away or nearer, so it is
 * there when scrolled to, and stays when the card is scrolled away. Only when a nearer card needs the room does the one
 * farthest off go. `onRoom`: whether there is room for it.
 */
function OnCard({ address, on, setOn, onRoom }: { address: string; on: boolean; setOn(on: boolean): void; onRoom(room: boolean): void }) {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const pane = box.current!.closest(".pane-scroll")!;
    let near = false;
    let soon: ReturnType<typeof setTimeout> | undefined;
    const card: Drawn = {
      far() {
        const [at, page] = [box.current!.getBoundingClientRect(), pane.getBoundingClientRect()];
        return Math.max(0, page.top - at.bottom, at.top - page.bottom);
      },
      take() {
        drawn.delete(card);
        setOn(false);
        if (near) noRoom.add(wait);
      },
    };
    const start = () => {
      if (drawn.size >= PICTURES) {
        const [far, other] = [...drawn].map((d) => [d.far(), d] as const).reduce((a, b) => (b[0] > a[0] ? b : a));
        // Out of sight it goes on waiting: it gets room as it comes nearer.
        if (far <= card.far()) return void (noRoom.add(wait), onRoom(card.far() > 0));
        other.take();
      }
      drawn.add(card);
      onRoom(true);
      setOn(true);
    };
    const wait = () => {
      clearTimeout(soon);
      if (near && !drawn.has(card)) soon = setTimeout(start, NEAR_MS);
    };
    const look = new IntersectionObserver(
      (told) => {
        near = told.at(-1)!.isIntersecting;
        noRoom.delete(wait);
        wait();
      },
      { root: pane, rootMargin: "100% 0px" },
    );
    look.observe(box.current!);
    // One without room may be the nearer one now.
    const moved = () => {
      if (noRoom.delete(wait)) wait();
    };
    pane.addEventListener("scroll", moved, { passive: true });
    return () => {
      look.disconnect();
      pane.removeEventListener("scroll", moved);
      clearTimeout(soon);
      noRoom.delete(wait);
      if (drawn.delete(card)) roomAgain();
    };
  }, []);
  return (
    <span ref={box} className="big-live">
      {on && <LiveFile address={address} wait={0} />}
    </span>
  );
}

/** A file's sheet: its page's place pulses until the file is on it, as it is now. Its app's icon stands where there is none to see. */
function Sheet({ entry }: { entry: Extract<Entry, { kind: "file" | "trashed" }> }) {
  const index = useBrowse().index!;
  const address = entry.kind === "file" ? picturedAt(index, entry.file) : undefined;
  const [on, setOn] = useState(false);
  const [room, setRoom] = useState(true);
  // One taken off its card says no more, and is on its way again.
  const state = usePictureState(on ? address : undefined);
  // An older Alto doesn't say how its pictures are doing: the icon is under them.
  const icon = !address || !(index as { picturesSay?: true }).picturesSay || state === "none" || !room;
  return (
    // Clear once the file is there, which is behind it.
    <span className="big-sheet" data-shown={(!icon && state === "shown") || undefined}>
      <SkeletonReveal loading={!icon && state === "waiting"} skeleton={<Skeleton width="100%" height="100%" radius={0} />}>
        {icon && <Glyph entry={entry} size={40} />}
      </SkeletonReveal>
      {address && <OnCard address={address} on={on} setOn={setOn} onRoom={setRoom} />}
    </span>
  );
}

/** Where a file is, in a picture and its folders, that it is shared, and when it was last opened: under its name. */
function CardLine({ entry }: { entry: Extract<Entry, { kind: "file" }> }) {
  const b = useBrowse();
  const index = b.index!;
  const { file } = entry;
  const draft = isDraft(file);
  const folders = b.gathered && !draft ? pathTo(index, file.host, file.folder ?? "").map((d) => d.name).join(" › ") : "";
  const words = [draft && "Draft", b.namesakes?.get(entry.id) ?? folders, file.at !== undefined && ago(file.at)].filter(Boolean).join(" · ");
  return (
    <span className="big-line">
      {!draft && (
        <span role="img" aria-label={hostLabel(index, file.host)} title={hostLabel(index, file.host)}>
          <Icon name={placeIcon({ at: "folder", host: file.host, folder: "" })} size={14} />
        </span>
      )}
      <SharedMark entry={entry} brief />
      {words && <span>{words}</span>}
    </span>
  );
}

/** As a start page's (start-pane.tsx): the file fills its card, as it is now, over its name and where it is, with Pin and More on it under the pointer. In Trash, where none runs, it is its app's icon alone, and so is an app being made: Alto draws only its own (picture.ts drawn). */
function Card({ entry, lead }: { entry: Entry; lead: boolean }) {
  const b = useBrowse();
  const option = useRef<HTMLDivElement>(null);
  return (
    <div ref={option} className="tile big" {...useOption(entry, lead)}>
      <span className="big-ground">
        {"file" in entry ? <Sheet entry={entry} /> : <Glyph entry={entry} size={40} />}
        <span className="big-tools">
          {entry.kind === "file" && pinsIn(b.index!) && (
            <span {...APART}>
              <PinToggle entry={entry} disc tabIndex={lead ? 0 : -1} />
            </span>
          )}
          <MoreButton entry={entry} lead={lead} option={option} />
        </span>
      </span>
      <span className="big-name">
        <Name entry={entry} />
      </span>
      {entry.kind === "file" ? <CardLine entry={entry} /> : <span className="big-line">{entry.kind === "trashed" ? `${daysLeft(entry.file.purgeAt)} left` : `Draft · ${openedOf(entry)}`}</span>}
    </div>
  );
}

/** Around what the Default view draws other than as cards. */
const Around = ({ as, children }: { as: Shape; children: ReactNode }) => (as === "cards" ? children : <div className={`cards-${as}`}>{children}</div>);
const SHAPES = { icons: Tile, list: ListItem, cards: Card };

/** The Default view: files on large cards, apps in a list, folders as icons, each kind of thing under its name while all of them show. */
function Cards() {
  const b = useBrowse();
  const tabs = byTab(b.entries);
  // What Search found has no names over it.
  const groups = b.query ? byShape(b.entries).map((part) => ({ ...part, label: "" })) : tabs.length < 2 ? tabs.map((tab) => ({ ...tab, label: "" })) : tabs;
  const lead = leadOf(groups.flatMap((g) => g.entries), b.selected);
  return (
    <ScrollFade className="pane-scroll">
      <div className="tiles cards" role="listbox" aria-multiselectable aria-label={b.query ? "Found" : placeName(b.index, b.place)}>
        {groups.map(({ label, as, entries }) => {
          const One = SHAPES[as];
          return (
            <div key={label || as} className="group" role={label ? "group" : undefined} aria-label={label || undefined}>
              {label && <p aria-hidden>{label}</p>}
              <Around as={as}>
                {entries.map((entry) => (
                  <One key={entry.id} entry={entry} lead={entry.id === lead} />
                ))}
              </Around>
            </div>
          );
        })}
      </div>
    </ScrollFade>
  );
}

function Tiles() {
  const b = useBrowse();
  const lead = leadOf(b.entries, b.selected);
  return (
    <ScrollFade className="pane-scroll">
      <div className="tiles" role="listbox" aria-multiselectable aria-label={b.query ? "Found" : placeName(b.index, b.place)}>
        <Grouped entries={b.entries}>{(entry) => <Tile key={entry.id} entry={entry} lead={entry.id === lead} />}</Grouped>
      </div>
    </ScrollFade>
  );
}

/** For a control in a row, or over the rows: what happens in it or in its menu bubbles through here, and is no press on the row or beside it. */
const APART: HTMLAttributes<HTMLElement> = {
  onClick: (e) => e.stopPropagation(),
  onPointerDown: (e) => e.stopPropagation(),
  onContextMenu: (e) => void (e.currentTarget.contains(e.target as Node) || e.stopPropagation()),
};

/** What a right press on it has, at the end of its row, for who doesn't know of that press. */
function MoreButton({ entry, lead, option }: { entry: Entry; lead: boolean; option: RefObject<HTMLElement | null> }) {
  const b = useBrowse();
  // On one of several, it is for them all.
  const name = b.several.includes(entry) ? items(b.several.length) : entry.name;
  return (
    <span {...APART}>
      <Menu
        label={name}
        align="end"
        width={220}
        // A row that has the focus is selected (useOption): one let go of here, by Deselect, doesn't get it back.
        refocus={() => (option.current?.getAttribute("aria-selected") === "true" ? option.current : null)}
        onOpenChange={(open) => void (open && !b.markedIds.has(entry.id) && b.select(entry.id))}
        // The one in the tab order is the selected thing's, or the first one's: as the things' own.
        trigger={<IconButton icon={MoreHorizontalIcon} label={`More for ${name}`} tabIndex={lead ? 0 : -1} />}
      >
        <MenuItems />
      </Menu>
    </span>
  );
}

function ListItem({ entry, lead }: { entry: Entry; lead: boolean }) {
  const b = useBrowse();
  const option = useRef<HTMLDivElement>(null);
  return (
    <div className="item" data-namesake={b.namesakes?.has(entry.id) || undefined} ref={option} {...useOption(entry, lead)}>
      <Glyph entry={entry} size={36} />
      <span className="row-words">
        <span className="row-title">
          <span>
            <Name entry={entry} />
          </span>
          <SharedMark entry={entry} lead={lead} />
        </span>
        <span className="item-line">{(entry.kind === "app" && entry.app.description) || lineOf(b, entry)}</span>
      </span>
      <MoreButton entry={entry} lead={lead} option={option} />
    </div>
  );
}

/** A list, in two columns where there is room: each thing's picture, its name and a line about it. */
function List() {
  const b = useBrowse();
  const lead = leadOf(b.entries, b.selected);
  return (
    <ScrollFade className="pane-scroll">
      <div className="list" role="listbox" aria-multiselectable aria-label={b.query ? "Found" : placeName(b.index, b.place)}>
        <Grouped entries={b.entries}>{(entry) => <ListItem key={entry.id} entry={entry} lead={entry.id === lead} />}</Grouped>
      </div>
    </ScrollFade>
  );
}

/** A checkbox leaves the focus where it is, but not on a row: a menu that closes gives it back there, which would select that row alone. */
const letGo = () => void (document.activeElement?.matches(".row") && (document.activeElement as HTMLElement).blur());

function Row({ entry, lead, columns, line }: { entry: Entry; lead: boolean; columns: Column[]; line?: boolean }) {
  const b = useBrowse();
  const option = useRef<HTMLDivElement>(null);
  const on = b.markedIds.has(entry.id);
  return (
    <div className="row" data-namesake={b.namesakes?.has(entry.id) || undefined} ref={option} {...useOption(entry, lead)}>
      <span className="row-start">
        <span {...APART}>
        {/* The row says itself whether it is selected, and is the tab stop. */}
        <Checkbox label={`Select ${entry.name}`} checked={on} tabIndex={-1} onChange={() => (letGo(), b.mark(on ? b.marked.filter((id) => id !== entry.id) : [...b.marked, entry.id]))} />
      </span>
      <span className="row-name">
        <Glyph entry={entry} size={20} />
        <span className="row-words">
          <span className="row-title">
            <span>
              <Name entry={entry} />
            </span>
            {/* These have columns of their own, where there is room for any. */}
            {line && <SharedMark entry={entry} lead={lead} />}
          </span>
          <span className="row-meta">{lineOf(b, entry)}</span>
        </span>
      </span>
      </span>
      {columns.map((column) => (
        <span key={column.id} className="row-cell" data-column={column.id}>
          {column.cell(entry, lead)}
        </span>
      ))}
      <span className="row-end">
        <MoreButton entry={entry} lead={lead} option={option} />
      </span>
    </div>
  );
}

/** What is over a column: a press opens what can be done with it. `beside`: the columns shown on each side of it, which the name has none of. */
function Head({ column, beside, onHide }: { column: Column; beside?: [Column | undefined, Column | undefined]; onHide?: () => void }) {
  const b = useBrowse();
  const { id, label, sort } = column;
  const button = useRef<HTMLButtonElement>(null);
  const { by, back } = b.order;
  // What Search found is best match first.
  const sorted = !b.query && sort?.value === by;
  /** Whether a way runs up: A to Z does, and the oldest or the smallest first. */
  const up = (back: boolean) => (sort!.value === "size" || sort!.value === "date") === back;
  const filter = column.filter?.map((by) => b.choices.find((c) => c.by === by)).find((c) => c && offers(b, c));
  const move = (to: Column | undefined, after: number) => {
    const order = orderOf(b).filter((one) => one !== id);
    order.splice(order.indexOf(to!.id as ColumnId) + after, 0, id as ColumnId);
    b.setColumns({ ...b.columns, order });
  };
  return (
    <Menu
      label={label}
      width={200}
      // Not back to a row, which that would select.
      refocus={() => button.current}
      trigger={
        <button ref={button} type="button" className="head-btn" aria-label={sorted ? `${label}, ${sort!.ways[back ? 1 : 0]}` : label}>
          <span>{label}</span>
          {sorted && <Icon name={up(back) ? ArrowUp02Icon : ArrowDown02Icon} size={14} />}
        </button>
      }
    >
      {sort?.ways.map((way, i) => (
        <Item key={way} icon={up(i === 1) ? ArrowUp02Icon : ArrowDown02Icon} checked={sorted && back === (i === 1)} disabled={!!b.query} onSelect={() => b.setOrder({ by: sort.value, back: i === 1 })}>
          {way}
        </Item>
      ))}
      {filter && (
        <>
          {sort && <Line />}
          <Sub icon={FilterIcon} label={(b.filter[filter.by] ?? []).length ? "Filter, on" : "Filter"}>
            <ChoiceItems of={filter} />
          </Sub>
        </>
      )}
      {beside && (
        <>
          {(sort || filter) && <Line />}
          <Item icon={ArrowLeft02Icon} disabled={!beside[0]} onSelect={() => move(beside[0], 0)}>Move left</Item>
          <Item icon={ArrowRight02Icon} disabled={!beside[1]} onSelect={() => move(beside[1], 1)}>Move right</Item>
          <Item icon={ViewOffIcon} onSelect={onHide}>Hide column</Item>
        </>
      )}
    </Menu>
  );
}

/** A table: a column for each thing there is to say, each with a menu of its own. Its name and menu stay as the rest scroll sideways. It has pages (TableFoot). */
function Rows() {
  const b = useBrowse();
  const table = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const chooser = () => head.current?.querySelector<HTMLElement>(".row-end button") ?? null;
  /** Whether there are columns past either side of what is seen. */
  const [sides, setSides] = useState({ before: false, after: false });
  const { all, shown, line, style } = useColumns(b, table);
  const { at, size } = b.page;
  const entries = b.entries.slice(at * size, (at + 1) * size);
  useLayoutEffect(() => {
    const self = table.current!.querySelector<HTMLElement>(".pane-scroll")!;
    const measure = () => {
      const from = Math.abs(self.scrollLeft);
      const now = { before: from > 0, after: self.scrollWidth - self.clientWidth - from > 1 };
      setSides((had) => (had.before === now.before && had.after === now.after ? had : now));
    };
    measure();
    self.addEventListener("scroll", measure, { passive: true });
    const watch = new ResizeObserver(measure);
    watch.observe(self);
    watch.observe(self.firstElementChild!);
    return () => (self.removeEventListener("scroll", measure), watch.disconnect());
  }, []);
  const lead = leadOf(entries, b.selected);
  const chosen = entries.filter((e) => b.markedIds.has(e.id)).length;
  // Another page starts at its top. The first one drawn may be scrolled still, after a reload.
  const was = useRef(at);
  useLayoutEffect(() => {
    if (was.current !== at) table.current!.querySelector(".pane-scroll")!.scrollTop = 0;
    was.current = at;
  }, [at]);
  const { off } = b.columns;
  const turn = (id: ColumnId) => b.setColumns({ ...b.columns, off: off.includes(id) ? off.filter((o) => o !== id) : [...off, id] });
  const every = chosen === entries.length;
  /** All on this page, or none of them. What is selected on another stays so. */
  const turnAll = () => {
    const others = b.marked.filter((id) => !entries.some((e) => e.id === id));
    letGo();
    b.mark(every ? others : [...others, ...entries.map((e) => e.id)]);
  };
  return (
    <div className="rows" ref={table} data-line={line} style={style}>
      <ScrollFade className="pane-scroll" data-before={sides.before || undefined} data-after={sides.after || undefined}>
        <div className="rows-head" ref={head} {...APART}>
          <span className="row-start">
            <Checkbox label={`${every ? "Deselect" : "Select"} all${b.page.of > 1 ? " on this page" : ""}`} checked={every} mixed={chosen > 0 && !every} onChange={turnAll} />
            <Head column={{ id: "name", label: "Name", sort: b.sorts[0], least: 0, track: "", cell: () => "" }} />
          </span>
          {shown.map((column, i) => (
            <Head
              key={column.id}
              column={column}
              beside={[shown[i - 1], shown[i + 1]]}
              // Its own button goes with it, so the focus is on the one that brings it back.
              onHide={() => (turn(column.id as ColumnId), requestAnimationFrame(() => chooser()?.focus({ preventScroll: true })))}
            />
          ))}
          <span className="row-end">
            <Menu label="Columns" align="end" width={180} refocus={chooser} trigger={<IconButton icon={LayoutTable01Icon} label="Columns" />}>
              {all.map(({ id, label }) => (
                <Item key={id} checked={!off.includes(id as ColumnId)} keepOpen onSelect={() => turn(id as ColumnId)}>
                  {label}
                </Item>
              ))}
            </Menu>
          </span>
        </div>
        <div className="rows-body" role="listbox" aria-multiselectable aria-label={b.query ? "Found" : placeName(b.index, b.place)}>
          <Grouped entries={entries}>{(entry) => <Row key={entry.id} entry={entry} lead={entry.id === lead} columns={shown} line={line} />}</Grouped>
        </div>
      </ScrollFade>
    </div>
  );
}

/** Under a table, in place of the path: one pill with its pages, and with what can be done with what is selected. */
export function TableFoot() {
  const b = useBrowse();
  const { page, turnTo } = b;
  const { at, of, size } = page;
  const chosen = b.several.length ? b.several : b.picked ? [b.picked] : [];
  const doings = useDoings(chosen);
  const waiting = b.short === "waiting";
  // What was selected before a reload is known before the things are.
  const n = chosen.length || (b.index ? 0 : b.marked.length);
  const first = at * size + 1;
  const last = Math.min(first + size - 1, b.entries.length);
  const range = `${first === last ? first : `${first}–${last}`}${b.short === "unread" ? "" : ` of ${b.entries.length}`}`;
  const all = b.entries.length < b.total ? `${b.entries.length} of ${items(b.total)}` : b.query ? `${b.total} found` : items(b.total);
  const text = of > 1 || b.short === "unread" ? range : all;
  // With no more than the least a page may have, there is nothing to choose.
  const sized = (b.index ? b.entries.length : b.had.here) > Number(PAGE_SIZES[0]);
  const pages = waiting || (b.entries.length > 0 && (sized || !b.short));
  const again = backTo(chosen);
  const note = again ?? (b.index && unlisted(b.index, { at: "library" }, ""));
  return (
    <footer className={cx("table-foot", again && "is-told")}>
      <span className="path-note" role="status">
        {note}
      </span>
      {(pages || n > 0) && (
        <div className="pill">
          {pages && (
            <nav className="table-pages" aria-label="Pages">
              {of > 1 && <IconButton icon={ArrowLeft02Icon} label="Previous page" side="top" disabled={at === 0} onClick={() => turnTo(at - 1)} />}
              <SkeletonReveal loading={waiting} skeleton={<Words width={sized ? 76 : 40} line={16} />}>
                {sized ? (
                  <Menu
                    label="Items at once"
                    side="top"
                    align="center"
                    width={160}
                    tip="Items at once"
                    trigger={
                      <button type="button" className="tb table-size">
                        {text}
                        <Icon name="chevron-down" size={14} />
                      </button>
                    }
                  >
                    {PAGE_SIZES.map((one) => (
                      <Item key={one} checked={one === b.perPage} onSelect={() => b.setPerPage(one)}>
                        {one === "all" ? "All" : one}
                      </Item>
                    ))}
                  </Menu>
                ) : (
                  <span className="table-count">{text}</span>
                )}
              </SkeletonReveal>
              {of > 1 && <IconButton icon={ArrowRight02Icon} label="Next page" side="top" disabled={at >= of - 1} onClick={() => turnTo(at + 1)} />}
            </nav>
          )}
          {n > 0 && (
            <div className="table-chosen" role="toolbar" aria-label="Selected">
              {pages && <span className="pill-line" />}
              <span className="table-count" role="status">
                {n}
                <span> selected</span>
              </span>
              {doings.map((d) => (
                <Tip key={d.icon === PinIcon ? "pin" : d.danger ? "drop" : d.word} label={d.not ?? d.label} shortcut={d.danger && !d.not ? "mod+delete" : undefined} side="top">
                  <button type="button" className={cx("tb", d.danger && "is-danger")} aria-label={d.word} aria-disabled={!!d.not || undefined} onClick={d.not ? undefined : d.run}>
                    <Icon name={d.icon} size={16} />
                    <span>{d.word}</span>
                  </button>
                </Tip>
              ))}
              {chosen.length > 0 && (
                <Menu label={n > 1 ? items(n) : chosen[0]!.name} side="top" align="end" width={220} trigger={<IconButton icon={MoreHorizontalIcon} label="More actions" side="top" />}>
                  <MenuItems />
                </Menu>
              )}
              <IconButton icon={Cancel01Icon} label="Deselect" shortcut="esc" side="top" onClick={() => b.mark([])} />
            </div>
          )}
        </div>
      )}
    </footer>
  );
}

function ColumnRow({ entry, lead, column, open }: { entry: Entry; lead: boolean; column?: string; open?: boolean }) {
  const where = useBrowse().namesakes?.get(entry.id);
  return (
    <div className="column-row" data-open={open || undefined} {...useOption(entry, lead, { column })}>
      <Glyph entry={entry} size={20} />
      <span>
        <Name entry={entry} />
        {where && <small>{where}</small>}
      </span>
      <SharedMark entry={entry} brief />
      {"folder" in entry && <Icon name="chevron-right" size={14} />}
    </div>
  );
}

/**
 * Columns: the host's top, then each folder on the way down to this one, then what the selected thing holds: a folder's
 * things. A list of its own (Library, what Search found) is one column, and a folder selected in it the next.
 */
function Columns() {
  const b = useBrowse();
  const index = b.index!;
  const place = b.place.at === "folder" && !b.query ? b.place : undefined;
  const levels = place ? ["", ...pathTo(index, place.host, place.folder).map((d) => d.id)] : [];
  const picked = b.picked;
  const next = picked && "folder" in picked ? picked.folder : undefined;
  const all = next ? [...levels, next.id] : levels;
  const host = place?.host ?? next?.host ?? "";
  const lead = leadOf(b.entries, b.selected);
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
          <div className="column" role="listbox" aria-multiselectable aria-label={b.query ? "Found" : placeName(index, b.place)}>
            <Grouped entries={b.entries}>{(entry) => <ColumnRow key={entry.id} entry={entry} lead={entry.id === lead} open={entry.id === picked?.id && !!next} />}</Grouped>
          </div>
        )}
        {all.map((folder, i) => {
          const list = folder === place?.folder ? b.entries : folderInOrder(index, host, folder, b.order);
          const id = `column:${folder}`;
          return (
            <div key={i} className="column" data-folder={folder} role="listbox" aria-multiselectable aria-label={folder ? (index.folders.find((d) => d.host === host && d.id === folder)?.name ?? "") : hostLabel(index, host)} data-over={b.over === id || undefined} {...b.dropOn(id, host, folder)}>
              <Grouped entries={list}>{(entry) => <ColumnRow key={entry.id} entry={entry} lead={entry.id === lead} column={folder} open={entry.kind === "folder" && entry.folder.id === all[i + 1]} />}</Grouped>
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

/** What a double press does, or the way out of Trash. */
function MainButton({ entry, className }: { entry: Entry; className: string }) {
  const b = useBrowse();
  return (
    <button type="button" className={className} disabled={entry.kind === "app" && entry.app.soon} onClick={() => (entry.kind === "trashed" ? b.putBack([entry.file]) : b.open(entry))}>
      {entry.kind === "trashed" ? "Put back" : "Open"}
    </button>
  );
}

/** Scrolls a gallery's strip to what is shown. */
const center = (strip: HTMLElement, behavior: ScrollBehavior) => strip.querySelector("[data-open]")!.scrollIntoView({ inline: "center", block: "nearest", behavior });

/** A gallery: the selected thing large, the first one until there is one, over a strip of everything here. */
function Gallery() {
  const b = useBrowse();
  const lead = leadOf(b.entries, b.selected);
  const at = b.entries.findIndex((e) => e.id === lead);
  const shown = b.entries[at]!;
  // The strip keeps what is shown in its middle: it glides there from thing to thing and as the order changes, and starts there in another place.
  const strip = useRef<HTMLDivElement>(null);
  const where = b.query ? `?${b.query}` : JSON.stringify(b.place);
  const was = useRef("");
  useLayoutEffect(() => {
    center(strip.current!, was.current === where ? "smooth" : "instant");
    was.current = where;
  }, [lead, at, where]);
  // And as the Info panel takes its room.
  useEffect(() => {
    const sizes = new ResizeObserver(() => center(strip.current!, "smooth"));
    sizes.observe(strip.current!);
    return () => sizes.disconnect();
  }, []);
  return (
    <div className="gallery">
      <div className="gallery-stage" data-id={shown.id}>
        <Glyph entry={shown} size={144} />
        <h3>
          <Name entry={shown} />
        </h3>
        <p>{lineOf(b, shown)}</p>
        <span className="gallery-shared">
          <SharedMark entry={shown} lead />
        </span>
        {backTo([shown]) && <p>{backTo([shown])}</p>}
        <MainButton entry={shown} className="outline-btn" />
      </div>
      <div className="gallery-strip" ref={strip}>
        <ScrollFade x>
          <div className="thumbs" role="listbox" aria-orientation="horizontal" aria-label={b.query ? "Found" : placeName(b.index, b.place)}>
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

/** Whether a dialog that `slot` isn't in is open, or a menu or a notice over the box it is in. */
function useCovered(slot: RefObject<HTMLElement | null>) {
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    const over = (el: Element) => {
      if (el.contains(slot.current)) return false;
      if (el.matches(MODAL)) return true;
      const [a, b] = [el, slot.current!.parentElement!].map((x) => x.getBoundingClientRect()) as [DOMRect, DOMRect];
      return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    };
    const look = () => slot.current && setCovered([...document.querySelectorAll(`:is(.menu, .toasts):popover-open, ${MODAL}`)].some(over));
    // A menu has its place a moment after it opens.
    const toggled = () => (look(), requestAnimationFrame(look));
    // One taken out of the page while it is open says nothing as it goes.
    const gone = new MutationObserver(look);
    gone.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("toggle", toggled, true);
    look();
    return () => (gone.disconnect(), document.removeEventListener("toggle", toggled, true));
  }, [slot]);
  return covered;
}

/**
 * The file itself, live, in its own app: at its key after "see:" only to see (files.ts seenAt), after "use:" to use (opensHere). Alto lays
 * that app's page over this one, so it steps aside for a menu or a dialog, or while `away`, and it starts once the panel
 * is still and the person has stopped on the file (`wait`). Aside it keeps its size, so its page doesn't move.
 */
export function LiveFile({ address, away = false, wait = 350 }: { address: string; away?: boolean; wait?: number }) {
  const slot = useRef<HTMLDivElement>(null);
  // One behind this page has what covers it over it already.
  const covered = useCovered(slot);
  const aside = (covered && !address.startsWith("under:")) || away;
  useEffect(() => {
    let shown: { remove(): void } | undefined;
    const start = setTimeout(() => (shown = alto.embedFile(slot.current!, address)), wait);
    return () => (clearTimeout(start), shown?.remove());
  }, [address]);
  // Alto follows the slot as it scrolls or sizes, and this is neither, nor is what is over it in Info coming in.
  useLayoutEffect(() => void slot.current!.dispatchEvent(new Event("scroll")), [aside]);
  useEffect(() => {
    const over = slot.current!.closest(".info-about > div");
    if (!over) return;
    const moved = new ResizeObserver(() => slot.current?.dispatchEvent(new Event("scroll")));
    moved.observe(over);
    return () => moved.disconnect();
  }, []);
  return <div ref={slot} className="preview-live" data-aside={aside || undefined} />;
}

/** Whether it is in the Pinned of Alto's sidebar, and a press away from it. */
function PinToggle({ entry, disc, tabIndex }: { entry: Entry; disc?: boolean; tabIndex?: number }) {
  const b = useBrowse();
  const on = pinsIn(b.index!)!.includes(entry.id);
  return (
    <Tip label={on ? "Unpin" : "Pin"} side="top">
      <LikeButton icon={PinIcon} disc={disc} tabIndex={tabIndex} liked={on} label={`${on ? "Unpin" : "Pin"} ${entry.name}`} onChange={(next) => b.pin(entry, next)} />
    </Tip>
  );
}

/** The Info tab, about what is selected, else about the place: its picture, its name and who it is by, staying at the top, then the file itself or the app's sandbox and what there is to say, scrolling under them, and at the foot what forks an app and what takes a thing away. */
export function Info() {
  const b = useBrowse();
  // What was selected before a reload is known once its file is listed.
  const waiting = !b.failed && (!b.index || (!!b.selected && !b.picked && b.short === "waiting"));
  return (
    <SkeletonReveal loading={waiting} skeleton={<InfoSkeleton />}>
      <InfoOf />
    </SkeletonReveal>
  );
}

function InfoSkeleton() {
  const b = useBrowse();
  if (b.selected && b.had.sandbox) return <AppInfoSkeleton sandbox preview={b.had.preview} />;
  return (
    <div className="info">
      <div className="info-head">
        <Skeleton width={56} height={56} radius={14} />
        <div>
          <Words width={112} line={22} />
          <Words width={64} />
        </div>
      </div>
      {/* A list such as Library has nothing more to say. */}
      {(b.selected || b.place.at === "folder") && (
        <div className="info-about">
          <div>
            {b.selected && b.had.preview && <SandboxSkeleton narrow preview />}
            <div className="about">
              <PartSkeleton label="Actions" n={2} />
              <PartSkeleton label="Details" n={b.selected ? 6 : 4} />
            </div>
          </div>
        </div>
      )}
      {b.selected && (
        <div className="info-foot">
          <Skeleton width="100%" height={36} radius={18} />
        </div>
      )}
    </div>
  );
}

function InfoOf() {
  const b = useBrowse();
  const { index } = b;
  const entry = b.picked;
  const seen = index && entry?.kind === "file" ? seenAt(index, entry.file) : undefined;
  // With nothing picked it is about the place: a folder looks as it does in its own.
  const shown = entry ?? (b.index && !b.query && b.place.at === "folder" ? entryOf(b.index, folderId(b.place.host, b.place.folder)) : undefined);
  const by = index && shown && authorOf(index, shown);
  const on = index && shown && hostOf(index, shown);
  if (b.several.length) return <SeveralInfo entries={b.several} />;
  if (entry?.kind === "app") return <InfoOfApp entry={entry} />;
  const drop = entry && dropWord(entry);
  return (
    <div className="info">
      {index && (
        <header className="info-head">
          {shown ? <Glyph entry={shown} size={56} /> : <Plate size={56} icon={b.query ? Search01Icon : placeIcon(b.place)} />}
          <div>
            <h3>{entry ? <Name entry={entry} /> : b.query ? "Search" : placeName(index, b.place)}</h3>
            <p className={cx(on && "info-on")}>{by ? sentence(by) : shown ? (shown.kind === "location" ? sizeOf(index, shown) : typeOf(shown)) : b.short === "waiting" ? <Skeleton width={44} /> : b.short ? "Not all listed" : b.query ? `${b.total} found` : items(b.total)}{on && <> · <span>{on}</span></>}</p>
          </div>
          {shown && canPin(index, shown) && <PinToggle key={shown.id} entry={shown} />}
        </header>
      )}
      <ScrollFade className="info-about">
        {entry?.kind === "file" && seen && <FilePreview key={entry.id} entry={entry} address={seen} />}
        <About entry={entry} place={shown?.kind === "app" ? undefined : shown} />
      </ScrollFade>
      {drop && (
        <footer className="info-foot">
          <button type="button" className="solid-btn is-danger" onClick={() => b.remove(entry!)}>
            <Icon name={dropIcon(drop)} />
            {drop}
          </button>
        </footer>
      )}
    </div>
  );
}

type NotApp = Exclude<Entry, { kind: "app" }>;
/** The same of an app: the panel Alto has beside Explore too (alto-ui/app-info). */
function InfoOfApp({ entry }: { entry: Extract<Entry, { kind: "app" }> }) {
  const b = useBrowse();
  const { closeSheet } = usePanels();
  const index = b.index!;
  const { app } = entry;
  return (
    <AppInfo
      app={app}
      says={(what) => (what === "tools" ? saysTools(index) : says(what, index))}
      files={{ things: thingsOf(index, appFiles(index, app), b.open), coming: appAwaited(index, app.did), unread: appUnlisted(index, app.did) }}
      live={(away) => <LiveFile address={`try:${app.key}`} away={away} />}
      open={() => b.open(entry)}
      pin={canPin(index, entry) ? { on: pinsIn(index)!.includes(entry.id), set: (on) => b.pin(entry, on) } : undefined}
      home={!app.tucked ? { on: onHome(app), set: movesAppsHome(index) ? (on) => (on ? b.addToHome(entry) : b.offHome(entry)) : undefined } : undefined}
      fork={app.forkable && (() => b.forkApp(app))}
      remove={app.drop && (() => b.remove(entry))}
      onApp={(key) => (b.go({ at: "library" }, key), closeSheet())}
      askLimit={(value, done) => b.askLimit(app, value, done)}
      askFeed={(value, done) => b.askFeed(app, value, done)}
      onInstalled={b.load}
    />
  );
}

/** What there is to say of it, and who is in it. With no entry it is about the place: `place`, where that is a thing too. */
function About({ entry, place }: { entry: NotApp | undefined; place: NotApp | undefined }) {
  const b = useBrowse();
  const index = b.index;
  if (!index) return null;
  const within = entry?.kind === "file" ? peopleIn(entry.file) : undefined;
  return (
    <div className="about">
      <Details entry={entry ?? place} picked={!!entry} />
      {within && (
        <Part label="People" count={within.count}>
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
        </Part>
      )}
    </div>
  );
}

/** A fact that is somewhere to go: its picture and its name, a press away. */
function Goes({ icon, onClick, children }: { icon: ReactNode; onClick?: () => void; children: ReactNode }) {
  const { closeSheet } = usePanels();
  const inside = (
    <>
      {icon}
      <span>{children}</span>
    </>
  );
  return onClick ? (
    <button type="button" className="about-goes" onClick={() => (onClick(), closeSheet())}>
      {inside}
    </button>
  ) : (
    <span className="about-goes">{inside}</span>
  );
}

/** The folder a thing is in, and the others it could be in: choosing one moves it there. */
function FolderPick({ entry, host, folder, unsaved }: { entry: Entry; host: string; folder: string; unsaved?: boolean }) {
  const b = useBrowse();
  const targets = moveTargets(b.index!, host, entry.kind === "folder" ? entry.folder.id : undefined).map((t) => (t.value ? t : { ...t, label: "None" }));
  const now = unsaved ? undefined : targets.find((t) => t.value === folder);
  return (
    <Menu
      label="Folder"
      align="end"
      trigger={
        <button type="button" className="outline-btn" aria-label={`Folder: ${now?.label ?? "not saved yet"}`}>
          {now && <TargetIcon folder={now.folder} />}
          <span>{now ? (now.folder?.name ?? now.label) : "Choose"}</span>
          <Icon name="chevron-down" size={14} />
        </button>
      }
    >
      {targets.map((t) => (
        <Item key={t.value} media={<TargetIcon folder={t.folder} />} checked={t === now} onSelect={() => t !== now && b.moveTo(entry, t.value)}>
          {t.label}
        </Item>
      ))}
    </Menu>
  );
}
const TargetIcon = ({ folder }: { folder?: IndexedFolder }) => (folder ? <Picture src={folderPicture(folder, undefined, true)} size={16} /> : null);

/** Things in the Info panel, each a press away from what `onPress` does. */
const thingsOf = (index: FileIndex, entries: Entry[], onPress: (entry: Entry) => void): Thing[] =>
  entries.map((entry) => ({ id: entry.id, name: entry.name, ext: extensionOf(entry), picture: <Glyph entry={entry} size={18} />, end: endOf(index, entry), onPress: () => onPress(entry) }));

/** Info about several things: how many, which, and what takes them all away. */
function SeveralInfo({ entries }: { entries: Entry[] }) {
  const b = useBrowse();
  const drop = dropWordOf(b.index!, entries);
  return (
    <div className="info">
      <header className="info-head">
        <Plate size={56} icon={Files01Icon} />
        <div>
          <h3>{items(entries.length)} selected</h3>
          <p>{countOf(entries)}</p>
          {backTo(entries) && <p>{backTo(entries)}</p>}
        </div>
      </header>
      <ScrollFade className="info-about">
        <div className="about">
          <Part label="Selected" count={entries.length}>
            <Things things={thingsOf(b.index!, entries, (e) => b.select(e.id))} />
          </Part>
        </div>
      </ScrollFade>
      {drop && (
        <footer className="info-foot">
          <button type="button" className="solid-btn is-danger" onClick={() => b.removeAll(entries)}>
            <Icon name={dropIcon(drop)} />
            {drop}
          </button>
        </footer>
      )}
    </div>
  );
}

/** How many there are on a host, once all of them are here. */
function Count({ host, n }: { host: string; n: number }) {
  const index = useBrowse().index!;
  const place = { at: "folder", host, folder: "" } as const;
  return awaited(index, place, "").length ? <Skeleton width={14} /> : <>{isCounted(index, host) ? n : "Not all listed"}</>;
}

/** All there is to say of a thing, laid out as settings are, with what can be changed changed right there. What isn't known of it is left out. */
function Details({ entry, picked }: { entry: NotApp | undefined; picked: boolean }) {
  const b = useBrowse();
  const index = b.index!;
  if (!entry) return null;
  const home = (thing: object) =>
    appsOf(index) && (
      <Fact name="On Home">
        {takesOffHome(index) ? <Switch label="On Home" on={onHome(thing)} onChange={(on) => (on ? b.addToHome(entry) : b.offHome(entry))} /> : onHome(thing) ? "Yes" : "No"}
      </Fact>
    );
  /** What its double press does. With nothing picked it is the place that is open already. */
  const main = picked && (
    <Fact name={entry.kind === "trashed" ? "Take out of Trash" : entry.kind === "file" ? `Open in ${entry.file.app.name}` : `Open ${entry.kind}`} note={backTo([entry])}>
      <MainButton entry={entry} className="outline-btn" />
    </Fact>
  );
  const type = <Fact name="Type">{typeOf(entry)}</Fact>;
  const app = (of: { did: string; name: string; icon?: string }, note?: string) => {
    const here = appsOf(index)?.find((a) => a.did === of.did);
    return (
      <Fact name="App" note={note}>
        <Goes icon={<AppPicture app={of} size={16} />} onClick={here && (() => b.go({ at: "library" }, here.key))}>
          {of.name}
        </Goes>
      </Fact>
    );
  };
  if (entry.kind === "trashed") {
    const f = entry.file;
    return (
      <>
        {picked && (
          <Facts label="Actions">
            {main}
            {opensInTrash(entry) && (
              <Fact name="Read it in Agents">
                <button type="button" className="outline-btn" onClick={() => b.open(entry)}>
                  Open
                </button>
              </Fact>
            )}
          </Facts>
        )}
        <Facts label="Details">
          {type}
          {!opensInTrash(entry) && app(f.app)}
          <When name="Deleted" at={f.deleted} />
          <Fact name="Gone for good">In {daysLeft(f.purgeAt)}</Fact>
        </Facts>
      </>
    );
  }
  if (entry.kind === "location") {
    const { host } = entry.folder;
    const you = accountOn(index, host);
    return (
      <>
        {main && <Facts label="Actions">{main}</Facts>}
        <Facts label="Details">
          {type}
          {you && (
            <Fact name="Account">
              <Goes icon={<Avatar name={you.name} image={you.image} size={16} />}>{you.name}</Goes>
            </Fact>
          )}
          <Fact name="Files"><Count host={host} n={index.files.filter((f) => f.host === host).length} /></Fact>
          {index.hosts.some((h) => h.id === host && h.folders) && <Fact name="Folders"><Count host={host} n={index.folders.filter((d) => d.host === host).length} /></Fact>}
        </Facts>
      </>
    );
  }
  if (entry.kind === "folder") {
    const d = entry.folder;
    return (
      <>
        <Facts label="Actions">
          {main}
          <Fact name={keepsLooks(index, d.host) ? "Name, color and icon" : "Name"}>
            <button type="button" className="outline-btn" onClick={() => b.rename(entry)}>
              Edit
            </button>
          </Fact>
          {home(d)}
        </Facts>
        <Facts label="Details">
          {type}
          <Fact name="Items"><Count host={d.host} n={countIn(index, d)} /></Fact>
          <Fact name="Folder">
            <FolderPick entry={entry} host={d.host} folder={d.parent} />
          </Fact>
        </Facts>
        <Facts label="Access">
          <Fact name="Role">{ROLES.owner}</Fact>
        </Facts>
      </>
    );
  }
  if (entry.kind === "draft")
    return (
      <>
        {main && <Facts label="Actions">{main}</Facts>}
        <Facts label="Details">
          {type}
          <Fact name="In your apps">{entry.draft.added ? "Yes" : "No"}</Fact>
          <When name="Edited" at={entry.draft.edited} />
        </Facts>
      </>
    );
  const f = entry.file;
  const changed = changedAt(f);
  const role = roleOf(f);
  const at = placeOf(index, f);
  const serves = appsOf(index)?.find((a) => a.did === f.app.did);
  const shared = sharingOf(f, true).map((c, i) => (i ? c.label.toLowerCase() : c.label));
  return (
    <>
      <Facts label="Actions">
        {main}
        {home(f)}
      </Facts>
      <Facts label="Details">
        {type}
        {app(f.app, f.install && "Not on this device yet. Opening the file gets it.")}
        {canMove(index, f) ? (
          <Fact name="Folder" note={isDraft(f) && "A draft. Choosing one saves it."}>
            <FolderPick entry={entry} host={f.host} folder={at.folder} unsaved={isDraft(f)} />
          </Fact>
        ) : (
          at.folder && (
            <Fact name="Folder">
              <Goes icon={<TargetIcon folder={index.folders.find((d) => d.host === f.host && d.id === at.folder)} />} onClick={() => b.go(at, entry.id)}>
                {placeName(index, at)}
              </Goes>
            </Fact>
          )
        )}
        {f.size !== undefined && <Fact name="Size">{formatSize(f.size)}</Fact>}
        {f.workspace !== undefined && <Fact name="Holds">{f.workspace} {f.workspace === 1 ? "file" : "files"}</Fact>}
        {changed !== undefined && <When name="Changed" at={changed} />}
        {f.at !== undefined && <When name="Opened" at={f.at} />}
      </Facts>
      <Facts label="Access">
        {role && <Fact name="Role">{ROLES[role]}</Fact>}
        <Fact name="Sharing" note={shared.join(", ") || (f.openWeb ? "Not shared with people or by link" : sharingUnknown(index, f))}>
          {canShare(index, f) && (
            <button type="button" className="outline-btn" onClick={() => b.share(f)}>
              Share
            </button>
          )}
        </Fact>
        {f.openWeb && (
          <Fact name="Open to the web" note="Anyone can reach it">
            {role === "owner" && (
              <button type="button" className="outline-btn" onClick={() => b.closeWeb(f)}>
                Close
              </button>
            )}
          </Fact>
        )}
        {f.url && (
          <Fact name="File address" note={f.url}>
            <button type="button" className="outline-btn" onClick={() => b.copyLink(f)}>
              Copy
            </button>
          </Fact>
        )}
      </Facts>
      {serves && <Tools key={serves.key} app={serves} can={saysTools(index)} />}
    </>
  );
}

// --- The pane

/** The thing an arrow, Home or End goes to from `from`, as its view lays them out: on tiles and in the list, up and down go a row; a gallery's strip is one row. */
function optionFrom(from: HTMLElement, key: string): HTMLElement | undefined {
  if (!key.startsWith("Arrow") && key !== "Home" && key !== "End") return;
  const list = from.closest<HTMLElement>("[role=listbox]");
  if (!list) return;
  const all = [...list.querySelectorAll<HTMLElement>("[role=option]")];
  const at = all.indexOf(from);
  if (list.classList.contains("thumbs")) return { ArrowLeft: all[at - 1], ArrowRight: all[at + 1], Home: all[0], End: all.at(-1) }[key];
  if (!list.matches(".tiles, .list")) return { ArrowUp: all[at - 1], ArrowDown: all[at + 1], Home: all[0], End: all.at(-1) }[key];
  // Groups leave rows short, so the row above or below is the one drawn there: its tile over or under this one, else its last.
  if (key !== "ArrowUp" && key !== "ArrowDown") return { ArrowLeft: all[at - 1], ArrowRight: all[at + 1], Home: all[0], End: all.at(-1) }[key];
  const step = key === "ArrowUp" ? -1 : 1;
  const top = from.offsetTop;
  let i = at + step;
  while (all[i]?.offsetTop === top) i += step;
  const next = all[i]?.offsetTop;
  if (next === undefined) return;
  // Its middle, as the kinds of things in one view don't start at the same edge.
  const middle = from.offsetLeft + from.offsetWidth / 2;
  const row: HTMLElement[] = [];
  for (; all[i]?.offsetTop === next; i += step) row.push(all[i]!);
  if (step < 0) row.reverse();
  return row.findLast((one) => one.offsetLeft <= middle) ?? row[0];
}

/** The shape of what is on its way, in each view: as many as were here the last time, under a day or a kind when in that order. */
function PaneSkeleton() {
  const b = useBrowse();
  const { view } = b;
  const here = b.had.here || 8;
  const n = Array.from({ length: view === "table" ? Math.max(1, Math.min(b.page.size, here - b.page.at * b.page.size)) : Math.min(here, 40) }, (_, i) => i);
  const wide = (i: number, least: number, step: number) => least + ((i * 2) % 5) * step;
  const grouped = (things: ReactNode) =>
    !b.query && (b.order.by === "kind" || b.order.by === "date") ? (
      <div className="group">
        <p>
          <Words width={72} line={view === "list" ? 22 : 16} />
        </p>
        {things}
      </div>
    ) : (
      things
    );
  const rows = (n: number[]) =>
    n.map((i) => (
      <div key={i} className="item">
        <Skeleton width={36} height={36} radius={10} />
        <span className="row-words">
          <Words width={wide(i, 64, 14)} line={20} />
          <Words width={wide(i + 1, 120, 20)} />
        </span>
        <span className="more-wait">
          <Skeleton width={14} height={4} />
        </span>
      </div>
    ));
  const icons = (n: number[]) =>
    n.map((i) => (
      <div key={i} className="tile">
        <Skeleton width={48} height={48} radius={12} />
        <Words width={wide(i, 44, 8)} />
      </div>
    ));
  if (view === "cards") {
    // What is known of a visit from before is only how many.
    const kinds = b.had.here && b.had.kinds?.length ? b.had.kinds : [{ as: "cards" as const, n: n.length }];
    let from = 0;
    return (
      <div className="tiles cards">
        {kinds.map(({ as, n: many }, at) => {
          const part = n.slice(from, (from += many));
          return (
            <div key={at} className="group">
              {kinds.length > 1 && !b.query && (
                <p>
                  <Words width={48} line={20} />
                </p>
              )}
              <Around as={as}>
                {as === "list"
                  ? rows(part)
                  : as === "icons"
                    ? icons(part)
                    : part.map((i) => (
                        <div key={i} className="tile big">
                          <span className="big-ground" />
                          <Words width={wide(i, 56, 10)} line={20} />
                          <Words width={wide(i + 1, 40, 8)} line={16} />
                        </div>
                      ))}
              </Around>
            </div>
          );
        })}
      </div>
    );
  }
  if (view === "icons")
    return (
      <div className="tiles">
        {grouped(icons(n))}
      </div>
    );
  if (view === "gallery")
    return (
      <div className="gallery">
        <div className="gallery-stage">
          <Skeleton width={144} height={144} radius={36} />
          <Words width={112} line={20} />
          <Words width={176} />
          <span className="button-wait">
            <Skeleton width={60} height={36} radius={18} />
          </span>
        </div>
        <div className="gallery-strip">
          <ScrollFade x>
            <div className="thumbs">
              {n.map((i) => (
                <div key={i} className="thumb">
                  <Skeleton width={40} height={40} radius={10} />
                  <Words width={wide(i, 32, 7)} line={16} />
                </div>
              ))}
            </div>
          </ScrollFade>
        </div>
      </div>
    );
  if (view === "columns")
    return (
      <div className="columns-wait">
        {/* A folder's own is beside the one it is in. */}
        {(b.place.at === "folder" && b.place.folder && !b.query ? [0, 1] : [0]).map((column) => (
          <div key={column} className="column">
            {grouped(
              n.map((i) => (
                <div key={i} className="column-row">
                  <Skeleton width={20} height={20} radius={5} />
                  <Words width={wide(i + column, 64, 16)} />
                </div>
              )),
            )}
          </div>
        ))}
      </div>
    );
  if (view === "list")
    return (
      <div className="list">
        {grouped(rows(n))}
      </div>
    );
  return <RowsSkeleton n={n} wide={wide} grouped={grouped} />;
}

/** The columns with only a word or a number in them. */
const NARROW: Column["id"][] = ["size", "limit", "version", "channel"];
const GROUPED: Column["id"][] = ["people", "tools", "events", "permissions", "connections", "dependencies"];
function RowsSkeleton({ n, wide, grouped }: { n: number[]; wide: (i: number, least: number, step: number) => number; grouped: (things: ReactNode) => ReactNode }) {
  const b = useBrowse();
  const table = useRef<HTMLDivElement>(null);
  const { shown, line, style } = useColumns(b, table);
  const more = (
    <span className="more-wait">
      <Skeleton width={14} height={4} />
    </span>
  );
  const box = <Skeleton width={16} height={16} radius={5} />;
  return (
    <div className="rows" ref={table} data-line={line} style={style}>
      <div className="rows-head">
        <span className="row-start">
          {box}
          <Words width={32} line={16} />
        </span>
        {shown.map(({ id, label }) => (
          <Words key={id} width={label.length * 6} line={16} />
        ))}
        <span className="more-wait">
          <Skeleton width={16} height={16} radius={5} />
        </span>
      </div>
      <div className="rows-body">
        {grouped(
          n.map((i) => (
            <div key={i} className="row">
              <span className="row-start">
              {box}
              <span className="row-name">
                <Skeleton width={20} height={20} radius={5} />
                <span className="row-words">
                  <Words width={wide(i, 72, 18)} />
                  <span className="row-meta">
                    <Words width={wide(i + 1, 120, 20)} line={16} />
                  </span>
                </span>
              </span>
              </span>
              {shown.map(({ id }, at) => (
                <span key={id} className="row-cell">
                  {/* Few files are shared, so few rows have anything there. */}
                  {id === "from" ? <Skeleton width={i % 3 ? 56 : 44} height={20} radius={6} /> : GROUPED.includes(id) ? (id === "people" ? i % 4 === 1 : id !== "tools" || i % 3 === 0) && <GroupWait /> : id === "link" ? i % 4 === 1 && <Words width={62} /> : id === "start" ? i % 3 === 0 && <Words width={20} /> : <Words width={NARROW.includes(id) ? 40 : wide(i + at, 60, 10)} />}
                </span>
              ))}
              {more}
            </div>
          )),
        )}
      </div>
    </div>
  );
}

/** A place with nothing in it: one line on why, over what brings something back and what adds something. */
function Nothing() {
  const b = useBrowse();
  /** `main`: the first of the two. */
  const button = (label: string, onClick: () => void, main = false) => (
    <button type="button" className={main ? "solid-btn" : "outline-btn"} onClick={onClick}>
      {label}
    </button>
  );
  // The field is empty and ready for other words.
  const clearSearch = () => (b.find(""), document.querySelector<HTMLElement>(".search > input")?.focus());
  const newFile = b.place.at !== "trash" && b.newFile && button("New file", b.newFile);
  const place = b.place;
  const index = b.index!;
  const missing = place.at === "trash" ? (b.trashFailed ? "Couldn't read Trash." : trashUnread(b.trash)) : unlisted(index, place, b.query);
  if (b.total)
    return (
      <>
        <p>Nothing here matches the filter. {missing}</p>
        <div className="alone-do">
          {button("Clear filter", () => clearFilter(b), true)}
          {b.query ? button("Clear search", clearSearch) : newFile}
        </div>
      </>
    );
  // A host out of reach isn't empty.
  if (missing)
    return (
      <>
        <p>
          {b.query && `Nothing found so far for “${b.query}”. `}
          {missing}
        </p>
        <div className="alone-do">
          {button("Try again", b.load, true)}
          {b.query && button("Clear search", clearSearch)}
        </div>
      </>
    );
  if (b.query)
    return (
      <>
        <p>Nothing matches “{b.query.trim()}”. Search looks at names, not at what is in files.</p>
        <div className="alone-do">
          {button("Clear search", clearSearch, true)}
          {newFile}
        </div>
      </>
    );
  if (place.at === "trash") return <p>Trash is empty.</p>;
  return (
    <>
      <p>{place.at === "library" ? "No files yet." : place.folder ? "This folder is empty." : `No files on ${placeName(b.index, place)} yet.`}</p>
      {(b.newFile || b.pickFiles) && (
        <div className="alone-do">
          {b.newFile && button("New file", b.newFile, true)}
          {b.pickFiles && button("Upload files", b.pickFiles, !b.newFile)}
        </div>
      )}
    </>
  );
}

export function Pane() {
  const b = useBrowse();
  // With nothing to show yet but the locations, a host not heard from isn't empty.
  const waiting = !b.index || (!b.entries.some((e) => e.kind !== "location") && b.short === "waiting");
  useDoublePress();
  /** A right press selects the thing it was on, as a press does, or none: the menu is about what is selected. */
  const pick = (target: EventTarget | null | undefined) => {
    if (!(target instanceof Element)) return;
    const on = target.closest<HTMLElement>("[data-id]");
    // On one of several, the menu is for them all.
    if (on?.dataset.id && b.markedIds.has(on.dataset.id)) return;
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
    if (e.key === "Enter" || (mod && e.key === "ArrowDown")) return entry && (done(), b.open(entry), "folder" in entry && b.focusSoon());
    if (e.key === "F2") return entry && b.canRename(entry) && (done(), b.rename(entry));
    if (e.key === "Delete" || (mod && e.key === "Backspace")) return entry && (done(), b.remove(entry));
    if (mod || e.altKey) return;
    const to = optionFrom(from, e.key);
    if (to) return done(), to.focus(), b.select(to.dataset.id!);
    if (b.view !== "columns") return;
    // In the columns, right goes into the selected folder and left goes back out of this one.
    if (e.key === "ArrowRight" && entry && "folder" in entry) done(), b.open(entry), b.focusSoon();
    else if (e.key === "ArrowLeft" && !b.query && b.place.at === "folder" && b.place.folder) done(), b.up(), b.focusSoon();
  }
  const here = b.place.at === "folder" && !b.query ? b.place : undefined;
  /** The list the band is in: in the columns it picks from one. */
  const ground = useRef<Element | null>(null);
  const band = useMarquee(
    b.marked,
    (ids) => {
      const column = ground.current instanceof HTMLElement ? ground.current.dataset.folder : undefined;
      // In another column than this folder's, it goes to that one, as a press on a thing there does.
      if (ids.length && here && column !== undefined && column !== here.folder) b.go({ ...here, folder: column });
      b.mark(ids);
    },
    () => ground.current?.querySelectorAll<HTMLElement>("[role=option]") ?? [],
  );
  /** A mouse drag from between the things, or from anywhere in a row but its picture and words, draws a band. */
  function onPointerDown(e: PointerEvent<HTMLElement>) {
    const at = e.target as Element;
    const on = at.closest("[data-id]");
    if (b.view === "gallery" || at.closest("button, a") || (on && (!on.matches(".row, .item") || at.closest(".glyph, .row-words")))) return;
    // The scrollbar's own drag scrolls.
    const box = at.getBoundingClientRect();
    if (!on && (e.clientX - box.left > at.clientLeft + at.clientWidth || e.clientY - box.top > at.clientTop + at.clientHeight)) return;
    const column = at.closest<HTMLElement>(".column");
    // Beside a list of its own, a folder's column is a look inside it.
    if (b.view === "columns" && (!column || (!here && column.dataset.folder !== undefined))) return;
    ground.current = column ?? e.currentTarget;
    band.onPointerDown(e);
  }
  return (
    <div className="pane-frame">
      {band.rect && createPortal(<div className="marquee" style={band.rect} aria-hidden />, document.body)}
      {b.failed ? (
        <div className="alone" role="alert">
          <p>{b.failed}</p>
          <button type="button" className="outline-btn" onClick={b.load}>
            Try again
          </button>
        </div>
      ) : (
        <SkeletonReveal loading={waiting} skeleton={<PaneSkeleton />}>
          {b.index && (
            <MenuRoot onOpenChange={(open, { event }) => void (open && pick(event?.target))}>
              <MenuContextTrigger
                className="pane"
                data-over={b.over === "pane" || undefined}
                onContextMenuCapture={(e) => pick(e.target)}
                onKeyDown={onKeyDown}
                onPointerDown={onPointerDown}
                // The table scrolls in its own column: a wheel over the room beside it is the table's too.
                onWheel={(e: WheelEvent<HTMLElement>) => {
                  if (b.view === "table" && !(e.target as Element).closest(".rows")) e.currentTarget.querySelector(".pane-scroll")?.scrollBy(0, e.deltaY * (e.deltaMode ? 16 : 1));
                }}
                // A press between the things selects none.
                onClick={(e: MouseEvent) => void ((e.target as Element).closest("[data-id], button, a") || b.select(""))}
                {...(here && b.view !== "columns" ? b.dropOn("pane", here.host, here.folder) : {})}
              >
                {b.entries.length > 0 && b.place.at === "trash" && trashUnread(b.trash) && (
                  <p className="pane-note" role="status">
                    {trashUnread(b.trash)}{" "}
                    <button type="button" className="outline-btn" onClick={b.load}>
                      Try again
                    </button>
                  </p>
                )}
                {!b.entries.length && (b.total > 0 || !(here && b.view === "columns")) ? (
                  <div className="alone">
                    <Nothing />
                  </div>
                ) : b.view === "cards" ? (
                  <Cards />
                ) : b.view === "icons" ? (
                  <Tiles />
                ) : b.view === "list" ? (
                  <List />
                ) : b.view === "table" ? (
                  <Rows />
                ) : b.view === "gallery" ? (
                  <Gallery />
                ) : (
                  <Columns />
                )}
              </MenuContextTrigger>
              <MenuContent className="menu" aria-label={b.several.length ? items(b.several.length) : (b.picked?.name ?? placeName(b.index, b.place))} style={{ width: 220 }}>
                <MenuItems />
              </MenuContent>
            </MenuRoot>
          )}
        </SkeletonReveal>
      )}
    </div>
  );
}

/** What a drag carries: files and folders, each by what its host calls it. */
export const DRAG = "application/x-alto-file";
export type Dragged = { kind: "file" | "folder"; key: string; host: string };
export const dragged = (e: DragEvent): Dragged[] | undefined => {
  const raw = e.dataTransfer.getData(DRAG);
  return raw ? (JSON.parse(raw) as Dragged[]) : undefined;
};
