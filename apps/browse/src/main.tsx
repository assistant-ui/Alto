// Browse: the person's files on every host, as a file manager shows them. Places in a sidebar (Recents, Applications, Home,
// Files, Shared, each host and Trash), the place's folders and files as icons, a list, columns or a gallery, in groups of days or kinds when in that
// order, what there is to say about the selected one beside them, and the path to it under them. A double press opens a
// file in its own app. Its owner renames, moves, shares and deletes it; Delete goes to its host's Trash where it has one.
// Search finds a file on any host, or an app, by name.
// It reads only what alto.files.*() gives, which the shell gives Alto's own file apps alone, and never a file's data.
// Nothing is kept here but how the person likes to look at it. Drawn with the kit (alto-ui/kit,
// .claude/skills/alto-app/design.md).
import "./styles.css";
import { Add01Icon, ArrowLeft01Icon, ArrowRight01Icon, FileAddIcon, FolderAddIcon, GalleryThumbnailsIcon, GridViewIcon, LayoutThreeColumnIcon, ListViewIcon, MoreHorizontalIcon, Search01Icon, SortByDown02Icon } from "@hugeicons/core-free-icons";
import { alto, CloudError, type FileIndex, type TrashedFile } from "@alto-os/sdk";
import { copyText } from "alto-ui/clipboard";
import { composing, radioKeys } from "alto-ui/keys";
import { ChoiceField, Confirm, cx, Dialog, ErrorShake, Icon, IconButton, Item, Line, Menu, ScrollFade, Sidebar, SidebarItem, SidebarSection, Skeleton, SkeletonReveal, Toasts, useNarrow, type Toast } from "alto-ui/kit";
import { Panels, PanelToggle, usePanels } from "alto-ui/kit/panels";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type RefObject } from "react";
import { createRoot } from "react-dom/client";
import { canMove, dropMoves, isDraft, ownsFile, pathTo } from "alto-ui/files";
import { appsOf, awaited, entriesIn, findEntries, folderId, gathers, hasStore, hostLabel, hostsThat, items, keepingWhile, missingFrom, moveTargets, nearest, orderOf, placeName, placeOf, samePlace, type Entry, type Place, type SortBy } from "./files";
import { BrowseContext, DRAG, dragged, Info, MenuItems, Pane, placeIcon, SortItems, SORTS, touch, useBrowse, type Browse, type Dragged, type View } from "./pane";

const VIEWS: { value: View; label: string; icon: typeof GridViewIcon }[] = [
  { value: "icons", label: "Icons", icon: GridViewIcon },
  { value: "list", label: "List", icon: ListViewIcon },
  { value: "columns", label: "Columns", icon: LayoutThreeColumnIcon },
  { value: "gallery", label: "Gallery", icon: GalleryThumbnailsIcon },
];
/** Browse runs no file of its own, so there is no connection to lose: the toasts only say what went wrong. */
const ONLINE = { degraded: false as const, reconnect() {} };

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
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
 * The place Browse's address names: Recents, Applications (/?apps), Home (/?home), Files (/?files), Shared (/?shared), Trash (/?trash), or a folder (/?host=<host>&folder=<id>). It starts there,
 * and Alto takes a running one there, as it opens Trash or a folder on Home. The address follows the person, so a reload
 * is where they were. A folder that is gone by then is its host's top, or Recents (files.ts nearest).
 */
function placeAt(): Place {
  const at = new URLSearchParams(location.search);
  for (const list of ["trash", "shared", "apps", "home", "files"] as const) if (at.has(list)) return { at: list };
  const host = at.get("host");
  return host ? { at: "folder", host, folder: at.get("folder") ?? "" } : { at: "recents" };
}
/** The address of a place (placeAt). */
function addressOf(place: Place): string {
  switch (place.at) {
    case "recents":
      return "/";
    case "folder":
      return `/?${new URLSearchParams({ host: place.host, folder: place.folder })}`;
    default:
      return `/?${place.at}`;
  }
}

