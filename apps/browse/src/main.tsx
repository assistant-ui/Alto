// Browse: the person's files on every host, as a file manager shows them. Places in a sidebar (Library, Recents, Home,
// Files, Shared, each host, Applications and Trash), the place's folders and files as icons, a list, columns or a gallery, in groups of days or kinds when in that
// order, what there is to say about the selected one beside them, with files open there to use, and the path to it under
// them. A double press opens a file in its own app. Its owner renames, moves, shares and deletes it; Delete goes to its
// host's Trash where it has one. Anyone else leaves it.
// Search finds a file on any host, or an app, by name.
// It reads only what alto.files.*() gives, which the shell gives Alto's own file apps alone, and never a file's data.
// Nothing is kept here but how the person likes to look at it. Drawn with the kit (alto-ui/kit,
// .claude/skills/alto-app/design.md).
import "./styles.css";
import { Add01Icon, ArrowLeft01Icon, ArrowRight01Icon, Delete02Icon, FilterIcon, MoreHorizontalIcon, Search01Icon, Settings01Icon, SortByDown02Icon, Store01Icon } from "@hugeicons/core-free-icons";
import { alto, CloudError, type FileIndex, type TrashedFile } from "@alto-os/sdk";
import { copyText } from "alto-ui/clipboard";
import { composing, radioKeys } from "alto-ui/keys";
import { ChoiceField, Confirm, cx, Dialog, ErrorShake, Icon, IconButton, Line, Menu, ScrollFade, Sidebar, SidebarAccount, SidebarItem, SidebarSection, Skeleton, SkeletonReveal, Toasts, useNarrow, type Toast } from "alto-ui/kit";
import { Panels, PanelToggle, usePanels } from "alto-ui/kit/panels";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type ReactNode, type RefObject } from "react";
import { createRoot } from "react-dom/client";
import { canMove, dropMoves, isDraft, ownsFile, pathTo } from "alto-ui/files";
import { choosesAll } from "alto-ui/marquee";
import { folderPicture, type FolderLook } from "alto-ui/folder";
import { accountIn, addsLocations, appsOf, awaited, choicesIn, countOf, dropWord, dropWordOf, entriesIn, entryOf, facetsOf, going, holderOf, favoritesIn, filters, findEntries, folderId, gathers, hasStore, hostLabel, inOrder, isTimed, items, isComing, joining, keepingWhile, keepsLooks, moveTargets, nearest, NO_FILTER, opensInTrash, passes, peopleComing, placeName, samePlace, settled, sharedTargets, silentApps, sortsOf, trashUnread, unlisted, unlistedOf, wayTo, withFavorite, type Entry, type FileEntry, type Made, type Order, type Place, type SortBy } from "./files";
import { STORE_NAME } from "../../../workers/dashboard/src/name";
import { LookFields, LookPicture } from "./look";
import { Side, SideTabs } from "./side";
import { PlaceTree } from "./tree";
import { BrowseContext, canFilter, DRAG, dragged, FilterItems, Glyph, MenuItems, NewItems, Pane, Picture, placeIcon, SortItems, touch, useBrowse, useViews, ViewItems, VIEWS, type Browse, type Dragged, type View } from "./pane";

/** The orders as they are kept: a "-" before one that runs the other way. */
const SORTS = (["name", "kind", "size", "date"] as const).flatMap((by) => [by, `-${by}`] as const);
type Kept = (typeof SORTS)[number];
const orderFrom = (kept: Kept): Order => ({ by: kept.replace("-", "") as SortBy, back: kept.startsWith("-") });
/** Browse runs no file of its own, so there is no connection to lose: the toasts only say what went wrong. */
const ONLINE = { degraded: false as const, reconnect() {} };

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Does it to each in turn, and throws the first failure once all have been tried. */
async function each<T>(all: T[], work: (one: T) => Promise<unknown> | undefined) {
  const failed: unknown[] = [];
  for (const one of all) await work(one)?.catch((e: unknown) => failed.push(e));
  if (failed.length) throw failed[0];
}
const cancelled = (e: unknown) => e instanceof CloudError && e.code === "cancelled";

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
 * The place Browse's address names: Library, Recents (/?recents), Applications (/?apps), Home (/?home), Files (/?files), Shared (/?shared), Trash (/?trash), or a folder (/?host=<host>&folder=<id>). It starts there,
 * and Alto takes a running one there, as it opens Trash or a folder on Home. The address follows the person, so a reload
 * is where they were. A folder that is gone by then is its host's top, or Library (files.ts nearest).
 */
