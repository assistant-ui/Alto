// Browse, which people know as Library: the person's files on every host, as a file manager shows them. One page, with everything
// they have, and the folders opened from it: in the Default view, by tabs of kinds, or as icons, a list, a table, columns or a gallery, in groups of days or kinds when in that
// order, what there is to say about the selected one beside them, with files open there to use, and the path to it under
// them. A double press opens a file in its own app. Its owner renames, moves, shares and deletes it; Delete goes to its
// host's Trash where it has one, which is the last tab here and a page of Alto's own. Anyone else leaves it.
// Search finds a file on any host, a folder of the person's, or an app, by name.
// It reads only what alto.files.*() gives, which the shell gives Alto's own file apps alone, and never a file's data.
// Nothing is kept here but how the person likes to look at it, and where they were. Drawn with the kit (alto-ui/kit,
// .claude/skills/alto-app/design.md).
import "./styles.css";
import { Add01Icon, FilterIcon, Search01Icon } from "@hugeicons/core-free-icons";
import { alto, CloudError, type FileIndex, type IndexedFile, type TrashedFile } from "@alto-os/sdk";
import { copyText } from "alto-ui/clipboard";
import { composing, escapes } from "alto-ui/keys";
import { ChoiceField, Confirm, cx, Dialog, ErrorShake, Icon, IconButton, Menu, ScrollFade, Skeleton, SkeletonReveal, Toasts, useNarrow, type Toast } from "alto-ui/kit";
import { Panels } from "alto-ui/kit/panels";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type ReactNode, type RefObject } from "react";
import { createRoot } from "react-dom/client";
import { canMove, dropMoves, goesForGood, isDraft, ownsFile, pathTo, TRASH_ABOUT } from "alto-ui/files";
import { keep, kept } from "alto-ui/kept";
import { ownKept, type Follow, type Own } from "alto-ui/own-kept";
import { choosesAll } from "alto-ui/marquee";
import { folderPicture, type FolderLook } from "alto-ui/folder";
import { readTools, canSay, customLimitText, askFor, onSaid, saidOf, toolCount, type Told } from "alto-ui/app-info/says";
import { addsLocations, allAnswered, appsOf, ASKS, awaited, backTo, byTab, choicesIn, countOf, dropWord, dropWordOf, entriesIn, entryOf, facetsOf, going, holderOf, namesakes, ofKind, othersComing, filters, entrySearch, folderId, gathers, hostLabel, inOrder, items, isComing, joining, keepingWhile, keepsLooks, seenAt, moveTargets, nearest, NO_FILTER, opensInTrash, passes, peopleComing, placeName, samePlace, saysTools, settled, sharedTargets, says, silentApps, sortsOf, trashSearch, trashUnread, unlisted, unlistedOf, withPin, type Entry, type FileEntry, type Filter, type Made, type Order, type Place, type SortBy, stopUpload, listsApps, takesUploads, upload as uploadTo, uploadShare, whereIs } from "./files";
import { LookFields, LookPicture } from "alto-ui/kit/folder-look";
import { Side, SideTabs } from "./side";
import { Picture } from "alto-ui/app-info";
import { BrowseContext, filterOn, kindOnly, KindTabs, COLUMNS, DRAG, dragged, NewItems, PAGE_SIZES, Pane, placeIcon, ShowItems, TableFoot, useBrowse, WIDE, type Browse, type Dragged, type Had, type PageSize, type TableColumns, type View } from "./pane";

/** The orders as they are kept: a "-" before one that runs the other way. */
const SORTS = (["name", "kind", "from", "author", "category", "size", "date"] as const).flatMap((by) => [by, `-${by}`] as const);
type Kept = (typeof SORTS)[number];
const orderFrom = (kept: Kept): Order => ({ by: kept.replace("-", "") as SortBy, back: kept.startsWith("-") });
/** Trash has an order of its own: what was deleted last is first. */
const TRASH_SORTS = (["name", "kind", "date"] as const).flatMap((by) => [by, `-${by}`] as const);
/** A drag that began on this page. */
let dragsOwn = false;
const fromOutside = (data: DataTransfer | null) => !dragsOwn && !!data?.types.includes("Files");

/** Browse runs no file of its own, so there is no connection to lose: the toasts only say what went wrong. */
const ONLINE = { degraded: false as const, reconnect() {} };

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const cancelled = (e: unknown) => e instanceof CloudError && e.code === "cancelled";
/** Does it to each in turn, and throws the first failure once all have been tried: a no to Alto's question only where nothing failed. */
async function each<T>(all: T[], work: (one: T) => Promise<unknown> | undefined) {
  const failed: unknown[] = [];
  for (const one of all) await work(one)?.catch((e: unknown) => failed.push(e));
  if (failed.length) throw failed.find((e) => !cancelled(e)) ?? failed[0];
}

/** How the person likes to look at their files: kept in the page's own storage, which is only a cache. */
function useKept<T extends string>(key: string, all: readonly T[], first: T) {
  const [value, set] = useState<T>(() => {
    try {
      const kept = localStorage.getItem(`browse:${key}`) as T | null;
      return kept && all.includes(kept) ? kept : first;
    } catch {
      return first;
    }
  });
  const keep = (next: T) => {
    set(next);
    try {
      localStorage.setItem(`browse:${key}`, next);
    } catch {
      // A private window: for this visit only.
    }
  };
  return [value, keep] as const;
}

/**
 * The place Browse's address names: Library, Trash (/?trash), or a folder (/?host=<host>&folder=<id>). It starts there, and Alto takes a
 * running one there, as it opens a folder on Home. The address follows the person, so a reload is where they were. A
 * folder that is gone by then is its host's top, or Library (files.ts nearest).
 */
function placeAt(): Place {
  const at = new URLSearchParams(location.search);
  if (at.has("trash")) return { at: "trash" };
  const host = at.get("host");
  return host ? { at: "folder", host, folder: at.get("folder") ?? "" } : { at: "library" };
}
/** What of Library the address asks for, as the shell's own links do (/?drafts, /?recents): a filter, and for Recents the last opened first. */
function askedAt(): { filter: Filter; lately: boolean } | undefined {
  const ask = Object.keys(ASKS).find((name) => new URLSearchParams(location.search).has(name));
  return ask ? { filter: ASKS[ask]!, lately: ask === "recents" } : undefined;
}
/** The address of a place (placeAt). */
const addressOf = (place: Place) => (place.at === "library" ? "/" : place.at === "trash" ? "/?trash" : `/?${new URLSearchParams({ host: place.host, folder: place.folder })}`);

/**
 * What a reload comes back to, beside the address: what was selected, searched and filtered there, how far it
 * was scrolled, and the files open in the right panel, by their ids alone.
 */
interface Visit {
  place: Place;
  marked: string[];
  query: string;
  filter: Filter;
  /** The last opened first, whatever order they like, as Recents' link asks. */
  lately: boolean;
  tabs: string[];
  shown: string[];
  scrolled: Scrolled;
  /** The table's page. */
  page: number;
}
/** By this version's name: a page that keeps something else under another one can't trip over it. */
const VISIT = "visit:6";
/** What a first visit is taken to have. */
const HAD: Had = { here: 0, preview: false };
/** What scrolls: the things here. */
const SCROLLS = { pane: ".pane .pane-scroll", across: ".pane .rows > .pane-scroll" };
/** Which way each is scrolled: a table goes sideways too. */
const sideOf = (of: keyof typeof SCROLLS) => (of === "across" ? "scrollLeft" : "scrollTop");
type Scrolled = Partial<Record<keyof typeof SCROLLS, number>>;
const scrollers = () => (Object.keys(SCROLLS) as (keyof typeof SCROLLS)[]).map((of) => [of, document.querySelector(SCROLLS[of])] as const);

/** The files open in the right panel, and its tabs by when each was last shown (pane.tsx Browse). */
interface Beside {
  tabs: FileEntry[];
  shown: string[];
}
/** Without the tabs that are `gone`: the one shown before is shown then. */
const without = ({ tabs, shown }: Beside, gone: (tab: FileEntry) => boolean): Beside => {
  const ids = tabs.filter(gone).map((t) => t.id);
  return { tabs: tabs.filter((t) => !gone(t)), shown: shown.filter((id) => !ids.includes(id)) };
};

