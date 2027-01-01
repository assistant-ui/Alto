// How Browse sorts, groups, tabs and filters what is in a place: order modes, Default-view tabs, and filter facets.
import { type FileIndex, type IndexedFile } from "@alto-os/sdk";
import { daysAgo } from "alto-ui/ago";
import { byName, silentDids, stateOf } from "alto-ui/files";
import { FROMS, saidOf, startsOn, toolCount, type AppUpdates, type ListedApp, type Said, type Told } from "alto-ui/app-info/says";
import { accountOn, appsOf, cameOf, countIn, entriesIn, fileEntry, filesComing, filesOf, folderEntries, fromOf, hasLink, hostLabel, listsApps, onHome, peopleIn, saysFrom, type Entry, type Place } from "./files";

export type SortBy = "name" | "kind" | "from" | "author" | "category" | "size" | "date";
/** What things are in order of. Sizes and dates run from the largest and the newest; `back`: the other way. */
export interface Order {
  by: SortBy;
  back: boolean;
}

/** The files of an app, wherever each is, the last opened first. */
export const appFiles = (index: FileIndex, app: ListedApp) => inOrder(index, index.files.filter((f) => f.app.did === app.did).map(fileEntry), { by: "date", back: false });

export const folderInOrder = (index: FileIndex, host: string, folder: string, order: Order) => inOrder(index, folderEntries(index, host, folder), order);

// --- Their order

/** Whether there is more among these than files. */
const mixes = (entries: Entry[]) => entries.some((e) => !("file" in e));

/** The orders to choose from in a place, or for what a search found, by the words its list has over its columns, and which way each runs. `entries`: everything in the place, before any filter, or a filter could take the order in use out of the menu. */
export function sortsOf(index: FileIndex | undefined, place: Place, query: string, entries: Entry[]): { value: SortBy; label: string; ways: [string, string] }[] {
  const name = { value: "name" as const, label: "Name", ways: AZ };
  const ways: [string, string] = [place.at === "library" ? "Locations first" : "Folders first", "Files first"];
  // Where there are only files, a file's kind is the app it is of.
  const kind = { value: "kind" as const, label: "Kind", ways: mixes(entries) ? ways : AZ };
  if (place.at === "trash") return [name, kind, { value: "date", label: "Deleted", ways: DATES }];
  // What only an app has: anything else comes after them.
  const ofApps = listsApps(place, query)
    ? [
        ...(!index || saysFrom(index, entries) ? [{ value: "from" as const, label: "Source", ways: ["App drafts first", "App drafts last"] as [string, string] }] : []),
        { value: "author" as const, label: "Author", ways: AZ },
        { value: "category" as const, label: "Category", ways: AZ },
      ]
    : [];
  return [name, kind, ...ofApps, { value: "size", label: "Size", ways: ["Largest first", "Smallest first"] }, { value: "date", label: "Opened", ways: DATES }];
}
const AZ: [string, string] = ["A to Z", "Z to A"];
const DATES: [string, string] = ["Newest first", "Oldest first"];

/** Who an app is by, without Alto's ✓. */
export const authorIn = (entry: Entry) => (entry.kind === "app" ? entry.app.by?.replace(/^by /, "").replace(/ ✓$/, "") : entry.kind === "draft" ? "You" : undefined);
const categoryOf = (entry: Entry) => (entry.kind === "app" ? (entry.app.category ?? undefined) : undefined);
/** How an app stands with its updates, in a word or two. */
export const updateWord = (u: AppUpdates) => (u.address ? "Follows its address" : !u.mode ? "None" : u.available ? "Update ready" : u.error ? "Check failed" : u.status || u.lastCheck ? "Up to date" : "Not checked yet");