function placeAt(): Place {
  const at = new URLSearchParams(location.search);
  for (const list of ["trash", "shared", "recents", "apps", "home", "files"] as const) if (at.has(list)) return { at: list };
  const host = at.get("host");
  return host ? { at: "folder", host, folder: at.get("folder") ?? "" } : { at: "library" };
}
/** The address of a place (placeAt). */
function addressOf(place: Place): string {
  switch (place.at) {
    case "library":
      return "/";
    case "folder":
      return `/?${new URLSearchParams({ host: place.host, folder: place.folder })}`;
    default:
      return `/?${place.at}`;
  }
}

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
  /** `look`: it is a folder's, whose color and icon are asked for too. `address`: it is a server's, with what to say of it. */
  | { kind: "name"; title: string; value: string; address?: string; look?: FolderLook; action: string; done: (name: string, look?: FolderLook) => Promise<string | undefined> }
  | { kind: "move"; title: string; value: string; draft?: boolean; targets: { value: string; label: string; media: ReactNode }[]; done: (folder: string) => void }
  | { kind: "confirm"; title: string; text: string; action: string; done: () => unknown }
);
type AskOf<K extends Ask["kind"]> = Extract<Ask, { kind: K }>;

// --- The sidebar

/** Who is here, at the sidebar's foot. */
function You() {
  const { index } = useBrowse();
  const account = index && accountIn(index);
  return (
    <SkeletonReveal
      loading={!index}
      skeleton={
        <div className="you-wait">
          <Skeleton width={20} height={20} circle />
          <Skeleton width={88} />
        </div>
      }
    >
      {index && <SidebarAccount still name={account?.name ?? "Guest"} image={account?.image} />}
    </SkeletonReveal>
  );
}

/** What the person made a favorite, over their locations: none, and there is no such section. */
function Favorites({ index }: { index: FileIndex }) {
  const b = useBrowse();
  const { closeSheet } = usePanels();
  // One that went away, or is on a host that hasn't answered, isn't shown.
  const kept = favoritesIn(index)?.flatMap((id) => entryOf(index, id) ?? []);
  if (!kept?.length) return null;
  return (
    <SidebarSection label="Favorites">
      {kept.map((entry) => (
        <SidebarItem key={entry.id} media={<Glyph entry={entry} size={20} />} onClick={() => (b.go(...wayTo(index, entry)), closeSheet())}>
          {entry.name}
        </SidebarItem>
      ))}
    </SidebarSection>
  );
}

/** The person's apps, under their locations: a press shows one in Applications, and a double press opens it. */
function Applications({ index }: { index: FileIndex }) {
  const b = useBrowse();
  const { closeSheet } = usePanels();
  const all = { at: "apps" } as const;
  return (
    <SidebarSection label="Applications" end={<IconButton icon={placeIcon(all)} label="Show all applications" onClick={() => (b.go(all), closeSheet())} />}>
      {inOrder(index, entriesIn(index, [], all), { by: "name", back: false }).map((entry) => (
        <SidebarItem
          key={entry.id}
          media={<Glyph entry={entry} size={20} />}
          selected={!b.query && b.place.at === "apps" && b.selected === entry.id}
          onClick={() => (b.go(all, entry.id), closeSheet())}
          onDoubleClick={() => b.open(entry)}
        >
          {entry.name}
        </SidebarItem>
      ))}
    </SidebarSection>
  );
}