/** A question over the page: a name to type, a folder to pick, or a yes before something is gone. */
type Ask = { n: number } & (
  /** `look`: it is a folder's, whose color and icon are asked for too. `address`: it is a server's or a page's, with what to say of it, and `like`, one as an example. `dollars`: it is an amount, said the same way. */
  | { kind: "name"; title: string; value: string; address?: string; like?: string; dollars?: true; look?: FolderLook; action: string; done: (name: string, look?: FolderLook) => Promise<string | undefined> }
  | { kind: "move"; title: string; value: string; draft?: boolean; targets: { value: string; label: string; media: ReactNode }[]; done: (folder: string) => void }
  | { kind: "confirm"; title: string; text: string; action: string; harmless?: true; done: () => unknown }
);
type AskOf<K extends Ask["kind"]> = Extract<Ask, { kind: K }>;

// --- The bar, in the main panel's header, the same on every page. Left: the page's name, as Explore has its own, over a
// line about it. Right: Search, what is shown and how (the views, the order and the filter, in one menu), then New.

/** The field, always open: `/` goes to it (App). */
function Search({ box }: { box: RefObject<HTMLInputElement | null> }) {
  const { query, find, focusSoon } = useBrowse();
  return (
    <div className="pill search">
      <Icon name={Search01Icon} />
      <input
        ref={box}
        role="searchbox"
        aria-label="Search files, folders and apps by name"
        placeholder="Search"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        value={query}
        onChange={(e) => find(e.target.value)}
        onKeyDown={(e) => {
          // While an input method is choosing a word, its keys are its own.
          if (composing(e)) return;
          if (escapes(e)) {
            e.preventDefault();
            if (query) find("");
            else e.currentTarget.blur();
          } else if (e.key === "ArrowDown" || e.key === "Enter") {
            // Down to what it found.
            e.preventDefault();
            focusSoon();
          }
        }}
      />
      {query && <IconButton icon="close" label="Clear search" size={14} onClick={() => (find(""), box.current?.focus())} />}
    </div>
  );
}

/** The line under the page's name: what Library or its Trash is, or for a folder what it is in, which it leads to. */
function About() {
  const { index, place, query, go } = useBrowse();
  if (place.at === "trash") return <p>{TRASH_ABOUT}</p>;
  if (place.at === "library" || query) return <p>Your files, folders and apps, all in one place.</p>;
  if (!index)
    return (
      <p>
        <Skeleton width={96} />
      </p>
    );
  const parent: Place = place.folder ? { ...place, folder: index.folders.find((d) => d.host === place.host && d.id === place.folder)?.parent ?? "" } : { at: "library" };
  return (
    <p>
      In{" "}
      <button type="button" onClick={() => go(parent, place.folder && folderId(place.host, place.folder))}>
        {parent.at === "library" ? "Library" : placeName(index, parent)}
      </button>
    </p>
  );
}

function Bar({ box }: { box: RefObject<HTMLInputElement | null> }) {
  const b = useBrowse();
  const filtered = filters(filterOn(b));
  // With the Info panel open the bar may be short of room on a wide page too, so where its tools go is by its own width (styles.css).
  return (
    <div className="page-head">
      <h1>{b.place.at !== "folder" || b.query ? "Library" : b.index ? placeName(b.index, b.place) : <Skeleton width={120} />}</h1>
      <About />
      <div className="page-tools">
        <Search box={box} />
        <div className="pill">
          <Menu label="Filter" align="end" width={200} trigger={<IconButton icon={FilterIcon} label={filtered ? "Filter, on" : "Filter"} className={cx(filtered && "is-on")} />}>
            <ShowItems />
          </Menu>
        </div>
        {b.place.at === "trash" ? (
          <button type="button" className="outline-btn" disabled={!b.trash.length} onClick={b.emptyTrash}>
            Empty Trash
          </button>
        ) : (
          <Menu
            label="New"
            align="end"
            width={160}
            trigger={
              <button type="button" className="solid-btn">
                <Icon name={Add01Icon} />
                <span>New</span>
              </button>
            }
          >
            <NewItems />
          </Menu>
        )}
      </div>
      <KindTabs />
    </div>
  );
}

// --- The path, under the pane

/** To what is selected, wherever it is, or else to this place. */
function PathBar() {
  const b = useBrowse();
  const index = b.index;
  // They couldn't be listed, which the page says: nothing here is on its way.
  if (!index && b.failed) return <footer className="path" />;
  const found = index && b.gathered && b.picked ? holderOf(index, b.picked) : undefined;
  const place = found ?? b.place;
  const crumbs: { label: ReactNode; to?: Place; drop?: string }[] = [];
  if (b.query && !found) crumbs.push({ label: "Search" });
  else if (place.at === "trash") crumbs.push({ label: "Library", to: { at: "library" } }, { label: "Trash", to: place });
  else if (place.at !== "folder") crumbs.push({ label: "Library" });
  else if (!index) crumbs.push(...(place.folder ? [72, 48] : [72]).map((width) => ({ label: <Skeleton width={width} /> })));
  else {
    const path = pathTo(index, place.host, place.folder);
    crumbs.push({ label: hostLabel(index, place.host), to: { ...place, folder: "" }, drop: "" });
    for (const d of path) crumbs.push({ label: d.name, to: { ...place, folder: d.id }, drop: d.id });
  }
  if (b.picked) crumbs.push({ label: b.picked.name });
  else delete crumbs.at(-1)!.to;
  // The place alone is the page's name already.
  if (crumbs.length === 1) crumbs.pop();
  return (
    <footer className="path">
      <ScrollFade x className="path-crumbs">
        {crumbs.map((c, i) => {
          const id = `crumb:${c.drop}`;
          const drop = c.drop !== undefined && place.at === "folder" ? { "data-over": b.over === id || undefined, ...b.dropOn(id, place.host, c.drop) } : {};
          return (
            <span key={i} className="path-crumb">
              {i > 0 && <Icon name="chevron-right" size={12} />}
              {c.to ? (
                <button type="button" onClick={() => b.go(c.to!)} {...drop}>
                  {c.label}
                </button>
              ) : (
                <span aria-current={i === crumbs.length - 1 ? "page" : undefined} {...drop}>
                  {c.label}
                </span>
              )}
            </span>
          );
        })}
      </ScrollFade>
      <span className="path-note" role="status">
        {/* Wherever this is, of every host. One not heard from yet has a skeleton for its count. */}
        {index && unlisted(index, { at: "library" }, "")}
      </span>
      {b.short !== "unread" && (
        <SkeletonReveal loading={b.short === "waiting"} skeleton={<Skeleton width={44} />}>
          <span className="path-count">{b.several.length > 0 ? `${countOf(b.several)} selected` : [b.entries.length < b.total && `${b.entries.length} of`, b.query ? `${b.total} found` : items(b.total)].filter(Boolean).join(" ")}</span>
        </SkeletonReveal>
      )}
    </footer>
  );
}

// --- The questions

function NameDialog({ ask, open, onClose }: { ask: AskOf<"name">; open: boolean; onClose: () => void }) {
  const form = useId();
  const [name, setName] = useState(ask.value);
  const [look, setLook] = useState(ask.look);
  const [error, setError] = useState<string>();
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const next = name.replace(/\s+/g, " ").trim();
    if (!next || busy) return;
    setBusy(true);
    const problem = await ask.done(next, look);
    setBusy(false);
    if (problem === undefined) return onClose();
    // The name stays, with why it wasn't taken.
    setError(problem);
    setTries((n) => n + 1);
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => next || onClose()}
      title={ask.title}
      foot={
        <>
          <button type="button" className="outline-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={form} className="solid-btn" disabled={!name.trim() || busy}>
            {ask.action}
          </button>
        </>
      }
    >
      <form id={form} className="ask" noValidate onSubmit={submit}>
        {look && <LookPicture look={look} />}
        {ask.address && <p>{ask.address}</p>}
        <ErrorShake error={error} tries={tries}>
          <label className="field">
            <input aria-label={ask.dollars ? "Dollars a day" : ask.address ? "Address" : "Name"} {...(ask.address ? { placeholder: ask.like ?? "home.example.com", inputMode: ask.dollars ? ("decimal" as const) : ("url" as const), autoCapitalize: "off" } : {})} aria-invalid={!!error} maxLength={ask.like ? 2048 : ask.address ? 320 : 120} autoComplete="off" spellCheck={false} value={name} onChange={(e) => (setName(e.target.value), setError(undefined))} onFocus={(e) => e.target.select()} />
          </label>
        </ErrorShake>
        {look && <LookFields look={look} onChange={setLook} />}
      </form>
    </Dialog>
  );
}