const RANK = { location: 0, folder: 1, app: 2, draft: 3, file: 4, trashed: 4 } satisfies Record<Entry["kind"], number>;
/** What a thing's order goes by, where that is a number: its size, how much it holds, or when. Undefined when nothing says. */
function amountOf(index: FileIndex, entry: Entry, by: SortBy): number | undefined {
  if (by === "size") return "folder" in entry ? countIn(index, entry.folder) : entry.kind === "app" ? filesOf(index, entry.app) : entry.kind === "file" ? entry.file.size : undefined;
  if (by === "date") return entry.kind === "app" ? entry.app.added : entry.kind === "draft" ? entry.draft.edited : entry.kind === "file" ? entry.file.at : entry.kind === "trashed" ? entry.file.deleted : undefined;
  return undefined;
}
/**
 * Things in the order chosen. By kind they are locations, folders, apps, drafts, then files; by size too, as how much a folder holds is no
 * size to a file's. What it says nothing of comes last either way, and a tie goes by name. What came late is after all of it (joining).
 */
export function inOrder(index: FileIndex, entries: Entry[], { by, back }: Order): Entry[] {
  const way = back ? -1 : 1;
  const parts = by === "kind" ? way : by === "size" ? 1 : 0;
  const froms = Object.keys(FROMS);
  const from = (e: Entry) => (by === "from" && fromOf(e) ? froms.indexOf(fromOf(e)!) : undefined);
  const came = cameOf(index);
  const late = (e: Entry) => came?.get(e.id) ?? 0;
  const word = (e: Entry) => (by === "author" ? authorIn(e) : by === "category" ? categoryOf(e) : undefined);
  /** By something of its own: what has none is last either way. */
  const known = <T>(a: T | undefined, b: T | undefined, compare: (a: T, b: T) => number) => (a === b ? 0 : a === undefined ? 1 : b === undefined ? -1 : compare(a, b) * way);
  const kind = (e: Entry) => (by === "kind" && (e.kind === "file" || e.kind === "trashed") ? e.file.app.name : "");
  return entries
    .map((entry) => ({ entry, amount: amountOf(index, entry, by) }))
    .sort(({ entry: a, amount: x }, { entry: b, amount: y }) => {
      const rank = RANK[a.kind] - RANK[b.kind];
      return late(a) - late(b) || rank * parts || known(from(a), from(b), (m, n) => m - n) || (by === "from" ? rank : 0) || known(word(a), word(b), byName) || known(x, y, (m, n) => n - m) || byName(kind(a), kind(b)) * way || byName(a.name, b.name) * (by === "name" ? way : 1) || rank || a.id.localeCompare(b.id);
    })
    .map(({ entry }) => entry);
}

// --- What a filter lets through

export type FilterBy = "kind" | "from" | "author" | "category" | "permissions" | "connections" | "updates" | "app" | "host" | "home" | "start" | "tools" | "role" | "people" | "sharing" | "by" | "date" | "size";
/** What was chosen of each thing there is to filter by. One of them is enough; with nothing chosen, everything is. */
export type Filter = { [by in FilterBy]?: string[] };
export const NO_FILTER: Filter = {};
export const filters = (f: Filter) => Object.values(f).some((chosen) => chosen.length > 0);

interface Choice {
  value: string;
  label: string;
  icon?: string;
  /** It is a person, who is shown by their picture or their initials. */
  person?: { name: string; image?: string };
}
/** Something to filter by. `of`: what it says of a thing, nothing where it has nothing to say. `order`: its choices', else they go by name. */
interface Facet {
  by: FilterBy;
  label: string;
  of: (entry: Entry) => Choice[];
  order?: string[];
}
const say = (...labels: (string | false | undefined)[]): Choice[] => labels.flatMap((label) => (label ? [{ value: label, label }] : []));