function Places() {
  const b = useBrowse();
  const { closeSheet } = usePanels();
  const index = b.index;
  const row = (place: Place) => ({
    icon: placeIcon(place),
    selected: !b.query && samePlace(b.place, place),
    onClick: () => (b.go(place), closeSheet()),
  });
  return (
    <Sidebar
      label="Places"
      nav={
        <>
          <SidebarItem {...row({ at: "library" })}>Library</SidebarItem>
          <SidebarItem {...row({ at: "recents" })}>Recents</SidebarItem>
          {(!index || appsOf(index)) && <SidebarItem {...row({ at: "home" })}>Home</SidebarItem>}
          <SidebarItem {...row({ at: "files" })}>Files</SidebarItem>
          <SidebarItem {...row({ at: "shared" })}>Shared</SidebarItem>
        </>
      }
      last={
        <>
          {(!index || index.hosts.some((h) => h.trash)) && (
            <SidebarItem note={b.trashRead ? b.trash.length || undefined : <Skeleton width={14} />} {...row({ at: "trash" })}>
              Trash
            </SidebarItem>
          )}
          <SidebarItem icon={Settings01Icon} onClick={() => (closeSheet(), b.openSettings())}>
            Settings
          </SidebarItem>
        </>
      }
      foot={(b.index ? accountIn(b.index) !== undefined : !b.failed) && <You />}
    >
      {index && <Favorites index={index} />}
      <SidebarSection label="Locations">
        <SkeletonReveal
          loading={!index && !b.failed}
          skeleton={
            <div className="places-wait">
              <Skeleton width={88} />
              <Skeleton width={72} />
              <Skeleton width={48} />
            </div>
          }
        >
          {index && <PlaceTree index={index} />}
        </SkeletonReveal>
      </SidebarSection>
      {index && appsOf(index) && <Applications index={index} />}
    </Sidebar>
  );
}

// --- The bar: the kit's pills, in the main panel's header, the same on every page. Left: going back and forward, then
// where this is. Right: New, how the page is shown, what of it is shown (its order and the filter), Search, then what is
// selected (More, and the Info panel's toggle). What a page can't do stays in its place, off, so nothing moves.

function Search({ box, autoFocus, onClose }: { box: RefObject<HTMLInputElement | null>; autoFocus?: boolean; onClose?: () => void }) {
  const { query, find, focusSoon } = useBrowse();
  const leave = () => (find(""), onClose?.());
  return (
    <label className={cx("pill", "search", onClose && "is-all")}>
      <Icon name={Search01Icon} />
      <input
        ref={box}
        role="searchbox"
        aria-label="Search files and apps by name"
        placeholder="Search"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        autoFocus={autoFocus}
        value={query}
        onChange={(e) => find(e.target.value)}
        onKeyDown={(e) => {
          // While an input method is choosing a word, its keys are its own.
          if (composing(e)) return;
          if (e.key === "Escape") {
            e.preventDefault();
            if (query && !onClose) find("");
            else (e.currentTarget.blur(), leave());
          } else if (e.key === "ArrowDown" || e.key === "Enter") {
            // Down to what it found.
            e.preventDefault();
            focusSoon();
          }
        }}
      />
      {(query || onClose) && <IconButton icon="close" label={onClose ? "Close search" : "Clear"} size={14} onClick={leave} />}
    </label>
  );
}