function MoveDialog({ ask, open, onClose }: { ask: AskOf<"move">; open: boolean; onClose: () => void }) {
  const [to, setTo] = useState(ask.value);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => next || onClose()}
      title={ask.title}
      foot={
        <>
          <button type="button" className="outline-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="solid-btn" disabled={to === ask.value && !ask.draft} onClick={() => (onClose(), ask.done(to))}>
            Move
          </button>
        </>
      }
    >
      <ChoiceField label="Move to" value={to} options={ask.targets} onChange={setTo} />
    </Dialog>
  );
}

function Asking({ ask, onClose }: { ask: Ask | undefined; onClose: () => void }) {
  // What it asked last stays in it while it closes.
  const [last, setLast] = useState(ask);
  if (ask && ask !== last) setLast(ask);
  const shown = ask ?? last;
  const of = <K extends Ask["kind"]>(kind: K) => (shown?.kind === kind ? (shown as AskOf<K>) : undefined);
  const name = of("name");
  const move = of("move");
  const confirm = of("confirm");
  return (
    <>
      {name && <NameDialog key={name.n} ask={name} open={ask === name} onClose={onClose} />}
      {move && <MoveDialog key={move.n} ask={move} open={ask === move} onClose={onClose} />}
      {confirm && (
        <Confirm key={confirm.n} open={ask === confirm} onOpenChange={(next) => next || onClose()} title={confirm.title} action={confirm.action} harmless={confirm.harmless} onAction={confirm.done}>
          {confirm.text}
        </Confirm>
      )}
    </>
  );
}

// --- The page

const NO_TRASH: TrashedFile[] = [];
let asked = 0;
let said = 0;

/** Where the person was, and what they looked for: theirs alone. The page is there before it is known whose it is. */
const following: Follow = { left: () => {}, known: () => {} };
const theirs: Own = ownKept({ left: () => following.left(), known: (...had) => following.known(...had) });
/** A visit that begins at `place`. */
const visitAt = (place: Place): Visit => ({ place, marked: [], query: "", filter: NO_FILTER, lately: false, tabs: [], shown: [""], scrolled: {}, page: 0 });
/** `visit` as this page can take it up: Alto may have opened it somewhere else since, and then only the right panel is as it was. */
const takenUp = (visit: Visit | undefined): Visit => {
  const at = placeAt();
  const asked = askedAt();
  if (visit && !asked && samePlace(visit.place, at)) return visit;
  return { ...visitAt(at), ...asked, ...(visit && { tabs: visit.tabs, shown: visit.shown }) };
};