/** A question over the page: a name to type, a folder to pick, or a yes before something is gone. */
type Ask = { n: number } & (
  | { kind: "name"; title: string; value: string; action: string; done: (name: string) => Promise<string | undefined> }
  | { kind: "move"; title: string; value: string; draft?: boolean; targets: { value: string; label: string }[]; done: (folder: string) => void }
  | { kind: "confirm"; title: string; text: string; action: string; done: () => unknown }
);
type AskOf<K extends Ask["kind"]> = Extract<Ask, { kind: K }>;

// --- The sidebar

function Places() {
  const b = useBrowse();
  const { closeSheet } = usePanels();
  const index = b.index;
  /** A host's row is the open one in all of its folders. */
  const row = (place: Place) => ({
    icon: placeIcon(place),
    selected: !b.query && (place.at === "folder" ? b.place.at === "folder" && b.place.host === place.host : samePlace(b.place, place)),
    onClick: () => (b.go(place), closeSheet()),
  });
  /** How many things are there when it is opened, as the path says then. */
  const count = (place: Place) => (awaited(index!, place, "").length ? <Skeleton width={14} /> : entriesIn(index!, b.trash, place, "name").length || undefined);
  return (
    <Sidebar
      label="Places"
      nav={
        <>
          <SidebarItem {...row({ at: "recents" })}>Recents</SidebarItem>
          {(!index || appsOf(index)) && (
            <>
              <SidebarItem {...row({ at: "apps" })}>Applications</SidebarItem>
              <SidebarItem {...row({ at: "home" })}>Home</SidebarItem>
            </>
          )}
          <SidebarItem {...row({ at: "files" })}>Files</SidebarItem>
          <SidebarItem {...row({ at: "shared" })}>Shared</SidebarItem>
        </>
      }
    >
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
          {index?.hosts.map((h) => {
            const top: Place = { at: "folder", host: h.id, folder: "" };
            return (
              <SidebarItem key={h.id} note={count(top)} {...row(top)}>
                {h.label}
              </SidebarItem>
            );
          })}
          {index?.hosts.some((h) => h.trash) && (
            <SidebarItem note={count({ at: "trash" })} {...row({ at: "trash" })}>
              Trash
            </SidebarItem>
          )}
        </SkeletonReveal>
      </SidebarSection>
    </Sidebar>
  );
}

// --- The bar: the kit's pills, in the main panel's header. Left: going back and forward, then where this is. Right: what
// can be done here, then its order and view, Search, and the Info panel's toggle.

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

