import { lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LazyPart } from "../components/ErrorBoundary";
import { useAddMenu } from "../components/NewApp";
import { Invited } from "../components/Invited";
import { useNavigate, useSearchParams } from "react-router";
import {
  AppGrid,
  AppList,
  AppsSkeleton,
  ConfirmDialog,
  useLongPress,
  type AppsItem,
} from "../components/HomeSheets";
import { ViewMenu, ViewRows } from "../components/HeaderMenus";
import { AppFileItems } from "../components/AppFileItems";
import { Menu, MenuChoices, MenuItem, MenuLabel, MenuSeparator } from "../components/Menu";
import { FileWidgets, type FileWidget, type WidgetState } from "../components/FileWidgets";
import { SkeletonReveal } from "../components/SkeletonReveal";
import { useHomeDrag, type HomeLayout } from "../components/useHomeDrag";
import { usePullToRefresh } from "../components/usePullToRefresh";
import { SelectBar, selectAct, selectCount, selectLine } from "../components/SelectBar";
import { choosesAll, useMarquee } from "alto-ui/marquee";
import { Button, IconButton } from "../components/Button";
import { Icon } from "../components/Icon";
import { openApp } from "../lib/files";
import { StorageBlocked } from "../lib/db";
import { getTabInfo, openTab, relaunchTab, useTabInfoVersion, useTabs } from "../lib/tabs";
import { PIN, WELCOME_FILE, addHomePin, downloadApp, getApp, getHomeLayout, getHomePins, listApps, movedFromOf, onAppsChanged, removeHomePins, setHomeHidden, setHomeLayout, setHomePinView, welcomeHome, type AppSummary, type HomePin, type SavedHome } from "../lib/apps";
import { forkRefusal } from "../lib/fork";
import { canPublish } from "../lib/publisher";
import { awayEntry, catalogEntry, loadCatalog, openStoreApp, storeApp, useStoreAccess, type CatalogApp } from "../lib/catalog";
import { BROWSE_ENTRY, CANVAS_ENTRY, CHAT_ENTRY, EXPLORE_ENTRY, SLOTS, STARTERS, mayListFiles, slotKeys, standInKeys, starterKey } from "../lib/public-apps";
import { appIcon } from "../lib/home-records";
import { mine } from "../lib/brought";
import { earlierHome, tellFull, toldEarlier, restoreEarlier } from "../lib/home-sync";
import { openBrowse } from "../lib/open-browse";
import { pressedInAlto } from "../lib/first-open";
import { alreadyOffered } from "../lib/offered";
import { useFiles } from "../lib/use-files";
import { useOpenApp } from "../lib/use-open-app";
import { copyOf, firstPartyDids } from "../../app-moves";
import { CloudError, useAccount, type CloudTrashed, type Invite } from "../lib/cloud";
import { signIn } from "../lib/sign-in";
import { Toasts, type Toast } from "alto-ui/kit/toasts";
import { onHostsChanged } from "../lib/live-workers/saved-hosts";
import type { LiveWorkerEntry, HostFile } from "../lib/live-workers/hosts";
import { CLOUD } from "../lib/live-workers/model";
import type { TrashEntry } from "../lib/backend";
import {
  fileLocation,
  homeFiles,
  hostLabel,
  followListed,
  findFile,
  newFile,
  findOpen,
  openHomeFile,
  trashFiles,
  type HomeFile,
  type HostFolder,
  type ListingState,
  type HostName,
} from "../lib/files";
import { findOrCreateLiveFile, hiddenLiveWorkers, listLiveFiles, onLiveFilesChanged, removeAppsConfirm, type LiveFile } from "../lib/live-files";
import { removeApps, takeRemoveFailure, useRemovals } from "../lib/remove-app";
import { useHomeView } from "../lib/home-view";
import { useStorePlace } from "../lib/store-role";
import { STORE_ID, STORE_PATH } from "../lib/tab-ids";
import { hover, press, unhover, unpress, type OpenAt } from "../lib/opening";
import { fileShellTiming } from "../lib/error-filing";
import { releaseLabel } from "../lib/swbn/release";
import { askName, pickedApp, toggleChat, useAssistant } from "../lib/assistant";
import { Tips, type TipShows } from "../components/Tips";
import { fileName } from "../lib/shown-name";
import { dockGrid, homeGrid, homeLook } from "../components/looks";



const emptyButton = "min-h-9 text-inherit!";

const homeSwap = "home-swap [animation:home-swap_250ms_cubic-bezier(0.4,0,0.2,1)] motion-reduce:[animation:none]!";

/** A menu at a point: Add's, from the ground; an app's, from its icon. */
/** The menu a right-click or a long press opens: Add's on the ground, or an icon's, by its key. */
type HomeMenu = { kind: "add"; x: number; y: number } | { kind: "icon"; key: string; x: number; y: number };

type Sheet =
  | { kind: "info"; appId: string }
  | { kind: "publish"; app: AppSummary }
  | { kind: "confirm"; title: string; text: string; action: string; run: () => Promise<void> };

const sheetKeys = new WeakMap<object, number>();
let sheetCount = 0;
const sheetKey = (s: object) => sheetKeys.get(s) ?? (sheetKeys.set(s, ++sheetCount), sheetCount);

const PublishDialog = lazy(() => import("../components/PublishDialog"));
const AppInfo = lazy(() => import("../components/AppInfo").then((m) => ({ default: m.AppInfo })));

/** The most the dock holds before Ask Alto: its own icons and four more. On a phone its icons shrink to fit. */
const DOCK_MAX = 7;
/**
 * What the dock starts with, in this order: the store, and two of the store's apps, Browse and Alto examples.
 * Browse is for everyone, signed in or not (lib/public-apps.ts BROWSE_ENTRY); the other two are the store's members'.
 * After them, past a line, is Ask Alto (DOCK_END), or with an assistant picked (lib/assistant.ts), Ask and its name. Agents, Developer and Settings have no icon on Home, in
 * any view: Agents and Settings are in the account's menu, Developer is Create's and Quick Open's.
 */
const DOCKED = [STORE_ID, "browse", "examples"];
/**
 * The dock's end, which no drag moves and the layout doesn't hold: Ask Alto. It is not an app, so it has no Remove: its own
 * menu hides it, and Home's shows it again.
 */
const DOCK_END = ["chat"];
/**
 * What Home leaves to Library (pages/Library.tsx), whoever is signed in and wherever it runs: the Files
 * app. A place an older layout saved for it is not used.
 */
const TUCKED = new Set(["files"]);
/**
 * Every icon Home adds by itself, by its key: the store's own, and the store's apps with one before they are here
 * (lib/public-apps.ts SLOTS). Each keeps its saved place while it isn't shown for now (while the catalog loads,
 * offline), so a drag meanwhile doesn't drop it (saveLayout). DOCKED only says where some of them start. It is no
 * list of what can be removed: every app can (removeIcons).
 */
const SHELL_KEYS = new Set([STORE_ID, ...Object.keys(SLOTS)]);
/**
 * What a signed-out Home starts with, on the desktop (lib/public-apps.ts STARTERS: Stickies and Canvas): their folders
 * here are public, so they are for everyone, not only for who has the store, and each entry is the catalog's. One is
 * there until the person has the app, which the first click adds. Removed, it stays off Home, and the store puts it back.
 */
const starters = () => STARTERS.flatMap((raw) => catalogEntry(raw) ?? []);

/**
 * Where Home's icons (`keys`) go: as last saved, each in the grid or the dock. One never placed goes to the end of the
 * grid, or to the dock if it is one of those the dock starts with (`docked`) and the dock has room. The saved layout also places the
 * icons hidden for now (the store's, offline): each comes back where it was (withHidden).
 */
function placed(keys: string[], saved: SavedHome, docked: string[]): HomeLayout {
  const here = new Set(keys);
  const known = new Set([...saved.order, ...(saved.dock ?? [])]);
  const dock = (saved.dock ?? []).filter((k) => here.has(k)).slice(0, DOCK_MAX);
  for (const k of docked) if (here.has(k) && !known.has(k) && dock.length < DOCK_MAX) dock.push(k);
  const rest = keys.filter((k) => !dock.includes(k));
  const rank = new Map(saved.order.map((k, i) => [k, i]));
  // A stable sort: icons never placed keep the order they came in, after the placed ones.
  return { grid: rest.sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity)), dock };
}