const KINDS = { location: "Locations", folder: "Folders", app: "Applications", draft: "App drafts", file: "Files", trashed: "Files" } satisfies Record<Entry["kind"], string>;
/** How the Default view draws a kind of thing. */
export type Shape = "icons" | "list" | "cards";
/** The Default view's tabs, in order: a kind of thing each, by what a filter by kind calls it. */
const TABS: { value: string; label: string; as: Shape }[] = [
  { value: KINDS.location, label: "Locations", as: "icons" },
  { value: KINDS.app, label: "Apps", as: "list" },
  { value: KINDS.file, label: "Files", as: "cards" },
  { value: KINDS.folder, label: "Folders", as: "icons" },
  { value: KINDS.draft, label: "Drafts", as: "cards" },
];
/** The tabs there is something for among `kinds`, a filter's words for them. */
export const tabsOf = (kinds: string[]) => TABS.filter((t) => kinds.includes(t.value));
/** The tabs there is something for in Library. */
export const tabsIn = (index: FileIndex) => tabsOf(entriesIn(index, [], { at: "library" }).map((e) => KINDS[e.kind]));
/** Things under the tab each is in, in the tabs' order. */
export const byTab = (entries: Entry[]) => TABS.map(({ value, label, as }) => ({ label, as, entries: entries.filter((e) => KINDS[e.kind] === value) })).filter((tab) => tab.entries.length);
/** Things found, in the order they were, apart only by how they are drawn: the best match's are first. */
export function byShape(entries: Entry[]): { as: Shape; entries: Entry[] }[] {
  const parts = new Map<Shape, Entry[]>();
  for (const e of entries) {
    const { as } = TABS.find((t) => t.value === KINDS[e.kind])!;
    parts.set(as, [...(parts.get(as) ?? []), e]);
  }
  return [...parts].map(([as, entries]) => ({ as, entries }));
}
/** Whether a filter by these kinds lets it through. */
export const ofKind = (kinds: string[], entry: Entry) => !kinds.length || kinds.includes(KINDS[entry.kind]);
/** What an address asks Library to show (askedAt): the shell's links to the person's apps, drafts and files. */
export const ASKS: Record<string, Filter> = { apps: { kind: [KINDS.app] }, drafts: { kind: [KINDS.draft] }, files: { kind: [KINDS.file] }, recents: { kind: [KINDS.file] } };
export const ROLES = { owner: "Owner", editor: "Can edit", viewer: "Can view" };
const SHARING = { none: "Only you", people: "Shared with people", link: "Shared by link", web: "Open to the web" };
const SIZES = ["Under 10 KB", "10 to 100 KB", "100 KB to 1 MB", "Over 1 MB"];
const HOME = ["On Home", "Not on Home"];
const START = ["Has a start page", "No start page"];
const TOOLS = ["Has tools", "No tools"];

/** What a file's role is: its host's word, and the person's own on this device. */
export const roleOf = (f: IndexedFile) => f.role ?? (f.host === "device" ? "owner" : undefined);
/** How it is shared. `named`: with people and by link alone, where the web has a word of its own. */
export function sharingOf(f: IndexedFile, named = false): Choice[] {
  const link = hasLink(f);
  // One shared with nobody named and by no link is shared all the same: its host says so and no more.
  const people = (peopleIn(f)?.count ?? 0) > 1 || (!!f.role && f.role !== "owner") || (!!f.shared && !link);
  // Only its host's word makes it theirs alone: a cloud file its app hasn't listed says nothing of who is in it.
  const listed = f.host === "device" || f.role !== undefined;
  return say(listed && !people && !link && !f.openWeb && SHARING.none, people && SHARING.people, link && SHARING.link, !named && f.openWeb && SHARING.web);
}
/** Why nothing is known of how a file is shared: its app or its host hasn't answered, or none lists it any more. */
export const sharingUnknown = (index: FileIndex, f: IndexedFile) =>
  stateOf(index, f.host) || (f.host === "cloud" && (filesComing(index).includes(f.app.did) || silentDids(index).includes(f.app.did))) ? "Not known: its app hasn't answered" : "Not known";
/** Whose a file shared with the person is. */
const sharerOf = (f: IndexedFile) => peopleIn(f)?.people.find((p) => p.role === "owner" && !p.you)?.name;
const sizeIn = (bytes: number) => SIZES[bytes < 10 * 1024 ? 0 : bytes < 100 * 1024 ? 1 : bytes < 1024 * 1024 ? 2 : 3];