function Bar({ trail, step, searching, setSearching, box }: { trail: { places: Place[]; at: number }; step: (by: number) => void; searching: boolean; setSearching: (on: boolean) => void; box: RefObject<HTMLInputElement | null> }) {
  const b = useBrowse();
  const { isOpen } = usePanels();
  const narrow = useNarrow();
  const views = useViews();
  // With both panels open the bar may be short of room on a wide page too: what it holds goes by its own width.
  const first = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState<"words" | "icons" | "pill">(narrow ? "pill" : "words");
  /** No room for words on buttons. */
  const tight = fits !== "words";
  /** One pill, with a menu for the views, and Search over the bar. */
  const short = fits === "pill";
  useLayoutEffect(() => {
    const sizes = new ResizeObserver(([bar]) => setFits(bar!.contentRect.width < 540 ? "pill" : bar!.contentRect.width < 690 ? "icons" : "words"));
    sizes.observe(first.current!.parentElement!);
    return () => sizes.disconnect();
  }, []);
  // A bar with room has Search in it already.
  useEffect(() => {
    if (!short && searching) setSearching(false);
  }, [short, searching, setSearching]);
  // On a short one it takes the whole bar while it is open.
  if (short && (searching || b.query)) return <Search box={box} autoFocus={searching} onClose={() => setSearching(false)} />;
  const filtered = filters(b.filter);
  /** What only this page has. */
  const own = b.openStore ? { label: STORE_NAME, icon: Store01Icon, run: b.openStore } : b.place.at === "trash" && !b.query && b.trash.length > 0 ? { label: "Empty Trash", icon: Delete02Icon, run: b.emptyTrash } : undefined;
  const add = (
    <>
      {own && tight && <IconButton icon={own.icon} label={own.label} onClick={own.run} />}
      <Menu
        label="New"
        align="end"
        width={160}
        trigger={
          tight ? (
            <IconButton icon={Add01Icon} label="New" />
          ) : (
            <button type="button" className="pill is-words">
              <Icon name={Add01Icon} />
              <span>New</span>
            </button>
          )
        }
      >
        <NewItems />
      </Menu>
    </>
  );
  const filter = (
    <Menu label="Filter" align="end" width={200} disabled={!canFilter(b)} trigger={<IconButton icon={FilterIcon} label={filtered ? "Filter, on" : "Filter"} className={cx(filtered && "is-on")} />}>
      <FilterItems />
    </Menu>
  );
  // What a right press on the selected thing has. On a touch screen a long press has it, and a tap opens, so nothing stays selected.
  const chosen = b.several.length ? items(b.several.length) : b.picked?.name;
  const more = !touch && (
    <Menu label={chosen ?? "More"} align="end" width={220} disabled={!chosen} trigger={<IconButton icon={MoreHorizontalIcon} label={chosen ? `More for ${chosen}` : "More"} />}>
      <MenuItems />
    </Menu>
  );
  // An open panel has its toggle itself. A sheet's stays here, under it, for the focus to come back to.
  const left = (narrow || !isOpen("left")) && <PanelToggle side="left" />;
  const right = (narrow || !isOpen("right")) && <PanelToggle side="right" />;
  return (
    <>
      <div className="pill" ref={first}>
        {left}
        <IconButton icon={ArrowLeft01Icon} label="Back" shortcut="mod+[" disabled={trail.at === 0} onClick={() => step(-1)} />
        {!short && <IconButton icon={ArrowRight01Icon} label="Forward" shortcut="mod+]" disabled={trail.at === trail.places.length - 1} onClick={() => step(1)} />}
      </div>
      <span className="bar-title">{b.query ? "Search" : placeName(b.index, b.place)}</span>
      {own && !tight && (
        <button type="button" className="pill is-words" onClick={own.run}>
          {own.label}
        </button>
      )}
      {short ? (
        // With little room it is one pill, and the order is with the views.
        <div className="pill">
          {add}
          <Menu label="View" align="end" width={180} trigger={<IconButton icon={VIEWS.find((v) => v.value === b.view)!.icon} label="View" />}>
            <ViewItems />
            <Line />
            <div role="group" aria-label="Sort by">
              <div className="menu-label" aria-hidden>
                Sort by
              </div>
              <SortItems />
            </div>
          </Menu>
          {filter}
          <IconButton icon={Search01Icon} label="Search" shortcut="/" onClick={() => setSearching(true)} />
          {!narrow && more}
          {right}
        </div>
      ) : (
        <>
          {tight ? <div className="pill">{add}</div> : add}
          <div className="pill">
            <div className="views" role="radiogroup" aria-label="View" onKeyDown={(e) => radioKeys(e, (i) => b.setView(views[i]!.value))}>
              {views.map((v) => (
                <IconButton key={v.value} icon={v.icon} label={v.label} role="radio" aria-checked={b.view === v.value} tabIndex={b.view === v.value ? 0 : -1} className={cx(b.view === v.value && "is-on")} onClick={() => b.setView(v.value)} />
              ))}
            </div>
          </div>
          <div className="pill">
            <Menu label="Sort by" align="end" width={180} disabled={!!b.query} trigger={<IconButton icon={SortByDown02Icon} label="Sort by" />}>
              <SortItems />
            </Menu>
            {filter}
          </div>
          <Search box={box} />
          {(more || right) && (
            <div className="pill">
              {more}
              {right}
            </div>
          )}
        </>
      )}
    </>
  );
}

// --- The path, under the pane

