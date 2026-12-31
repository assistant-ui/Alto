import {
  CloudIcon,
  Delete02Icon,
  Folder01Icon,
  GalleryThumbnailsIcon,
  LayoutTopIcon,
  GridViewIcon,
  LaptopIcon,
  LayoutThreeColumnIcon,
  LibraryIcon,
  ListViewIcon,
  ServerStack01Icon,
  SmartPhone01Icon,
  TableIcon,
} from "@hugeicons/core-free-icons";
import { type FileIndex, type IndexedFile, type TrashedFile } from "@alto-os/sdk";
import { type ListedApp } from "alto-ui/app-info/says";
import { type AnyIcon } from "alto-ui/kit";
import { createContext, useContext, type HTMLAttributes } from "react";
import type { Choices, Filter, Order, Shape, sortsOf } from "./facets";
import type { Entry, FileEntry, Place } from "./files";

export const COLUMN_IDS = ["from", "what", "about", "author", "category", "people", "link", "start", "tools", "events", "permissions", "limit", "connections", "dependencies", "size", "date", "left", "version", "updates", "channel", "served", "source", "did"] as const;
export type ColumnId = (typeof COLUMN_IDS)[number];

/** How the person likes a table's columns: in which order, and without which. The name is always first. */
export type TableColumns = { order: ColumnId[]; off: ColumnId[] };

/** How many things a table may have on a page. "all" is one page of everything. */
export const PAGE_SIZES = ["10", "25", "50", "100", "all"] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

/** `cards`: the Default view, with a tab for each kind of thing. */
export const VIEWS = [
  { value: "cards", label: "Default", icon: LayoutTopIcon },
  { value: "icons", label: "Icons", icon: GridViewIcon },
  { value: "list", label: "List", icon: ListViewIcon },
  { value: "table", label: "Table", icon: TableIcon },
  { value: "columns", label: "Columns", icon: LayoutThreeColumnIcon },
  { value: "gallery", label: "Gallery", icon: GalleryThumbnailsIcon },
] as const satisfies readonly { value: string; label: string; icon: AnyIcon }[];

export type View = (typeof VIEWS)[number]["value"];

/** What needs a page wide enough: on a narrower one they are the list. */
export const WIDE: View[] = ["table", "columns"];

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
  /** The same with the spaces around it, as its field has it: one just typed has a word still to come after it. */
  typed: string;
  /** What is shown: what the filter lets through, in order. */
  entries: Entry[];
  /** Where the found ones are that share a name with another, by id (namesakes). */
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