/** All there is to filter by, the same in every place, in the order it is shown. */
export function facetsOf(index: FileIndex, place: Place, query: string): Facet[] {
  const apps = listsApps(place, query);
  const ofFile = (what: (f: IndexedFile) => Choice[]) => (e: Entry) => (e.kind === "file" ? what(e.file) : []);
  const ofApp =
    <W extends Told>(what: W, choices: (now: Said[W]) => Choice[]) =>
    (e: Entry) => {
      const now = apps && e.kind === "app" ? saidOf(what, e.app) : undefined;
      return now ? choices(now) : [];
    };
  const names = (all: { name: string }[], none: string) => say(...(all.length ? all.map((one) => one.name) : [none]));
  return [
    { by: "kind", label: "Kind", order: Object.values(KINDS), of: (e) => say(KINDS[e.kind]) },
    { by: "from", label: "Source", order: Object.values(FROMS), of: (e) => (apps ? say(fromOf(e) && FROMS[fromOf(e)!]) : []) },
    { by: "author", label: "Author", of: (e) => (apps ? say(authorIn(e)) : []) },
    { by: "category", label: "Category", of: (e) => (apps ? say(categoryOf(e)) : []) },
    { by: "permissions", label: "Permissions", of: ofApp("permissions", (all) => names(all, "No permissions")) },
    { by: "connections", label: "Connections", of: ofApp("connections", (all) => names(all, "No connections")) },
    { by: "updates", label: "Updates", of: ofApp("updates", (u) => say(updateWord(u))) },
    { by: "app", label: "App", of: (e) => (e.kind === "file" || e.kind === "trashed" ? [{ value: e.file.app.did, label: e.file.app.name, icon: e.file.app.icon }] : []) },
    {
      by: "host",
      label: "Location",
      order: index.hosts.map((h) => h.id),
      of: (e) => {
        // What is in one, not the location itself.
        const host = e.kind === "folder" ? e.folder.host : "file" in e ? e.file.host : undefined;
        return host === undefined ? [] : [{ value: host, label: hostLabel(index, host) }];
      },
    },
    { by: "home", label: "Home", order: HOME, of: (e) => (e.kind === "trashed" || e.kind === "location" || e.kind === "draft" || !appsOf(index) ? [] : say(onHome(e.kind === "folder" ? e.folder : e.kind === "app" ? e.app : e.file) ? HOME[0] : HOME[1])) },
    { by: "start", label: "Start page", order: START, of: (e) => (e.kind === "app" && startsOn(e.app) !== undefined ? say(START[startsOn(e.app) ? 0 : 1]) : []) },
    { by: "tools", label: "Tools", order: TOOLS, of: (e) => (e.kind === "app" && typeof toolCount(e.app) === "number" ? say(TOOLS[toolCount(e.app) ? 0 : 1]) : []) },
    // The folders listed are the person's own.
    { by: "role", label: "Role", order: Object.values(ROLES), of: (e) => (e.kind === "folder" ? say(ROLES.owner) : ofFile((f) => say(ROLES[roleOf(f)!]))(e)) },
    // By name: a file says no more of who somebody is.
    { by: "people", label: "People", of: ofFile((f) => (peopleIn(f)?.people ?? []).map(({ name, image, you }) => ({ value: name, label: you ? `${name} (you)` : name, person: { name, image } }))) },
    { by: "sharing", label: "Sharing", order: Object.values(SHARING), of: ofFile(sharingOf) },
    { by: "by", label: "Shared by", of: ofFile((f) => say(sharerOf(f))) },
    { by: "date", label: place.at === "trash" ? "Deleted" : "Opened", order: DAYS, of: (e) => (e.kind === "file" ? say(daysOf(e.file.at)) : e.kind === "trashed" ? say(daysOf(e.file.deleted)) : []) },
    { by: "size", label: "Size", order: SIZES, of: ofFile((f) => (f.size === undefined ? [] : say(sizeIn(f.size)))) },
  ];
}