/** To what is selected, wherever it is, or else to this place. */
function PathBar() {
  const b = useBrowse();
  const index = b.index;
  if (!index) return <footer className="path" />;
  const found = b.gathered && b.picked ? holderOf(index, b.picked) : undefined;
  const place = found ?? b.place;
  const crumbs: { label: string; to?: Place; drop?: string }[] = [];
  if (b.query && !found) crumbs.push({ label: "Search" });
  else if (place.at !== "folder") crumbs.push({ label: placeName(index, place) });
  else {
    const path = pathTo(index, place.host, place.folder);
    crumbs.push({ label: hostLabel(index, place.host), to: { ...place, folder: "" }, drop: "" });
    for (const d of path) crumbs.push({ label: d.name, to: { ...place, folder: d.id }, drop: d.id });
  }
  if (b.picked) crumbs.push({ label: b.picked.name });
  else delete crumbs.at(-1)!.to;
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
        {unlisted(index, { at: "library" }, "")}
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
            <input aria-label={ask.address ? "Address" : "Name"} {...(ask.address ? { placeholder: "home.example.com", inputMode: "url" as const, autoCapitalize: "off" } : {})} aria-invalid={!!error} maxLength={ask.address ? 320 : 120} autoComplete="off" spellCheck={false} value={name} onChange={(e) => (setName(e.target.value), setError(undefined))} onFocus={(e) => e.target.select()} />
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
        <Confirm key={confirm.n} open={ask === confirm} onOpenChange={(next) => next || onClose()} title={confirm.title} action={confirm.action} onAction={confirm.done}>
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

function App() {
  const [listed, setListed] = useState<FileIndex>();
  /** Undefined until it is read: it comes from the cloud, and the files already known don't wait for it. */
  const [binned, setBinned] = useState<TrashedFile[] | "failed">();
  const trash = Array.isArray(binned) ? binned : NO_TRASH;
  // What is in Trash isn't in its folder any more, though the list may have been read before.
  const index = useMemo(() => listed && { ...listed, files: listed.files.filter((f) => !trash.some((t) => t.key === f.key)) }, [listed, trash]);
  const [failed, setFailed] = useState<string>();
  /** Where the person has been, for Back and Forward. */
  const [trail, setTrail] = useState<{ places: Place[]; at: number }>({ places: [placeAt()], at: 0 });
  /** The ids of what is selected: one thing, or several that a band touched or a press with Shift or ⌘ took in. */
  const [marked, setMarked] = useState<string[]>([]);
  const setSelected = (id: string) => setMarked(id ? [id] : []);
  const [beside, setBeside] = useState<Beside>({ tabs: [], shown: [""] });
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [view, setView] = useKept<View>("view", ["icons", "list", "columns", "gallery"], "icons");
  const [sort, setSort] = useKept<Kept>("sort", SORTS, "name");
  const [timed, setTimed] = useKept<Kept>("sort-timed", SORTS, "date");
  const [filter, setFilter] = useState(NO_FILTER);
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
    void alto.files.trash().catch(() => "failed" as const).then((files) => void (n === trashReads.current && setBinned(files)));
    setListed(settled);
    await list();
  }, [list]);
  // A host was still being asked, or an app's files, or who is in the shared ones: again in a moment, until each has answered or been given up on.
  // An app that didn't answer is asked again too, a few times, each after a longer wait.
  const tries = useRef(0);
  useEffect(() => {
    if (!listed || failed) return;
    const coming = isComing(listed) || peopleComing(listed);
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
    return () => document.removeEventListener("visibilitychange", back);
  }, [load]);

  /** Does it, says why if it couldn't, and lists again either way. A no to Alto's own question is not a failure. */
  async function run(work: () => Promise<unknown>, failing: string) {
    try {
      await work();
    } catch (e) {
      if (!cancelled(e)) say(`${failing} ${why(e)}`, true);
    }
    await load();
  }

  const restore = (t: TrashedFile) => (made.current.ids.push(`file:${t.key}`), alto.files.restore(t.key));

  /** A tab's file as it is listed now, or as it was when the tab was opened. */
  const nowOf = (tab: FileEntry) => (index && (entryOf(index, tab.id) as FileEntry | undefined)) ?? tab;

  /** Files that went from here: out of the list and the panel now, though their host may be a while listing the rest again. */
  function went(keys: string[]) {
    setBeside((was) => without(was, (t) => keys.includes(nowOf(t).file.key)));
    setListed((was) => was && { ...was, files: was.files.filter((f) => !keys.includes(f.key)) });
  }

  // A host or folder that went away: the nearest place still there.
  const place = index ? nearest(index, trail.places[trail.at]!) : trail.places[trail.at]!;
  // Recents and Trash have an order of their own, and every other page shares one: by name where it has no such order.
  const chosen = orderFrom(isTimed(place) ? timed : sort);
  const held = index ? entriesIn(index, trash, place) : [];
  const order = sortsOf(place, "", held).some((s) => s.value === chosen.by) ? chosen : { by: isTimed(place) ? ("date" as const) : ("name" as const), back: false };
  const all = !index ? [] : query.trim() ? findEntries(index, query) : inOrder(index, held, order);
  const facets = index ? facetsOf(index, place, query.trim()) : [];
  const entries = filters(filter) ? all.filter((e) => passes(facets, filter, e)) : all;
  // What is selected is one of the things here: one that moved away or was deleted is selected no more.
  const there = entries.filter((e) => marked.includes(e.id));
  // The gallery shows one thing large, so there it is one.
  const several = there.length > 1 && view !== "gallery" ? there : [];
  const selected = several.length ? "" : marked.length === 1 ? marked[0]! : (there[0]?.id ?? "");
  const picked = entries.find((e) => e.id === selected);
  const inTrash = place.at === "trash" && !query.trim();
  const short = !index || (inTrash && !binned) || awaited(index, place, query.trim()).length ? "waiting" : (inTrash && (binned === "failed" || trashUnread(trash))) || unlisted(index, place, query.trim()) ? "unread" : undefined;
  // Where New puts things: in this folder, else at the top of the host that keeps folders. This device takes neither.
  const own = place.at === "folder" ? index?.hosts.find((h) => h.id === place.host) : undefined;
  const keeps = own?.folders ? own : index?.hosts.find((h) => h.folders);
  const takes = own && own.id !== "device" ? own : keeps;
  const folderOn = (host: { id: string }) => (place.at === "folder" && host.id === place.host ? place.folder : "");

  function go(next: Place, select = "") {
    setListed(settled);
    setTrail((t) => (samePlace(t.places[t.at]!, next) ? t : { places: [...t.places.slice(0, t.at + 1), next], at: t.at + 1 }));
    setSelected(select);
    setQuery("");
    setFilter(NO_FILTER);
    setSearching(false);
  }
  // The address is the place's, and one that Alto gives a running Browse (a popstate, as Back's) is where it goes.
  const here = trail.places[trail.at]!;
  useEffect(() => {
    if (addressOf(here) !== addressOf(placeAt())) history.replaceState(null, "", addressOf(here));
  }, [here]);
  const follow = useRef(go);
  follow.current = go;
  useEffect(() => {
    const moved = () => follow.current(placeAt());
    addEventListener("popstate", moved);
    return () => removeEventListener("popstate", moved);
  }, []);
  function step(by: number) {
    setListed(settled);
    setTrail((t) => ({ ...t, at: Math.min(t.places.length - 1, Math.max(0, t.at + by)) }));
    setSelected("");
    setQuery("");
    setFilter(NO_FILTER);
  }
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

  /** Each with its picture, for the question that moves something. */
  const targetsWith = (host: string, targets: ReturnType<typeof moveTargets>) =>
    targets.map(({ folder, ...t }) => ({
      ...t,
      media: folder ? <Picture src={folderPicture({ color: folder.color })} size={16} /> : <Icon name={placeIcon({ at: "folder", host, folder: "" })} size={16} />,
    }));
  /** What a drag of it carries: nothing, for what can't move. */
  const carriedOf = (entry: Entry): Dragged[] =>
    entry.kind === "folder" ? [{ kind: "folder", key: entry.folder.id, host: entry.folder.host }] : entry.kind === "file" && index && canMove(index, entry.file) ? [{ kind: "file", key: entry.file.key, host: entry.file.host }] : [];
  const moveInto = (what: Dragged[], host: string, into: string) => {
    const moving = what.filter((d) => index && (dropMoves(index, d, host, into) || index.files.some((f) => f.key === d.key && isDraft(f))));
    if (moving.length) return run(() => each(moving, (d) => (d.kind === "file" ? alto.files.move(d.key, into) : alto.files.folders.move(host, d.key, into))), moving.length > 1 ? "Couldn't move them all." : moving[0]!.kind === "file" ? "Couldn't move it." : "Couldn't move the folder.");
  };

  const b: Browse = {
    index,
    trash,
    trashRead: !!binned,
    trashFailed: binned === "failed",
    failed,
    place,
    query: query.trim(),
    entries,
    total: all.length,
    short,
    selected,
    picked,
    several,
    marked: several.length ? several.map((e) => e.id) : selected ? [selected] : [],
    mark: setMarked,
    // Columns are for a page with room for them.
    view: view === "columns" && narrow ? "list" : view,
    setView,
    order,
    setOrder({ by, back }) {
      setListed(settled);
      (isTimed(place) ? setTimed : setSort)(back ? `-${by}` : by);
    },
    filter,
    setFilter,
    choices: choicesIn(facets, all),
    gathered: gathers(place, query.trim()),
    over,
    load: () => void load(),
    go,
    up,
    select: setSelected,
    focusSoon,
    find: (text) => (setQuery(text), setSelected("")),
    open(entry) {
      if ("folder" in entry) go({ at: "folder", host: entry.folder.host, folder: entry.folder.id });
      else if (entry.kind !== "trashed" || opensInTrash(entry)) alto.files.openInApp(entry.kind === "app" ? entry.app.key : entry.kind === "trashed" ? `trashed:${entry.file.key}` : entry.file.key).catch((e: unknown) => cancelled(e) || say(`Couldn't open ${entry.name}. ${why(e)}`, true));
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
        asks({
          kind: "confirm",
          title: `Delete ${entry.name} forever?`,
          text: opensInTrash(entry) ? "Its transcript and its log are deleted for good. This can't be undone." : "It is deleted for good, for everyone who had access. This can't be undone.",
          action: "Delete forever",
          // As it was shown: put back and deleted again meanwhile, it stays.
          done: () => run(() => alto.files.emptyTrash([entry.file]), `Couldn't delete ${entry.name}.`),
        });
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
        return asks({
          kind: "confirm",
          title: `Delete ${items(entries.length)} forever?`,
          text: "They are deleted for good, for everyone who had access. This can't be undone.",
          action: "Delete forever",
          done: () => run(() => alto.files.emptyTrash(entries.flatMap((e) => (e.kind === "trashed" ? [e.file] : []))), failing),
        });
      const keys = entries.flatMap((e) => (e.kind === "app" ? [e.app.key] : e.kind === "file" ? [e.file.key] : []));
      // The deepest first, so one goes before the one it is in.
      const folders = entries.flatMap((e) => (e.kind === "folder" ? [e.folder] : [])).sort((a, c) => pathTo(index, c.host, c.id).length - pathTo(index, a.host, a.id).length);
      const gone = async () => {
        // Alto asks once for them all; folders go only when they are empty, so after what may be in them.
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
    putBackAll: (entries) => void run(() => each(entries, (e) => (e.kind === "trashed" ? restore(e.file) : undefined)), "Couldn't put them all back."),
    forkApp: ({ key, name }) => void run(() => alto.files.openInApp(`fork:${key}`), `Couldn't fork ${name}.`),
    download(f) {
      // Alto says that it is under way, and how it ended.
      alto.files.openInApp(`download:${f.key}`).catch((e: unknown) => say(`Couldn't download ${f.title}. ${why(e)}`, true));
    },
    share: (f) => void alto.files.share(f.key).catch((e: unknown) => say(`Couldn't share ${f.title}. ${why(e)}`, true)),
    history: (f) => void alto.files.history(f.key).catch((e: unknown) => say(`Couldn't show the history of ${f.title}. ${why(e)}`, true)),
    copyLink(listed) {
      // Its address now: the list may have changed under an open menu (a folder renamed).
      const f = index?.files.find((x) => x.key === listed.key);
      if (!f?.url) return say(`${listed.title} has no link now.`, true);
      // Where the clipboard is refused, the link is shown to copy by hand.
      copyText(f.url).then(() => say("Link copied. It opens for people the file is shared with."), () => say(f.url!));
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
    putBack: (t) => void run(() => restore(t), `Couldn't put ${t.title} back.`),
    addToHome(entry) {
      if (entry.kind !== "file" && entry.kind !== "folder") return;
      (entry.kind === "file" ? alto.files.addToHome(entry.file.key) : alto.files.folders.addToHome(entry.folder.host, entry.folder.id)).then(
        (added) => (say(added ? `${entry.name} is on Home.` : `${entry.name} is on Home already.`), load()),
        (e: unknown) => say(`Couldn't add ${entry.name} to Home. ${why(e)}`, true),
      );
    },
    offHome(entry) {
      if (entry.kind !== "file" && entry.kind !== "folder") return;
      alto.files.openInApp(`off-home:${entry.kind === "file" ? `file:${entry.file.key}` : `folder:${entry.folder.host}:${entry.folder.id}`}`).then(
        () => (say(`${entry.name} removed from Home`, false, { label: "Undo", run: () => b.addToHome(entry) }), load()),
        (e: unknown) => say(`Couldn't remove ${entry.name} from Home. ${why(e)}`, true),
      );
    },
    favorite(entry, on) {
      const keep = (yes: boolean) => setListed((was) => was && withFavorite(was, entry.id, yes));
      keep(on);
      alto.files.openInApp(`${on ? "favorite" : "unfavorite"}:${entry.id}`).catch((e: unknown) => {
        keep(!on);
        say(`Couldn't ${on ? "add" : "remove"} ${entry.name}. ${why(e)}`, true);
      });
    },
    // A file keeps its tab, and runs on in it, when its key changes, as one on this device does when Alto moves it to the cloud.
    tabs: beside.tabs,
    shown: beside.shown,
    showTab: (id) => setBeside((was) => ({ ...was, shown: [id, ...was.shown.filter((x) => x !== id)] })),
    openHere: (entry) =>
      setBeside(({ tabs, shown }) => {
        const tab = tabs.find((t) => nowOf(t).id === entry.id);
        const { id } = tab ?? entry;
        return { tabs: tab ? tabs : [...tabs, entry], shown: [id, ...shown.filter((x) => x !== id)] };
      }),
    closeTab: (id) => setBeside((was) => without(was, (t) => t.id === id)),
    emptyTrash() {
      // Only what the person was shown goes.
      const shown = trash;
      asks({
        kind: "confirm",
        title: "Empty Trash?",
        text: `${items(shown.length)} ${shown.length === 1 ? "is" : "are"} deleted for good, for everyone who had access. This can't be undone.`,
        action: "Empty Trash",
        done: () => run(() => alto.files.emptyTrash(shown), "Couldn't empty Trash."),
      });
    },
    // Alto's Settings are over this page, which has the focus again once they are closed: an account or a location may be gone by then.
    openSettings: () => (addEventListener("focus", () => void load(), { once: true }), void alto.openSettings().catch((e: unknown) => say(`Couldn't open Settings. ${why(e)}`, true))),
    // Alto goes to its page, in this one's place.
    openStore: index && hasStore(index) && place.at === "apps" && !query.trim() ? () => void alto.files.openInApp("app:store").catch((e: unknown) => say(`Couldn't open ${STORE_NAME}. ${why(e)}`, true)) : undefined,
    newFolder: keeps && (() => {
      // On a page that wouldn't show it, it says where it goes, and goes there.
      const there: Place = { at: "folder", host: keeps.id, folder: folderOn(keeps) };
      const here = place.at === "library" || place.at === "files" || samePlace(place, there);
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
    newApp: () => void alto.files.openInApp("app:new").catch((e: unknown) => say(`Couldn't start a new app. ${why(e)}`, true)),
    // The shell goes to that server's sign-in, and comes back here with it added.
    newLocation:
      index && place.at === "library" && addsLocations(index)
        ? () =>
            asks({
              kind: "name",
              title: "Add location",
              value: "",
              address: "Connect a server that runs Alto. You'll sign in there, then its files show up in Browse.",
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
        if (!e.dataTransfer.types.includes(DRAG)) return;
        e.preventDefault();
        e.stopPropagation();
        if (over !== id) setOver(id);
      },
      onDragLeave: (e: DragEvent) => void (e.currentTarget.contains(e.relatedTarget as Node | null) || setOver((now) => (now === id ? "" : now))),
      onDrop: (e: DragEvent) => {
        setOver("");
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
        setSearching(true);
        requestAnimationFrame(() => (box.current?.focus(), box.current?.select()));
      } else if (mod && (e.key === "[" || e.key === "]")) {
        e.preventDefault();
        step(e.key === "[" ? -1 : 1);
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
        headers={{ left: "Browse", main: <Bar trail={trail} step={step} searching={searching} setSearching={setSearching} box={box} />, right: <SideTabs /> }}
        sizes={{ left: ["208px", "160px", "320px"], right: ["320px", "232px", "70%"] }}
        toggles={{ left: false, right: false }}
        left={<Places />}
        right={<Side />}
      >
        <Pane />
        <PathBar />
      </Panels>
      <Toasts connection={ONLINE} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
      <Asking ask={ask} onClose={() => setAsk(undefined)} />
    </BrowseContext>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