function App() {
  const [listed, setListed] = useState<FileIndex>();
  /** Undefined until it is read: it comes from the cloud, and the files already known don't wait for it. */
  const [binned, setBinned] = useState<TrashedFile[] | "failed">();
  const trash = Array.isArray(binned) ? binned : NO_TRASH;
  // What is in Trash isn't in its folder any more, though the list may have been read before.
  const index = useMemo(() => {
    if (!listed) return;
    const gone = new Set(trash.map((t) => t.key));
    return { ...listed, files: listed.files.filter((f) => !gone.has(f.key)) };
  }, [listed, trash]);
  const [failed, setFailed] = useState<string>();
  const [last] = useState(() => takenUp(theirs.kept<Visit>(VISIT)));
  /** Where the person is. Where they have been is the page's own history, whose steps Alto's Back and Forward take. */
  const [here, setHere] = useState(last.place);
  /** Whether they have gone anywhere on this page. */
  const travelled = useRef(false);
  /** The ids of what is selected: one thing, or several that a band touched or a press with Shift or ⌘ took in. */
  const [marked, setMarked] = useState<string[]>(last.marked);
  const setSelected = (id: string) => setMarked(id ? [id] : []);
  const [beside, setBeside] = useState<Beside>({ tabs: [], shown: last.shown });
  /** The tabs still to come back: once their files are listed. */
  const [coming, setComing] = useState<string[]>(last.tabs);
  /** Some are where a host or an app didn't answer: they are kept, unseen, for when it does. */
  const [missed, setMissed] = useState(false);
  const [query, setQuery] = useState(last.query);
  const [view, setView] = useKept<View>("view:2", ["cards", "icons", "list", "table", "columns", "gallery"], "cards");
  const [sort, setSort] = useKept<Kept>("sort", SORTS, "name");
  const [trashSort, setTrashSort] = useKept("trash-sort", TRASH_SORTS, "date");
  const [columns, setColumns] = useState(() => kept<TableColumns>("columns") ?? COLUMNS);
  const [perPage, setPerPage] = useKept<PageSize>("page-size", PAGE_SIZES, "10");
  const [leaf, setLeaf] = useState(last.page);
  const [filter, setFilter] = useState(last.filter);
  const [lately, setLately] = useState(last.lately);
  const [over, setOver] = useState("");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [ask, setAsk] = useState<Ask>();
  const narrow = useNarrow();
  const box = useRef<HTMLInputElement>(null);

  const say = (text: string, problem = false, action?: Toast["action"]) => {
    const id = ++said;
    setToasts((all) => [...all.filter((t) => t.text !== text), { id, text, problem, action }]);
    setTimeout(() => setToasts((all) => all.filter((t) => t.id !== id)), problem ? 8000 : 4000);
  };

  /** Listings started: only the newest one's answer shows (an older one may answer after a change). */
  const reads = useRef(0);
  const made = useRef<Made>({ ids: [], copies: [], since: Infinity });
  const list = useCallback(async () => {
    const n = ++reads.current;
    try {
      const listed = await alto.files.all();
      if (n !== reads.current) return;
      const own = made.current;
      setListed((was) => joining(keepingWhile(listed, was), was, own));
      made.current = unlistedOf(own, listed);
      setFailed(undefined);
    } catch (e) {
      if (n !== reads.current) return;
      setFailed(e instanceof CloudError && e.code === "forbidden" ? "Alto lets only its own file apps list your files." : `Couldn't list your files. ${why(e)}`);
    }
  }, []);
  const trashReads = useRef(0);
  const load = useCallback(async () => {
    const n = ++trashReads.current;
    // One that can't be read again stays as it was.
    void alto.files.trash().then((files) => void (n === trashReads.current && setBinned(files)), () => void (n === trashReads.current && setBinned((was) => was ?? "failed")));
    setListed(settled);
    await list();
  }, [list]);
  // A host was still being asked, or an app's files, or who is in the shared ones: again in a moment, until each has answered or been given up on.
  // An app that didn't answer is asked again too, a few times, each after a longer wait.
  const tries = useRef(0);
  useEffect(() => {
    if (!listed || failed) return;
    const coming = isComing(listed) || peopleComing(listed) || othersComing(listed);
    if (!coming && !silentApps(listed)) return void (tries.current = 0);
    if (!coming && tries.current === 5) return;
    const again = setTimeout(list, coming ? 300 : 5000 * 2 ** tries.current++);
    return () => clearTimeout(again);
  }, [listed, failed, list]);
  useEffect(() => {
    void load();
    // Back from another app: what changed there.
    const back = () => void (document.visibilityState === "visible" && load());
    document.addEventListener("visibilitychange", back);
    // Back from Alto's own sidebar beside this: what was pinned or unpinned there.
    const beside = () => void list();
    window.addEventListener("focus", beside);
    return () => (document.removeEventListener("visibilitychange", back), window.removeEventListener("focus", beside));
  }, [load, list]);

  /** Does it, says why if it couldn't, and lists again either way. A no to Alto's own question is not a failure. */
  async function run(work: () => Promise<unknown>, failing: string) {
    try {
      await work();
    } catch (e) {
      if (!cancelled(e)) say(`${failing} ${why(e)}`, true);
    }
    await load();
  }

  /** What goes up now, one after another: a line says how far, with a way to stop them all. */
  async function upload(files: File[], host: string, folder: string) {
    const toast = ++said;
    const id = crypto.randomUUID();
    let stopped = false;
    let i = 0;
    let share = 0;
    const tell = () => {
      const text = `Uploading ${files.length > 1 ? `${i + 1} of ${files.length}: ` : ""}${files[i]!.name}${share ? `, ${Math.floor(share * 100)}%` : ""}`;
      const stop = () => ((stopped = true), void stopUpload(`${id}-${i}`).catch(() => {}));
      setToasts((all) => [...all.filter((t) => t.id !== toast), { id: toast, text, busy: true, action: { label: "Cancel", run: stop } }]);
    };
    const asking = setInterval(() => {
      const at = i;
      void uploadShare(`${id}-${at}`).then((now) => void (at === i && now > share && now < 1 && ((share = now), tell())), () => {});
    }, 700);
    const keys: string[] = [];
    for (; i < files.length && !stopped; i++) {
      share = 0;
      tell();
      try {
        const key = await uploadTo(`${id}-${i}`, files[i]!, host, folder);
        keys.push(key);
        made.current.ids.push(`file:${key}`);
        void list();
      } catch (e) {
        if (!cancelled(e)) say(why(e), true);
      }
    }
    clearInterval(asking);
    setToasts((all) => all.filter((t) => t.id !== toast));
    if (!keys.length) return;
    await load();
    setMarked(keys.map((key) => `file:${key}`));
    say(`Uploaded ${keys.length > 1 ? `${keys.length} files ` : ""}to ${whereIs(index!, { at: "folder", host, folder })}`);
  }

  /** Out of Trash, back where they were or for good: each goes from the page once Alto has done it. */
  async function outOfTrash(files: TrashedFile[], work: () => Promise<unknown>) {
    await work();
    setBinned((was) => (Array.isArray(was) ? was.filter((t) => !files.some((f) => f.key === t.key && f.deleted === t.deleted)) : was));
  }
  /** Asks before these go for good (`all`: with Empty Trash). Only as they were shown: one put back and deleted again meanwhile stays. */
  const askForever = (files: TrashedFile[], failing: string, all = false) =>
    asks({ kind: "confirm", ...goesForGood(files, all), done: () => run(() => outOfTrash(files, () => alto.files.emptyTrash(files)), failing) });

  /** A tab's file as it is listed now, or as it was when the tab was opened. */
  const nowOf = (tab: FileEntry) => (index && (entryOf(index, tab.id) as FileEntry | undefined)) ?? tab;

  /** Files that went from here: out of the list and the panel now, though their host may be a while listing the rest again. */
  function went(keys: string[]) {
    setBeside((was) => without(was, (t) => keys.includes(nowOf(t).file.key)));
    setListed((was) => was && { ...was, files: was.files.filter((f) => !keys.includes(f.key)) });
  }

  // A host or folder that went away: the nearest place still there.
  const place = useMemo(() => (index ? nearest(index, here) : here), [index, here]);
  const chosen: Order = place.at === "trash" ? orderFrom(trashSort) : lately ? { by: "date", back: false } : orderFrom(sort);
  const held = useMemo(() => index ? entriesIn(index, trash, place) : [], [index, trash, place]);
  const sorts = sortsOf(index, place, query.trim(), held);
  // By name where a folder has no such order.
  const order = sortsOf(index, place, "", held).some((s) => s.value === chosen.by) ? chosen : { by: "name" as const, back: false };
  const filteringByName = !!query.trim();
  const search = useMemo(() => index && filteringByName ? (place.at === "trash" ? trashSearch(index, trash) : entrySearch(index)) : undefined, [index, filteringByName, place.at, trash]);
  const all = useMemo(() => !index ? [] : search ? search(query) : inOrder(index, held, order), [index, search, query, held, order.by, order.back]);
  const facets = index ? facetsOf(index, place, query.trim()) : [];
  const entries = filters(filter) ? all.filter((e) => passes(facets, filter, e)) : all;
  // What is selected is one of the things here: one that moved away or was deleted is selected no more.
  const markedIds = useMemo(() => new Set(marked), [marked]);
  const there = markedIds.size ? entries.filter((e) => markedIds.has(e.id)) : [];
  // The gallery shows one thing large, so there it is one.
  const several = there.length > 1 && view !== "gallery" ? there : [];
  const selected = several.length ? "" : marked.length === 1 ? marked[0]! : (there[0]?.id ?? "");
  const picked = selected ? there.find((e) => e.id === selected) : undefined;
  const sameNames = useMemo(() => (index && filteringByName ? namesakes(index, entries) : undefined), [index, filteringByName, entries]);
  const inTrash = place.at === "trash";
  const short = !index || (inTrash && !binned) || awaited(index, place, query.trim()).length ? "waiting" : (inTrash && (binned === "failed" || trashUnread(trash))) || unlisted(index, place, query.trim()) ? "unread" : undefined;
  // Where New puts things: in this folder, else at the top of the host that keeps folders. This device takes neither.
  const own = place.at === "folder" ? index?.hosts.find((h) => h.id === place.host) : undefined;
  const keeps = own?.folders ? own : index?.hosts.find((h) => h.folders);
  const takes = own && own.id !== "device" ? own : keeps;
  const folderOn = (host: { id: string }) => (place.at === "folder" && host.id === place.host ? place.folder : "");

  /** The Default view's tab each place was left on, by its address. */
  const tabAt = useRef(new Map<string, string[]>());
  /** Shows a place, with nothing searched or filtered there, on the tab it was left on unless what is to be selected isn't in that. */
  function show(next: Place, select = "") {
    if (view === "cards") tabAt.current.set(addressOf(here), filter.kind ?? []);
    const kind = (view === "cards" && tabAt.current.get(addressOf(next))) || [];
    const to = select && index ? entryOf(index, select) : undefined;
    setListed(settled);
    setHere((was) => (samePlace(was, next) ? was : next));
    setSelected(select);
    setQuery("");
    setFilter(kind.length && (!select || (to && ofKind(kind, to))) ? { kind } : NO_FILTER);
    setLately(false);
  }
  /** Goes to a place: a step in the page's history. */
  function go(next: Place, select = "") {
    if (!samePlace(here, next)) {
      travelled.current = true;
      history.pushState(null, "", addressOf(next));
    }
    show(next, select);
  }
  // The address is the place's, and one that comes to a running Browse (a popstate, as Back's, or a link of Alto's) is where it goes.
  useEffect(() => {
    if (askedAt() || addressOf(here) !== addressOf(placeAt())) history.replaceState(null, "", addressOf(here));
  }, [here]);
  const follow = useRef(show);
  follow.current = show;
  useEffect(() => {
    const moved = () => {
      const asked = askedAt();
      travelled.current = true;
      follow.current(placeAt());
      if (!asked) return;
      setFilter(asked.filter);
      setLately(asked.lately);
      history.replaceState(null, "", "/");
    };
    addEventListener("popstate", moved);
    return () => removeEventListener("popstate", moved);
  }, []);

  useEffect(() => {
    if (!index || !coming.length) return;
    // By the id each was kept by: a file that moved since is listed under another.
    const found = new Map<string, FileEntry>();
    for (const id of coming) {
      const entry = entryOf(index, id);
      if (entry?.kind === "file") found.set(id, entry);
    }
    const waiting = isComing(index);
    if (!found.size && waiting) return;
    // One that is gone is forgotten, once everything answered.
    const left = allAnswered(index) ? [] : coming.filter((id) => !found.has(id));
    if (left.length !== coming.length) setComing(left);
    if (left.length && !waiting) setMissed(true);
    setBeside(({ tabs, shown }) => {
      const all = [...tabs];
      for (const e of found.values()) if (!all.some((t) => t.id === e.id)) all.push(e);
      const ids = [...new Set(shown.map((id) => found.get(id)?.id ?? id))];
      // One that isn't here by now isn't the one shown, also when it comes later.
      return { tabs: all, shown: waiting ? ids : ids.filter((id) => !id || all.some((t) => t.id === id)) };
    });
  }, [index, coming]);

  /** How far each is still to be scrolled, as what is in it comes. */
  const toScroll = useRef<Scrolled>({ ...last.scrolled });
  useLayoutEffect(() => {
    for (const [of, box] of scrollers()) {
      const to = toScroll.current[of];
      if (!to || !box || !entries.length) continue;
      box[sideOf(of)] = to;
      if (box[sideOf(of)] >= to - 1 || (index && !isComing(index))) toScroll.current[of] = undefined;
    }
  });
  /** A tab's id as its file is listed now: a file made here gets another one once its host has it. */
  const idNow = (id: string) => {
    const tab = beside.tabs.find((t) => t.id === id);
    return tab ? nowOf(tab).id : id;
  };
  const had = useRef<Had>(null!);
  if (!had.current) {
    // How much there was to draw, on this device: the first drawing doesn't know yet who it is.
    const last = kept<Had & { at: Place["at"] }>("had");
    had.current = { ...HAD, ...last, here: last?.at === placeAt().at ? last.here : 0 };
  }
  if (index && !isComing(index)) had.current = { here: entries.length, kinds: byTab(entries).map(({ as, entries }) => ({ as, n: entries.length })), preview: picked?.kind === "file" && !!seenAt(index, picked.file), sandbox: picked?.kind === "app" && !!picked.app.sandbox };
  const size = perPage === "all" ? Number.MAX_SAFE_INTEGER : Number(perPage);
  const pages = Math.max(1, Math.ceil((index ? entries.length : had.current.here) / size));
  const page = { at: Math.min(leaf, pages - 1), of: pages, size };
  // The table counts the tools of the apps in it, and a filter by them does in any view.
  const [, setCounted] = useState(0);
  const byTools = !!(filter.tools?.length || filter.start?.length);
  const onPage = new Set(entries.slice(page.at * size, (page.at + 1) * size));
  const unread = index && saysTools(index) && (view === "table" || byTools) ? all.flatMap((e) => (e.kind === "app" && !e.app.soon && toolCount(e.app) === undefined ? [e.app] : [])) : [];
  const unreadKeys = unread.map((a) => `${a.key} ${a.version ?? ""}`).join("\n");
  useEffect(() => {
    for (const app of unread) void readTools(app).catch(() => {}).then(() => setCounted((n) => n + 1));
  }, [unreadKeys]);
  // What else its columns say of an app is asked only for the ones on the page, and for a filter by it, of all.
  const wanted = (["publisher", "permissions", "connections", "dependencies", "updates"] as Told[]).flatMap((what) => {
    if (!index || !says(what, index)) return [];
    const by = listsApps(place, query.trim()) && what !== "dependencies" && what !== "publisher" && !!filter[what]?.length;
    const over = by ? all : view === "table" && listsApps(place, query.trim()) && !(what === "permissions" ? ["permissions", "limit"] : what === "updates" ? ["updates", "channel"] : what === "publisher" ? ["author"] : [what]).every((id) => (columns.off as string[]).includes(id)) ? [...onPage] : [];
    // Info names who the selected one is by, whatever the table shows.
    return [...new Set(what === "publisher" && picked ? [...over, picked] : over)].flatMap((e) => (e.kind === "app" && canSay(what, e.app) ? [{ what, app: e.app }] : []));
  });
  const asking = useRef(wanted);
  asking.current = wanted;
  const wantedKey = wanted.map(({ what, app }) => `${what} ${app.key} ${app.version ?? ""}`).join("\n");
  useEffect(() => {
    let gone = false;
    /** A few at a time: one that isn't here is read from its host. */
    const read = async (again: boolean) => {
      const left = asking.current.filter(({ what, app }) => (again && (what !== "dependencies" || !saidOf(what, app))) || saidOf(what, app) === undefined);
      await Promise.all(Array.from({ length: 6 }, async () => {
        for (let next = left.shift(); next && !gone; next = left.shift()) await askFor(next.what, next.app);
      }));
    };
    void read(false);
    // Alto's Settings, over this page, may have changed them: not what a build is made with, which is read once a version.
    const again = () => void read(true);
    addEventListener("focus", again);
    return () => {
      gone = true;
      removeEventListener("focus", again);
    };
  }, [wantedKey]);
  useEffect(() => {
    let frame = 0;
    // What comes together is drawn once.
    const stop = onSaid(() => void (frame ||= requestAnimationFrame(() => ((frame = 0), setCounted((n) => n + 1)))));
    return () => (stop(), cancelAnimationFrame(frame));
  }, []);
  // Another place, search or view starts where what is selected is, or on the first page, which another order or filter always
  // does. What is newly selected is gone to, once it is listed: not one that stays selected as others are let go.
  const paged = { at: JSON.stringify([here, query, size, view]), by: JSON.stringify([order, filter]), seen: markedIds };
  const wasOn = useRef(paged);
  useLayoutEffect(() => {
    const { at, by, seen } = wasOn.current;
    const i = selected ? entries.findIndex((e) => e.id === selected) : -1;
    if (cameWith.current !== undefined) setLeaf(cameWith.current);
    else if (paged.at !== at) setLeaf(i < 0 ? 0 : Math.floor(i / size));
    else if (paged.by !== by) setLeaf(0);
    else if (i >= 0 && !seen.has(selected)) setLeaf(Math.floor(i / size));
    cameWith.current = undefined;
    if (there.length !== markedIds.size) {
      paged.seen = new Set(there.map((e) => e.id));
      for (const id of markedIds) if (seen.has(id)) paged.seen.add(id);
    }
    wasOn.current = paged;
  });
  const remember = useRef(() => {});
  remember.current = () => {
    keep("had", { ...had.current, at: place.at });
    theirs.keep(VISIT, {
      place: here,
      marked,
      query,
      filter,
      lately,
      tabs: [...beside.tabs.map((t) => idNow(t.id)), ...coming],
      shown: beside.shown.map(idNow),
      scrolled: Object.fromEntries(scrollers().map(([of, box]) => [of, toScroll.current[of] || (box?.[sideOf(of)] ?? 0)])),
      page: leaf,
    } satisfies Visit);
  };
  /** The page of the list that comes with a visit: it isn't the first one of another place or search. */
  const cameWith = useRef<number>(undefined);
  /** Puts a visit on the page, each part of it. */
  const put: { [Part in keyof Visit]: (to: Visit) => void } = {
    place: ({ place }) => setHere(place),
    marked: ({ marked }) => setMarked(marked),
    query: ({ query }) => setQuery(query),
    filter: ({ filter }) => setFilter(filter),
    lately: ({ lately }) => setLately(lately),
    tabs: ({ tabs }) => setComing(tabs),
    shown: ({ shown }) => setBeside({ tabs: [], shown }),
    scrolled: ({ scrolled }) => (toScroll.current = { ...scrolled }),
    page: ({ page }) => (cameWith.current = page),
  };
  const takeUp = (visit: Visit) => Object.values(put).forEach((part) => part(visit));
  // Signed out in another tab: the page goes on, without what they looked for.
  following.left = () => {
    takeUp(visitAt(here));
    theirs.keep(VISIT, undefined);
  };
  // Their last visit comes back, unless they have begun another one by now.
  following.known = (before) => {
    const visit = before<Visit>(VISIT);
    const begun = travelled.current || query || marked.length || filter !== NO_FILTER || beside.tabs.length || coming.length;
    if (!visit || begun) return remember.current();
    takeUp(takenUp(visit));
    theirs.keep(VISIT, visit);
  };
  useEffect(() => remember.current(), [here, marked, query, filter, lately, beside, coming, view, leaf, index]);
  useEffect(() => {
    const scrolled = () => remember.current();
    // The person's own scroll is not taken back.
    const theirs = () => void (toScroll.current = {});
    document.addEventListener("scroll", scrolled, true);
    document.addEventListener("wheel", theirs, { passive: true });
    document.addEventListener("pointerdown", theirs, true);
    return () => {
      document.removeEventListener("scroll", scrolled, true);
      document.removeEventListener("wheel", theirs);
      document.removeEventListener("pointerdown", theirs, true);
    };
  }, []);
  function up() {
    if (place.at !== "folder" || !place.folder || !index) return;
    go({ ...place, folder: index.folders.find((d) => d.host === place.host && d.id === place.folder)?.parent ?? "" }, folderId(place.host, place.folder));
  }

  /** What is on the page once something awaited is done. */
  const now = useRef({ place, selected, query });
  now.current = { place, selected, query };

  const wantsFocus = useRef(false);
  useEffect(() => {
    if (!wantsFocus.current) return;
    wantsFocus.current = false;
    const pane = document.querySelector(".pane");
    (pane?.querySelector<HTMLElement>("[role=option][aria-selected=true]") ?? pane?.querySelector<HTMLElement>("[role=option][tabindex='0']"))?.focus();
  });
  const [, redraw] = useState(0);
  const focusSoon = () => ((wantsFocus.current = true), redraw((n) => n + 1));

  const canRename = (entry: Entry) => !!index && (entry.kind === "folder" || (entry.kind === "file" && (ownsFile(index, entry.file) || (entry.file.host === "device" && !entry.file.workspace))));
  const asks = (a: Ask extends infer A ? (A extends Ask ? Omit<A, "n"> : never) : never) => setAsk({ ...a, n: ++asked } as Ask);

  /** Before an export: what is in it, and that it isn't a copy of the file. */
  const askExport = (files: IndexedFile[], done: () => void) =>
    asks({
      kind: "confirm",
      title: files.length > 1 ? `Export the data of ${items(files.length)}?` : `Export the data of ${files[0]!.title}?`,
      text: `${files.length > 1 ? "A .zip of each, with" : "A .zip with"} what the app stored and its attachments. It can't be opened as a file again; Duplicate makes a copy that can.`,
      action: "Export",
      harmless: true,
      done,
    });

  /** Each with its picture, for the question that moves something. */
  const targetsWith = (host: string, targets: ReturnType<typeof moveTargets>) =>
    targets.map(({ folder, ...t }) => ({
      ...t,
      media: folder ? <Picture src={folderPicture(folder, undefined, true)} size={16} /> : <Icon name={placeIcon({ at: "folder", host, folder: "" })} size={16} />,
    }));
  /** What a drag of it carries: nothing, for what can't move. */
  const carriedOf = (entry: Entry): Dragged[] =>
    entry.kind === "folder" ? [{ kind: "folder", key: entry.folder.id, host: entry.folder.host }] : entry.kind === "file" && index && canMove(index, entry.file) ? [{ kind: "file", key: entry.file.key, host: entry.file.host }] : [];
  const moveInto = (what: Dragged[], host: string, into: string) => {
    const moving = what.filter((d) => index && (dropMoves(index, d, host, into) || index.files.some((f) => f.key === d.key && isDraft(f))));
    if (moving.length) return run(() => each(moving, (d) => (d.kind === "file" ? alto.files.move(d.key, into) : alto.files.folders.move(host, d.key, into))), moving.length > 1 ? "Couldn't move them all." : moving[0]!.kind === "file" ? "Couldn't move it." : "Couldn't move the folder.");
  };

  const uploads = !!index && !!takes && takesUploads(index);
  // Files let go anywhere else on the page go where New puts things. Never the
  // browser's own way with them, which opens one in place of Library. A drop on This device stays here: Library can't keep it
  // there, and sending it to the cloud isn't what was asked.
  const picker = useRef<HTMLInputElement>(null);
  const onDevice = () => say(`Files can't be put on ${index ? hostLabel(index, "device") : "this device"} from here.${uploads ? ` Drop them on ${hostLabel(index!, keeps?.id ?? takes!.id)} to upload them.` : ""}`, true);
  const onFiles = useRef<(files: File[] | undefined) => void>(undefined);
  onFiles.current = (files) => {
    if (files) setOver("");
    if (inTrash) return void (files && say("Files can't be uploaded to Trash.", true));
    if (own?.id === "device") return void (files && onDevice());
    if (!uploads) return;
    if (files) void upload(files, takes!.id, folderOn(takes!));
    else if (over !== "pane") setOver("pane");
  };
  useEffect(() => {
    // An image or a link dragged from the page itself is no file of theirs.
    const from = () => (dragsOwn = true);
    const ended = () => (dragsOwn = false);
    const hover = (e: globalThis.DragEvent) => {
      if (!fromOutside(e.dataTransfer)) return;
      e.preventDefault();
      onFiles.current!(undefined);
    };
    const drop = (e: globalThis.DragEvent) => {
      if (!fromOutside(e.dataTransfer)) return;
      e.preventDefault();
      onFiles.current!([...e.dataTransfer!.files]);
    };
    const left = (e: globalThis.DragEvent) => void (!e.relatedTarget && setOver(""));
    addEventListener("dragstart", from, true);
    addEventListener("dragend", ended, true);
    addEventListener("dragover", hover);
    addEventListener("drop", drop);
    addEventListener("dragleave", left);
    return () => {
      removeEventListener("dragstart", from, true);
      removeEventListener("dragend", ended, true);
      removeEventListener("dragover", hover);
      removeEventListener("drop", drop);
      removeEventListener("dragleave", left);
    };
  }, []);

  const b: Browse = {
    index,
    trash,
    trashFailed: binned === "failed",
    failed,
    place,
    query: query.trim(),
    entries,
    namesakes: sameNames,
    total: all.length,
    short,
    selected,
    picked,
    several,
    marked: several.length ? several.map((e) => e.id) : selected ? [selected] : [],
    markedIds: view === "gallery" && markedIds.size > 1 ? new Set(selected ? [selected] : []) : markedIds,
    mark: setMarked,
    view: narrow && WIDE.includes(view) ? "list" : view,
    setView,
    page,
    turnTo: setLeaf,
    perPage,
    setPerPage,
    columns,
    setColumns: (next) => (setColumns(next), keep("columns", next)),
    order,
    sorts,
    setOrder({ by, back }) {
      setListed(settled);
      const next = back ? (`-${by}` as const) : by;
      if (inTrash) return setTrashSort(next as (typeof TRASH_SORTS)[number]);
      setLately(false);
      setSort(next);
    },
    filter,
    setFilter,
    choices: choicesIn(facets, all),
    gathered: gathers(place, query.trim()),
    over,
    load: () => void load(),
    go,
    showKind(kind) {
      if (inTrash) go({ at: "library" });
      setFilter((was) => kindOnly(inTrash ? NO_FILTER : was, kind));
    },
    up,
    select: setSelected,
    focusSoon,
    find: (text) => (setQuery(text), setSelected("")),
    open(entry) {
      if (entry.kind === "app" && entry.app.soon) say(`${entry.name} has no build to open yet.`, true);
      else if ("folder" in entry) go({ at: "folder", host: entry.folder.host, folder: entry.folder.id });
      else if (entry.kind === "trashed" && !opensInTrash(entry)) say(`${entry.name} is in Trash. Put it back to open it.${backTo([entry]) ? ` ${backTo([entry])}.` : ""}`, false, { label: "Put back", run: () => b.putBack([entry.file]) });
      else return alto.files.openInApp(entry.kind === "app" ? entry.app.key : entry.kind === "draft" ? entry.draft.key : entry.kind === "trashed" ? `trashed:${entry.file.key}` : entry.file.key).catch((e: unknown) => cancelled(e) || say(`Couldn't open ${entry.name}. ${why(e)}`, true));
    },
    canRename,
    rename(entry) {
      if (!canRename(entry)) return;
      const was = entry.name;
      const had = entry.kind === "folder" && keepsLooks(index!, entry.folder.host) ? { color: entry.folder.color, icon: entry.folder.icon } : undefined;
      asks({
        kind: "name",
        title: `${had ? "Edit" : "Rename"} ${was}`,
        value: was,
        look: had,
        action: had ? "Save" : "Rename",
        done: async (name, look = {}) => {
          if (name === was && (look.color ?? "") === (had?.color ?? "") && (look.icon ?? "") === (had?.icon ?? "")) return undefined;
          try {
            if (entry.kind === "file") await alto.files.rename(entry.file.key, name, { from: was });
            else if (entry.kind === "folder") await alto.files.folders.rename(entry.folder.host, entry.folder.id, name, look);
          } catch (e) {
            return why(e);
          }
          void load();
          return undefined;
        },
      });
    },
    move(entry) {
      if (!index || (entry.kind !== "file" && entry.kind !== "folder")) return;
      const at = entry.kind === "file" ? entry.file.host : entry.folder.host;
      asks({
        kind: "move",
        title: `Move ${entry.name}`,
        value: holderOf(index, entry)!.folder,
        // Where it is now is a choice for a draft: moving it there saves it.
        draft: entry.kind === "file" && isDraft(entry.file),
        targets: targetsWith(at, moveTargets(index, at, entry.kind === "folder" ? entry.folder.id : undefined)),
        done: (to) => b.moveTo(entry, to),
      });
    },
    moveTo(entry, to) {
      if (entry.kind !== "file" && entry.kind !== "folder") return;
      const host = entry.kind === "file" ? entry.file.host : entry.folder.host;
      const move = async () => {
        await (entry.kind === "file" ? alto.files.move(entry.file.key, to, { from: entry.name }) : alto.files.folders.move(host, entry.folder.id, to));
        // From a folder's page the person goes with it, so what they had selected is still there: unless they have gone on meanwhile.
        const is = now.current;
        if (place.at === "folder" && samePlace(is.place, place) && is.selected === entry.id && !is.query.trim()) go({ at: "folder", host, folder: to }, entry.id);
      };
      void run(move, `Couldn't move ${entry.name}.`);
    },
    remove(entry) {
      const word = dropWord(entry);
      // A location is removed in Alto's Settings.
      if (!word) return;
      const failing = `Couldn't ${word.toLowerCase()} ${entry.name}.`;
      // An app, and a file: Alto asks first, in its own dialog, saying what goes and what stays. A no changes nothing.
      if (entry.kind === "app") {
        const { key, did } = entry.app;
        const gone = async () => {
          await alto.files.openInApp(`remove:${key}`);
          setBeside((was) => without(was, (t) => t.file.app.did === did));
          setListed((was) => was && ({ ...was, apps: appsOf(was)?.filter((a) => a.key !== key) } as FileIndex));
        };
        void run(gone, failing);
      } else if (entry.kind === "file") {
        const { key } = entry.file;
        const gone = async () => {
          await (word === "Leave" ? alto.files.openInApp(`leave:${key}`) : alto.files.delete(key, { from: entry.name }));
          went([key]);
        };
        void run(gone, failing);
      } else if (entry.kind === "folder") void run(() => alto.files.folders.delete(entry.folder.host, entry.folder.id), failing);
      else if (entry.kind === "trashed")
        askForever([entry.file], `Couldn't delete ${entry.name}.`);
    },
    moveAll(entries) {
      const to = index && sharedTargets(index, entries);
      if (!to) return;
      const at = new Set(entries.map((e) => holderOf(index, e)!.folder));
      asks({
        kind: "move",
        title: `Move ${items(entries.length)}`,
        value: [...at][0]!,
        // In folders of their own, where the first one is is a choice too, as for a draft.
        draft: at.size > 1 || entries.some((e) => e.kind === "file" && isDraft(e.file)),
        targets: targetsWith(to.host, to.targets),
        done: (folder) => void moveInto(going(index, entries.flatMap(carriedOf), to.host, folder), to.host, folder),
      });
    },
    removeAll(entries) {
      const word = index && dropWordOf(index, entries);
      if (!word) return;
      const failing = `Couldn't ${word.toLowerCase()} them all.`;
      if (word === "Delete forever")
        return askForever(entries.flatMap((e) => (e.kind === "trashed" ? [e.file] : [])), failing);
      const keys = entries.flatMap((e) => (e.kind === "app" ? [e.app.key] : e.kind === "file" ? [e.file.key] : []));
      // The deepest first, so one goes before the one it is in.
      const folders = entries.flatMap((e) => (e.kind === "folder" ? [e.folder] : [])).sort((a, c) => pathTo(index, c.host, c.id).length - pathTo(index, a.host, a.id).length);
      const gone = async () => {
        // Alto asks once for them all; folders after what may be in them, as for one that isn't empty then Alto asks again.
        let still: unknown[] = [];
        if (keys.length)
          await alto.files.openInApp(`drop:${JSON.stringify(keys)}`).catch((e: unknown) => {
            // Some couldn't be: the others went all the same, and the folders are still to go.
            const left = e instanceof CloudError ? e.details.still : undefined;
            if (!Array.isArray(left)) throw e;
            still = left;
          });
        went(keys.filter((key) => !still.includes(key)));
        setBeside((was) => without(was, (t) => entries.some((e) => e.kind === "app" && e.app.did === t.file.app.did)));
        if (!still.length) return each(folders, (d) => alto.files.folders.delete(d.host, d.id));
        const stay = entries.flatMap((e) => (e.kind === "file" && still.includes(e.file.key) ? [e.name] : []));
        for (const d of folders) await alto.files.folders.delete(d.host, d.id).catch(() => stay.push(d.name));
        throw new Error(`Still there: ${stay.join(", ")}.`);
      };
      void run(gone, failing);
    },
    putBack: (files) =>
      void run(async () => {
        const stayed: string[] = [];
        const missing: string[] = [];
        let first: unknown;
        for (const t of files) {
          made.current.ids.push(`file:${t.key}`);
          try {
            await outOfTrash([t], () => alto.files.restore(t.key));
          } catch (e) {
            if (files.length === 1) throw e;
            // Put back, or deleted for good, in another window since Trash was read.
            if (e instanceof CloudError && e.code === "no-file") missing.push(t.title);
            else stayed.push(t.title), (first ??= e);
          }
        }
        if (stayed.length) throw new Error(`Still in Trash: ${stayed.join(", ")}. ${why(first)}`);
        const back = files.length - missing.length;
        say([back && (files.length > 1 ? `Put ${items(back)} back.` : `Put ${files[0]!.title} back.`), missing.length && `Not in Trash any more: ${missing.join(", ")}.`].filter(Boolean).join(" "));
      }, files.length > 1 ? "Couldn't put them all back." : `Couldn't put ${files[0]!.title} back.`),
    // Only what the person was shown goes.
    emptyTrash: () => askForever(trash, "Couldn't empty Trash.", true),
    homeAll: (entries, on) =>
      void run(async () => {
        await each(entries, (e) => {
          if (e.kind === "app") return alto.files.openInApp(`${on ? "app-on-home" : "app-off-home"}:${e.app.key}`);
          if (e.kind === "file") return on ? alto.files.addToHome(e.file.key) : alto.files.openInApp(`off-home:file:${e.file.key}`);
          if (e.kind === "folder") return on ? alto.files.folders.addToHome(e.folder.host, e.folder.id) : alto.files.openInApp(`off-home:folder:${e.folder.host}:${e.folder.id}`);
        });
        say(on ? `${items(entries.length)} on Home.` : `${items(entries.length)} removed from Home.`);
      }, `Couldn't ${on ? "add" : "remove"} them all.`),
    forkAll: (files) =>
      void run(async () => {
        await each(files, async (f) => void made.current.copies.push({ did: f.app.did, title: await alto.files.fork(f.key, { from: f.title }) }));
        say(`Duplicated ${items(files.length)}.`);
      }, "Couldn't duplicate them all."),
    // Alto says that each is under way, and how it ended.
    downloadAll: (files) => askExport(files, () => run(() => each(files, (f) => alto.files.openInApp(`download:${f.key}`)), "Couldn't export them all.")),
    copyLinks(files) {
      // Their addresses now, as for one (copyLink).
      const urls = files.flatMap(({ key }) => index?.files.find((f) => f.key === key)?.url ?? []);
      if (!urls.length) return say("They have no addresses now.", true);
      copyText(urls.join("\n")).then(() => say(urls.length > 1 ? `${urls.length} file addresses copied. They open for people the files are shared with.` : "File address copied. It opens for people the file is shared with."), () => say(urls.join(" ")));
    },
    forkApp: ({ key, name }) => void run(() => alto.files.openInApp(`fork:${key}`), `Couldn't fork ${name}.`),
    // Alto says that it is under way, and how it ended.
    download: (f) => askExport([f], () => void alto.files.openInApp(`download:${f.key}`).catch((e: unknown) => say(`Couldn't export ${f.title}. ${why(e)}`, true))),
    share: (f) => void alto.files.share(f.key).catch((e: unknown) => say(`Couldn't share ${f.title}. ${why(e)}`, true)),
    copyLink(listed) {
      // Its address now: the list may have changed under an open menu (a folder renamed).
      const f = index?.files.find((x) => x.key === listed.key);
      if (!f?.url) return say(`${listed.title} has no address now.`, true);
      // Where the clipboard is refused, the link is shown to copy by hand.
      copyText(f.url).then(() => say("File address copied. It opens for people the file is shared with."), () => say(f.url!));
    },
    async fork(f, into) {
      try {
        const title = await alto.files.fork(f.key, { from: f.title, ...(into ? { into } : {}) });
        made.current.copies.push({ did: into ?? f.app.did, title });
        say(into ? `${title} is in your fork of ${f.forks?.find((x) => x.did === into)?.name ?? f.app.name}.` : `Made ${title}.`);
      } catch (e) {
        if (!cancelled(e)) say(`Couldn't ${into ? "fork" : "duplicate"} ${f.title}. ${why(e)}`, true);
      }
      await load();
    },
    closeWeb: (f) => void run(() => alto.files.closeOpenWeb(f.key), `Couldn't close ${f.title} to the web.`),
    addToHome(entry) {
      if (entry.kind !== "file" && entry.kind !== "folder" && entry.kind !== "app") return;
      (entry.kind === "app" ? alto.files.openInApp(`app-on-home:${entry.app.key}`).then(() => true) : entry.kind === "file" ? alto.files.addToHome(entry.file.key) : alto.files.folders.addToHome(entry.folder.host, entry.folder.id)).then(
        (added) => (say(added ? `${entry.name} is on Home.` : `${entry.name} is on Home already.`), load()),
        (e: unknown) => say(`Couldn't add ${entry.name} to Home. ${why(e)}`, true),
      );
    },
    offHome(entry) {
      if (entry.kind !== "file" && entry.kind !== "folder" && entry.kind !== "app") return;
      alto.files.openInApp(entry.kind === "app" ? `app-off-home:${entry.app.key}` : `off-home:${entry.kind === "file" ? `file:${entry.file.key}` : `folder:${entry.folder.host}:${entry.folder.id}`}`).then(
        () => (say(`${entry.name} removed from Home`, false, { label: "Undo", run: () => b.addToHome(entry) }), load()),
        (e: unknown) => say(`Couldn't remove ${entry.name} from Home. ${why(e)}`, true),
      );
    },
    pin(entry, on) {
      const keep = (yes: boolean) => setListed((was) => was && withPin(was, entry.id, yes));
      keep(on);
      alto.files.openInApp(`${on ? "favorite" : "unfavorite"}:${entry.id}`).catch((e: unknown) => {
        keep(!on);
        say(`Couldn't ${on ? "pin" : "unpin"} ${entry.name}. ${why(e)}`, true);
      });
    },
    // A file keeps its tab, and runs on in it, when its key changes, as one on this device does when Alto moves it to the cloud.
    tabs: beside.tabs,
    shown: beside.shown,
    had: had.current,
    coming: missed ? [] : coming,
    showTab: (id) => setBeside((was) => ({ ...was, shown: [id, ...was.shown.filter((x) => x !== id)] })),
    openHere: (entry) =>
      setBeside(({ tabs, shown }) => {
        const tab = tabs.find((t) => nowOf(t).id === entry.id);
        const { id } = tab ?? entry;
        return { tabs: tab ? tabs : [...tabs, entry], shown: [id, ...shown.filter((x) => x !== id)] };
      }),
    closeTab(id) {
      setComing((all) => all.filter((one) => one !== id));
      setBeside(({ tabs, shown }) => ({ tabs: tabs.filter((t) => t.id !== id), shown: shown.filter((one) => one !== id) }));
    },
    newFolder: keeps && (() => {
      // On a page that wouldn't show it, it says where it goes, and goes there.
      const there: Place = { at: "folder", host: keeps.id, folder: folderOn(keeps) };
      const here = place.at === "library" || samePlace(place, there);
      asks({
        kind: "name",
        title: here ? "New folder" : `New folder on ${keeps.label}`,
        value: "Untitled folder",
        look: keepsLooks(index!, keeps.id) ? {} : undefined,
        action: "Create",
        done: async (name, look) => {
          try {
            const { id } = await alto.files.folders.create(keeps.id, name, there.folder, look);
            made.current.ids.push(folderId(keeps.id, id));
            await load();
            go(here ? place : there, folderId(keeps.id, id));
          } catch (e) {
            return why(e);
          }
          return undefined;
        },
      });
    }),
    // The shell's New dialog, there: the person picks the app, and the file opens in it.
    newFile:
      takes &&
      (() => {
        made.current.since = Math.min(made.current.since, Date.now());
        void run(() => alto.files.newFile(takes.id, folderOn(takes)), "Couldn't make the file.");
      }),
    pickFiles: uploads ? () => picker.current?.click() : undefined,
    askFeed: (app, value, done) =>
      asks({
        kind: "name",
        title: "Custom feed URL",
        value,
        address: `${app.name} gets its updates from this feed instead. Alto still checks that they are signed by its publisher.`,
        like: "https://example.com/app/updates.json",
        action: "Use feed",
        done: (url) => done(url).then(() => undefined, why),
      }),
    askLimit: (app, value, done) =>
      asks({
        kind: "name",
        title: "Custom spend limit",
        value,
        address: customLimitText(app.name),
        like: "10",
        dollars: true,
        action: "Set limit",
        done: (dollars) => done(Number(dollars.replace(/[$,\s]/g, ""))).then(() => undefined, why),
      }),
    newApp: () => void alto.files.openInApp("app:new").catch((e: unknown) => say(`Couldn't start a new app. ${why(e)}`, true)),
    // The shell goes to that server's sign-in, and comes back here with it added.
    newLocation:
      index && place.at === "library" && addsLocations(index)
        ? () =>
            asks({
              kind: "name",
              title: "Add location",
              value: "",
              address: "Connect a server that runs Alto. You'll sign in there, then its files show up in Library.",
              action: "Continue",
              done: async (address) => {
                try {
                  await alto.files.openInApp(`location:${address}`);
                  await load();
                } catch (e) {
                  return why(e);
                }
              },
            })
        : undefined,
    dragOf(entry) {
      if (!carriedOf(entry).length) return {};
      // One of several that are selected takes them all with it.
      const carried = (several.includes(entry) ? several : [entry]).flatMap(carriedOf);
      return { draggable: true, onDragStart: (e: DragEvent) => (e.dataTransfer.setData(DRAG, JSON.stringify(carried)), void (e.dataTransfer.effectAllowed = "move")) };
    },
    dropOn: (id, at, into) => ({
      onDragOver: (e: DragEvent) => {
        const theirs = (uploads || at === "device") && fromOutside(e.dataTransfer);
        if (!theirs && !e.dataTransfer.types.includes(DRAG)) return;
        if (theirs) e.dataTransfer.dropEffect = "copy";
        e.preventDefault();
        e.stopPropagation();
        const lit = theirs && at === "device" ? "" : id;
        if (over !== lit) setOver(lit);
      },
      onDragLeave: (e: DragEvent) => void (e.currentTarget.contains(e.relatedTarget as Node | null) || setOver((now) => (now === id ? "" : now))),
      onDrop: (e: DragEvent) => {
        setOver("");
        if ((uploads || at === "device") && fromOutside(e.dataTransfer)) {
          e.preventDefault();
          e.stopPropagation();
          if (at === "device") return onDevice();
          return void upload([...e.dataTransfer.files], at, into);
        }
        const what = dragged(e);
        if (!what) return;
        e.preventDefault();
        e.stopPropagation();
        if (what.some((d) => d.host !== at)) return say("A file moves between folders on its own host only.", true);
        // Let go where it was dragged from, a draft stays one.
        if (index) void moveInto(going(index, what, at, into).filter((d) => dropMoves(index, d, at, into)), at, into);
      },
    }),
  };

  // "/" is Search, ⌘[ and ⌘] go back and forward, ⌘↑ goes to the folder this one is in, Escape leaves a search or a selection.
  const onKey = useRef<(e: KeyboardEvent) => void>(undefined);
  useEffect(() => {
    onKey.current = (e) => {
      // Not while typing, in a dialog or in a menu.
      if (composing(e) || (e.target as Element).closest?.("input, textarea, dialog, [popover]")) return;
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === "/" && !mod && !e.altKey) {
        e.preventDefault();
        box.current?.focus();
        box.current?.select();
      } else if (mod && (e.key === "[" || e.key === "]")) {
        e.preventDefault();
        history.go(e.key === "[" ? -1 : 1);
      } else if (mod && e.key === "ArrowUp") {
        e.preventDefault();
        up();
        focusSoon();
      } else if (choosesAll(e) && b.view !== "gallery") {
        e.preventDefault();
        setMarked(entries.map((one) => one.id));
      } else if (several.length && (e.key === "Delete" || (mod && e.key === "Backspace"))) {
        e.preventDefault();
        b.removeAll(several);
      } else if (e.key === "Escape") {
        if (query) setQuery("");
        else setSelected("");
      }
    };
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey.current!(e);
    addEventListener("keydown", listen);
    return () => removeEventListener("keydown", listen);
  }, []);

  return (
    <BrowseContext value={b}>
      <Panels
        headers={{ main: <Bar box={box} />, right: <SideTabs /> }}
        sizes={{ right: ["320px", "232px", "70%"] }}
        toggles={{ right: false }}
        keepAs="library"
        right={<Side />}
      >
        <Pane />
        {b.view === "table" ? <TableFoot /> : <PathBar />}
      </Panels>
      <Toasts connection={ONLINE} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length && takes) void upload(files, takes.id, folderOn(takes));
        }}
      />
      <Asking ask={ask} onClose={() => setAsk(undefined)} />
    </BrowseContext>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