function Bar({ trail, step, setView, searching, setSearching, box }: { trail: { places: Place[]; at: number }; step: (by: number) => void; setView: (view: View) => void; searching: boolean; setSearching: (on: boolean) => void; box: RefObject<HTMLInputElement | null> }) {
  const b = useBrowse();
  const { isOpen } = usePanels();
  const narrow = useNarrow();
  // With both panels open the bar may be short of room on a wide page too: what it holds goes by its own width.
  const first = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState<"all" | "words" | "icons">(narrow ? "icons" : "all");
  const short = fits !== "all";
  /** Room for a button with words in it. Without it the menu has what it does; a phone, whose menu is a long press's, always shows it. */
  const words = narrow || fits !== "icons";
  useLayoutEffect(() => {
    const sizes = new ResizeObserver(([bar]) => setFits(bar!.contentRect.width < 420 ? "icons" : bar!.contentRect.width < 570 ? "words" : "all"));
    sizes.observe(first.current!.parentElement!);
    return () => sizes.disconnect();
  }, []);
  // A bar with room has Search in it already.
  useEffect(() => {
    if (!short && searching) setSearching(false);
  }, [short, searching, setSearching]);
  // On a short one it takes the whole bar while it is open.
  if (short && (searching || b.query)) return <Search box={box} autoFocus={searching} onClose={() => setSearching(false)} />;
  const adds = !!(b.newFolder || b.newFile);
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
      {b.place.at === "trash" && !b.query && b.trash.length > 0 && words && (
        <button type="button" className="pill is-words" onClick={b.emptyTrash}>
          Empty Trash
        </button>
      )}
      {b.openStore && words && (
        <button type="button" className="pill is-words" onClick={b.openStore}>
          App Store
        </button>
      )}
      {(adds || !touch || short) && (
        <div className="pill">
          {adds && (
            <Menu label="New" align="end" trigger={<IconButton icon={Add01Icon} label="New" />}>
              {b.newFolder && <Item icon={FolderAddIcon} onSelect={b.newFolder}>New folder</Item>}
              {b.newFile && <Item icon={FileAddIcon} onSelect={b.newFile}>New file…</Item>}
            </Menu>
          )}
          {/* The menu of a right press. On a touch screen a long press has it, and a tap opens, so nothing stays selected. */}
          {!touch && (
            <Menu label={b.picked?.name ?? "More"} align="end" width={220} trigger={<IconButton icon={MoreHorizontalIcon} label={b.picked ? `More for ${b.picked.name}` : "More"} />}>
              <MenuItems />
            </Menu>
          )}
          {short && (
            <Menu label="View" align="end" width={180} trigger={<IconButton icon={VIEWS.find((v) => v.value === b.view)!.icon} label="View" />}>
              {VIEWS.filter((v) => !narrow || v.value !== "columns").map((v) => (
                <Item key={v.value} icon={v.icon} checked={b.view === v.value} onSelect={() => setView(v.value)}>
                  {v.label}
                </Item>
              ))}
              {b.canSort && (
                <>
                  <Line />
                  <div role="group" aria-label="Sort by">
                    <div className="menu-label" aria-hidden>
                      Sort by
                    </div>
                    <SortItems />
                  </div>
                </>
              )}
            </Menu>
          )}
          {short && <IconButton icon={Search01Icon} label="Search" shortcut="/" onClick={() => setSearching(true)} />}
          {short && right}
        </div>
      )}
      {!short && (
        <>
          <div className="pill">
            {/* It stays where a place has one order of its own, so what is beside it doesn't move from place to place. */}
            <Menu label="Sort by" align="end" width={180} trigger={<IconButton icon={SortByDown02Icon} label="Sort by" disabled={!b.canSort} />}>
              <SortItems />
            </Menu>
            <span className="pill-line" />
            <div className="views" role="radiogroup" aria-label="View" onKeyDown={(e) => radioKeys(e, (i) => setView(VIEWS[i]!.value))}>
              {VIEWS.map((v) => (
                <IconButton key={v.value} icon={v.icon} label={v.label} role="radio" aria-checked={b.view === v.value} tabIndex={b.view === v.value ? 0 : -1} className={cx(b.view === v.value && "is-on")} onClick={() => setView(v.value)} />
              ))}
            </div>
          </div>
          <Search box={box} />
          {right && <div className="pill">{right}</div>}
        </>
      )}
    </>
  );
}

// --- The path, under the pane

/** The hosts whose files couldn't be listed, in words. One not heard from yet has a skeleton for its count. */
function unread(index: FileIndex): string {
  const names = new Intl.ListFormat("en").format(hostsThat(index, "unreachable").map((h) => h.label));
  return names && `Couldn't list files on ${names}`;
}

/** To what is selected, wherever it is, or else to this place. */
function PathBar() {
  const b = useBrowse();
  const index = b.index;
  if (!index) return <footer className="path" />;
  const found = b.gathered && b.picked?.kind === "file" ? b.picked.file : undefined;
  const place = found ? placeOf(index, found) : b.place;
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
        {unread(index)}
      </span>
      {!missingFrom(index, b.place, b.query, "unreachable").length && (
        <SkeletonReveal loading={awaited(index, b.place, b.query).length > 0} skeleton={<Skeleton width={44} />}>
          <span className="path-count">{b.query ? `${b.entries.length} found` : items(b.entries.length)}</span>
        </SkeletonReveal>
      )}
    </footer>
  );
}

