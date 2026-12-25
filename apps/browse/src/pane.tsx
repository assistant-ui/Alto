// What is in the place Browse is at, four ways: icons, a list, columns that go a folder deeper to the right, and a gallery,
// one thing large over a strip of them all. A press selects, and shows a file in the Info panel; a double press opens (one
// press on a touch screen), and a right press or a long one opens what can be done.
// The arrow keys move through them; only one is in the tab order.
import {
  ArrowUpRight01Icon,
  Cancel01Icon,
  Clock01Icon,
  CloudIcon,
  Copy01Icon,
  CursorRectangleSelection01Icon,
  DashboardSquare01Icon,
  DashboardSquareAddIcon,
  Delete02Icon,
  Download01Icon,
  Edit02Icon,
  FavouriteIcon,
  FileAddIcon,
  Files01Icon,
  FilterIcon,
  Folder01Icon,
  FolderAddIcon,
  FolderExportIcon,
  GalleryThumbnailsIcon,
  GitForkIcon,
  GridViewIcon,
  HardDriveIcon,
  HistoryIcon,
  Home01Icon,
  InformationCircleIcon,
  LaptopIcon,
  LayoutThreeColumnIcon,
  LibraryIcon,
  Link01Icon,
  ListViewIcon,
  Logout03Icon,
  Search01Icon,
  ServerStack01Icon,
  SmartPhone01Icon,
  SortByDown02Icon,
  SquareLock02Icon,
  Store01Icon,
  Undo02Icon,
  UserAdd01Icon,
  UserMultipleIcon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { alto, type FileIndex, type IndexedFile, type IndexedFolder, type TrashedFile } from "@alto-os/sdk";
import { Menu as MenuRoot, MenuContent, MenuContextTrigger } from "@ui-sdk/react/menu";
import { ago } from "alto-ui/ago";
import { Avatar, AvatarGroup, cx, Fold, Icon, Item, LikeButton, Line, ScrollFade, Menu, Skeleton, SkeletonReveal, Sub, Switch, Tip, useNarrow, type AnyIcon } from "alto-ui/kit";
import { drivePicture, folderPicture } from "alto-ui/folder";
import { chooses, useMarquee } from "alto-ui/marquee";
import { usePanels } from "alto-ui/kit/panels";
import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type HTMLAttributes, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { createPortal, flushSync } from "react-dom";
import { canMove, daysLeft, fileKind, formatSize, isDraft, ownsFile, pathTo } from "alto-ui/files";
import { appAwaited, appFiles, appsOf, appUnlisted, authorOf, awaited, changedAt, countIn, countOf, didDocument, downloadsFiles, dropWord, dropWordOf, entryOf, favoritesIn, filesOf, filters, folderId, folderInOrder, groupsOf, hasLink, hostLabel, isCounted, items, keepsLooks, liveUrl, makesApps, moveTargets, onHome, takesOffHome, NO_FILTER, opensInTrash, peopleIn, placeName, holderOf, placeOf, roleOf, ROLES, samePlace, sharedTargets, sharingOf, sharingUnknown, sortsOf, whereIs, accountOn, readTools, saysTools, toolName, toolsKnown, toolWords, trashUnread, unlisted, type Choices, type Entry, type FileEntry, type Filter, type Order, type Place, type SortBy, type AppTool, type ListedApp } from "./files";
import { STORE_NAME } from "../../../workers/dashboard/src/name";
import { sheetPicture } from "alto-ui/sheet";

export type View = "icons" | "list" | "columns" | "gallery";
export const VIEWS: { value: View; label: string; icon: AnyIcon }[] = [
  { value: "icons", label: "Icons", icon: GridViewIcon },
  { value: "list", label: "List", icon: ListViewIcon },
  { value: "columns", label: "Columns", icon: LayoutThreeColumnIcon },
  { value: "gallery", label: "Gallery", icon: GalleryThumbnailsIcon },
];

/** A tap opens on a touch screen, where there is no double press. */
export const touch = matchMedia("(hover: none)").matches;

const LISTS = { library: LibraryIcon, recents: Clock01Icon, apps: DashboardSquare01Icon, home: Home01Icon, files: Files01Icon, shared: UserMultipleIcon, trash: Delete02Icon };
/** What a place is: a list of its own, or a host (the device in the person's hands, the cloud, a computer of someone's) and its folders. */
export function placeIcon(place: Place): AnyIcon {
  if (place.at !== "folder") return LISTS[place.at];
  if (place.folder) return Folder01Icon;
  return place.host === "device" ? (touch ? SmartPhone01Icon : LaptopIcon) : place.host === "cloud" ? CloudIcon : ServerStack01Icon;
}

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
  /** What is typed in Search. While there is any, `entries` are the apps and files it finds, on every host. */
  query: string;
  /** What is shown: what the filter lets through, in order. */
  entries: Entry[];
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
  mark: (ids: string[]) => void;
  /** The view in use: columns only on a page wide enough. */
  view: View;
  setView: (view: View) => void;
  /** What the things are in order of. What Search found is best match first. */
  order: Order;
  setOrder: (order: Order) => void;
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
  /** To the folder this one is in, with it selected. */
  up: () => void;
  select: (id: string) => void;
  /** The keyboard's focus goes to what is selected once the page has drawn, or to the first thing. */
  focusSoon: () => void;
  open: (entry: Entry) => void;
  canRename: (entry: Entry) => boolean;
  rename: (entry: Entry) => void;
  move: (entry: Entry) => void;
  /** Into a folder on its host, by the folder's id. */
  moveTo: (entry: Entry, folder: string) => void;
  remove: (entry: Entry) => void;
  /** The same for several at once. */
  moveAll: (entries: Entry[]) => void;
  removeAll: (entries: Entry[]) => void;
  putBackAll: (entries: Entry[]) => void;
  /** Makes an app the person's own, as another one: Alto asks first, and opens it. */
  forkApp: (app: ListedApp) => void;
  share: (file: IndexedFile) => void;
  history: (file: IndexedFile) => void;
  copyLink: (file: IndexedFile) => void;
  fork: (file: IndexedFile, into?: string) => void;
  download: (file: IndexedFile) => void;
  closeWeb: (file: IndexedFile) => void;
  putBack: (file: TrashedFile) => void;
  /** Puts a file or a folder on Alto's Home, as an icon among the apps' that opens it. */
  addToHome: (entry: Entry) => void;
  /** Takes it off: it stays where it is. */
  offHome: (entry: Entry) => void;
  /** Makes it one of the sidebar's Favorites, or takes it out of them. */
  favorite: (entry: Entry, on: boolean) => void;
  /** The files open to use in the right panel, each a tab beside Info. */
  tabs: FileEntry[];
  /** The right panel's tabs by their ids, the one shown first, then by when each last was. Info is "". */
  shown: string[];
  showTab: (id: string) => void;
  openHere: (entry: FileEntry) => void;
  closeTab: (id: string) => void;
  emptyTrash: () => void;
  /** Opens Alto's Settings, over Browse. */
  openSettings: () => void;
  /** Opens Alto's store, from Applications, for a person who has it. */
  openStore: (() => void) | undefined;
  /** New, on every page: in this folder, or at the top of the host that keeps folders. Undefined with no such host here. */
  newFolder: (() => void) | undefined;
  newFile: (() => void) | undefined;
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

/** An icon or a letter on a plate the size and shape of an app's icon. */
function Plate({ size, icon, letter }: { size: number; icon?: AnyIcon; letter?: string }) {
  return (
    <span className="glyph is-plate" style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.44)), borderRadius: Math.round(size * 0.26) }} aria-hidden>
      {icon ? <Icon name={icon} size={Math.max(14, size / 2)} /> : letter}
    </span>
  );
}