/** The saved layout with each icon by the key it has now (`names`: what it was saved by, to its key): the place saved by the old name, which is where it was last seen, over one saved by the new. */
function renamed(saved: SavedHome, names: ReadonlyMap<string, string>): SavedHome {
  const lists = [saved.order, saved.dock ?? [], saved.hidden ?? []];
  if (!lists.some((l) => l.some((k) => names.has(k)))) return saved;
  const placed = new Set([...saved.order, ...(saved.dock ?? [])].flatMap((k) => names.get(k) ?? []));
  const at = (l: string[]) => l.filter((k) => !placed.has(k)).map((k) => names.get(k) ?? k);
  return { order: at(saved.order), ...(saved.dock && { dock: at(saved.dock) }), ...(saved.hidden && { hidden: [...new Set(saved.hidden.map((k) => names.get(k) ?? k))] }) };
}

/** Whether the person is on touch now (lib/input-mode.ts): which gesture a toast names. */
const touched = () => document.documentElement.dataset.input === "touch";

/**
 * The layout a drag saves: `next`, the icons on screen, with each saved one not on screen now (hidden for now) back in
 * its list after the saved icon before it, so only the dragged icon moves. One `keep` says is gone isn't kept. The
 * dock holds DOCK_MAX at most, as placed() shows it: a hidden dock icon past that goes to the grid's start.
 */
function withHidden(next: HomeLayout, saved: SavedHome, keep: (key: string) => boolean): { order: string[]; dock: string[] } {
  const shown = new Set([...next.grid, ...next.dock]);
  const over: string[] = [];
  const merge = (now: string[], before: string[], max = Infinity) => {
    const out = [...now];
    before.forEach((k, i) => {
      if (shown.has(k) || out.includes(k) || !keep(k)) return;
      if (out.length >= max) return void over.push(k);
      const prev = before.slice(0, i).reverse().find((p) => out.includes(p));
      out.splice(prev === undefined ? 0 : out.indexOf(prev) + 1, 0, k);
    });
    return out;
  };
  const dock = merge(next.dock, saved.dock ?? [], DOCK_MAX);
  return { order: [...over, ...merge(next.grid, saved.order.filter((k) => !over.includes(k)))], dock };
}

/**
 * Home: the person's apps, an icon and a name each, and a dock at the bottom. On a desktop the icons are a grid in
 * rows from the top left, over a dock at the bottom edge whose icons grow under the pointer, with a dot under
 * each one that is open. On a phone it is a phone's home screen: the icons four to a row, over the dock. The dock starts with DOCKED: the store, for who has it, and its
 * Browse and Alto examples; and it ends with Ask Alto, past a line (DOCK_END). With nothing in it there is no dock, but while an icon is dragged. Trash is Browse's.
 * The Files app is the library's (TUCKED); Agents, Developer and Settings have no icon here. Every app can be removed,
 * for good, and Ask Alto hidden. A drag moves any other icon among the others, into the dock or
 * out of it, and the layout is kept (lib/apps.ts setHomeLayout). A right-click or a long press on the ground opens
 * Add's menu; on an icon, the icon's, or with several picked and it one of them, theirs.
 */
