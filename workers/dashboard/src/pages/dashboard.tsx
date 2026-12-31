import { watchListing } from "../files/listing/partial-results";
import { lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { shownExtension } from "alto-ui/file-kinds";
import { extOf, FileName } from "../components/file-name";
import { PageToast } from "../shell/panels/said";
import { LazyPart } from "../components/error-boundary";
import { useAddMenu } from "../apps/new-app";
import { Invited } from "../files/sharing/invited";
import { useNavigate, useSearchParams } from "react-router";
import {
  AppGrid,
  AppList,
  AppsSkeleton,
  ConfirmDialog,
  useLongPress,
  type AppsItem,
} from "../components/home-sheets";
import { openMore } from "../shell/panels/more";
import { AppFileItems } from "../components/app-file-items";
import { Menu, MenuChoices, MenuItem, MenuLabel, MenuSeparator } from "../components/menu";
import { FileWidgets, WIDGET_SIZES, type FileWidget, type WidgetState } from "../files/browser/file-widgets";
import { SkeletonReveal } from "../components/skeleton-reveal";
import { useHomeDrag } from "../shell/home/use-home-drag";
import { usePullToRefresh } from "../shell/home/use-pull-to-refresh";
import { SelectBar, selectAct, selectCount, selectLine } from "../shell/home/select-bar";
import { choosesAll, useMarquee } from "alto-ui/marquee";
import { Button, IconButton } from "../components/button";
import { Icon } from "../components/icon";
import { findOpen, openApp } from "../files/opening/open-app";
import { StorageBlocked } from "../platform/storage/db";
import { getTabInfo, openTab, relaunchTab, useTabInfoVersion, useTabs } from "../shell/tabs/tabs";
import { PIN, homeIcons, placed, renamed, type HomePin, type SavedHome } from "../shell/home/layout";
import { addHomePin, hideFromHome, removeFromHome, removeHomePins, setHomeLayout, setHomePinView, showOnHome, unwelcomeHome } from "../shell/home/actions";
import { getApp, onAppsChanged } from "../apps/records/store";
import type { AppSummary } from "../apps/records/model";
import { forkRefusal } from "../apps/fork/fork";
import { personHere, personStore } from "../account/person-here";
import { canPublish } from "../apps/catalog/publisher";
import { awayEntry, catalogEntry, loadCatalog, openStoreApp, storeApp, storeAsked, useStoreAccess, type CatalogApp } from "../apps/catalog/catalog";
import { BROWSE_ENTRY, CHAT_ENTRY, SLOTS, STARTERS, TUCKED, isExploreApp, isOurPlace, mayListFiles, slotOf, standInKeys } from "../apps/catalog/public-apps";
import { mine } from "../apps/records/brought";
import { earlierHome, homeHere, tellFull, toldEarlier } from "../shell/home/home-sync";
import { browseAt, openBrowse } from "../files/browser/open-browse";
import { pressedInAlto } from "../runtime/permissions/first-open";
import { alreadyOffered } from "../apps/install/offered";
import { useFiles } from "../files/listing/use-files";
import { useOpenApp } from "../files/opening/use-open-app";
import { copiesOf, firstPartyDids } from "../../app-moves";
import { CloudError } from "../platform/cloud/request";
import { accountNow, isUnread, personNow, useAccount } from "../account/session";
import { signIn, signingIn } from "../account/sign-in/sign-in";
import type { Toast } from "alto-ui/kit/toasts";
import { onHostsChanged } from "../runtime/live-workers/saved-hosts";
import { cloudSignIn, cloudWord, type HostFile, type LiveWorkerEntry } from "../runtime/live-workers/hosts";
import { CLOUD } from "../../../../packages/protocol/src/live-workers";
import type { TrashEntry } from "../runtime/live-workers/listing";
import type { LiveFile } from "../files/livefile/records";
import { removeAppsConfirm } from "../files/livefile/remove";
import { removeApps, takeRemoveFailure, useRemovals } from "../apps/records/remove-app";
import { showHome } from "../shell/home/first-picture";
import { homeNow, readHome, watchHome } from "../shell/home/home-here";
import { filesNow } from "../files/listing/kept-files";
import { useHomeView } from "../shell/home/home-view";
import { useStorePlace } from "../apps/catalog/store-role";
import { STORE_ID, STORE_PATH } from "../shell/tabs/tab-ids";
import { hover, press, unhover, unpress, type OpenAt } from "../shell/tabs/opening";
import { fileShellTiming } from "../platform/telemetry/error-filing";
import { releaseLabel } from "../../../../packages/app-bundle/src/swbn/release";
import { Tips, type TipShows } from "../shell/home/tips";
import { fileName } from "../../../../packages/protocol/src/shown-name";
import { homeGrid, homeLook, marqueeBand, pageGrows } from "../components/looks";
import { downloadApp } from "../apps/install/bundle-file";
import { fileLocation, hostLabel } from "../files/location";
import { homeFiles, keepingNames, type HomeFile, type HostFolder, type HostName } from "../files/listing/entries";
import { fileShown, openHomeFile } from "../files/opening/open-file";
import { newFile } from "../files/create";
import { trashFiles } from "../files/trash/entries";
import { keepingFiles, listedSoFar, findFile, type ListingState } from "../files/listing/tree";
import type { CloudTrashed } from "../files/listing/cloud-tree";
import type { Invite } from "../files/sharing/invitations";

const emptyButton = "min-h-9 text-inherit!";

const homeSwap = "home-swap [animation:home-swap_250ms_cubic-bezier(0.4,0,0.2,1)] motion-reduce:[animation:none]!";

/** The menu a right-click or a long press opens: Add's on the ground, or an icon's, by its key. */
type HomeMenu = { kind: "add"; x: number; y: number } | { kind: "icon"; key: string; x: number; y: number };

type Sheet =
  | { kind: "info"; appId: string }
  | { kind: "publish"; app: AppSummary }
  | { kind: "key"; app: AppSummary }
  | { kind: "confirm"; title: string; text: string; action: string; run: () => Promise<void> };

const sheetKeys = new WeakMap<object, number>();
let sheetCount = 0;
const sheetKey = (s: object) => sheetKeys.get(s) ?? (sheetKeys.set(s, ++sheetCount), sheetCount);

const PublishDialog = lazy(() => import("../developer/publish-dialog"));
const ReleaseKeyDialog = lazy(() => import("../developer/release-key-dialog"));
const AppInfo = lazy(() => import("../apps/info/app-info").then((m) => ({ default: m.AppInfo })));

/**
 * Every icon Home adds by itself, by its key: the store's own, and the store's apps with one before they are here
 * (SLOTS). Each keeps its saved place while it isn't shown for now (while the catalog loads,
 * offline), so a drag meanwhile doesn't drop it (saveLayout). The layout's LAST only says where some of them start. It is no
 * list of what can be removed: every app can (removeIcons).
 */
const SHELL_KEYS = new Set([STORE_ID, ...Object.keys(SLOTS)]);
/** How long Home waits, the first time in a browser, to know whose it is, and for someone who signs in, what they have on it. Its icons show then all the same. */
const [WHOSE_MS, THEIRS_MS] = [1_500, 3_000];
/** The build draws Home into the page for a first visit, as it is while nobody knows yet whose it is. */
const FIRST_PICTURE = !!import.meta.env.ALTO_FIRST_HOME;
/** Whose Home was known whole in this page: it is there at once when it opens again. */
let settledFor: string | null | undefined;
/** The store's entries for SLOTS, as last read, so that their icons are among the first too. */
const slotEntries = personStore<CatalogApp[]>("alto:home-slots", (was) => (Array.isArray(was) ? (was as CatalogApp[]) : undefined));

/** Whether the person is on touch now: which gesture a toast names. */
const touched = () => document.documentElement.dataset.input === "touch";

/**
 * The layout a drag saves: `next`, the icons on screen, with each saved one not on screen now (hidden for now) back
 * after the saved icon before it, so only the dragged icon moves; one hidden that a saved layout has in the dock stays
 * there. One `keep` says is gone isn't kept.
 */
function withHidden(next: string[], saved: SavedHome, keep: (key: string) => boolean): { order: string[]; dock: string[] } {
  const order = [...next];
  saved.order.forEach((k, i) => {
    if (order.includes(k) || !keep(k)) return;
    const prev = saved.order.slice(0, i).reverse().find((p) => order.includes(p));
    order.splice(prev === undefined ? 0 : order.indexOf(prev) + 1, 0, k);
  });
  return { order, dock: (saved.dock ?? []).filter((k) => !order.includes(k) && keep(k)) };
}

/**
 * Home: the person's apps, an icon and a name each. On a desktop the icons are a grid in rows from the top left; on a
 * phone it is a phone's home screen: the icons four to a row. Trash is Browse's.
 * The Files app (TUCKED), Agents, Developer and Settings have no icon here. Every app can be removed,
 * for good. A drag moves any icon among the others, and the layout is kept (setHomeLayout). A right-click or
 * a long press on the ground opens
 * Add's menu; on an icon, the icon's, or with several picked and it one of them, theirs.
 */
export function Dashboard() {
  /** Home as this device had it when it opened: it shows as it was, with nothing coming in. */
  const [here] = useState(homeNow);
  const [apps, setApps] = useState<Map<string, AppSummary> | null>(() => (FIRST_PICTURE ? new Map() : here ? new Map(here.apps.map((a) => [a.id, a])) : null));
  /** Home's layout as last saved (`saved`, below, names its icons as they are now), and, while an icon is dragged, as the drag has it. */
  const [kept, setSaved] = useState<SavedHome>(here?.layout ?? { order: [] });
  const view = useHomeView();
  const [dragged, setDragged] = useState<string[] | null>(null);
  /** The store's catalog, for the icons of its apps that aren't here (SLOTS). */
  const [catalog, setCatalog] = useState<CatalogApp[] | undefined>(slotEntries.read);
  const [liveFiles, setLiveFiles] = useState<LiveFile[]>(here?.liveFiles ?? []);
  const [liveWorkers, setLiveWorkers] = useState<Map<string, LiveWorkerEntry[]>>(new Map());
  const [trash, setTrash] = useState<Map<string, TrashEntry[]>>(new Map());
  const [trashElsewhere, setTrashElsewhere] = useState<CloudTrashed[]>([]);
  const [others, setOthers] = useState<HostFile[]>([]);
  const [{ named, filesFor }, setNamed] = useState<{ named: Map<string, HostName>; filesFor?: string }>({ named: new Map() });
  /** The files and folders on Home (HomePin), and the hosts' folders, for a folder's name and what it holds. */
  const [pins, setPins] = useState<HomePin[]>(here?.pins ?? []);
  const [before] = useState(filesNow);
  const [folders, setFolders] = useState<HostFolder[]>(before?.folders ?? []);
  /** What each file shown as a widget has to say under its frame: shown, or can't be. */
  const [widgetStates, setWidgetStates] = useState<Record<string, WidgetState | undefined>>({});
  const onWidgetState = useCallback((key: string, state: WidgetState | undefined) => setWidgetStates((was) => (was[key] === state ? was : { ...was, [key]: state })), []);
  const [hidden, setHidden] = useState<Set<string>>(here?.hidden ?? new Set());
  /** Apps being removed: gone from Home at the tap, back with the error if their removal fails. */
  const { removing, failure: removeFailure } = useRemovals();
  const [relist, setRelist] = useState(0);
  /** A pull down from the top, on a phone, is loading Home again: its skeleton stands for it meanwhile. */
  const [reloading, setReloading] = useState(false);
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
  // Who has the store's icon here: whoever the catalog loads for.
  const store = useStoreAccess();
  const storePlace = useStorePlace();
  // The store was Home's Store tab (/?tab=store) from Dec 14 to Dec 16, 2026: a link to it opens the store. This can go Jan 16, 2027.
  const [params] = useSearchParams();
  const wantsStore = store && params.get("tab") === "store";
  useEffect(() => {
    if (wantsStore) navigate(STORE_PATH, { replace: true });
  }, [wantsStore]);
  const read = useAccount();
  const account = read.status;
  const user = read.status === "signed-in" ? read.user.id : undefined;
  // Whose Home it is, known before the sign-in is read where this browser knew it last.
  const person = account === "signed-in" ? undefined : personHere();
  /** Back from a sign-in, and not read yet whose. */
  const signing = !person && (account === "loading" || isUnread(read)) && signingIn();
  const unknown = signing || (account === "loading" && person === undefined);
  const guest = account !== "signed-in" && !unknown && !person;
  /** What Home starts with is there: no icon shows before, so that none moves when it comes. */
  const [settled, setSettled] = useState(() => !!here && !unknown && (account === "loading" || settledFor === personHere()));
  const [waited, setWaited] = useState(FIRST_PICTURE ? WHOSE_MS : 0);
  useEffect(() => {
    const timers = [WHOSE_MS, THEIRS_MS].map((ms) => setTimeout(() => setWaited(ms), ms));
    return () => timers.forEach(clearTimeout);
  }, []);
  const late = waited >= (signing || account === "signed-in" ? THEIRS_MS : WHOSE_MS);
  const begun = settled || late;
  // Still not known whose: it looks as a guest's will, so nothing moves for one. Nothing on it can be moved or taken off until it is.
  const asGuest = late && !settled && !signing && account !== "signed-in" && !kept.order.length && !pins.length;
  useEffect(() => {
    if (unknown) return;
    void (async () => {
      const now = accountNow();
      if (guest) {
        if (await unwelcomeHome()) await readHome();
      } else if (now.status === "signed-in") {
        // Their first time in this browser: their Home and the store come from the account.
        if (!(await homeHere(now.user.id))) {
          await storeAsked();
          await readHome();
        }
      }
    })()
      .catch(() => {})
      .then(() => ((settledFor = personHere()), setSettled(true)));
  }, [unknown, guest]);
  const homeRef = useRef<HTMLDivElement>(null);
  // The apps with a tab open, by their keys: a screen reader hears that they are open.
  const tabs = useTabs();
  useTabInfoVersion();
  const running = new Set(tabs.map((id) => getTabInfo(id)?.appKey));

  // This device's apps and files.
  useEffect(() => {
    const off = watchHome({
      got: ({ apps, liveFiles, hidden, layout, pins }) => {
        setSaved(layout);
        setPins(pins);
        setApps(new Map(apps.map((a) => [a.id, a])));
        setLiveFiles(liveFiles);
        setHidden(hidden);
      },
      failed: (e) => {
        if (!(e instanceof StorageBlocked)) return setError({ title: e.message });
        // Nothing is kept here (the page says so as it starts): Home as it is with nothing on it yet.
        setApps((had) => had ?? new Map());
      },
    });
    void readHome();
    return off;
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
    const { refresh, stop } = watchListing(listedSoFar, ({ listed: m, states }) => {
      const whole = ![...states.values()].includes("loading");
      // What is known at first, as it comes; after that a list replaces another once it is whole, so nothing goes and comes back.
      if (!whole && listedFor.current === account) return;
      if (whole) listedFor.current = account;
      setLiveWorkers(m.actors);
      setTrash(m.trash);
      setTrashElsewhere(m.trashElsewhere);
      setOthers(m.others);
      setNamed({ named: m.named, filesFor: user });
      // None yet, while the cloud is still asked: those from before stay.
      setFolders((had) => (states.get(CLOUD) === "loading" && !m.folders.length ? had : m.folders));
      setUnlistedHosts(states);
    });
    const offApps = onAppsChanged(refresh);
    const offHosts = onHostsChanged(refresh);
    return () => {
      stop();
      offApps();
      offHosts();
    };
  }, [account, user, relist, idleReady]);

  const trashed = useMemo(() => trashFiles([...(apps?.values() ?? [])], trash, trashElsewhere), [apps, trash, trashElsewhere]);
  const previous = useRef<{ user: string; files: HomeFile[] }>(undefined);
  const files = useMemo(() => {
    const next = homeFiles([...(apps?.values() ?? [])], liveFiles, liveWorkers, { hidden, trashed: new Set(trashed.map((t) => t.key)), unread: unlistedHosts }, others, named);
    const files = keepingNames(next, filesFor === user && previous.current?.user === user ? previous.current?.files : undefined);
    // Until a host has said, its files are as they were here last: a folder's widget has its rows, and an icon its file's name.
    return before && !guest ? keepingFiles({ files, folders: [], trash: [], states: unlistedHosts ?? before.states }, before).files : files;
  }, [apps, liveFiles, liveWorkers, hidden, trashed, others, named, filesFor, user, before, guest, unlistedHosts]);
  useEffect(() => {
    previous.current = user && user === filesFor ? { user, files } : undefined;
  }, [user, filesFor, files]);

  // What needs the person's account says so, with the way to it; anything else says what happened.
  const fail = (e: unknown) =>
    setError(
      e instanceof CloudError && e.code === "signed-out"
        ? { title: `${cloudSignIn()} to use this`, detail: `It needs your ${cloudWord()} account`, action: { label: cloudSignIn(), run: () => void signIn() } }
        : { title: e instanceof Error ? e.message : String(e) },
    );
  // A removal that failed, here or while Home was away: its app is back, and this says why.
  useEffect(() => {
    if (removeFailure === undefined) return;
    fail(removeFailure);
    takeRemoveFailure();
  }, [removeFailure]);
  const { go, goFromHere, launch, openFromStore } = useOpenApp(fail);
  // Home became the person's from their other devices: said once, with the way to the earlier one, in Customize.
  useEffect(() => {
    void earlierHome().then((e) => {
      if (!e?.untold) return;
      void toldEarlier();
      setAlert({ id: Date.now(), text: "Home is now the same on all your devices", detail: "This device's earlier Home is in Customize for 30 days", action: { label: "Customize", run: () => openMore("customize", true) } });
    }, () => {});
    void tellFull().then((full) => full && setAlert({ id: Date.now(), text: "Home is full", detail: "What you added last is on this device alone. Take something off Home to make room" }), () => {});
  }, [kept]);

  /** Taken at the press of an invite's Accept, what opens its file once it is accepted: as a joined one is, its app got first where it isn't here. Only while the person is still on Home, and it is the `last` they accepted. */
  const openerOfAccepted = () => {
    const open = goFromHere();
    return async (i: Invite, last: () => boolean) => {
      setRelist((n) => n + 1);
      const { appForLink, fileForLink } = await import("./share-open");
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
  /** Takes icons off Home, by their keys: hidden, or removed (Home's layout says what each is). */
  function takeOff(ids: string[], off: typeof hideFromHome | typeof removeFromHome) {
    setSaved((was) => ({ ...was, hidden: [...(was.hidden ?? []).filter((k) => !ids.includes(k)), ...ids] }));
    void off(ids).catch(fail);
  }
  /** Puts them back, under every name each was saved by. */
  function putBack(ids: string[]) {
    ids = [...ids, ...[...names].flatMap(([was, now]) => (ids.includes(now) ? was : []))];
    setSaved((was) => ({ ...was, hidden: (was.hidden ?? []).filter((k) => !ids.includes(k)) }));
    void showOnHome(ids).catch(fail);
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
      takeOff(others, removeFromHome);
      setPicked((was) => was.filter((id) => !others.includes(id)));
    };
    if (list.length) return confirmRemoveApps(list, others.length ? drop : undefined);
    await drop();
    const one = others.length === 1 ? icons.get(others[0]!) : undefined;
    const detail = others.includes(STORE_ID)
      ? `${touched() ? "Touch and hold" : "Right-click"} Home to show it again`
      : `${others.some((id) => mayListFiles(notHere.get(id)?.id)) ? "Your files stay where they are. " : ""}${account === "signed-in" ? "Gone on all your devices. " : ""}${notHere.get(one?.key ?? "")?.away ? "A device that has it keeps it" : `${storePlace.name} has it`}`;
    setAlert({ id: Date.now(), text: `${one?.name ?? `${others.length} apps`} removed`, detail: one || others.includes(STORE_ID) ? detail : "", action: { label: "Undo", run: () => putBack(others) } });
  }
  const appItem = (a: AppSummary): AppsItem => ({
    key: a.id,
    appId: a.id,
    name: a.name,
    ours: isOurPlace(a.bundleId),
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

  // The apps Home shows: every one the person has here (not one only opened) but those being removed (useRemovals), which go at once. Every icon built from
  // the apps starts from these.
  // Chat is Alto's own, in the corner and the top bar, whether it is here yet or not; the app that is the store has the store's icon.
  const homeApps = mine([...(apps?.values() ?? [])]).filter((a) => !removing.has(a.id) && a.bundleId !== CHAT_ENTRY.id && !isExploreApp(a.bundleId) && !(store && a.bundleId === storePlace.did));
  // The app here each of SLOTS is, by its id: its icon keeps the slot's key, whatever a saved layout calls it.
  const { copy: homeCopy, slots: inSlot, names } = homeIcons(homeApps);
  const saved = renamed(kept, names);
  /** Whether an app with this DID is being removed: nothing stands in for it meanwhile, and it is off Home once it is gone (removeApp). */
  const leaving = copiesOf([...(apps?.values() ?? [])].filter((a) => removing.has(a.id)));
  // The store's catalog, for the icons of its apps that aren't here (SLOTS).
  useEffect(() => {
    if (!store) return;
    let stale = false;
    void loadCatalog().then((list) => {
      if (stale) return;
      setCatalog(list);
      const who = personNow();
      if (who) slotEntries.keep(who, list.filter((c) => slotOf(c.id)));
    }, () => {});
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
  // Files and folders on Home (Browse's Add to Home; HomePin), each an icon as an app's: a file's is that
  // of its kind, a folder's is a folder. Shown as a widget (its menu's View as), one says more: where a
  // file is and when it was opened, or what a folder holds (AppGrid).
  const pinOf = (key: string) => (key.startsWith(PIN) ? pins.find((p) => p.key === key) : undefined);
  /** A pin's name as it shows: a file's may be someone else's words. */
  const pinName = (pin: Pick<HomePin, "name">) => fileName(pin.name) ?? "File";
  const isPinned = (pin: HomePin) => (f: HomeFile) => f.key === pin.id || f.liveFile?.id === pin.id;
  /**
   * What a file or a folder on Home opens: a file's tab, or for a folder Browse at a path (openBrowse). A file's is its own, in its app; a
   * folder's is Browse's, in the folder its address names (Browse's placeAt).
   */
  async function pinTab(pin: HomePin): Promise<OpenAt | undefined> {
    if (pin.kind === "folder") return openBrowse(browseAt(pin.host ?? "", pin.id));
    return { id: await openHomeFile(await pinnedFile(pin)) };
  }
  /** The file a pin stands for, among the person's files as Home has them, or as its host lists it now (findFile: it throws while that host doesn't answer). One that is gone says so. */
  async function pinnedFile(pin: HomePin): Promise<HomeFile> {
    const f = files.find(isPinned(pin)) ?? (await findFile(pin.id));
    if (!f) throw new Error(`${pinName(pin)} is gone. Its menu takes it off Home.`);
    return f;
  }
  /** What a file runs as when Home shows it itself, as a widget (fileShown). */
  async function pinShown(pin: HomePin): Promise<{ appId: string; liveFile: LiveFile }> {
    const f = await pinnedFile(pin);
    if (f.install) throw new Error(`${pinName(pin)}'s app isn't here.`);
    return fileShown(f);
  }
  const openPin = (pin: HomePin) => void pinTab(pin).then(goFromHere(), fail);
  for (const pin of pins) {
    if (pin.kind === "folder") {
      const inside = [
        ...folders.filter((d) => d.host === pin.host && d.parent === pin.id).map((d) => ({ key: d.id, name: d.name, appKey: d.id, folder: { color: d.color } })),
        ...files.filter((f) => f.host === pin.host && f.folder === pin.id).map((f) => ({ key: f.key, name: f.title, ext: extOf(f), icon: f.app.icon, appKey: f.app.key })),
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
    // Someone else's that the person can't open now: its place is kept until they can.
    if (!f && liveFiles.some((g) => g.unlisted && (g.actor === pin.id || g.id === pin.id))) continue;
    // Its app: the file's, or until its host lists it the one here or the store's entry, for its name and icon.
    const app = f?.app ?? (pin.app ? (homeCopy(pin.app) ?? STARTERS.flatMap((raw) => catalogEntry(raw) ?? []).find((e) => firstPartyDids(e.id).includes(pin.app!))) : undefined);
    const what = app ? `${app.name} file` : "File";
    icons.set(pin.key, {
      key: pin.key,
      name: f?.title ?? pinName(pin),
      ext: f ? extOf(f) : app && "extension" in app ? shownExtension({ ext: app.extension }, pinName(pin)) : undefined,
      icon: app?.icon,
      appKey: pin.app ?? pin.key,
      running: !!f?.liveFile && tabs.includes(f.liveFile.id),
      description: f ? `${what} · ${fileLocation(f)}` : what,
      open: () => openPin(pin),
      ...(pin.view && { widget: { size: pin.view, state: widgetStates[pin.key] } }),
    });
  }
  // One of SLOTS that isn't here is the store's, for its members, until the first click adds it. Browse's entry is
  // for everyone signed in: signed out, Home starts with nothing on it.
  for (const [key, did] of apps ? Object.entries(SLOTS) : []) {
    if (icons.has(key) || leaving(did)) continue;
    const entry = (store ? catalog?.find((c) => standInKeys(c.id).includes(key)) : undefined) ?? (key === "browse" && !guest && !asGuest ? catalogEntry(BROWSE_ENTRY) : undefined);
    if (!entry) continue;
    notHere.set(key, entry);
    icons.set(key, { key, name: entry.name, ours: isOurPlace(entry.id), icon: entry.icon, appKey: entry.id, description: entry.description, open: () => openFromStore(entry) });
  }
  // The apps on the person's Home that only their other devices have: each is added by its first open.
  const away = new Map((saved.away ?? []).filter(({ app }) => !homeCopy(app.did) && !leaving(app.did)).map((a) => [a.key, a]));
  for (const [key, { app }] of away) {
    // One of SLOTS has its icon already, once the store's list is in.
    if (key in SLOTS && icons.has(key)) continue;
    const entry = awayEntry(app, catalog);
    notHere.set(key, entry);
    icons.set(key, { key, name: app.name, ours: isOurPlace(app.did), icon: entry.icon, appKey: app.did, description: app.description, open: () => openFromStore(entry) });
  }
  if (store) icons.set(STORE_ID, { key: STORE_ID, name: storePlace.name, ours: storePlace.ours, icon: storePlace.icon, appKey: storePlace.appKey, open: () => navigate(STORE_PATH) });
  const storeHidden = store && !!saved.hidden?.includes(STORE_ID);
  // Removed, and in the store to add again: in no view here.
  if (store) for (const key of [...icons.keys()]) if (standsIn(key) && saved.hidden?.includes(key)) icons.delete(key);
  // In the person's own order, or by name (Customize): then one that a drag moved goes back to where its name puts
  // it, their own order kept.
  // Not on Home: the icons it leaves to Browse, and the ones the person took off it (the bar's Hide from Home),
  // which Browse's Add to Home puts back.
  const off = [...icons.keys()].filter((k) => saved.hidden?.includes(k) && !TUCKED.has(k));
  const tucked = [...[...icons.keys()].filter((k) => TUCKED.has(k)), ...off];
  const own = placed([...icons.keys()].filter((k) => !tucked.includes(k)), saved);
  const byName = (keys: string[]) => [...keys].sort((a, b) => icons.get(a)!.name.localeCompare(icons.get(b)!.name));
  const layout = dragged ?? (view.sort === "name" ? byName(own) : own);
  // The icons that are picked (useMarquee), in the order they stand in, which the bar beside them acts on (SelectBar)
  // and a drag on one of them moves. Every icon Home shows can be, as aiellie.apps' Apps has it:
  // an app, one that isn't here until its first open, one of the shell's own. None
  // can before it is known whose Home it is (asGuest).
  pickable.current = asGuest ? [] : layout.filter((id) => icons.has(id));
  // By their keys now: an app that finished installing has its own.
  const pickedNow = picked.map((id) => names.get(id) ?? id);
  const togglePick = (key: string) => setPicked(pickedNow.includes(key) ? pickedNow.filter((id) => id !== key) : [...pickedNow, key]);
  const selected = pickable.current.filter((id) => pickedNow.includes(id));
  /** Whether Remove is for all the picked ones: any app, here or not. A file or a folder (HomePin) has its own. */
  const removable = selected.every((id) => appOf(id) || standsIn(id));

  /** Keeps a layout: the shell's own icons, and apps still here, keep their places while hidden. */
  const saveLayout = (next: string[]) => {
    if (view.sort === "name") next = [...own.filter((k) => next.includes(k)), ...next.filter((k) => !own.includes(k))];
    const home = withHidden(next, saved, (k) => SHELL_KEYS.has(k) || away.has(k) || !apps || apps.has(k) || !!pinOf(k));
    setSaved((was) => ({ ...was, ...home }));
    void setHomeLayout(home).catch(fail);
  };
  // A file or a folder put on a guest's Home has its place from when it shows: an app that comes later goes after it.
  // Signed in, Home's sync gives it one.
  const unplaced = guest && begun && !dragged ? own.find((k) => pinOf(k) && !saved.order.includes(k)) : undefined;
  useEffect(() => {
    if (unplaced) saveLayout(own.filter((k) => !SHELL_KEYS.has(k) || saved.order.includes(k)));
  }, [unplaced]);
  /**
   * Takes icons (the picked ones, or one's menu's) off Home, as aiellie.apps' Apps does:
   * Browse has them and puts them back, and so does the toast.
   */
  const hideIcons = (ids: string[]) => {
    const what = ids.some((id) => pinOf(id)) ? "item" : "app";
    const count = ids.length === 1 ? `1 ${what}` : `${ids.length} ${what}s`;
    takeOff(ids, hideFromHome);
    setPicked([]);
    setAlert({ id: Date.now(), text: `${count} hidden from Home`, action: { label: "Undo", run: () => putBack(ids) } });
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
      const choose = pickable.current.includes(k) ? () => togglePick(k) : undefined;
      return [{ ...icons.get(k)!, selected: selected.includes(k), running: icons.get(k)!.running ?? running.has(icons.get(k)!.appKey), choose, menu: (x: number, y: number) => setMenu({ kind: "icon", key: k, x, y }) }];
    });
  /** What the tips' top tip has Home put up (a tip's `shows`): its drop prompt, for Drop an app file. */
  const [tipShows, setTipShows] = useState<TipShows>();
  /** Whether what Home shows comes in with a motion: on a first visit, and once the person has it shown another way, never as it was already. */
  const comesIn = useRef({ show: view.show, on: !here });
  if (comesIn.current.show !== view.show) comesIn.current = { show: view.show, on: true };
  /** The apps here are still being read. The page's skeleton stands for it (SkeletonReveal), and nothing says the page is empty meanwhile. */
  const waiting = (!apps || !begun || reloading) && !error;
  useEffect(() => {
    if (!waiting) showHome();
  }, [waiting]);
  // A pull from Home's top loads it again in place, the whole of it: its apps and files, every host's, and with them
  // its widgets, which go while it waits. The skeleton stays long enough to be seen (SkeletonReveal shows it after
  // 300 ms), so the pull always says it did something.
  usePullToRefresh(homeRef, () => {
    if (reloading) return;
    setReloading(true);
    setRelist((n) => n + 1);
    void Promise.all([readHome(), new Promise((r) => setTimeout(r, 700))]).finally(() => setReloading(false));
  });
  /** How many icons the page shows: with none, it says how apps get here (.home-empty). */
  const onPage = layout.length;

  // The files shown as widgets where Home's grid has them now: not in the list, which shows icons.
  const fileWidgets: FileWidget[] =
    apps && !waiting && !asGuest && view.show === "grid"
      ? pins.flatMap((pin) => (pin.kind === "file" && pin.view && layout.includes(pin.key) ? [{ key: pin.key, size: pin.view, show: () => pinShown(pin) }] : []))
      : [];
  // A drag moves an icon, or all the picked ones when it is one of them; a touch held still on an app opens its menu.
  const drag = useHomeDrag({
    layout,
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
  // (it is one of several), as aiellie.apps' Apps has it.
  const menuKey = menu?.kind === "icon" ? (names.get(menu.key) ?? menu.key) : undefined;
  const menuIcon = menuKey ? icons.get(menuKey) : undefined;
  const menuApp = menuKey ? appOf(menuKey) : undefined;
  /** Whether the icon is an app at all: one here, or one that isn't until its first open. The shell's own (the store) is not. */
  const menuIsApp = !!menuApp || (!!menuKey && notHere.has(menuKey));
  /** The file or folder it is, when it is one put on Home (HomePin). */
  const menuPin = menuKey ? pinOf(menuKey) : undefined;
  const menuSeveral = !!menuKey && selected.length > 1 && selected.includes(menuKey);
  // The ground: Home but for what is on it. A right-click there, or a long press, opens Add's menu.
  const ground = useLongPress();
  const onGround = (e: { target: EventTarget }) => !(e.target as Element).closest("button, a, .goo, .home-invited, .select-bar");
  const held = ground.handlers((x, y) => setMenu({ kind: "add", x, y }));
  // From the keyboard, the menu key or Shift+F10 opens Add's menu too, wherever focus is on Home but on an icon with a
  // menu of its own (an app's, which takes the key's contextmenu first): under the focused element, or at Home's top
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
      const r = (at === document.body ? homeRef.current! : at).getBoundingClientRect();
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
  return (
    <div
      ref={homeRef}
      // home-dashboard: Home itself, which pulls down to load again; Agents' pages are a .home too.
      // An icon's cell has 12px of the corner room under its name, so Home scrolls only once a row is as low as the corner buttons.
      className={`${homeLook} ${pageGrows} home-dashboard min-w-0 [&.home]:pt-14 [&.home]:pb-[calc(var(--corner-room)_-_12px)]`}
      data-size={view.size}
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
      <PageToast toast={error} onClose={() => setError(null)} />
      <Invited account={account} onAccept={openerOfAccepted} />
      {/* The icons and the frames over them, in one box: what comes, goes or grows above it, as Invited does by itself, moves a widget's card and its frame together. */}
      <div className="relative">
        {/* Home's own shape once it is known, loading again (a pull): its icons and widgets where they are; until then, any. */}
        <SkeletonReveal
          loading={waiting}
          skeleton={apps && begun && view.show === "grid" ? <AppGrid items={iconsAt(layout)} className={homeGrid} skeleton /> : <AppsSkeleton view={view.show} />}
        >
          {!apps || waiting ? null : view.show === "list" ? (
            // The same apps as rows in a card, each with what it does.
            // Home's apps as a list (Customize), as aiellie.apps' Apps has it:
            // in a column down the middle, as rows in one card. A row is the app's icon, its name
            // over what it is in one muted line, and at its end the button that opens its menu (AppList),
            // there under the pointer or the keyboard, and always where there is no pointer to hover with.
            <div className="home-column [--row:36px] w-full max-w-160 my-0 mx-auto">
              <AppList items={iconsAt(layout)} />
            </div>
          ) : (
            // Home's icons, which come up into place as the list gives way to them.
            <AppGrid items={iconsAt(layout)} className={comesIn.current.on ? `${homeGrid} ${homeSwap}` : homeGrid} drag={asGuest ? undefined : drag} listRef={drag.grid} />
          )}
        </SkeletonReveal>
        {/* The files shown as widgets, themselves: each frame over its widget's card. */}
        <FileWidgets widgets={fileWidgets} paused={dragging || !!dragged} onState={onWidgetState} />
      </div>
      {/* Only with no icon on the page, as aiellie.apps' Apps says it: how one gets
          here, the store, what makes one, and Browse, which has what was taken off Home. It says an app file
          can be dropped here: the tips' Drop an app file points at it, so it is there for that tip too. */}
      {apps && !waiting && (onPage === 0 || tipShows === "drop") && (
        // Home with no apps: a line, and the store, Create and Browse under it, in the middle of the
        // whole pane, over it, whatever the grid above takes. Only the row of buttons takes a press, so the ground
        // under the rest is still Home's (a drop, a right-click, the band).
        <div className={`home-empty absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-muted-foreground text-ui leading-ui text-center pointer-events-none [&_p]:m-0 [&>div]:flex [&>div]:flex-wrap [&>div]:justify-center [&>div]:gap-2 [&>div]:pointer-events-auto ${comesIn.current.on || tipShows === "drop" ? "[animation:home-empty-in_400ms_cubic-bezier(0.215,0.61,0.355,1)_both] motion-reduce:[animation:none]!" : ""}`}>
          <p>
            Add an app<span className="pointer-coarse:hidden">, or drop an app file here</span>
          </p>
          <div>
            {/* Where a guest, whose Home starts empty, finds the first one. */}
            <Button className="min-h-9" onClick={() => navigate(STORE_PATH)}>
              <FileName name={storePlace.name} ours={storePlace.ours} />
            </Button>
            {/* As high as the kit's outline button (.outline-btn). */}
            <Button outlined className={emptyButton} onClick={add.start}>
              Create
            </Button>
            {/* Every app of the person's, on Home or not. */}
            <Button outlined className={emptyButton} onClick={() => void openBrowse("/").then(goFromHere(), fail)}>
              Library
            </Button>
          </div>
        </div>
      )}

      {marquee.rect && <div className={marqueeBand} style={marquee.rect} aria-hidden />}
      {/* Once the band or the drag lets go, so it isn't in their way: how many are picked, what is done with them, and
          what lets them go, as aiellie.apps' Apps has it: Home in words, the
          rest as icons. */}
      {selected.length > 0 && !marquee.rect && !dragging && (
        <SelectBar ids={selected}>
          {/* In it: how many are picked, a hairline, and what is done with them: Home in words, the rest
             as icons. */}
          <span className={selectCount} role="status">
            {selected.length} selected
          </span>
          <span className={selectLine} />
          <button type="button" className={selectAct} aria-label="Hide from Home" onClick={() => hideIcons(selected)}>
            <Icon name="view-off" />
            <span>Hide from Home</span>
          </button>
          <IconButton label="Open" tip="Open" icon="arrow-up-right-01" onClick={() => void openPicked(selected).catch(fail)} />
          {removable && <IconButton label="Remove" tip="Remove" icon="delete-02" className="danger" onClick={() => void removeIcons(selected).catch(fail)} />}
          <span className={selectLine} />
          <IconButton label="Deselect" tip="Deselect" icon="cancel-01" onClick={() => setPicked([])} />
        </SelectBar>
      )}
      {/* A tour of how to get around, while Help's Tips are on (useHelp): a card a tip, beside what it is about. */}
      <Tips on={view.tips} onShows={setTipShows} />
      {menu?.kind === "add" && (
        <Menu label="Add" x={menu.x} y={menu.y} onClose={closeMenu}>
          <MenuItem icon="add-01" onClick={add.create}>Create…</MenuItem>
          <MenuItem icon="git-branch" onClick={add.withAgents}>Build with agents</MenuItem>
          <MenuItem icon="file-01" onClick={add.fromFile}>App file…</MenuItem>
          <MenuItem icon="link-01" onClick={add.fromUrl}>Open by URL…</MenuItem>
          {/* What may be off Home: the store, always here, with the way back for its icon once that is removed. */}
          {store && <MenuSeparator />}
          {store && <MenuItem icon="store-01" onClick={() => navigate(STORE_PATH)}><FileName name={storePlace.name} ours={storePlace.ours} /></MenuItem>}
          {storeHidden && <MenuItem icon="home-01" onClick={() => putBack([STORE_ID])}>Show {storePlace.name} on Home</MenuItem>}
          {/* Then what a click on the ground can't say: every app picked, or none, and how Home looks (Customize). */}
          <MenuSeparator />
          <MenuItem icon="cursor-02" disabled={!pickable.current.length} onClick={() => setPicked(pickable.current)}>Select all</MenuItem>
          {selected.length > 0 && <MenuItem icon="cancel-01" onClick={() => setPicked([])}>Deselect</MenuItem>}
          <MenuSeparator />
          <MenuItem icon="magic-wand-01" onClick={() => openMore("customize")}>Customize</MenuItem>
        </Menu>
      )}
      {/* On one of several picked icons: what the bar beside them does, for them all. */}
      {menuKey && menuSeveral && (
        <Menu label={`${selected.length} selected`} x={menu!.x} y={menu!.y} onClose={closeMenu}>
          <MenuLabel>{selected.length} selected</MenuLabel>
          <MenuItem icon="arrow-up-right-01" onClick={() => void openPicked(selected).catch(fail)}>Open</MenuItem>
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
      {/* On one icon, whatever it is: open it; where it stands (Home, among the picked); what an app can do
          besides (its info, a download, a fork); and last, apart, Remove. One that isn't here until its first open
          (one Home starts with, one of the store's) has the same: what takes the app itself adds it
          first (appHere). */}
      {menuKey && menuIcon && !menuSeveral && (
        <Menu label={menuIcon.name} x={menu!.x} y={menu!.y} onClose={closeMenu}>
          {/* A file or a folder on Home: how it shows among the icons, as a phone's home screen has a widget's sizes
              across its menu's top. */}
          {menuPin && !asGuest && (
            <>
              <MenuChoices
                label="Show as"
                value={menuPin.view ?? "icon"}
                options={[
                  { value: "icon", label: "Icon", icon: "grid-view" },
                  ...WIDGET_SIZES,
                ]}
                onChange={(view) => void setHomePinView(menuPin.key, view === "icon" ? undefined : view).catch(fail)}
              />
              <MenuSeparator />
            </>
          )}
          <MenuItem icon="arrow-up-right-01" onClick={menuIcon.open}>{menuPin?.kind === "folder" ? "Open in Library" : "Open"}</MenuItem>
          {menuApp && <MenuItem icon="add-01" onClick={() => void makeNew(menuApp.id).catch(fail)}>New file</MenuItem>}
          <MenuSeparator />
          {menuIsApp && <MenuItem icon="information-circle" onClick={() => void appHere(menuKey).then((a) => setSheet({ kind: "info", appId: a.id }), fail)}>App info</MenuItem>}
          {/* Also for an app that only another device has. One no device has keeps nothing: off Home it is removed, which is its Remove below. */}
          {!asGuest && (!standsIn(menuKey) || away.has(menuKey)) && !menuPin && (
            <MenuItem icon="view-off" onClick={() => hideIcons([menuKey])}>Hide from Home</MenuItem>
          )}
          {pickable.current.includes(menuKey) && (
            <MenuItem icon={selected.includes(menuKey) ? "cancel-01" : "cursor-02"} onClick={() => togglePick(menuKey)}>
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
          {/* Not one `alto push` sent: its key is in a file already, on that computer. */}
          {menuIsApp && menuApp?.signedHere && canPublish(menuApp) && (
            <MenuItem icon="square-lock-02" onClick={() => setSheet({ kind: "key", app: menuApp })}>
              Release key…
            </MenuItem>
          )}
          {/* A file or a folder keeps nothing here: off Home it is where it was, and Browse puts it back. */}
          {menuPin && !asGuest && (
            <>
              <MenuSeparator />
              <MenuItem icon="remove-circle" danger onClick={() => unpin(menuPin)}>
                {menuPin.view ? "Remove widget" : "Remove from Home"}
              </MenuItem>
            </>
          )}
          {/* Every app has it, whoever made it. The store isn't an app that is uninstalled: only its icon goes. */}
          {!asGuest && (menuApp || standsIn(menuKey)) && (
            <>
              <MenuSeparator />
              <MenuItem icon={menuKey === STORE_ID ? "remove-circle" : "delete-02"} danger onClick={() => void removeIcons([menuKey]).catch(fail)}>
                {menuKey === STORE_ID ? "Remove from Home" : "Remove"}
              </MenuItem>
            </>
          )}
        </Menu>
      )}
      {infoApp && (
        <LazyPart name="app-info" title="App info" onFail={() => setSheet(null)}>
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
      {sheet?.kind === "key" && (
        <LazyPart name="release-key" title="Release key">
          <ReleaseKeyDialog key={sheet.app.id} app={sheet.app} onClose={() => setSheet((s) => (s === sheet ? null : s))} />
        </LazyPart>
      )}
      {sheet?.kind === "publish" && (
        <LazyPart name="publish" title="The dialog" onFail={() => setSheet(null)}>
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