export const Picture = ({ src, size }: { src: string; size: number }) => <img className="glyph" src={src} alt="" width={size} height={size} draggable={false} />;

/** An app's icon: its first letter when it has none. */
const AppPicture = ({ app, size }: { app: { name: string; icon?: string }; size: number }) => (app.icon ? <Picture src={app.icon} size={size} /> : <Plate size={size} letter={[...app.name][0]?.toUpperCase()} />);

/** A location's drive, a folder, an app's icon, or for a file a page with its app's icon on the corner. */
export function Glyph({ entry, size }: { entry: Entry; size: number }) {
  // Too small a one has no room for its icon, and keeps its color.
  if (entry.kind === "folder") return <Picture src={folderPicture(size < 32 ? { color: entry.folder.color } : entry.folder)} size={size} />;
  if (entry.kind === "location") return <Picture src={drivePicture(size < 32 ? undefined : (placeIcon({ at: "folder", host: entry.folder.host, folder: "" }) as IconSvgElement))} size={size} />;
  if (entry.kind === "app") return <AppPicture app={entry.app} size={size} />;
  const small = size < 32;
  return (
    <span className="glyph is-file" style={{ width: size, height: size }} aria-hidden>
      <Picture src={sheetPicture(entry.file.app, small)} size={size} />
      <AppPicture app={entry.file.app} size={Math.round(size * (small ? 0.58 : 0.53))} />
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

/**
 * Who a shared file is shared with, and a link when one opens it; only that it is shared, where its host says neither.
 * `brief`: an icon alone, where there is no room for people.
 */
function SharedMark({ entry, brief }: { entry: Entry; brief?: boolean }) {
  if (entry.kind !== "file" || !entry.file.shared) return null;
  const shared = brief ? undefined : peopleIn(entry.file);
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

const kindOf = (entry: Entry) => (entry.kind === "location" ? "Location" : entry.kind === "folder" ? "Folder" : entry.kind === "app" ? "Application" : entry.kind === "file" ? fileKind(entry.file) : entry.file.app.name);
/** The same for Details, where the app a file is of has a row of its own. */
const typeOf = (entry: Entry) => (entry.kind === "file" && isDraft(entry.file) ? "Draft" : "file" in entry && !opensInTrash(entry) ? "File" : kindOf(entry));
const openedOf = (entry: Entry) => (entry.kind === "app" ? `added ${ago(entry.app.added)}` : entry.kind === "file" && entry.file.at !== undefined ? ago(entry.file.at) : "");
/** A file's size, or how much there is in a folder or of an app: nothing while there may be more. */
function sizeOf(index: FileIndex, entry: Entry): string {
  if ("folder" in entry) return !isCounted(index, entry.folder.host) ? "" : items(countIn(index, entry.folder));
  if (entry.kind === "file") return entry.file.size === undefined ? "" : formatSize(entry.file.size);
  const files = entry.kind === "app" && !appAwaited(index, entry.app.did) && !appUnlisted(index, entry.app.did) ? filesOf(index, entry.app) : 0;
  return files ? `${files} ${files === 1 ? "file" : "files"}` : "";
}
const leftOf = (file: TrashedFile) => {
  const days = daysLeft(file.purgeAt);
  return `${days} ${days === 1 ? "day" : "days"}`;
};

const sentence = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1);
/** Whether this is Applications, where every thing is one, so each says what it does instead. */
const inApps = (b: Browse) => b.place.at === "apps" && !b.query;
const whereOf = (b: Browse, entry: Entry) => {
  const at = b.gathered && holderOf(b.index!, entry);
  return at ? whereIs(b.index!, at) : undefined;
};
/** What a thing is, or where it is in a place that gathers them. */
const whatOf = (b: Browse, entry: Entry) =>
  entry.kind === "app" ? (inApps(b) && entry.app.description) || (b.gathered ? "Applications" : kindOf(entry)) : whereOf(b, entry) ?? kindOf(entry);

/** What a list says of a thing, a column each. */
const cellsOf = (b: Browse, entry: Entry): string[] =>
  entry.kind === "trashed" ? [kindOf(entry), sentence(ago(entry.file.deleted)), leftOf(entry.file)] : [whatOf(b, entry), sizeOf(b.index!, entry), sentence(entry.kind === "app" && inApps(b) ? ago(entry.app.added) : openedOf(entry))];

/** The same in one line, where there are no columns: in a list with little room, and in the gallery. */
const lineOf = (b: Browse, entry: Entry): string =>
  (entry.kind === "app" && inApps(b) ? [whatOf(b, entry)] : entry.kind === "trashed" ? [kindOf(entry), `deleted ${ago(entry.file.deleted)}`, `${leftOf(entry.file)} left`] : [whatOf(b, entry), sizeOf(b.index!, entry), openedOf(entry)]).filter(Boolean).join(" · ");

// --- The menus. The bar has each of them, and a right press on the page all of them; a right press on a thing, and the
// bar's More, have what can be done with it.

/** The views there is room for: columns need a wide page. */
export function useViews() {
  const narrow = useNarrow();
  return VIEWS.filter((v) => !narrow || v.value !== "columns");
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
  const sorts = sortsOf(b.place, b.query, b.entries);
  return (
    <>
      {sorts.map((s) => (
        <Item key={s.value} checked={by === s.value} onSelect={() => b.setOrder({ by: s.value, back: by === s.value && back })}>
          {s.label}
        </Item>
      ))}
      <Line />
      {sorts.find((s) => s.value === by)!.ways.map((way, i) => (
        <Item key={way} checked={back === (i === 1)} onSelect={() => b.setOrder({ by, back: i === 1 })}>
          {way}
        </Item>
      ))}
    </>
  );
}

/** Whether there is anything to filter by, or a filter to take off. */
export const canFilter = ({ choices, filter }: Browse) => choices.some((c) => c.tells) || filters(filter);

/** All there is to filter by, each with its choices beside it: any number of them, and the menu stays for the next. One that says the same of everything here is off. */
export function FilterItems() {
  const b = useBrowse();
  return (
    <>
      {b.choices.map(({ by, label, choices, tells }) => {
        const chosen = b.filter[by] ?? [];
        const [first, ...more] = choices.filter((c) => chosen.includes(c.value));
        return (
          <Fragment key={by}>
            {(by === "role" || by === "date") && <Line />}
            {tells || chosen.length > 0 ? (
              <Sub label={first ? `${label}: ${first.label}${more.length ? ` +${more.length}` : ""}` : label}>
                {choices.map((c) => (
                  <Item
                    key={c.value}
                    icon={by === "host" ? placeIcon({ at: "folder", host: c.value, folder: "" }) : undefined}
                    media={by !== "app" ? undefined : c.icon ? <img src={c.icon} alt="" width={16} height={16} /> : <Plate size={16} letter={[...c.label][0]?.toUpperCase()} />}
                    checked={chosen.includes(c.value)}
                    keepOpen
                    onSelect={() => b.setFilter({ ...b.filter, [by]: chosen.includes(c.value) ? chosen.filter((v) => v !== c.value) : [...chosen, c.value] })}
                  >
                    {c.label}
                  </Item>
                ))}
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
      <Item disabled={!filters(b.filter)} onSelect={() => b.setFilter(NO_FILTER)}>
        Clear filter
      </Item>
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
  const off = onHome(thing) && takesOffHome(b.index!);
  return (
    <Item icon={Home01Icon} onSelect={() => (off ? b.offHome(entry) : b.addToHome(entry))}>
      {off ? "Remove from Home" : "Add to Home"}
    </Item>
  );
}

/** Whether it can be a favorite: a file, a folder or an app, with a shell that keeps them. */
const canFavorite = (index: FileIndex, entry: Entry) => !!favoritesIn(index) && (entry.kind === "file" || entry.kind === "folder" || entry.kind === "app");

function FavoriteItem({ entry }: { entry: Entry }) {
  const b = useBrowse();
  if (!canFavorite(b.index!, entry)) return null;
  const on = favoritesIn(b.index!)!.includes(entry.id);
  return (
    <Item icon={FavouriteIcon} onSelect={() => b.favorite(entry, !on)}>
      {on ? "Remove from Favorites" : "Add to Favorites"}
    </Item>
  );
}

/** Takes it away, in the word for it. Alto asks first, or Browse for what is in Trash; an empty folder just goes. */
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

function EntryItems({ entry }: { entry: Entry }) {
  const b = useBrowse();
  const index = b.index!;
  if (entry.kind === "trashed")
    return (
      <>
        {opensInTrash(entry) && <Item icon={ArrowUpRight01Icon} shortcut="enter" onSelect={() => b.open(entry)}>Open</Item>}
        <Item icon={Undo02Icon} onSelect={() => b.putBack(entry.file)}>Put back</Item>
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
        <FavoriteItem entry={entry} />
        <Line />
        <Item icon={Edit02Icon} shortcut="f2" onSelect={() => b.rename(entry)}>{keepsLooks(index, entry.folder.host) ? "Edit…" : "Rename…"}</Item>
        <Item icon={FolderExportIcon} onSelect={() => b.move(entry)}>Move to…</Item>
        <DropItem entry={entry} />
      </>
    );
  if (entry.kind === "app")
    return (
      <>
        <Item icon={ArrowUpRight01Icon} shortcut="enter" onSelect={() => b.open(entry)}>Open</Item>
        {!inApps(b) && <Item icon={DashboardSquare01Icon} onSelect={() => b.go({ at: "apps" }, entry.id)}>Show in Applications</Item>}
        <InfoItem select={entry.id} />
        <FavoriteItem entry={entry} />
        {entry.app.forkable && <Item icon={GitForkIcon} onSelect={() => b.forkApp(entry.app)}>Fork…</Item>}
        <DropItem entry={entry} />
      </>
    );
  const f = entry.file;
  const owner = ownsFile(index, f);
  const inCloud = f.host === "cloud" && !f.install && !f.workspace;
  const at = placeOf(index, f);
  const elsewhere = !samePlace(b.place, at) || !!b.query;
  return (
    <>
      <Item icon={ArrowUpRight01Icon} shortcut="enter" onSelect={() => b.open(entry)}>Open in {f.app.name}</Item>
      {elsewhere && <Item icon={placeIcon(at)} onSelect={() => b.go(at, entry.id)}>Show in {at.folder ? `“${placeName(index, at)}”` : placeName(index, at)}</Item>}
      <InfoItem select={entry.id} />
      <HomeItem entry={entry} thing={f} />
      <FavoriteItem entry={entry} />
      <Line />
      {b.canRename(entry) && <Item icon={Edit02Icon} shortcut="f2" onSelect={() => b.rename(entry)}>Rename…</Item>}
      {canMove(index, f) && <Item icon={FolderExportIcon} onSelect={() => b.move(entry)}>Move to…</Item>}
      {/* A copy on its host: a duplicate, or into a fork of its app on this device (Alto asks before that one). */}
      {owner && inCloud && <Item icon={Copy01Icon} onSelect={() => b.fork(f)}>Duplicate</Item>}
      {f.history && <Item icon={HistoryIcon} onSelect={() => b.history(f)}>Version history…</Item>}
      {owner && inCloud && downloadsFiles(index) && <Item icon={Download01Icon} onSelect={() => b.download(f)}>Download a copy</Item>}
      {f.forks?.map((fork) => (
        <Item key={fork.did} icon={GitForkIcon} onSelect={() => b.fork(f, fork.did)}>Fork into {fork.name}…</Item>
      ))}
      {(inCloud || f.url || f.openWeb) && <Line />}
      {inCloud && <Item icon={UserAdd01Icon} onSelect={() => b.share(f)}>Share…</Item>}
      {f.url && <Item icon={Link01Icon} onSelect={() => b.copyLink(f)}>Copy link</Item>}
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
      <NewItems named />
      {b.openStore && <Item icon={Store01Icon} onSelect={b.openStore}>Open {STORE_NAME}</Item>}
      <Line />
      <Sub icon={VIEWS.find((v) => v.value === b.view)!.icon} label="View" width={180}>
        <ViewItems />
      </Sub>
      {!b.query && (
        <Sub icon={SortByDown02Icon} label="Sort by" width={180}>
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

/** What can be done with several things at once: only what can be with every one of them. */
function SeveralItems({ entries }: { entries: Entry[] }) {
  const b = useBrowse();
  const index = b.index!;
  const drop = dropWordOf(index, entries);
  const kept = favoritesIn(index);
  const on = entries.every((e) => kept?.includes(e.id));
  return (
    <>
      {entries.every((e) => e.kind === "trashed") && <Item icon={Undo02Icon} onSelect={() => b.putBackAll(entries)}>Put back</Item>}
      {entries.every((e) => canFavorite(index, e)) && (
        <Item icon={FavouriteIcon} onSelect={() => entries.forEach((e) => kept!.includes(e.id) === on && b.favorite(e, !on))}>
          {on ? "Remove from Favorites" : "Add to Favorites"}
        </Item>
      )}
      {sharedTargets(index, entries) && <Item icon={FolderExportIcon} onSelect={() => b.moveAll(entries)}>Move to…</Item>}
      <Item icon={Cancel01Icon} onSelect={() => b.mark([])}>Deselect</Item>
      {drop && (
        <>
          <Line />
          <Item icon={dropIcon(drop)} danger shortcut="mod+delete" onSelect={() => b.removeAll(entries)}>{entries.every((e) => e.kind === "folder") ? drop : `${drop}…`}</Item>
        </>
      )}
    </>
  );
}

/** What can be done with what is selected, else with the page. */
export function MenuItems() {
  const { picked, several } = useBrowse();
  if (several.length) return <SeveralItems entries={several} />;
  return picked ? <EntryItems entry={picked} /> : <PlaceItems />;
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
  const on = b.marked.includes(entry.id);
  /** Whether a press takes it in among the selected, or lets it go: with Shift or ⌘, and not in the gallery, which shows one. */
  const turns = (e: MouseEvent) => chooses(e) && b.view !== "gallery" && b.entries.includes(entry);
  const pick = () => {
    if (b.selected === entry.id) return;
    if (column === undefined || entry.kind === "app" || (b.place.at === "folder" && column === b.place.folder)) b.select(entry.id);
    else b.go({ at: "folder", host: "folder" in entry ? entry.folder.host : entry.file.host, folder: column }, entry.id);
  };
  return {
    role: "option",
    "data-id": entry.id,
    tabIndex: lead ? 0 : -1,
    "aria-selected": on,
    "data-over": b.over === entry.id || undefined,
    // Focus selects one alone, so such a press gives it none.
    onMouseDown: (e: MouseEvent) => void (turns(e) && e.preventDefault()),
    onClick: (e: MouseEvent<HTMLElement>) => {
      if (turns(e)) return b.mark(on ? b.marked.filter((id) => id !== entry.id) : [...b.marked, entry.id]);
      if (touch && !tapPicks && entry.kind !== "trashed") return b.open(entry);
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
    const down = (e: globalThis.PointerEvent) => {
      opened = !!first && e.button === 0 && e.timeStamp - first.at < 500 && Math.hypot(e.clientX - first.x, e.clientY - first.y) < 6;
      if (!opened) return;
      e.preventDefault();
      e.stopPropagation();
      now.current.open(first!.entry);
      first = undefined;
    };
    const press = (e: globalThis.MouseEvent) => {
      // Its second press's own click, which the keyboard's never is (`detail` 0): that one goes through, whatever came before.
      const second = opened && e.detail > 0;
      opened = false;
      if (second) return e.preventDefault(), e.stopPropagation();
      const at = e.target as Element;
      const id = !chooses(e) && !at.closest("button, a") && at.closest<HTMLElement>(".pane [data-id]")?.dataset.id;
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
  return (
    <div className="tile" {...useOption(entry, lead)}>
      <Glyph entry={entry} size={48} />
      <span className="tile-name">
        <Name entry={entry} />
      </span>
      <SharedMark entry={entry} brief />
    </div>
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

function Row({ entry, lead }: { entry: Entry; lead: boolean }) {
  const b = useBrowse();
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
          <span className="row-meta">{lineOf(b, entry)}</span>
        </span>
      </span>
      {cellsOf(b, entry).map((cell, i) => (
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
  const sorts = sortsOf(b.place, b.query, b.entries);
  const heads: { label: string; value?: SortBy }[] =
    b.place.at === "trash" && !b.query
      ? [...sorts, { label: "Gone for good in" }]
      : inApps(b)
        ? sorts.flatMap((s) => (s.value === "name" ? [s, { label: "About" }] : [s]))
        : sorts.map((s) => (b.gathered && s.value === "kind" ? { label: "Where" } : s));
  const { by, back } = b.order;
  return (
    <div className="rows" data-wide={b.gathered || inApps(b) || undefined}>
      <div className="rows-head">
        {heads.map(({ label, value }) => {
          const on = value === by;
          // Pressed again, it runs the other way. What Search found has no order to choose.
          return value && !b.query ? (
            <button key={label} type="button" aria-pressed={on} onClick={() => b.setOrder({ by: value, back: on && !back })}>
              {label}
              {on && <Icon name={back ? "chevron-up" : "chevron-down"} size={14} />}
            </button>
          ) : (
            <span key={label}>{label}</span>
          );
        })}
      </div>
      <ScrollFade className="pane-scroll">
        <div className="rows-body" role="listbox" aria-multiselectable aria-label={b.query ? "Found" : placeName(b.index, b.place)}>
          <Grouped entries={b.entries}>{(entry) => <Row key={entry.id} entry={entry} lead={entry.id === lead} />}</Grouped>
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
      <SharedMark entry={entry} brief />
      {"folder" in entry && <Icon name="chevron-right" size={14} />}
    </div>
  );
}

/**
 * Columns: the host's top, then each folder on the way down to this one, then what the selected thing holds: a folder's
 * things. A list of its own (Library, Recents, what Search found) is one column, and a folder selected in it the next.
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
    <button type="button" className={className} onClick={() => (entry.kind === "trashed" ? b.putBack(entry.file) : b.open(entry))}>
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
          <SharedMark entry={shown} />
        </span>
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

/** A row, as a settings page has them: what it is, with more to say of it under that (`note`), then what it is set to or what changes it. */
const Fact = ({ name, note, children }: { name: string; note?: ReactNode; children?: ReactNode }) => (
  <div>
    <dt>
      {name}
      {note && <small>{note}</small>}
    </dt>
    <dd>{children}</dd>
  </div>
);
const Facts = ({ label, children }: { label: string; children: ReactNode }) => (
  <section>
    <h4>{label}</h4>
    <dl>{children}</dl>
  </section>
);

/** Whether a dialog that `slot` isn't in is open, or a menu over the box it is in. */
function useCovered(slot: RefObject<HTMLElement | null>) {
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    const over = (el: Element) => {
      if (el.contains(slot.current)) return false;
      if (!el.matches(".menu")) return true;
      const [a, b] = [el, slot.current!.parentElement!].map((x) => x.getBoundingClientRect()) as [DOMRect, DOMRect];
      return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    };
    const look = () => slot.current && setCovered([...document.querySelectorAll(".menu:popover-open, .dialog:popover-open, dialog[open]")].some(over));
    // A menu has its place a moment after it opens.
    const toggled = () => (look(), requestAnimationFrame(look));
    // One taken out of the page while it is open says nothing as it goes.
    const gone = new MutationObserver(look);
    gone.observe(document.body, { childList: true, subtree: true, attributeFilter: ["open"] });
    document.addEventListener("toggle", toggled, true);
    look();
    return () => (gone.disconnect(), document.removeEventListener("toggle", toggled, true));
  }, [slot]);
  return covered;
}

/**
 * The file itself, live, in its own app: at its address only to see, at its key after "use:" to use (opensHere). Alto lays
 * that app's page over this one, so it steps aside for a menu or a dialog, or while `away`, and it starts once the panel
 * is still and the person has stopped on the file. Aside it keeps its size, so its page doesn't move.
 */
export function LiveFile({ address, away = false }: { address: string; away?: boolean }) {
  const slot = useRef<HTMLDivElement>(null);
  const aside = useCovered(slot) || away;
  useEffect(() => {
    let shown: { remove(): void } | undefined;
    const start = setTimeout(() => (shown = alto.embedFile(slot.current!, address)), 350);
    return () => (clearTimeout(start), shown?.remove());
  }, [address]);
  // Alto follows the slot as it scrolls or sizes, and this is neither.
  useLayoutEffect(() => void slot.current!.dispatchEvent(new Event("scroll")), [aside]);
  return <div ref={slot} className="preview-live" data-aside={aside || undefined} />;
}

/** Whether it is one of the sidebar's Favorites, and a press away from being one. */
function Heart({ entry }: { entry: Entry }) {
  const b = useBrowse();
  const on = favoritesIn(b.index!)!.includes(entry.id);
  return (
    <Tip label={on ? "Remove from Favorites" : "Add to Favorites"} side="top">
      <LikeButton liked={on} label="Favorite" onChange={(next) => b.favorite(entry, next)} />
    </Tip>
  );
}

/** The Info tab, about what is selected, else about the place: its picture, its name and who it is by, the file itself where its app shows it, both staying at the top, what there is to say scrolling under them, and at the foot what forks an app and what takes a thing away. */
export function Info() {
  const b = useBrowse();
  const { index } = b;
  const open = usePanels().isOpen("right");
  const entry = b.picked;
  const url = entry?.kind === "file" ? liveUrl(entry.file) : undefined;
  // With nothing picked it is about the place: a folder looks as it does in its own.
  const shown = entry ?? (b.index && !b.query && b.place.at === "folder" ? entryOf(b.index, folderId(b.place.host, b.place.folder)) : undefined);
  const by = index && shown && authorOf(index, shown);
  if (b.several.length) return <SeveralInfo entries={b.several} />;
  const drop = entry && dropWord(entry);
  const fork = entry?.kind === "app" && entry.app.forkable ? entry.app : undefined;
  return (
    <div className="info">
      {index && (
        <header className="info-head">
          {shown ? <Glyph entry={shown} size={56} /> : <Plate size={56} icon={b.query ? Search01Icon : placeIcon(b.place)} />}
          <div>
            <h3>{entry ? <Name entry={entry} /> : b.query ? "Search" : placeName(index, b.place)}</h3>
            <p>{by ? sentence(by) : shown ? (shown.kind === "location" ? sizeOf(index, shown) : typeOf(shown)) : b.short === "waiting" ? <Skeleton width={44} /> : b.short ? "Not all listed" : b.query ? `${b.total} found` : items(b.total)}</p>
          </div>
          {shown && canFavorite(index, shown) && <Heart key={shown.id} entry={shown} />}
        </header>
      )}
      {entry?.kind === "app" && entry.app.description && <p className="info-words">{entry.app.description}</p>}
      {url && (
        <div className="preview">
          <Glyph entry={entry!} size={72} />
          {open && <LiveFile key={url} address={url} />}
        </div>
      )}
      <ScrollFade className="info-about">
        <About entry={entry} place={shown} />
      </ScrollFade>
      {(fork || drop) && (
        <footer className="info-foot">
          {fork && (
            <button type="button" className="muted-btn" onClick={() => b.forkApp(fork)}>
              <Icon name={GitForkIcon} />
              Fork
            </button>
          )}
          {drop && (
            <button type="button" className="solid-btn is-danger" onClick={() => b.remove(entry!)}>
              <Icon name={dropIcon(drop)} />
              {drop}
            </button>
          )}
        </footer>
      )}
    </div>
  );
}

/** What there is to say of it, and who is in it. With no entry it is about the place: `place`, where that is a thing too. */
function About({ entry, place }: { entry: Entry | undefined; place: Entry | undefined }) {
  const b = useBrowse();
  const index = b.index;
  if (!index) return null;
  const within = entry?.kind === "file" ? peopleIn(entry.file) : undefined;
  return (
    <div className="about">
      <Details entry={entry ?? place} picked={!!entry} />
      {within && (
        <section>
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

/** When something was, as people say it, and to the minute under its name. */
const When = ({ name, at }: { name: string; at: number }) => (
  <Fact name={name} note={new Date(at).toLocaleString("en", { dateStyle: "long", timeStyle: "short" })}>
    <time dateTime={new Date(at).toISOString()}>{sentence(ago(at))}</time>
  </Fact>
);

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
const TargetIcon = ({ folder }: { folder?: IndexedFolder }) => (folder ? <Picture src={folderPicture({ color: folder.color })} size={16} /> : null);

/** How many of a long list show before Show all. */
const FEW = 5;
/** A list's first few, and a button for the rest. `rows` draws some of them. */
function Few<T>({ of, rows }: { of: T[]; rows: (some: T[]) => ReactNode }) {
  const [all, setAll] = useState(false);
  // One more row is no longer than the button to show it.
  if (of.length <= FEW + 1) return rows(of);
  return (
    <>
      {rows(of.slice(0, FEW))}
      <Fold open={all}>{rows(of.slice(FEW))}</Fold>
      <button type="button" className="outline-btn about-all" aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? "Show fewer" : `Show all ${of.length}`}
      </button>
    </>
  );
}

/** Things in the Info panel, the first few until all are asked for, each a press away from what `onPress` does. */
function Things({ entries, onPress }: { entries: Entry[]; onPress: (entry: Entry) => void }) {
  return (
    <Few
      of={entries}
      rows={(some) => (
        <ul>
          {some.map((entry) => (
            <li key={entry.id}>
              <button type="button" className="about-file" onClick={() => onPress(entry)}>
                <Glyph entry={entry} size={24} />
                <span>
                  <Name entry={entry} />
                </span>
                <small>{sentence(openedOf(entry))}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    />
  );
}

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
        </div>
      </header>
      <ScrollFade className="info-about">
        <div className="about">
          <section>
            <h4>Selected</h4>
            <Things entries={entries} onPress={(e) => b.select(e.id)} />
          </section>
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

/** The files of an app, each a press away from open. */
function AppFiles({ app }: { app: ListedApp }) {
  const b = useBrowse();
  const files = appFiles(b.index!, app);
  return (
    <section>
      <h4>Files</h4>
      {files.length ? (
        <Things entries={files} onPress={b.open} />
      ) : appAwaited(b.index!, app.did) ? (
        <Skeleton width={88} />
      ) : (
        <p>{appUnlisted(b.index!, app.did) ?? "No files yet"}</p>
      )}
    </section>
  );
}

/** How many there are on a host, once all of them are here. */
function Count({ host, n }: { host: string; n: number }) {
  const index = useBrowse().index!;
  const place = { at: "folder", host, folder: "" } as const;
  return awaited(index, place, "").length ? <Skeleton width={14} /> : <>{isCounted(index, host) ? n : "Not all listed"}</>;
}

/** What agents can do with a file, through its app. An app that gives them nothing to do has no such part. */
function Tools({ app }: { app: ListedApp }) {
  const b = useBrowse();
  const can = saysTools(b.index!);
  const [tools, setTools] = useState(() => toolsKnown(app));
  useEffect(() => {
    if (!can || tools) return;
    let gone = false;
    void readTools(app).then(
      (read) => !gone && setTools(read),
      () => !gone && setTools([]),
    );
    return () => {
      gone = true;
    };
  }, [can, app, tools]);
  if (!can || tools?.length === 0) return null;
  const rows = (list: AppTool[]) => (
    <dl>
      {list.map((t) => (
        <Fact key={t.name} name={toolName(t)} note={toolWords(t)}>
          {t.does === "reads" ? "Read-only" : t.does === "destroys" ? "Destructive" : undefined}
        </Fact>
      ))}
    </dl>
  );
  return (
    <section aria-label="Tools">
      <h4>Tools</h4>
      <p>What agents can do in {app.name}</p>
      <SkeletonReveal
        loading={!tools}
        skeleton={
          <div className="about-wait">
            <Skeleton width="40%" />
            <Skeleton width="55%" />
            <Skeleton width="35%" />
          </div>
        }
      >
        {tools && <Few of={tools} rows={rows} />}
      </SkeletonReveal>
    </section>
  );
}

/** An app's DID, and the document its publisher keeps at it. A plain link: alto.openExternal refuses Alto's own pages, where most of them are. */
function AppId({ did }: { did: string }) {
  const url = didDocument(did);
  return (
    <Fact name="App ID" note={did}>
      {url && (
        <a className="outline-btn" href={url} target="_blank" rel="noopener noreferrer">
          {did.startsWith("did:web:") ? "did.json" : "Document"}
          <Icon name={ArrowUpRight01Icon} size={14} />
        </a>
      )}
    </Fact>
  );
}

/** All there is to say of a thing, laid out as settings are, with what can be changed changed right there. What isn't known of it is left out. */
function Details({ entry, picked }: { entry: Entry | undefined; picked: boolean }) {
  const b = useBrowse();
  const index = b.index!;
  if (!entry) return null;
  const home = (thing: object) =>
    appsOf(index) && (
      <Fact name="On Home">
        {takesOffHome(index) && entry.kind !== "app" ? <Switch label="On Home" on={onHome(thing)} onChange={(on) => (on ? b.addToHome(entry) : b.offHome(entry))} /> : onHome(thing) ? "Yes" : "No"}
      </Fact>
    );
  const location = (host: string) => {
    const top: Place = { at: "folder", host, folder: "" };
    return (
      <Fact name="Location">
        <Goes icon={<Icon name={placeIcon(top)} size={16} />} onClick={() => b.go(top)}>
          {hostLabel(index, host)}
        </Goes>
      </Fact>
    );
  };
  /** What its double press does. With nothing picked it is the place that is open already. */
  const main = picked && (
    <Fact name={entry.kind === "trashed" ? "Take out of Trash" : entry.kind === "file" ? `Open in ${entry.file.app.name}` : `Open ${entry.kind}`}>
      <MainButton entry={entry} className="outline-btn" />
    </Fact>
  );
  const type = <Fact name="Type">{typeOf(entry)}</Fact>;
  const app = (of: { did: string; name: string; icon?: string }, note?: string) => {
    const here = appsOf(index)?.find((a) => a.did === of.did);
    return (
      <Fact name="App" note={note}>
        <Goes icon={<AppPicture app={of} size={16} />} onClick={here && (() => b.go({ at: "apps" }, here.key))}>
          {of.name}
        </Goes>
      </Fact>
    );
  };
  if (entry.kind === "trashed") {
    const f = entry.file;
    return (
      <Facts label="Details">
        {main}
        {picked && opensInTrash(entry) && (
          <Fact name="Read it in Agents">
            <button type="button" className="outline-btn" onClick={() => b.open(entry)}>
              Open
            </button>
          </Fact>
        )}
        {type}
        {!opensInTrash(entry) && app(f.app)}
        {location(f.host)}
        <When name="Deleted" at={f.deleted} />
        <Fact name="Gone for good">In {leftOf(f)}</Fact>
      </Facts>
    );
  }
  if (entry.kind === "location") {
    const { host } = entry.folder;
    const you = accountOn(index, host);
    return (
      <Facts label="Details">
        {main}
        {type}
        {you && (
          <Fact name="Account">
            <Goes icon={<Avatar name={you.name} image={you.image} size={16} />}>{you.name}</Goes>
          </Fact>
        )}
        <Fact name="Files"><Count host={host} n={index.files.filter((f) => f.host === host).length} /></Fact>
        {index.hosts.some((h) => h.id === host && h.folders) && <Fact name="Folders"><Count host={host} n={index.folders.filter((d) => d.host === host).length} /></Fact>}
      </Facts>
    );
  }
  if (entry.kind === "folder") {
    const d = entry.folder;
    return (
      <>
        <Facts label="Details">
          {main}
          {type}
          <Fact name="Items"><Count host={d.host} n={countIn(index, d)} /></Fact>
          {location(d.host)}
          <Fact name="Folder">
            <FolderPick entry={entry} host={d.host} folder={d.parent} />
          </Fact>
          <Fact name={keepsLooks(index, d.host) ? "Name, color and icon" : "Name"}>
            <button type="button" className="outline-btn" onClick={() => b.rename(entry)}>
              Edit
            </button>
          </Fact>
          {home(d)}
        </Facts>
        <Facts label="Access">
          <Fact name="Role">{ROLES.owner}</Fact>
        </Facts>
      </>
    );
  }
  if (entry.kind === "app") {
    const { version, added } = entry.app;
    return (
      <>
        <Facts label="Details">
          {main}
          {type}
          {version && <Fact name="Version">{version}</Fact>}
          <When name="Added" at={added} />
          {home(entry.app)}
          <AppId did={entry.app.did} />
        </Facts>
        <AppFiles key={`files:${entry.id}`} app={entry.app} />
        <Tools key={entry.id} app={entry.app} />
      </>
    );
  }
  const f = entry.file;
  const changed = changedAt(f);
  const role = roleOf(f);
  const at = placeOf(index, f);
  const serves = appsOf(index)?.find((a) => a.did === f.app.did);
  const shared = sharingOf(f, true).map((c, i) => (i ? c.label.toLowerCase() : c.label));
  return (
    <>
      <Facts label="Details">
        {main}
        {type}
        {app(f.app, f.install && "Not on this device yet. Opening the file gets it.")}
        {location(f.host)}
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
        {home(f)}
      </Facts>
      <Facts label="Access">
        {role && <Fact name="Role">{ROLES[role]}</Fact>}
        <Fact name="Sharing" note={shared.join(", ") || (f.openWeb ? "Not shared with people or by link" : sharingUnknown(index, f))}>
          {f.host === "cloud" && !f.install && !f.workspace && (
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
          <Fact name="Link" note={f.url}>
            <button type="button" className="outline-btn" onClick={() => b.copyLink(f)}>
              Copy
            </button>
          </Fact>
        )}
      </Facts>
      {serves && <Tools key={serves.key} app={serves} />}
    </>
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
  if (!list.classList.contains("tiles")) return { ArrowUp: all[at - 1], ArrowDown: all[at + 1], Home: all[0], End: all.at(-1) }[key];
  // Groups leave rows short, so the row above or below is the one drawn there: its tile over or under this one, else its last.
  const row = (tiles: HTMLElement[], top?: number) => tiles.filter((o) => o.offsetTop === top && o.offsetLeft <= from.offsetLeft).at(-1);
  const above = all.filter((o) => o.offsetTop < from.offsetTop);
  const below = all.filter((o) => o.offsetTop > from.offsetTop);
  return { ArrowLeft: all[at - 1], ArrowRight: all[at + 1], ArrowUp: row(above, above.at(-1)?.offsetTop), ArrowDown: row(below, below[0]?.offsetTop), Home: all[0], End: all.at(-1) }[key];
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
  if (view === "columns")
    return (
      <div className="column">
        {n.map((i) => (
          <div key={i} className="column-row">
            <Skeleton width={20} height={20} radius={5} />
            <Skeleton width={72 + (i % 3) * 24} />
          </div>
        ))}
      </div>
    );
  return (
    <div className="rows">
      <div className="rows-head">
        <Skeleton width={32} />
      </div>
      <div className="rows-body">
        {n.map((i) => (
          <div key={i} className="row">
            <span className="row-name">
              <Skeleton width={20} height={20} radius={5} />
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
  const missing = unlisted(index, place, b.query) ?? (place.at === "trash" && !b.query ? (b.trashFailed ? `Couldn't list the files on ${hostLabel(index, "cloud")}.` : trashUnread(b.trash)) : undefined);
  if (b.total)
    return (
      <>
        <p>Nothing here matches the filter. {missing}</p>
        <button type="button" className="outline-btn" onClick={() => b.setFilter(NO_FILTER)}>
          Clear filter
        </button>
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
        <button type="button" className="outline-btn" onClick={b.load}>
          Try again
        </button>
      </>
    );
  if (b.query) return <p>Nothing matches “{b.query.trim()}”. Search looks at names, not at what is in files.</p>;
  if (place.at === "apps")
    return (
      <>
        <p>Apps you add to Alto show up here.</p>
        {b.openStore && (
          <button type="button" className="outline-btn" onClick={b.openStore}>
            Open {STORE_NAME}
          </button>
        )}
      </>
    );
  if (place.at === "home") return <p>Nothing is on Home. Add to Home, in a file's or a folder's menu, puts it here.</p>;
  if (place.at === "recents") return <p>Files you open show up here.</p>;
  if (place.at === "shared") return <p>Files shared with you, and the ones you share, show up here.</p>;
  if (place.at === "trash") return <p>Trash is empty.</p>;
  return (
    <>
      <p>{place.at === "library" || place.at === "files" ? "No files yet." : place.folder ? "This folder is empty." : `No files on ${placeName(b.index, place)} yet.`}</p>
      {b.newFile && (
        <button type="button" className="outline-btn" onClick={b.newFile}>
          New file
        </button>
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
    if (on?.dataset.id && b.marked.includes(on.dataset.id)) return;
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
  /** A mouse drag from between the things, or from anywhere in a list's row but its picture and name, draws a band. */
  function onPointerDown(e: PointerEvent<HTMLElement>) {
    const at = e.target as Element;
    const on = at.closest("[data-id]");
    if (b.view === "gallery" || at.closest("button, a") || (on && (!on.classList.contains("row") || at.closest(".glyph, .row-words")))) return;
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
        <SkeletonReveal loading={waiting} skeleton={<PaneSkeleton view={b.view} />}>
          {b.index && (
            <MenuRoot onOpenChange={(open, { event }) => void (open && pick(event?.target))}>
              <MenuContextTrigger
                className="pane"
                data-over={(here && b.over === "pane") || undefined}
                onContextMenuCapture={(e) => pick(e.target)}
                onKeyDown={onKeyDown}
                onPointerDown={onPointerDown}
                // A press between the things selects none.
                onClick={(e: MouseEvent) => void ((e.target as Element).closest("[data-id], button, a") || b.select(""))}
                {...(here && b.view !== "columns" ? b.dropOn("pane", here.host, here.folder) : {})}
              >
                {b.entries.length > 0 && b.place.at === "trash" && !b.query && trashUnread(b.trash) && (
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