export function Dashboard() {
  const [apps, setApps] = useState<Map<string, AppSummary> | null>(null);
  /** Home's layout as last saved (`saved`, below, names its icons as they are now), and, while an icon is dragged, as the drag has it. */
  const [kept, setSaved] = useState<SavedHome>({ order: [] });
  const view = useHomeView();
  /** Home isn't shown as it starts: View, in the picked apps' bar, has the kit's blue dot. */
  const viewChanged = view.show !== "grid" || view.sort !== "manual" || view.size !== "medium";
  /** The View button in the picked apps' bar, while its menu is open. */
  const [viewAt, setViewAt] = useState<HTMLElement | null>(null);
  const [dragged, setDragged] = useState<HomeLayout | null>(null);
  /** The store's catalog, for the icons of its apps that aren't here (SLOTS). */
  const [catalog, setCatalog] = useState<CatalogApp[]>();
  const [liveFiles, setLiveFiles] = useState<LiveFile[]>([]);
  const [liveWorkers, setLiveWorkers] = useState<Map<string, LiveWorkerEntry[]>>(new Map());
  const [trash, setTrash] = useState<Map<string, TrashEntry[]>>(new Map());
  const [trashElsewhere, setTrashElsewhere] = useState<CloudTrashed[]>([]);
  const [others, setOthers] = useState<HostFile[]>([]);
  const [named, setNamed] = useState<Map<string, HostName>>(new Map());
  /** The files and folders on Home (lib/apps.ts HomePin), and the hosts' folders, for a folder's name and what it holds. */
  const [pins, setPins] = useState<HomePin[]>([]);
  const [folders, setFolders] = useState<HostFolder[]>([]);
  /** What each file shown as a widget has to say under its frame (components/FileWidgets.tsx): shown, or can't be. */
  const [widgetStates, setWidgetStates] = useState<Record<string, WidgetState | undefined>>({});
  const onWidgetState = useCallback((key: string, state: WidgetState | undefined) => setWidgetStates((was) => (was[key] === state ? was : { ...was, [key]: state })), []);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  /** Apps being removed (lib/remove-app.ts): gone from Home at the tap, back with the error if their removal fails. */
  const { removing, failure: removeFailure } = useRemovals();
  const [relist, setRelist] = useState(0);
  /** A pull down from the top, on a phone, is loading Home again: its skeleton stands for it meanwhile. */
  const [reloading, setReloading] = useState(false);
  /** Reads this device's apps and files again (the effect below has it). */
  const readHome = useRef<() => Promise<void>>(async () => {});
  /**
   * What went wrong, as the kit's card toast (alto-ui/kit/toasts): what happened over what it is about, and the way
   * on, under the header. It has no picture: none says anything here. It goes by itself after a while, with a swipe
   * up, or with its Dismiss.
   */
  const [error, setAlert] = useState<Toast | null>(null);
  const setError = (alert: { title: string; detail?: string; action?: Toast["action"] } | null) =>
    setAlert(alert && { id: Date.now(), text: alert.title, problem: true, detail: alert.detail ?? "", ...(alert.action && { action: alert.action }) });
  // It goes by itself after a while.
  useEffect(() => {
    if (!error) return;
    const gone = setTimeout(() => setAlert(null), 6000);
    return () => clearTimeout(gone);
  }, [error]);
  const [menu, setMenu] = useState<HomeMenu | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const add = useAddMenu();
  const navigate = useNavigate();
  const closeMenu = useCallback(() => setMenu(null), []);
  /** The icons that are picked, by their keys: what a drag over the ground touched, or a press with Shift or ⌘ took in. */
  const [picked, setPicked] = useState<string[]>([]);
  const marquee = useMarquee(picked, setPicked, () => document.querySelectorAll<HTMLElement>(".app-grid > li[data-id]"));
  /** While icons are in hand, and until they have settled where they were let go. */
  const [dragging, setDragging] = useState(false);
  /** Every app on Home now, in its order: what ⌘A picks. */
  const pickable = useRef<string[]>([]);
  // Escape lets go of the picked ones, and ⌘A picks every app: on Home itself, never in a field, a dialog or a menu.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open], [role=menu]") || (e.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]")) return;
      if (e.key === "Escape") setPicked((was) => (was.length ? [] : was));
      else if (choosesAll(e) && pickable.current.length) {
        e.preventDefault();
        setPicked(pickable.current);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  // Who has the store's icon here: whoever the catalog loads for (workers/dashboard/store.ts).
  const store = useStoreAccess();
  const storePlace = useStorePlace();
  // The store was Home's Store tab (/?tab=store) from Dec 14 to Dec 16, 2026: a link to it opens the store. This can go Jan 16, 2027.
  const [params] = useSearchParams();
  const wantsStore = store && params.get("tab") === "store";
  useEffect(() => {
    if (wantsStore) navigate(STORE_PATH, { replace: true });
  }, [wantsStore]);
  const account = useAccount().status;
  // A signed-out Home starts with Welcome, a Canvas board that says what Alto is: once (lib/apps.ts welcomeHome).
  useEffect(() => {
    if (account === "signed-out" || account === "unavailable") void welcomeHome(CANVAS_ENTRY.id).catch(() => {});
  }, [account]);
  const homeRef = useRef<HTMLDivElement>(null);
  // The apps with a tab open, by their keys: each has a dot under it in the dock.
  const tabs = useTabs();
  useTabInfoVersion();
  const running = new Set(tabs.map((id) => getTabInfo(id)?.appKey));

  // This device's apps and files.
  useEffect(() => {
    let stale = false;
    const refresh = () =>
      Promise.all([listApps(), listLiveFiles(), hiddenLiveWorkers(), getHomeLayout(), getHomePins()]).then(
        ([list, all, hide, home, pinned]) => {
          if (stale) return;
          setSaved(home);
          setPins(pinned);
          setApps(new Map(list.map((a) => [a.id, a])));
          setLiveFiles(all);
          setHidden(hide);
        },
        (e: Error) => {
          if (stale) return;
          if (!(e instanceof StorageBlocked)) return setError({ title: e.message });
          // Nothing is kept here (main.tsx says so): Home as it is with nothing on it yet.
          setApps((had) => had ?? new Map());
        },
      );
    readHome.current = refresh;
    void refresh();
    const offApps = onAppsChanged(() => void refresh());
    const offLiveFiles = onLiveFilesChanged(() => void refresh());
    return () => {
      stale = true;
      offApps();
      offLiveFiles();
    };
  }, []);

  const infoFiles = useFiles(sheet?.kind === "info");
  const [idleReady, setIdleReady] = useState(false);
  useEffect(() => {
    if (idleReady) return;
    if (!apps) return;
    const ric = (
      window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      }
    ).requestIdleCallback;
    let idleId: number | undefined;
    const timer = window.setTimeout(() => {
      if (ric) idleId = ric(() => setIdleReady(true), { timeout: 1000 });
      else setIdleReady(true);
    }, 250);
    return () => {
      window.clearTimeout(timer);
      if (idleId !== undefined) {
        (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(idleId);
      }
    };
  }, [idleReady, apps]);

  /** The hosts whose files aren't all here: undefined until they are asked. */
  const [unlistedHosts, setUnlistedHosts] = useState<ReadonlyMap<string, ListingState>>();
  /** The sign-in state the hosts' files were last listed whole in. */
  const listedFor = useRef<string>(undefined);
  // Every host's LiveWorkers: after the local Apps grid paints,
  // and again when apps, hosts or the sign-in change.
  useEffect(() => {
    if (!idleReady) return;
    let run = 0;
    const refresh = () => {
      const mine = ++run;
      void followListed(({ listed: m, states }) => {
        if (mine !== run) return false;
        const whole = ![...states.values()].includes("loading");
        // What is known at first, as it comes; after that a list replaces another once it is whole, so nothing goes and comes back.
        if (!whole && listedFor.current === account) return true;
        if (whole) listedFor.current = account;
        setLiveWorkers(m.actors);
        setTrash(m.trash);
        setTrashElsewhere(m.trashElsewhere);
        setOthers(m.others);
        setNamed(m.named);
        setFolders(m.folders);
        setUnlistedHosts(states);
        return true;
      }).catch(() => {});
    };
    refresh();
    const offApps = onAppsChanged(refresh);
    const offHosts = onHostsChanged(refresh);
    return () => {
      run++;
      offApps();
      offHosts();
    };
  }, [account, relist, idleReady]);

  const trashed = useMemo(() => trashFiles([...(apps?.values() ?? [])], trash, trashElsewhere), [apps, trash, trashElsewhere]);
  const files = useMemo(
    () => homeFiles([...(apps?.values() ?? [])], liveFiles, liveWorkers, new Set([...hidden, ...trashed.map((t) => t.key)]), others, named),
    [apps, liveFiles, liveWorkers, hidden, trashed, others, named],
  );

  // What needs the person's account says so, with the way to it; anything else says what happened.
  const fail = (e: unknown) =>
    setError(
      e instanceof CloudError && e.code === "signed-out"
        ? { title: "Sign in to use this", detail: "It needs your Alto account", action: { label: "Sign in", run: () => void signIn() } }
        : { title: e instanceof Error ? e.message : String(e) },
    );
  // A removal that failed, here or while Home was away: its app is back, and this says why.
  useEffect(() => {
    if (removeFailure === undefined) return;
    fail(removeFailure);
    takeRemoveFailure();
  }, [removeFailure]);
  const { go, goFromHere, launch, openFromStore } = useOpenApp(fail);
  // Home became the person's from their other devices (lib/home-sync.ts): said once, with the way back.
  useEffect(() => {
    void earlierHome().then((e) => {
      if (!e?.untold) return;
      void toldEarlier();
      setAlert({ id: Date.now(), text: "Home is now the same on all your devices", detail: `${touched() ? "Touch and hold" : "Right-click"} Home for this device's earlier one`, action: { label: "Use earlier", run: () => void restoreEarlier().catch(fail) } });
    }, () => {});
    void tellFull().then((full) => full && setAlert({ id: Date.now(), text: "Home is full", detail: "What you added last is on this device alone. Take something off Home to make room" }), () => {});
  }, [kept]);

  /** Taken at the press of an invite's Accept, what opens its file once it is accepted: as a joined one is (pages/ShareOpen.tsx), its app got first where it isn't here. Only while the person is still on Home, and it is the `last` they accepted. */
  const openerOfAccepted = () => {
    const open = goFromHere();
    return async (i: Invite, last: () => boolean) => {
      setRelist((n) => n + 1);
      const { appForLink, fileForLink } = await import("./ShareOpen");
      const app = await appForLink(i.app, undefined, `${window.location.origin}/a/${encodeURIComponent(i.app)}/${encodeURIComponent(i.id)}`, alreadyOffered(i));
      await pressedInAlto(app.id);
      const file = await fileForLink(app, i.id);
      if (!last()) return;
      // A tab it has already, refused before the invite was accepted, launches again.
      relaunchTab(file.id);
      open(file.id);
    };
  };

  async function makeNew(appId: string) {
    // Made either way; opened only when the person is still where they asked.
    const open = goFromHere();
    const app = await getApp(appId);
    if (app) open(await newFile(app));
  }

  /** Remove for one app or the picked ones: one question for them all, counted now. `also`: what goes with them once it is answered. */
  async function confirmRemoveApps(list: AppSummary[], also?: () => Promise<void>) {
    const { local, ...ask } = await removeAppsConfirm(list);
    setSheet({
      kind: "confirm",
      ...ask,
      run: async () => {
        setPicked((was) => was.filter((id) => !list.some((a) => a.id === (icons.get(id)?.appId ?? id))));
        // From the press itself (its event's time) to the paint that has the apps gone: a frame, and what comes after it.
        const pressed = window.event?.timeStamp ?? performance.now();
        requestAnimationFrame(() => setTimeout(() => fileShellTiming("remove app: off Home", performance.now() - pressed, "tap")));
        void removeApps(list.map((a, i) => ({ id: a.id, local: local[i], install: a.install })));
        await also?.();
      },
    });
  }

  /** The icons that stand for a store app that isn't here yet (one Home starts with, one of SLOTS), by their keys: the first open adds it. */
  const notHere = new Map<string, CatalogApp>();
  /**
   * Open for the picked icons: a tab each, one that isn't here yet added first, and the last one shown. One of the
   * shell's own pages (the store) is no tab: it opens when no app among them does.
   */
  async function openPicked(ids: string[]) {
    const open = goFromHere();
    let last: string | undefined;
    /** A folder's place in Browse, which only showing it goes to: it is shown over the others. */
    let folder: OpenAt | undefined;
    /** One of the shell's own pages among them. */
    let page: string | undefined;
    for (const id of ids) {
      const entry = notHere.get(id);
      const app = appOf(id);
      const pin = pinOf(id);
      if (!entry && !app && !pin) {
        page ??= id;
        continue;
      }
      const to = entry ? await openStoreApp(entry) : app ? await openApp(app.id) : await pinTab(pin!);
      // Not opened (openApp's no): the others still are.
      if (!to) continue;
      if (typeof to !== "string" && to.path) folder = to;
      else openTab((last = typeof to === "string" ? to : to.id));
    }
    if (folder ?? last) open(folder ?? last);
    else if (page) icons.get(page)?.open();
  }
  /**
   * The app an icon stands for, on this device: one that isn't here yet (notHere) is added first, as its first open
   * adds it, and nothing opens. For what its menu does with the app itself: its info, a download, a fork.
   */
  async function appHere(key: string): Promise<AppSummary> {
    const here = appOf(key);
    if (here) return here;
    const entry = notHere.get(key);
    if (!entry) throw new Error("That app isn't here.");
    return storeApp(entry);
  }
  /** Takes icons off Home, by their keys, or puts them back on it. */
  function setOff(ids: string[], hidden: boolean) {
    // Back on Home under every name it was saved by.
    if (!hidden) ids = [...ids, ...[...names].flatMap(([was, now]) => (ids.includes(now) ? was : []))];
    setSaved((was) => ({ ...was, hidden: [...(was.hidden ?? []).filter((k) => !ids.includes(k)), ...(hidden ? ids : [])] }));
    void setHomeHidden(ids, hidden).catch(fail);
  }
  /** Whether an icon is one Home adds by itself, for what isn't here: the store, or an app until its first open. It keeps nothing, so Remove only takes it away. */
  const standsIn = (id: string) => id === STORE_ID || notHere.has(id);
  /**
   * Remove, for one icon or the picked ones: the apps here after one question, and with them the ones that only stand
   * in (standsIn): alone, those go at once, and a toast says how each comes back.
   */
  async function removeIcons(ids: string[]) {
    const list = ids.flatMap((id) => appOf(id) ?? []);
    const others = ids.filter((id) => !appOf(id) && standsIn(id));
    const drop = async () => {
      setOff(others, true);
      setPicked((was) => was.filter((id) => !others.includes(id)));
    };
    if (list.length) return confirmRemoveApps(list, others.length ? drop : undefined);
    await drop();
    const one = others.length === 1 ? icons.get(others[0]!) : undefined;
    const detail = others.includes(STORE_ID)
      ? `${touched() ? "Touch and hold" : "Right-click"} Home to show it again`
      : `${others.some((id) => mayListFiles(notHere.get(id)?.id)) ? "Your files stay where they are. " : ""}${account === "signed-in" ? "Gone on all your devices. " : ""}${notHere.get(one?.key ?? "")?.away ? "A device that has it keeps it in its Library" : `${storePlace.name} has it`}`;
    setAlert({ id: Date.now(), text: `${one?.name ?? `${others.length} apps`} removed`, detail: one || others.includes(STORE_ID) ? detail : "", action: { label: "Undo", run: () => setOff(others, false) } });
  }
  const assistant = useAssistant();
  const ask = askName(assistant);
  const asked = pickedApp(assistant);
  /** Ask Alto off the dock, or back in it: Home's own menu has the way back. */
  const hideChat = () => {
    setOff(["chat"], true);
    setAlert({ id: Date.now(), text: `${ask} hidden`, detail: `${touched() ? "Touch and hold" : "Right-click"} Home to show it again`, action: { label: "Undo", run: () => setOff(["chat"], false) } });
  };

  const appItem = (a: AppSummary): AppsItem => ({
    key: a.id,
    appId: a.id,
    name: a.name,
    icon: a.icon,
    appKey: a.key,
    update: a.updates?.available && releaseLabel(a.updates.available),
    open: () => void launch(a.id),
    press: () => press(a.id, () => findOpen(a.id)),
    unpress: () => unpress(a.id),
    hover: () => hover(a.id, () => findOpen(a.id)),
    unhover: () => unhover(a.id),
    description: a.description,
  });

  // The apps Home shows: every one the person has here (not one only opened, lib/brought.ts) but those being removed (useRemovals), which go at once. Every icon built from
  // the apps starts from these.
  // Chat is in the dock's end, whether it is here yet or not (Ask Alto), and the app that is the store has the store's icon.
  const homeApps = mine([...(apps?.values() ?? [])]).filter((a) => !removing.has(a.id) && a.bundleId !== CHAT_ENTRY?.id && a.bundleId !== EXPLORE_ENTRY?.id && !(store && a.bundleId === storePlace.did));
  // The app here each of SLOTS is, by its id: its icon keeps the slot's key, whatever a saved layout calls it.
  const inSlot = slotKeys(homeApps);
  const names = new Map([...inSlot, ...homeApps.map((a) => [appIcon(a.bundleId, movedFromOf(a)), inSlot.get(a.id) ?? a.id] as const)]);
  const saved = renamed(kept, names);
  /** Whether an app with this DID is being removed: nothing stands in for it meanwhile, and it is off Home once it is gone (apps.ts removeApp). */
  const leaving = (did: string) => !!copyOf([...(apps?.values() ?? [])].filter((a) => removing.has(a.id)), did);
  // The store's catalog, for the icons of its apps that aren't here (SLOTS).
  useEffect(() => {
    if (!store) return;
    let stale = false;
    void loadCatalog().then((list) => !stale && setCatalog(list), () => {});
    return () => {
      stale = true;
    };
  }, [store]);

  // Every icon on Home by its key: an app's id, or one of the shell's own (SHELL_KEYS).
  const icons = new Map<string, AppsItem>(homeApps.map((a) => [inSlot.get(a.id) ?? a.id, { ...appItem(a), key: inSlot.get(a.id) ?? a.id }]));
  /** The app an icon is, by its key: never the key itself, which for one of SLOTS is the slot's. */
  const appOf = (key: string) => {
    const id = icons.get(key)?.appId;
    return id ? apps?.get(id) : undefined;
  };
  // Signed out (or where there is no sign-in), Home starts with the apps everyone gets: each until the person has it.
  // One they removed is off Home (`off`, below).
  const first = apps && (account === "signed-out" || account === "unavailable") ? starters().filter((e) => !copyOf(homeApps, e.id) && !leaving(e.id)) : [];
  for (const e of first) {
    const key = starterKey(e.id);
    notHere.set(key, e);
    icons.set(key, { key, name: e.name, icon: e.icon, appKey: e.id, description: e.description, open: () => openFromStore(e) });
  }
  // Files and folders on Home (Browse's Add to Home; lib/apps.ts HomePin), each an icon as an app's: a file's is its
  // app's under the file's name, a folder's is a folder. Shown as a widget (its menu's View as), one says more: where a
  // file is and when it was opened, or what a folder holds (HomeSheets.tsx AppGrid).
  const pinOf = (key: string) => (key.startsWith(PIN) ? pins.find((p) => p.key === key) : undefined);
  /** A pin's name as it shows: a file's may be someone else's words. */
  const pinName = (pin: Pick<HomePin, "name">) => fileName(pin.name) ?? "File";
  const isPinned = (pin: HomePin) => (f: HomeFile) => f.key === pin.id || f.liveFile?.id === pin.id;
  /**
   * What a file or a folder on Home opens: a file's tab, or for a folder Browse at a path (openBrowse). A file's is its own, in its app; Welcome isn't made until its first open,
   * which adds Canvas as Canvas's own first open does, and Canvas draws the board (apps/canvas/src/welcome.ts). A
   * folder's is Browse's, in the folder its address names (apps/browse/src/main.tsx placeAt).
   */
  async function pinTab(pin: HomePin): Promise<OpenAt | undefined> {
    if (pin.kind === "folder") return openBrowse(`/?host=${encodeURIComponent(pin.host ?? "")}&folder=${encodeURIComponent(pin.id)}`);
    const f = await pinnedFile(pin);
    return { id: f ? await openHomeFile(f) : (await welcomeFile(pin)).id };
  }
  /** One of the store's apps everyone gets (lib/public-apps.ts): its copy here, or added as its first open adds it. */
  const appFor = async (entry: { id: string }) => copyOf(homeApps, entry.id) ?? (await storeApp(catalogEntry(entry)!));
  /** The file a pin stands for, among the person's files as Home has them, or as its host lists it now (findFile: it throws while that host doesn't answer). None: it is gone, or it is Welcome before its first open. */
  const pinnedFile = async (pin: HomePin) => files.find(isPinned(pin)) ?? (await findFile(pin.id));
  /** Welcome's file, made when it isn't yet: only Welcome is on Home before its file is. Any other pin whose file is gone says so. */
  async function welcomeFile(pin: HomePin): Promise<LiveFile> {
    if (pin.id !== WELCOME_FILE) throw new Error(`${pinName(pin)} is gone. Its menu takes it off Home.`);
    return findOrCreateLiveFile(await appFor(CANVAS_ENTRY), (all) => all.find((g) => g.id === WELCOME_FILE), { id: WELCOME_FILE, from: "new", title: pin.name });
  }
  /**
   * What a file runs as when Home shows it itself, as a widget (components/FileWidgets.tsx): its app here, and this
   * device's live file for it. One never opened here runs on a live file of the frame's own, kept nowhere, so showing
   * a file doesn't open it (it isn't in Recents), as a file another app shows doesn't (lib/sandbox.ts embedShell).
   * And it adds no app: a file whose app isn't here can't be shown until it is opened. Only Welcome, on a Home that
   * starts with it, brings Canvas, and not once the person has removed that.
   */
  async function pinShown(pin: HomePin): Promise<{ appId: string; liveFile: LiveFile }> {
    const f = await pinnedFile(pin);
    if (!f) {
      if (!copyOf(homeApps, CANVAS_ENTRY.id) && (leaving(CANVAS_ENTRY.id) || saved.hidden?.includes(starterKey(CANVAS_ENTRY.id)))) throw new Error("Canvas was removed.");
      const liveFile = await welcomeFile(pin);
      return { appId: liveFile.app, liveFile };
    }
    if (f.install) throw new Error(`${pinName(pin)}'s app isn't here.`);
    return { appId: f.app.id, liveFile: f.liveFile ?? { id: crypto.randomUUID(), app: f.app.id, did: f.app.bundleId, kind: "cloud", actor: f.liveWorker!, from: "file", createdAt: Date.now() } };
  }
  const openPin = (pin: HomePin) => void pinTab(pin).then(goFromHere(), fail);
  for (const pin of pins) {
    if (pin.kind === "folder") {
      const inside = [
        ...folders.filter((d) => d.host === pin.host && d.parent === pin.id).map((d) => ({ key: d.id, name: d.name, appKey: d.id, folder: { color: d.color } })),
        ...files.filter((f) => f.host === pin.host && f.folder === pin.id).map((f) => ({ key: f.key, name: f.title, icon: f.app.icon, appKey: f.app.key, file: true as const })),
      ];
      const folder = folders.find((d) => d.host === pin.host && d.id === pin.id);
      icons.set(pin.key, {
        key: pin.key,
        name: folder?.name ?? pin.name,
        appKey: pin.key,
        folder: folder ?? pin.look ?? {},
        running: false,
        description: `Folder · ${hostLabel(pin.host ?? "")}`,
        open: () => openPin(pin),
        // As many as its card has room for: five down, and from medium up two across. It isn't empty while its host hasn't said so.
        ...(pin.view && {
          widget: {
            size: pin.view,
            ...(inside.length || (unlistedHosts && !unlistedHosts.has(pin.host ?? CLOUD))
              ? { rows: inside.slice(0, pin.view === "small" ? 5 : pin.view === "medium" ? 10 : 24) }
              : { state: (unlistedHosts?.get(pin.host ?? CLOUD) ?? "loading") !== "loading" ? ("failed" as const) : undefined }),
          },
        }),
      });
      continue;
    }
    const f = files.find(isPinned(pin));
    // Its app: the file's, or before the file is made (Welcome) the one here or the store's entry, for its icon and name.
    const app = f?.app ?? (pin.app ? (copyOf(homeApps, pin.app) ?? starters().find((e) => firstPartyDids(e.id).includes(pin.app!))) : undefined);
    const what = app ? `${app.name} file` : "File";
    icons.set(pin.key, {
      key: pin.key,
      name: f?.title ?? pinName(pin),
      icon: app?.icon,
      appKey: pin.app ?? pin.key,
      file: true,
      running: !!f?.liveFile && tabs.includes(f.liveFile.id),
      description: f ? `${what} · ${fileLocation(f)}` : what,
      open: () => openPin(pin),
      ...(pin.view && { widget: { size: pin.view, state: widgetStates[pin.key] } }),
    });
  }
  // One of SLOTS that isn't here is the store's, for its members, until the first click adds it. Browse's entry is
  // everyone's (lib/public-apps.ts), signed in or not.
  for (const [key, did] of apps ? Object.entries(SLOTS) : []) {
    if (icons.has(key) || leaving(did)) continue;
    const entry = (store ? catalog?.find((c) => standInKeys(c.id).includes(key)) : undefined) ?? (key === "browse" ? catalogEntry(BROWSE_ENTRY) : undefined);
    if (!entry) continue;
    notHere.set(key, entry);
    icons.set(key, { key, name: entry.name, icon: entry.icon, appKey: entry.id, description: entry.description, open: () => openFromStore(entry) });
  }
  // The apps on the person's Home that only their other devices have (lib/home-sync.ts): each is added by its first open.
  const away = new Map((saved.away ?? []).filter(({ app }) => !copyOf(homeApps, app.did) && !leaving(app.did)).map((a) => [a.key, a]));
  for (const [key, { app }] of away) {
    const entry = awayEntry(app, catalog);
    notHere.set(key, entry);
    icons.set(key, { key, name: app.name, icon: entry.icon, appKey: app.did, description: app.description, open: () => openFromStore(entry) });
  }
  if (store) icons.set(STORE_ID, { key: STORE_ID, name: storePlace.name, icon: storePlace.icon, appKey: storePlace.appKey, open: () => navigate(STORE_PATH) });
  const storeHidden = store && !!saved.hidden?.includes(STORE_ID);
  // Removed, and in the store to add again: in no view here.
  if (store) for (const key of [...icons.keys()]) if (standsIn(key) && saved.hidden?.includes(key)) icons.delete(key);
  icons.set("chat", { key: "chat", name: ask, ...(asked ? { icon: asked.icon, appKey: asked.key, face: "app" } : { appKey: "chat", face: true }), open: toggleChat });
  const chatHidden = !!saved.hidden?.includes("chat");
  // In the person's own order, or by name (the View menu): then a drag still moves an icon into the dock or
  // out of it, and one moved among the grid's others goes back to where its name puts it, their own order kept.
  // Not on Home: the icons it leaves to the library, and the ones the person took off it (the bar's Hide from Home),
  // which the library puts back. The dock's end is no part of the layout.
  const off = [...icons.keys()].filter((k) => saved.hidden?.includes(k) && !TUCKED.has(k) && !DOCK_END.includes(k));
  const tucked = [...[...icons.keys()].filter((k) => TUCKED.has(k)), ...off];
  const own = placed([...icons.keys()].filter((k) => !tucked.includes(k) && !DOCK_END.includes(k)), saved, DOCKED);
  const byName = (keys: string[]) => [...keys].sort((a, b) => icons.get(a)!.name.localeCompare(icons.get(b)!.name));
  const layout = dragged ?? (view.sort === "name" ? { ...own, grid: byName(own.grid) } : own);
  // The icons that are picked (useMarquee), in the order they stand in, which the bar beside them acts on (SelectBar)
  // and a drag on one of them moves. Every icon Home shows can be, from when it shows, as aiellie.apps' Apps has it
  // (apps/apps/src/select.ts everyApp): an app, one that isn't here until its first open, one of the shell's own. Not
  // the dock's end, which is no part of the layout.
  pickable.current = [...layout.grid, ...layout.dock].filter((id) => icons.has(id));
  const selected = pickable.current.filter((id) => picked.includes(id));
  /** Whether Remove is for all the picked ones: any app, here or not. A file or a folder (HomePin) has its own. */
  const removable = selected.every((id) => appOf(id) || standsIn(id));
  const pickedInDock = selected.every((id) => layout.dock.includes(id));
  /** Whether the dock has room for all the picked ones. */
  const dockTakes = layout.dock.filter((id) => !selected.includes(id)).length + selected.length <= DOCK_MAX;

  /** Keeps a layout: the shell's own icons, and apps still here, keep their places while hidden. */
  const saveLayout = (next: HomeLayout) => {
    if (view.sort === "name") next = { dock: next.dock, grid: [...own.grid.filter((k) => next.grid.includes(k)), ...next.grid.filter((k) => !own.grid.includes(k))] };
    const home = withHidden(next, saved, (k) => SHELL_KEYS.has(k) || away.has(k) || !apps || apps.has(k) || !!pinOf(k));
    setSaved((was) => ({ ...was, ...home }));
    void setHomeLayout(home).catch(fail);
  };
  /** Puts icons (the picked ones, or one's menu's) in the dock, after what is in it, or takes them out of it, to the end of the grid. */
  const dockIcons = (ids: string[], into: boolean) => {
    const next: HomeLayout = { grid: layout.grid.filter((id) => !ids.includes(id)), dock: layout.dock.filter((id) => !ids.includes(id)) };
    next[into ? "dock" : "grid"].push(...ids);
    saveLayout(next);
  };
  /**
   * Takes icons (the picked ones, or one's menu's) off Home, as aiellie.apps' Apps does (apps/apps/src/chosen.tsx
   * every.hide): Library has them and puts them back, and so does the toast.
   */
  const hideIcons = (ids: string[]) => {
    const what = ids.some((id) => pinOf(id)) ? "item" : "app";
    const count = ids.length === 1 ? `1 ${what}` : `${ids.length} ${what}s`;
    setOff(ids, true);
    setPicked([]);
    setAlert({ id: Date.now(), text: `${count} hidden from Home`, action: { label: "Undo", run: () => setOff(ids, false) } });
  };
  /** Takes a file or a folder off Home: it stays where it is, Browse puts it back, and so does the toast. */
  const unpin = ({ key, ...pin }: HomePin) => {
    setPicked((was) => was.filter((id) => id !== key));
    void removeHomePins([key]).catch(fail);
    setAlert({ id: Date.now(), text: `${icons.get(key)?.name ?? pinName(pin)} removed from Home`, action: { label: "Undo", run: () => void addHomePin(pin).catch(fail) } });
  };
  // Each with its press with Shift or ⌘, which takes it in among the picked ones or lets it go.
  const iconsAt = (keys: string[]) =>
    keys.flatMap((k) => {
      if (!icons.has(k)) return [];
      const choose = pickable.current.includes(k) ? () => setPicked((was) => (was.includes(k) ? was.filter((id) => id !== k) : [...was, k])) : undefined;
      return [{ ...icons.get(k)!, selected: selected.includes(k), running: icons.get(k)!.running ?? running.has(icons.get(k)!.appKey), choose, menu: (x: number, y: number) => setMenu({ kind: "icon", key: k, x, y }) }];
    });
  /** What the tips' top tip has Home put up (components/Tips.tsx `shows`): its drop prompt, for Drop an app file. */
  const [tipShows, setTipShows] = useState<TipShows>();
  /** The apps here are still being read. The page's skeleton stands for it (SkeletonReveal), and nothing says the page is empty meanwhile. */
  const waiting = (!apps || reloading) && !error;
  // A pull from Home's top loads it again in place, the whole of it: its apps and files, every host's, and with them
  // its widgets, which go while it waits. The skeleton stays long enough to be seen (SkeletonReveal shows it after
  // 300 ms), so the pull always says it did something.
  usePullToRefresh(homeRef, () => {
    if (reloading) return;
    setReloading(true);
    setRelist((n) => n + 1);
    void Promise.all([readHome.current(), new Promise((r) => setTimeout(r, 700))]).finally(() => setReloading(false));
  });
  /** How many icons the page shows, the dock's aside: with none, it says how apps get here (.home-empty). */
  const onPage = layout.grid.length;

  // The files shown as widgets where Home's grid has them now: not in the dock or the list, which show icons.
  const fileWidgets: FileWidget[] =
    apps && !waiting && view.show === "grid"
      ? pins.flatMap((pin) => (pin.kind === "file" && pin.view && layout.grid.includes(pin.key) ? [{ key: pin.key, size: pin.view, show: () => pinShown(pin) }] : []))
      : [];
  // A drag moves an icon, or all the picked ones when it is one of them; a touch held still on an app opens its menu.
  const drag = useHomeDrag({
    layout,
    dockMax: DOCK_MAX,
    picked: selected,
    onLift: (key, x, y) => setMenu({ kind: "icon", key, x, y }),
    onDragStart: (ids) => {
      setMenu(null);
      setDragging(true);
      // A drag on an icon that isn't one of the picked lets them go.
      if (!ids.some((id) => selected.includes(id))) setPicked([]);
      // A drag isn't an open: what the press warmed up is let go.
      for (const a of apps?.values() ?? []) {
        unhover(a.id);
        unpress(a.id);
      }
    },
    onMove: setDragged,
    onDrop: (next, changed) => {
      setDragged(null);
      // Once the icons have slid to where they stay (useHomeDrag's SLIDE_MS), so the bar finds them there.
      window.setTimeout(() => setDragging(false), 260);
      if (changed) saveLayout(next);
    },
  });

  // The icon whose menu is open: the app it is when it is one here, and whether the menu is for all the picked ones
  // (it is one of several), as aiellie.apps' Apps has it (apps/apps/src/menu.tsx).
  const menuKey = menu?.kind === "icon" && icons.has(menu.key) ? menu.key : undefined;
  const menuIcon = menuKey ? icons.get(menuKey) : undefined;
  const menuApp = menuKey ? appOf(menuKey) : undefined;
  /** Whether the icon is an app at all: one here, or one that isn't until its first open. The shell's own (the store, Ask Alto) are not. */
  const menuIsApp = !!menuApp || (!!menuKey && notHere.has(menuKey));
  /** The file or folder it is, when it is one put on Home (lib/apps.ts HomePin). */
  const menuPin = menuKey ? pinOf(menuKey) : undefined;
  const menuSeveral = !!menuKey && selected.length > 1 && selected.includes(menuKey);
  const menuInDock = !!menuKey && layout.dock.includes(menuKey);
  /** Whether the icon is one of Home's own layout, which the dock takes and gives back; and whether the dock has room for it. */
  const menuPlaced = !!menuKey && (menuInDock || layout.grid.includes(menuKey));
  const menuDockRoom = menuInDock || layout.dock.length < DOCK_MAX;
  // The ground: Home but for what is on it. A right-click there, or a long press, opens Add's menu.
  const ground = useLongPress();
  const onGround = (e: { target: EventTarget }) => !(e.target as Element).closest("button, a, .dock, .goo, .home-invited, .select-bar");
  const held = ground.handlers((x, y) => setMenu({ kind: "add", x, y }));
  // From the keyboard, the menu key or Shift+F10 opens Add's menu too, wherever focus is on Home but on an icon with a
  // menu of its own (an app's, which takes the key's contextmenu first): under the focused element, or above the dock
  // when nothing is focused. Never from the header or a dialog over Home.
  useEffect(() => {
    if (sheet) return;
    // The key's contextmenu is sent here, to the focused element (or the page): browsers send none for it with nothing
    // focused, and none for Shift+F10 on a Mac. One the browser sends for the same press is let go.
    let sent: Event | undefined;
    let keyAt = -Infinity;
    /** Home itself, or nothing focused: not the header, Settings or any other dialog over Home, nor a text field. */
    const onHome = (at: Element) =>
      (at === document.body || !!at.closest(".home")) && !document.querySelector("dialog[open]") && !at.closest("[role=menu], [role=dialog], input, textarea, [contenteditable]");
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
      if (!onHome(document.activeElement && document.activeElement !== document.documentElement ? document.activeElement : document.body)) return;
      e.preventDefault();
      keyAt = performance.now();
      sent = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      (document.activeElement ?? document.body).dispatchEvent(sent);
    };
    const onMenu = (e: MouseEvent) => {
      if (e !== sent) {
        if (e.isTrusted && e.button === 0 && e.clientX === 0 && e.clientY === 0 && performance.now() - keyAt < 1000) e.preventDefault();
        return;
      }
      sent = undefined;
      if (e.defaultPrevented) return;
      const at = e.target instanceof Element && e.target !== document.documentElement ? e.target : document.body;
      if (!onHome(at)) return;
      e.preventDefault();
      const r = (at === document.body ? document.querySelector(".dock") ?? at : at).getBoundingClientRect();
      setMenu({ kind: "add", x: r.left, y: r.top });
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("contextmenu", onMenu);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("contextmenu", onMenu);
    };
  }, [sheet]);

  const infoApp = sheet?.kind === "info" ? apps?.get(sheet.appId) : undefined;
  const dockItems = apps ? iconsAt(layout.dock) : [];
  const dockEnd = apps ? iconsAt(DOCK_END.filter((k) => k !== "chat" || !chatHidden)) : [];
  return (
    <div
      ref={homeRef}
      // home-dashboard: Home itself, which pulls down to load again; Agents' pages are a .home too.
      className={`${homeLook} home-dashboard`}
      data-size={view.size}
      data-deploy-check="home"
      onContextMenu={(e) => {
        if (!onGround(e)) return;
        e.preventDefault();
        setMenu({ kind: "add", x: e.clientX, y: e.clientY });
      }}
      onPointerDown={(e) => {
        if (!onGround(e)) return;
        held.onPointerDown(e);
        // A mouse drag from the ground picks the apps it crosses; a click there lets them go.
        marquee.onPointerDown(e);
      }}
      onPointerUp={held.onPointerUp}
      onPointerCancel={held.onPointerCancel}
      onPointerMove={held.onPointerMove}
    >
      <Toasts toasts={error ? [error] : []} top="calc(var(--header-h) + 8px)" onClose={() => setError(null)} />
      <Invited account={account} onAccept={openerOfAccepted} />
      {/* Home's own shape once it is known, loading again (a pull): its icons and widgets where they are; until then, any. */}
      <SkeletonReveal
        loading={waiting}
        skeleton={apps && view.show === "grid" ? <AppGrid items={iconsAt(layout.grid)} className={homeGrid} skeleton /> : <AppsSkeleton view={view.show} />}
      >
        {!apps || waiting ? null : view.show === "list" ? (
          // The same apps as rows in a card, each with what it does.
          // Home's apps as a list (the View menu), as aiellie.apps' Apps has it (apps/apps/src/app.css
          // .column, .apps-list): in a column down the middle, as rows in one card. A row is the app's icon, its name
          // over what it is in one muted line, and at its end the button that opens its menu (HomeSheets.tsx AppList),
          // there under the pointer or the keyboard, and always where there is no pointer to hover with.
          <div className="home-column [--row:36px] w-full max-w-160 my-0 mx-auto">
            <AppList items={iconsAt(layout.grid)} />
          </div>
        ) : (
          // Home's icons, which come up into place as the list gives way to them.
          <AppGrid items={iconsAt(layout.grid)} className={`${homeGrid} ${homeSwap}`} drag={drag} listRef={drag.grid} />
        )}
      </SkeletonReveal>
      {/* The files shown as widgets, themselves: each frame over its widget's card (components/FileWidgets.tsx). */}
      <FileWidgets widgets={fileWidgets} paused={dragging || !!dragged} onState={onWidgetState} />
      {/* Only with no icon on the page, as aiellie.apps' Apps says it (apps/apps/src/apps.tsx .bare): how one gets
          here, what makes one, and the library, which has the dock's and what was taken off Home. It says an app file
          can be dropped here: the tips' Drop an app file points at it, so it is there for that tip too. */}
      {apps && !waiting && (onPage === 0 || tipShows === "drop") && (
        // Home with no apps: a line, "Drop an app file here", and Create and Library under it, in the middle of the
        // whole pane, over it, whatever the grid above takes. Only the row of buttons takes a press, so the ground
        // under the rest is still Home's (a drop, a right-click, the band).
        <div className="home-empty absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-muted-foreground text-ui leading-ui text-center pointer-events-none [animation:home-empty-in_400ms_cubic-bezier(0.215,0.61,0.355,1)_both] [&_p]:m-0 [&>div]:flex [&>div]:flex-wrap [&>div]:justify-center [&>div]:gap-2 [&>div]:pointer-events-auto motion-reduce:[animation:none]!">
          <p>Drop an app file here</p>
          <div>
            {/* As high as the kit's outline button (packages/ui/src/kit/kit.css .outline-btn). */}
            <Button outlined className={emptyButton} onClick={add.start}>
              Create
            </Button>
            {/* Every app of the person's, on Home or not: its page (pages/Library.tsx). */}
            <Button outlined className={emptyButton} onClick={() => navigate("/library")}>
              Library
            </Button>
          </div>
        </div>
      )}

      {marquee.rect && <div className="marquee fixed z-5 rounded-[6px] bg-[color-mix(in_srgb,var(--kit-blue)_12%,transparent)] [box-shadow:inset_0_0_0_1px_color-mix(in_srgb,var(--kit-blue)_55%,transparent)] pointer-events-none" style={marquee.rect} aria-hidden />}
      {/* Once the band or the drag lets go, so it isn't in their way: how many are picked, what is done with them, and
          what lets them go, as aiellie.apps' Apps has it (apps/apps/src/chosen.tsx): the Dock and Home in words, the
          rest as icons. */}
      {selected.length > 0 && !marquee.rect && !dragging && (
        <SelectBar ids={selected}>
          {/* In it: how many are picked, a hairline, and what is done with them: the Dock and Home in words, the rest
             as icons. */}
          <span className={selectCount} role="status">
            {selected.length} selected
          </span>
          <span className={selectLine} />
          {(pickedInDock || dockTakes) && (
            <button type="button" className={selectAct} aria-label={pickedInDock ? "Remove from Dock" : "Add to Dock"} onClick={() => dockIcons(selected, !pickedInDock)}>
              <Icon name="pin" />
              <span>{pickedInDock ? "Remove from Dock" : "Add to Dock"}</span>
            </button>
          )}
          <button type="button" className={selectAct} aria-label="Hide from Home" onClick={() => hideIcons(selected)}>
            <Icon name="view-off" />
            <span>Hide from Home</span>
          </button>
          <IconButton label="Open" tip="Open" icon="arrow-up-right-01" onClick={() => void openPicked(selected).catch(fail)} />
          {removable && <IconButton label="Remove" tip="Remove" icon="delete-02" className="danger" onClick={() => void removeIcons(selected).catch(fail)} />}
          <span className={selectLine} />
          {/* How Home shows its apps (the View menu, HeaderMenus.tsx): as icons or a list, their order and their size. */}
          <IconButton label={viewChanged ? "View: changed from how Home starts" : "View"} tip="View" icon="filter-horizontal" data-badge={viewChanged ? "on" : "off"} aria-haspopup="menu" aria-expanded={!!viewAt} onClick={(e) => setViewAt(viewAt ? null : e.currentTarget)} />
          <IconButton label="Deselect" tip="Deselect" icon="cancel-01" onClick={() => setPicked([])} />
        </SelectBar>
      )}
      {viewAt && viewAt.isConnected && <ViewMenu anchor={viewAt} align="start" onClose={() => setViewAt(null)} />}
      {/* A tour of how to get around, while Help's Tips are on (components/Help.tsx): a card a tip, beside what it is about. */}
      <Tips on={view.tips} onShows={setTipShows} />
      {/* The dock: at the bottom of the pane while Home scrolls behind it. */}
      <div className="dock-area sticky bottom-2 z-1 mt-auto pt-4 flex flex-col items-center gap-3 pointer-events-none max-desk:bottom-3 max-desk:pt-8">
        {/* Empty until the apps and the saved layout are read, so the dock never shows icons the person moved out. */}
        {/* Ask Alto, the dock's last icon: Alto's face, or the assistant's icon, which opens it (components/Sidebar.tsx). */}
        {/* Loading again (a pull), it is its skeleton, as the rest of Home is. */}
        {/* With nothing in it there is none, but while an icon is in hand: it can be dropped where the dock was. */}
        {(dockItems.length > 0 || dockEnd.length > 0 || dragging) && (
          <SkeletonReveal loading={reloading} skeleton={<AppGrid items={dockItems} end={dockEnd} className={dockGrid} skeleton />}>
            <AppGrid items={dockItems} end={dockEnd} className={dockGrid} label="Dock" drag={drag} listRef={drag.dock} />
          </SkeletonReveal>
        )}
      </div>

      {menu?.kind === "add" && (
        <Menu label="Add" x={menu.x} y={menu.y} onClose={closeMenu}>
          <MenuItem icon="add-01" onClick={add.create}>Create…</MenuItem>
          <MenuItem icon="git-branch" onClick={add.withAgents}>Build with agents</MenuItem>
          <MenuItem icon="file-01" onClick={add.fromFile}>App file…</MenuItem>
          <MenuItem icon="link-01" onClick={add.fromUrl}>Open by URL…</MenuItem>
          {/* What may be off Home: the store, always here, with the way back for its icon once that is removed; and Ask Alto while it is hidden. */}
          {(store || chatHidden) && <MenuSeparator />}
          {store && <MenuItem icon="store-01" onClick={() => navigate(STORE_PATH)}>{storePlace.name}</MenuItem>}
          {storeHidden && <MenuItem icon="home-01" onClick={() => setOff([STORE_ID], false)}>Show {storePlace.name} on Home</MenuItem>}
          {chatHidden && <MenuItem icon="message-01" onClick={() => setOff(["chat"], false)}>Show {ask}</MenuItem>}
          {/* Then what a click on the ground can't say: every app picked, or none, and how they are shown. */}
          <MenuSeparator />
          <MenuItem icon="cursor-02" disabled={!pickable.current.length} onClick={() => setPicked(pickable.current)}>Select all</MenuItem>
          {selected.length > 0 && <MenuItem icon="cancel-01" onClick={() => setPicked([])}>Deselect</MenuItem>}
          <MenuSeparator />
          <ViewRows />
        </Menu>
      )}
      {/* On one of several picked icons: what the bar beside them does, for them all. */}
      {menuKey && menuSeveral && (
        <Menu label={`${selected.length} selected`} x={menu!.x} y={menu!.y} onClose={closeMenu}>
          <MenuLabel>{selected.length} selected</MenuLabel>
          <MenuItem icon="arrow-up-right-01" onClick={() => void openPicked(selected).catch(fail)}>Open</MenuItem>
          {(pickedInDock || dockTakes) && (
            <MenuItem icon="pin" onClick={() => dockIcons(selected, !pickedInDock)}>{pickedInDock ? "Remove from Dock" : "Add to Dock"}</MenuItem>
          )}
          <MenuItem icon="view-off" onClick={() => hideIcons(selected)}>Hide from Home</MenuItem>
          <MenuItem icon="cancel-01" onClick={() => setPicked([])}>Deselect</MenuItem>
          {removable && (
            <>
              <MenuSeparator />
              <MenuItem icon="delete-02" danger onClick={() => void removeIcons(selected).catch(fail)}>Remove</MenuItem>
            </>
          )}
        </Menu>
      )}
      {/* On one icon, whatever it is: open it; where it stands (the dock, Home, among the picked); what an app can do
          besides (its info, a download, a fork); and last, apart, Remove. One that isn't here until its first open
          (one Home starts with, one of the store's in the dock) has the same: what takes the app itself adds it
          first (appHere). Ask Alto is only hidden. */}
      {menuKey && menuIcon && !menuSeveral && (
        <Menu label={menuIcon.name} x={menu!.x} y={menu!.y} onClose={closeMenu}>
          {/* A file or a folder on Home: how it shows among the icons, as a phone's home screen has a widget's sizes
              across its menu's top. The dock holds icons only. */}
          {menuPin && !menuInDock && (
            <>
              <MenuChoices
                label="Show as"
                value={menuPin.view ?? "icon"}
                options={[
                  { value: "icon", label: "Icon", icon: "grid-view" },
                  { value: "small", label: "Small widget", icon: "square" },
                  { value: "medium", label: "Medium widget", icon: "rectangular" },
                  { value: "large", label: "Large widget", icon: "layout-bottom" },
                ]}
                onChange={(view) => void setHomePinView(menuPin.key, view === "icon" ? undefined : view).catch(fail)}
              />
              <MenuSeparator />
            </>
          )}
          <MenuItem icon="arrow-up-right-01" onClick={menuIcon.open}>{menuPin?.kind === "folder" ? "Open in Browse" : "Open"}</MenuItem>
          {menuApp && <MenuItem icon="add-01" onClick={() => void makeNew(menuApp.id).catch(fail)}>New file</MenuItem>}
          {menuKey === "chat" && (
            <>
              <MenuSeparator />
              <MenuItem icon="view-off" onClick={hideChat}>Hide</MenuItem>
            </>
          )}
          {!DOCK_END.includes(menuKey) && (
            <>
              <MenuSeparator />
              {menuIsApp && <MenuItem icon="information-circle" onClick={() => void appHere(menuKey).then((a) => setSheet({ kind: "info", appId: a.id }), fail)}>App info</MenuItem>}
              {menuPlaced && menuDockRoom && (
                <MenuItem icon="pin" onClick={() => dockIcons([menuKey], !menuInDock)}>{menuInDock ? "Remove from Dock" : "Add to Dock"}</MenuItem>
              )}
              {/* One that isn't here keeps nothing: off Home it is removed, which is its Remove below. */}
              {!standsIn(menuKey) && !menuPin && (
                <MenuItem icon="view-off" onClick={() => hideIcons([menuKey])}>Hide from Home</MenuItem>
              )}
              {pickable.current.includes(menuKey) && (
                <MenuItem icon={selected.includes(menuKey) ? "cancel-01" : "cursor-02"} onClick={() => setPicked((was) => (was.includes(menuKey) ? was.filter((id) => id !== menuKey) : [...was, menuKey]))}>
                  {selected.includes(menuKey) ? "Deselect" : "Select"}
                </MenuItem>
              )}
              {menuIsApp && (
                <AppFileItems
                  app={menuApp}
                  onDownload={() => void appHere(menuKey).then((a) => downloadApp(a.id)).catch((e: Error) => setError({ title: `Could not save ${menuIcon.name}`, detail: e.message }))}
                  onFork={() => void appHere(menuKey).then((a) => add.fork(a)).catch(fail)}
                />
              )}
              {menuIsApp && menuApp && canPublish(menuApp) && (
                <MenuItem icon="globe-02" onClick={() => setSheet({ kind: "publish", app: menuApp })}>
                  Publish…
                </MenuItem>
              )}
              {/* A file or a folder keeps nothing here: off Home it is where it was, and Browse puts it back. */}
              {menuPin && (
                <>
                  <MenuSeparator />
                  <MenuItem icon="remove-circle" danger onClick={() => unpin(menuPin)}>
                    {menuPin.view ? "Remove widget" : "Remove from Home"}
                  </MenuItem>
                </>
              )}
              {/* Every app has it, whoever made it. The store isn't an app that is uninstalled: only its icon goes. */}
              {(menuApp || standsIn(menuKey)) && (
                <>
                  <MenuSeparator />
                  <MenuItem icon={menuKey === STORE_ID ? "remove-circle" : "delete-02"} danger onClick={() => void removeIcons([menuKey]).catch(fail)}>
                    {menuKey === STORE_ID ? "Remove from Home" : "Remove"}
                  </MenuItem>
                </>
              )}
            </>
          )}
        </Menu>
      )}
      {infoApp && (
        <LazyPart>
          <AppInfo
            app={infoApp}
            onClose={() => setSheet(null)}
            onOpen={() => {
              setSheet(null);
              void launch(infoApp.id);
            }}
            onFork={
              forkRefusal(infoApp)
                ? undefined
                : () => {
                    setSheet(null);
                    void add.fork(infoApp).catch(fail);
                  }
            }
            onPublish={canPublish(infoApp) ? () => setSheet({ kind: "publish", app: infoApp }) : undefined}
            files={{
              tree: infoFiles,
              onOpen: (f) => {
                setSheet(null);
                void openHomeFile(f).then(go, fail);
              },
              onNew: () => {
                setSheet(null);
                void makeNew(infoApp.id).catch(fail);
              },
            }}
          />
        </LazyPart>
      )}
      {sheet?.kind === "publish" && (
        <LazyPart>
          <PublishDialog key={sheet.app.id} app={sheet.app} onClose={() => setSheet((s) => (s === sheet ? null : s))} />
        </LazyPart>
      )}
      {sheet?.kind === "confirm" && (
        <ConfirmDialog
          // Each confirm is its own dialog: a closing one's late close event never closes the next.
          key={sheetKey(sheet)}
          title={sheet.title}
          text={sheet.text}
          action={sheet.action}
          onClose={() => {
            const mine = sheet;
            setSheet((s) => (s === mine ? null : s));
          }}
          // Up until it's done; a run that asks something next (Fork's files) has put its own sheet up by then.
          onConfirm={() => {
            const mine = sheet;
            const done = () => setSheet((s) => (s === mine ? null : s));
            return mine.run().then(done, (e: unknown) => {
              done();
              fail(e);
            });
          }}
        />
      )}
    </div>
  );
}