// --- The questions

function NameDialog({ ask, open, onClose }: { ask: AskOf<"name">; open: boolean; onClose: () => void }) {
  const form = useId();
  const [name, setName] = useState(ask.value);
  const [error, setError] = useState<string>();
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const next = name.replace(/\s+/g, " ").trim();
    if (!next || busy) return;
    setBusy(true);
    const problem = await ask.done(next);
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
      <form id={form} noValidate onSubmit={submit}>
        <ErrorShake error={error} tries={tries}>
          <label className="field">
            <input aria-label="Name" aria-invalid={!!error} maxLength={120} autoComplete="off" spellCheck={false} value={name} onChange={(e) => (setName(e.target.value), setError(undefined))} onFocus={(e) => e.target.select()} />
          </label>
        </ErrorShake>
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
  const [selected, setSelected] = useState("");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [view, setView] = useKept<View>("view", ["icons", "list", "columns", "gallery"], "icons");
  const [sort, setSort] = useKept<SortBy>("sort", SORTS.map((s) => s.value), "name");
  const [over, setOver] = useState("");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [ask, setAsk] = useState<Ask>();
  const narrow = useNarrow();
  const box = useRef<HTMLInputElement>(null);

  const say = (text: string, problem = false) => {
    const id = ++said;
    setToasts((all) => [...all.filter((t) => t.text !== text), { id, text, problem }]);
    setTimeout(() => setToasts((all) => all.filter((t) => t.id !== id)), problem ? 8000 : 4000);
  };

  /** Listings started: only the newest one's answer shows (an older one may answer after a change). */
  const reads = useRef(0);
  const list = useCallback(async () => {
    const n = ++reads.current;
    try {
      const listed = await alto.files.all();
      if (n !== reads.current) return;
      setListed((was) => keepingWhile(listed, was));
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
    await list();
  }, [list]);
  // A host was still being asked: again in a moment, until each has answered or been given up on.
  useEffect(() => {
    if (!listed || failed || !hostsThat(listed, "loading").length) return;
    const again = setTimeout(list, 300);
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

  // A host or folder that went away: the nearest place still there.
  const place = index ? nearest(index, trail.places[trail.at]!) : trail.places[trail.at]!;
  const entries = !index ? [] : query.trim() ? findEntries(index, query, sort) : entriesIn(index, trash, place, sort);
  // What is selected is one of the things here: one that moved away or was deleted is selected no more.
  const picked = entries.find((e) => e.id === selected);
  // Where New puts things: in Files, on the host that keeps folders.
  const host = query ? undefined : index?.hosts.find((h) => (place.at === "folder" ? h.id === place.host : place.at === "files" && h.folders));
  const folder = place.at === "folder" ? place.folder : "";

  function go(next: Place, select = "") {
    setTrail((t) => (samePlace(t.places[t.at]!, next) ? t : { places: [...t.places.slice(0, t.at + 1), next], at: t.at + 1 }));
    setSelected(select);
    setQuery("");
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
    setTrail((t) => ({ ...t, at: Math.min(t.places.length - 1, Math.max(0, t.at + by)) }));
    setSelected("");
    setQuery("");
  }
  function up() {
    if (place.at !== "folder" || !place.folder || !index) return;
    go({ ...place, folder: index.folders.find((d) => d.host === place.host && d.id === place.folder)?.parent ?? "" }, folderId(place.host, place.folder));
  }

  const wantsFocus = useRef(false);
  useEffect(() => {
    if (!wantsFocus.current) return;
    wantsFocus.current = false;
    const pane = document.querySelector(".pane");
    (pane?.querySelector<HTMLElement>("[role=option][aria-selected=true]") ?? pane?.querySelector<HTMLElement>("[role=option][tabindex='0']"))?.focus();
  });
  const [, redraw] = useState(0);
  const focusSoon = () => ((wantsFocus.current = true), redraw((n) => n + 1));

  const canRename = (entry: Entry) => !!index && entry.kind !== "app" && (entry.kind === "folder" || (entry.kind === "file" && (ownsFile(index, entry.file) || (entry.file.host === "device" && !entry.file.workspace))));
  const asks = (a: Ask extends infer A ? (A extends Ask ? Omit<A, "n"> : never) : never) => setAsk({ ...a, n: ++asked } as Ask);

  const fixed = orderOf(place, query.trim());
  const b: Browse = {
    index,
    trash,
    trashRead: !!binned,
    trashFailed: binned === "failed",
    failed,
    place,
    query: query.trim(),
    entries,
    selected,
    picked,
    // Columns are for a page with room for them.
    view: view === "columns" && narrow ? "list" : view,
    order: fixed ?? sort,
    canSort: !fixed,
    gathered: gathers(place, query.trim()),
    over,
    load: () => void load(),
    go,
    up,
    select: setSelected,
    focusSoon,
    setSort,
    find: (text) => (setQuery(text), setSelected("")),
    open(entry) {
      if (entry.kind === "folder") go({ at: "folder", host: entry.folder.host, folder: entry.folder.id });
      else if (entry.kind !== "trashed") alto.files.openInApp(entry.kind === "app" ? entry.app.key : entry.file.key).catch((e: unknown) => cancelled(e) || say(`Couldn't open ${entry.name}. ${why(e)}`, true));
    },
    canRename,
    rename(entry) {
      if (!canRename(entry)) return;
      const was = entry.name;
      asks({
        kind: "name",
        title: `Rename ${was}`,
        value: was,
        action: "Rename",
        done: async (name) => {
          if (name === was) return undefined;
          try {
            if (entry.kind === "file") await alto.files.rename(entry.file.key, name, { from: was });
            else if (entry.kind === "folder") await alto.files.folders.rename(entry.folder.host, entry.folder.id, name);
          } catch (e) {
            return why(e);
          }
          void load();
          return undefined;
        },
      });
    },
    move(entry) {
      if (!index || entry.kind === "trashed" || entry.kind === "app") return;
      const at = entry.kind === "file" ? entry.file.host : entry.folder.host;
      asks({
        kind: "move",
        title: `Move ${entry.name}`,
        value: entry.kind === "file" ? (placeOf(index, entry.file) as Extract<Place, { at: "folder" }>).folder : entry.folder.parent,
        // Where it is now is a choice for a draft: moving it there saves it.
        draft: entry.kind === "file" && isDraft(entry.file),
        targets: moveTargets(index, at, entry.kind === "folder" ? entry.folder.id : undefined),
        done: (to) => void run(() => (entry.kind === "file" ? alto.files.move(entry.file.key, to, { from: entry.name }) : alto.files.folders.move(at, entry.folder.id, to)), `Couldn't move ${entry.name}.`),
      });
    },
    remove(entry) {
      // An app is removed on Home, which says what goes with it.
      if (entry.kind === "app") return;
      // A file: Alto asks first, in its own dialog, saying what Delete does to it. A no changes nothing.
      if (entry.kind === "file") {
        const gone = async () => {
          await alto.files.delete(entry.file.key, { from: entry.name });
          // Gone from here now, though its host may be a while listing the rest again.
          setListed((was) => was && { ...was, files: was.files.filter((f) => f.key !== entry.file.key) });
        };
        void run(gone, `Couldn't delete ${entry.name}.`);
      } else if (entry.kind === "folder") void run(() => alto.files.folders.delete(entry.folder.host, entry.folder.id), `Couldn't delete ${entry.name}.`);
      else
        asks({
          kind: "confirm",
          title: `Delete ${entry.name} forever?`,
          text: "It is deleted for good, for everyone who had access. This can't be undone.",
          action: "Delete forever",
          done: () => run(() => alto.files.purge(entry.file.key), `Couldn't delete ${entry.name}.`),
        });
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
        say(into ? `${title} is in your fork of ${f.forks?.find((x) => x.did === into)?.name ?? f.app.name}.` : `Made ${title}.`);
      } catch (e) {
        if (!cancelled(e)) say(`Couldn't ${into ? "fork" : "duplicate"} ${f.title}. ${why(e)}`, true);
      }
      await load();
    },
    closeWeb: (f) => void run(() => alto.files.closeOpenWeb(f.key), `Couldn't close ${f.title} to the web.`),
    putBack: (t) => void run(() => alto.files.restore(t.key), `Couldn't put ${t.title} back.`),
    addToHome(entry) {
      if (entry.kind === "trashed" || entry.kind === "app") return;
      (entry.kind === "file" ? alto.files.addToHome(entry.file.key) : alto.files.folders.addToHome(entry.folder.host, entry.folder.id)).then(
        (added) => (say(added ? `${entry.name} is on Home.` : `${entry.name} is on Home already.`), load()),
        (e: unknown) => say(`Couldn't add ${entry.name} to Home. ${why(e)}`, true),
      );
    },
    emptyTrash() {
      // Only what the person was shown goes.
      const shown = trash;
      asks({
        kind: "confirm",
        title: "Empty Trash?",
        text: `${shown.length} ${shown.length === 1 ? "file is" : "files are"} deleted for good, for everyone who had access. This can't be undone.`,
        action: "Empty Trash",
        done: () => run(() => alto.files.emptyTrash(shown), "Couldn't empty Trash."),
      });
    },
    // Alto shows it beside this one, or in its place.
    openStore: index && hasStore(index) && place.at === "apps" && !query.trim() ? () => void alto.files.openInApp("app:store").catch((e: unknown) => say(`Couldn't open the App Store. ${why(e)}`, true)) : undefined,
    newFolder: host?.folders
      ? () =>
          asks({
            kind: "name",
            title: "New folder",
            value: "Untitled folder",
            action: "Create",
            done: async (name) => {
              try {
                const made = await alto.files.folders.create(host.id, name, folder);
                await load();
                setSelected(folderId(host.id, made.id));
              } catch (e) {
                return why(e);
              }
              return undefined;
            },
          })
      : undefined,
    // The shell's New dialog, here: the person picks the app, and the file opens in it.
    newFile: host && host.id !== "device" ? () => void run(() => alto.files.newFile(host.id, folder), "Couldn't make the file.") : undefined,
    dragOf(entry) {
      if (!index || entry.kind === "trashed" || entry.kind === "app" || (entry.kind === "file" && !canMove(index, entry.file))) return {};
      const carried: Dragged = entry.kind === "file" ? { kind: "file", key: entry.file.key, host: entry.file.host } : { kind: "folder", key: entry.folder.id, host: entry.folder.host };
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
        const d = dragged(e);
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        if (d.host !== at) return say("A file moves between folders on its own host only.", true);
        if (!index || !dropMoves(index, d, at, into)) return;
        if (d.kind === "file") void run(() => alto.files.move(d.key, into), "Couldn't move it.");
        else void run(() => alto.files.folders.move(at, d.key, into), "Couldn't move the folder.");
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
        headers={{ left: "Browse", main: <Bar trail={trail} step={step} setView={setView} searching={searching} setSearching={setSearching} box={box} />, right: "Info" }}
        sizes={{ left: ["208px", "160px", "320px"], right: ["320px", "232px", "560px"] }}
        toggles={{ left: false, right: false }}
        left={<Places />}
        right={<Info />}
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