export const passes = (facets: Facet[], filter: Filter, entry: Entry) =>
  facets.every(({ by, of }) => !filter[by]?.length || of(entry).some((c) => filter[by]!.includes(c.value)));

export interface Choices extends Pick<Facet, "by" | "label"> {
  choices: Choice[];
  /** Whether it tells some of what is here from the rest. */
  tells: boolean;
}
/** What there is to choose from among these. */
export function choicesIn(facets: Facet[], entries: Entry[]): Choices[] {
  return facets.map(({ by, label, of, order }) => {
    let made: Pick<Choices, "choices" | "tells"> | undefined;
    // Once it is looked at: they are most of what the page has to work out at each press, for a menu that is seldom open.
    const make = () => {
      const values = new Map<string, Choice>();
      let missing = false;
      for (const entry of entries) {
        const said = of(entry);
        if (!said.length) missing = true;
        for (const choice of said) values.set(choice.value, choice);
      }
      const choices = [...values.values()];
      choices.sort((a, b) => (order ? order.indexOf(a.value) - order.indexOf(b.value) : byName(a.label, b.label)));
      return { choices, tells: choices.length > 1 || (choices.length === 1 && missing) };
    };
    return {
      by,
      label,
      get choices() {
        return (made ??= make()).choices;
      },
      get tells() {
        return (made ??= make()).tells;
      },
    };
  });
}

const NEVER = "Not opened on this device";
const DAYS = ["Today", "Previous 7 days", "Previous 30 days", "Earlier", NEVER];
/** The days a date is in, by the calendar. No "Yesterday": a file opened yesterday can still say "20 hours ago". */
function daysOf(at: number | undefined): string {
  if (at === undefined) return NEVER;
  const days = daysAgo(at, Date.now());
  return DAYS[days <= 0 ? 0 : days <= 7 ? 1 : days <= 30 ? 2 : 3]!;
}

/** Things in order of `by`, in the groups it makes, each with its name: the kinds, or the days. Any other order has none. Files alone are of one kind, so theirs are the apps they are of. */
export function groupsOf(index: FileIndex, entries: Entry[], by: SortBy): { label?: string; entries: Entry[] }[] {
  if (by !== "kind" && by !== "date" && by !== "from") return [{ entries }];
  const groups = new Map<string, Entry[]>();
  const mixed = mixes(entries);
  for (const entry of entries) {
    const at = amountOf(index, entry, "date");
    const label = by === "from" ? (fromOf(entry) ? FROMS[fromOf(entry)!] : entry.kind === "app" ? "Not known" : KINDS[entry.kind]) : by === "date" ? (at === undefined ? "No date" : daysOf(at)) : mixed || !("file" in entry) ? KINDS[entry.kind] : entry.file.app.name;
    const group = groups.get(label);
    if (group) group.push(entry);
    else groups.set(label, [entry]);
  }
  // One kind of thing alone needs no name over it.
  if (groups.size === 1 && by === "kind" && mixed) return [{ entries }];
  return [...groups].map(([label, entries]) => ({ label, entries }));
}

/** Who a thing is by: an app's publisher, as Alto checked it, else whose it is. Undefined where that isn't known, and for a location, which nobody made. */
export function authorOf(index: FileIndex, entry: Entry): string | undefined {
  if (entry.kind === "location") return;
  if (entry.kind === "app") return entry.app.by;
  if (entry.kind === "draft") return "by you";
  const file = entry.kind === "file" ? entry.file : undefined;
  const owner = file && peopleIn(file)?.people.find((p) => p.role === "owner")?.name;
  if (owner) return `by ${owner}`;
  // The folders listed, and what is in Trash, are the person's own.
  const role = file ? roleOf(file) : "owner";
  if (role !== "owner") return role && "shared with you";
  // On this device they go by the Alto cloud's name.
  const host = entry.kind === "folder" ? entry.folder.host : entry.file.host;
  return `by ${accountOn(index, host === "device" ? "cloud" : host)?.name ?? "you"}`;
}
