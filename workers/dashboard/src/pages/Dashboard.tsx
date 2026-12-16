import { fileRemoveFailed } from "../lib/error-filing";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAppFilePicker } from "../components/DropToInstall";
import { openRemoteApp } from "../lib/remote-apps";
import { Invited } from "../components/Invited";
import { Link, useNavigate, useSearchParams } from "react-router";
import {
  AddAppSheet,
  AppGrid,
  AppSection,
  AppsSkeleton,
  ConfirmDialog,
  TrashSheet,
  type AppsItem,
} from "../components/HomeSheets";
import { Button, IconButton } from "../components/Button";
import { Icon, IconSwap } from "../components/Icon";
import { Menu, MenuItem, MenuSeparator } from "../components/Menu";
import { SkeletonReveal } from "../components/SkeletonReveal";
import { Tabs } from "../components/Tabs";
import { downloadApp, getApp, listApps, madeHere, onAppsChanged, type AppSummary } from "../lib/apps";
import { publisherLabel } from "../lib/publisher";
import { filesForkConfirm, forkApp, forkConfirm, forkFiles, forkRefusal, ownedFiles } from "../lib/fork";
import { loadCatalog, openStoreApp, useStoreAccess, type CatalogApp } from "../lib/catalog";
import { FILES_APP_DID } from "../lib/files-app";
import { listDevApps, onDevAppsChanged, promotedApp, type DevAppSummary } from "../lib/dev-store";
import { AGENTS_DOCS } from "../name";
import { useAccount, type CloudTrashed } from "../lib/cloud";
import { onHostsChanged } from "../lib/live-workers/saved-hosts";
import type { LiveWorkerEntry, HostFile } from "../lib/live-workers/hosts";
import type { TrashEntry } from "../lib/backend";
import {
  homeFiles,
  listAllLiveWorkers,
  newFile,
  openApp,
  findOpen,
  openHomeFile,
  purgeFile,
  restoreFile,
  trashFiles,
  type HostName,
  type TrashFile,
} from "../lib/files";
import { hiddenLiveWorkers, listLiveFiles, onLiveFilesChanged, removeAppConfirm, removeAppWithFiles, type LiveFile } from "../lib/live-files";
import { eraseAppData, markOpenStart } from "../lib/sandbox";
import { getSalt } from "../lib/origins";
import { hover, openWhenReady, press, unhover, unpress } from "../lib/opening";
import { releaseLabel } from "../lib/swbn/release";

type HomeMenu =
  | { kind: "add" | "filter"; anchor: HTMLElement }
  | { kind: "app"; appId: string; x: number; y: number; anchor?: HTMLElement };

type Sheet =
  | { kind: "info"; appId: string }
  | { kind: "url" | "create" }
  | { kind: "trash" }
  | { kind: "confirm"; title: string; text: string; action: string; run: () => Promise<void> };

const sheetKeys = new WeakMap<object, number>();
let sheetCount = 0;
const sheetKey = (s: object) => sheetKeys.get(s) ?? (sheetKeys.set(s, ++sheetCount), sheetCount);

/**
 * Home's filters, any number at once: where an app came from (made here: pushes, dev apps, forks; or added from
 * elsewhere) and whether it has an update. An app shows if it is from one of the chosen places (any place, with none
 * chosen) and has an update where Updates is chosen.
 */
type Filter = "made" | "added" | "updates";
const FILTERS: Record<Filter, string> = { made: "Made here", added: "Added", updates: "Updates" };
/** A list row's line about an app: its description's first sentence, which says what the app is. The rest is on its start page. One line fits about 42 characters. */
const snippet = (description?: string) => description?.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? description;
const passes = (on: ReadonlySet<Filter>, made: boolean, hasUpdate: boolean) =>
  (on.has("made") === on.has("added") || on.has("made") === made) && (!on.has("updates") || hasUpdate);

/** Home's apps as list rows or as the icon grid: kept on this device. */
type View = "list" | "grid";
/** Home's tabs. The address names any but All (/?tab=store), so a link or a reload shows it. */
const APP_TABS = [
  { value: "all", label: "All" },
  { value: "drafts", label: "Drafts" },
  { value: "store", label: "Store" },
  // Its own page (src/pages/Agents.tsx), at /agents.
  { value: "agents", label: "Agents" },
] as const;
const VIEW_KEY = "appos:home-view";
const savedView = (): View => {
  try {
    return localStorage.getItem(VIEW_KEY) === "grid" ? "grid" : "list";
  } catch {
    return "list";
  }
};

const AppInfo = lazy(() => import("../components/AppInfo").then((m) => ({ default: m.AppInfo })));
const CreateAppDialog = lazy(() => import("../components/CreateAppDialog"));

/**
 * Home: the user's apps, their drafts and, for its members (workers/dashboard/store.ts), the App Store, each under its
 * tab. Their files are in each app's App info and in the Files app (src/lib/files.ts). At the bottom, the dock: the
 * Files app and Trash (Settings is in the avatar's menu).
 */
export function Dashboard() {
  const [apps, setApps] = useState<Map<string, AppSummary> | null>(null);
  const [drafts, setDrafts] = useState<DevAppSummary[] | null>(null);
  const [adding, setAdding] = useState<string[]>([]);
  /** The store's catalog, or why it didn't load; the store apps being added now; a count that reads the catalog again. */
  const [catalog, setCatalog] = useState<CatalogApp[] | Error>();
  const [opening, setOpening] = useState<string[]>([]);
  const [reread, setReread] = useState(0);
  const [liveFiles, setLiveFiles] = useState<LiveFile[]>([]);
  const [liveWorkers, setLiveWorkers] = useState<Map<string, LiveWorkerEntry[]>>(new Map());
  const [trash, setTrash] = useState<Map<string, TrashEntry[]>>(new Map());
  const [trashElsewhere, setTrashElsewhere] = useState<CloudTrashed[]>([]);
  const [others, setOthers] = useState<HostFile[]>([]);
  const [named, setNamed] = useState<Map<string, HostName>>(new Map());
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [relist, setRelist] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<HomeMenu | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<ReadonlySet<Filter>>(new Set());
  const [view, setView] = useState<View>(savedView);
  const showAs = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {}
  };
  const appFile = useAppFilePicker();
  const searchInput = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const closeMenu = useCallback(() => setMenu(null), []);
  // The App Store: only for its members (workers/dashboard/store.ts).
  const store = useStoreAccess();
  const tabs = APP_TABS.filter((t) => store || t.value !== "store");
  const [params, setParams] = useSearchParams();
  const tab = tabs.find((t) => t.value === params.get("tab"))?.value ?? "all";
  const setTab = (value: typeof tab) =>
    value === "agents" ? navigate("/agents") : setParams((p) => (value === "all" ? p.delete("tab") : p.set("tab", value), p), { replace: true });
  const inStore = tab === "store";
  const account = useAccount().status;

  // This device's apps and files.
  useEffect(() => {
    let stale = false;
    const refresh = () =>
      void Promise.all([listApps(), listLiveFiles(), hiddenLiveWorkers()]).then(
        ([list, all, hide]) => {
          if (stale) return;
          setApps(new Map(list.map((a) => [a.id, a])));
          setLiveFiles(all);
          setHidden(hide);
        },
        (e: Error) => setError(e.message),
      );
    refresh();
    const offApps = onAppsChanged(refresh);
    const offLiveFiles = onLiveFilesChanged(refresh);
    return () => {
      stale = true;
      offApps();
      offLiveFiles();
    };
  }, []);

  // Drafts open in Developer. While promoted, the installed copy takes their place on Home.
  useEffect(() => {
    const refresh = () => listDevApps().then(
      (list) => setDrafts(list.reverse()),
      (e: Error) => {
        setError(e.message);
        setDrafts([]);
      },
    );
    void refresh();
    return onDevAppsChanged((change) => {
      if (change.kind !== "file") void refresh();
    });
  }, []);

  const needsLiveWorkersNow = sheet?.kind === "info" || sheet?.kind === "trash";
  const [idleReady, setIdleReady] = useState(needsLiveWorkersNow);
  useEffect(() => {
    if (idleReady) return;
    if (needsLiveWorkersNow) {
      setIdleReady(true);
      return;
    }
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
  }, [idleReady, needsLiveWorkersNow, apps]);

  const liveWorkersActive = idleReady || needsLiveWorkersNow;

  // Every host's LiveWorkers: after the local Apps grid paints (or immediately when Trash or App info shows),
  // and again when apps, hosts or the sign-in change.
  useEffect(() => {
    if (!liveWorkersActive) return;
    let run = 0;
    const refresh = () => {
      const mine = ++run;
      void listAllLiveWorkers().then((m) => {
        if (mine !== run) return;
        setLiveWorkers(m.actors);
        setTrash(m.trash);
        setTrashElsewhere(m.trashElsewhere);
        setOthers(m.others);
        setNamed(m.named);
      }, () => {});
    };
    refresh();
    const offApps = onAppsChanged(refresh);
    const offHosts = onHostsChanged(refresh);
    return () => {
      run++;
      offApps();
      offHosts();
    };
  }, [account, relist, liveWorkersActive]);

  const trashed = useMemo(() => trashFiles([...(apps?.values() ?? [])], trash, trashElsewhere), [apps, trash, trashElsewhere]);
  const files = useMemo(
    () => homeFiles([...(apps?.values() ?? [])], liveFiles, liveWorkers, new Set([...hidden, ...trashed.map((t) => t.key)]), others, named),
    [apps, liveFiles, liveWorkers, hidden, trashed, others, named],
  );

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const go = (liveFileId: string) => openWhenReady(liveFileId, () => navigate(`/apps/${liveFileId}`));
  /** `go`, unless the person went elsewhere (another tab) while the file was looked up: then it doesn't open over them. */
  const goFromHere = () => {
    const at = window.location.href;
    return (liveFileId: string) => void (window.location.href === at && go(liveFileId));
  };

  /** An app opened without a file: a file-based app's open tab or start page; any other's home file, else its last-used file, or a new one. */
  const launch = (appId: string) => openApp(appId).then(goFromHere(), fail);

  /** A store app that isn't here yet: added, then opened, timed from the click; not over a person who left Home meanwhile. */
  function openFromStore(c: CatalogApp) {
    if (opening.includes(c.id)) return;
    const started = performance.now();
    const at = window.location.pathname;
    setOpening((ids) => [...ids, c.id]);
    void openStoreApp(c)
      .then((id) => {
        if (window.location.pathname !== at) return;
        markOpenStart(started);
        navigate(`/apps/${id}`);
      }, fail)
      .finally(() => setOpening((ids) => ids.filter((other) => other !== c.id)));
  }

  async function makeNew(appId: string) {
    // Made either way; opened only when the person is still where they asked.
    const open = goFromHere();
    const app = await getApp(appId);
    if (app) open(await newFile(app));
  }

  function confirmPurge(t: TrashFile) {
    setSheet({
      kind: "confirm",
      title: `Delete ${t.title} now?`,
      text: "It's deleted for good, for everyone who had access. This can't be undone.",
      action: "Delete now",
      run: async () => {
        await purgeFile(t);
        setRelist((n) => n + 1);
      },
    });
  }

  async function confirmRemoveApp(app: AppSummary) {
    const { local, ...ask } = await removeAppConfirm(app);
    const run = async () => {
      const started = performance.now();
      try {
        await removeAppWithFiles(app.id, eraseAppData, local);
      } catch (e) {
        fileRemoveFailed("an app from Home", e, Math.round((performance.now() - started) / 1000));
        throw e;
      }
    };
    setSheet({ kind: "confirm", ...ask, run });
  }

  async function addDraft(id: string) {
    setError(null);
    setAdding((ids) => [...ids, id]);
    try {
      const { promoteDevApp } = await import("../lib/tools");
      await promoteDevApp(id);
      setTab("all");
    } catch (e) {
      fail(e);
    } finally {
      setAdding((ids) => ids.filter((other) => other !== id));
    }
  }

  function confirmDeleteDraft(draft: DevAppSummary) {
    setSheet({
      kind: "confirm",
      title: `Delete ${draft.name}?`,
      text: "This permanently deletes the draft and all its files.",
      action: "Delete",
      run: async () => {
        const { removeDevApp } = await import("../lib/dev-apps");
        await removeDevApp(draft.id);
      },
    });
  }

  /** Fork: the app first, then its owner is asked about the original's files they own. */
  async function runFork(app: AppSummary) {
    const fork = await forkApp(app.id);
    const original = await getApp(app.id);
    const files = original ? await ownedFiles(original) : [];
    if (!files.length) return;
    setSheet({
      kind: "confirm",
      ...filesForkConfirm(files.length, fork),
      run: async () => {
        await forkFiles(app.id, files, fork.id);
        setRelist((n) => n + 1);
      },
    });
  }

  const editDraft = (id: string) => navigate(`/dev/${id}`);
  const itemMenu = (appId: string): Pick<AppsItem, "menu" | "menuOpen"> => ({
    menu: (x, y, anchor) =>
      setMenu((current) => anchor && current?.anchor === anchor ? null : { kind: "app", appId, x, y, anchor }),
    menuOpen: menu?.kind === "app" && menu.appId === appId,
  });

  const appItem = (a: AppSummary): AppsItem => ({
    key: a.id,
    name: a.name,
    icon: a.icon,
    appKey: a.key,
    update: a.updates?.available && releaseLabel(a.updates.available),
    description: snippet(a.description) ?? publisherLabel(a).text,
    open: () => void launch(a.id),
    press: () => press(a.id, () => findOpen(a.id)),
    unpress: () => unpress(a.id),
    hover: () => hover(a.id, () => findOpen(a.id)),
    unhover: () => unhover(a.id),
    ...itemMenu(a.id),
  });

  // The Files app is in the dock, not the grid: the one here, or for the App Store's members the store's, which the
  // first click adds.
  const filesApp = [...(apps?.values() ?? [])].find((a) => a.bundleId === FILES_APP_DID);
  const noFiles = Boolean(apps) && !filesApp;
  // The store's catalog: read each time the Store tab shows, and for the dock's Files while none is here.
  useEffect(() => {
    if (!store || !(inStore || noFiles)) return;
    let stale = false;
    void loadCatalog().then(
      (list) => !stale && setCatalog(list),
      (e: Error) => !stale && setCatalog(e),
    );
    // Recover this install's salt while the person browses. Only an open contacts an app's origin.
    if (inStore && navigator.onLine) void getSalt().catch(() => {});
    return () => {
      stale = true;
    };
  }, [store, inStore, noFiles, reread]);
  const listed = Array.isArray(catalog) ? catalog : [];
  const storeFiles = listed.find((c) => c.id === FILES_APP_DID);

  const installed = tab === "all" ? [...(apps?.values() ?? [])].filter((a) => a !== filesApp) : [];
  const needle = query.trim().toLowerCase();
  const matches = (app: { name: string }) => app.name.toLowerCase().includes(needle);
  const showDrafts = passes(filters, true, false);
  const installedItems = installed.filter((a) => matches(a) && passes(filters, madeHere(a.source), !!a.updates?.available)).map(appItem);
  const unpromoted = drafts?.filter((draft) => !promotedApp(draft, apps ?? new Map()));
  const draftItems: AppsItem[] = (showDrafts && !inStore ? unpromoted ?? [] : []).filter(matches).map((draft) => ({
    key: draft.id,
    appKey: draft.id,
    name: draft.name,
    icon: draft.icon,
    status: adding.includes(draft.id) ? "Adding…" : "Draft",
    open: () => editDraft(draft.id),
    ...(!adding.includes(draft.id) && itemMenu(draft.id)),
  }));
  // The store's apps, less Files (the dock's): one here opens as on All; any other is added by its first open.
  const inCatalog = (inStore ? listed : []).filter((c) => c.id !== FILES_APP_DID);
  const storeItems: AppsItem[] = inCatalog.filter(matches).map((c) => {
    const here = [...(apps?.values() ?? [])].find((a) => a.bundleId === c.id);
    return {
      key: c.id,
      appKey: c.id,
      name: c.name,
      icon: c.icon,
      status: opening.includes(c.id) ? "Opening…" : undefined,
      added: Boolean(here),
      description: snippet(c.needs ? `${c.description} Needs ${c.needs}.` : c.description),
      open: () => (here ? void launch(here.id) : openFromStore(c)),
    };
  });
  const emptyMessage = inStore
    ? (inCatalog.length ? "No apps match." : "No apps in the store yet.")
    : tab === "drafts"
      ? (unpromoted?.length ? "No drafts match." : "No drafts yet. Choose Add → Create to start one.")
      : (installed.length || unpromoted?.length ? "No apps match." : "No apps yet. Drag an app file here.");

  async function createDraft(name: string, made: { id: string; icon?: string }) {
    const { createDevApp } = await import("../lib/dev-apps");
    const app = await createDevApp(name, "html", made);
    setTab("drafts");
    if (!matches(app)) setQuery("");
    if (!showDrafts) setFilters(new Set());
  }

  const position = menu?.kind === "app"
    ? { anchor: menu.anchor, align: menu.anchor ? "end" as const : "start" as const, x: menu.x, y: menu.y }
    : undefined;
  const menuApp = menu?.kind === "app" ? apps?.get(menu.appId) : undefined;
  const menuDraft = menu?.kind === "app" ? drafts?.find((draft) => draft.id === menu.appId) : undefined;
  const toggleMenu = (kind: "add" | "filter", anchor: HTMLElement) =>
    setMenu((current) => (current?.kind === kind ? null : { kind, anchor }));

  const dockItems: AppsItem[] = [
    ...(filesApp
      ? [appItem(filesApp)]
      : store && storeFiles
        ? [{ key: "files", name: storeFiles.name, icon: storeFiles.icon, appKey: storeFiles.id, open: () => openFromStore(storeFiles) }]
        : []),
    { key: "trash", name: "Trash", icon: "/icons/trash.svg", appKey: "trash", open: () => setSheet({ kind: "trash" }) },
  ];

  const infoApp = sheet?.kind === "info" ? apps?.get(sheet.appId) : undefined;

  return (
    <div className="home">
      {error && (
        <p className="error home-error" role="alert">
          {error}
        </p>
      )}
      <div className="home-top">
        <h2 className="home-head" id="home-title">
          Apps
        </h2>
        <div className="home-tools">
          <label className="home-search">
            <Icon name="search-01" size={18} />
            <input
              ref={searchInput}
              type="text"
              placeholder="Search apps"
              aria-label="Search apps"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <IconButton
              size="sm"
              icon="cancel-01"
              className="home-search-clear"
              label="Clear search"
              data-tip="Clear"
              // Always there, so it can fade in and out; out of reach while the field is empty.
              data-shown={query ? "" : undefined}
              tabIndex={query ? 0 : -1}
              aria-hidden={!query}
              onClick={() => {
                setQuery("");
                searchInput.current?.focus();
              }}
            />
          </label>
          <IconButton
            icon="filter-horizontal"
            data-badge={filters.size > 0 ? "on" : "off"}
            // The filters are about apps here: where each came from, and its updates.
            disabled={inStore}
            label={filters.size === 0 ? "Filter apps" : `Filter apps: ${[...filters].map((f) => FILTERS[f]).join(", ")}`}
            data-tip="Filter"
            aria-haspopup="menu"
            aria-expanded={menu?.kind === "filter"}
            onClick={(e) => toggleMenu("filter", e.currentTarget)}
          />
          <Button icon="add-01" aria-haspopup="menu" aria-expanded={menu?.kind === "add"} onClick={(e) => toggleMenu("add", e.currentTarget)}>
            Add
          </Button>
          {appFile.input}
        </div>
      </div>
      <Tabs
        className="home-tabs"
        label="Apps"
        items={tabs}
        value={tab}
        onChange={setTab}
        actions={
          <div className="home-tab-actions">
            <Link to="/dev" className="home-developer">
              Developer
              <Icon name="arrow-up-right-01" size={16} />
            </Link>
            <span className="home-tab-divider" aria-hidden />
            <IconButton
              label={view === "list" ? "Show apps as a grid" : "Show apps as a list"}
              data-tip={view === "list" ? "Grid view" : "List view"}
              onClick={() => showAs(view === "list" ? "grid" : "list")}
            >
              <IconSwap name={view === "list" ? "grid-view" : "left-to-right-list-bullet"} size={18} />
            </IconButton>
          </div>
        }
      >
        {tab === "all" && <Invited account={account} onAccepted={() => setRelist((n) => n + 1)} />}
        <SkeletonReveal loading={(!apps || !drafts || (inStore && !catalog)) && !error} skeleton={<AppsSkeleton view={view} />}>
          {installedItems.length > 0 && <AppSection label="Installed" items={installedItems} view={view} />}
          {draftItems.length > 0 && <AppSection label="Drafts" heading={tab === "all"} items={draftItems} view={view} />}
          {storeItems.length > 0 && <AppSection label="Store" heading={false} items={storeItems} view={view} />}
          {inStore && catalog instanceof Error ? (
            <p className="home-empty" role="alert">
              {catalog.message} <button className="ghost" onClick={() => (setCatalog(undefined), setReread((n) => n + 1))}>Try again</button>
            </p>
          ) : (
            apps && drafts && (!inStore || catalog) && !installedItems.length && !draftItems.length && !storeItems.length && (
              <p className="home-empty">{emptyMessage}</p>
            )
          )}
        </SkeletonReveal>
      </Tabs>

      <div className="dock-area">
        <AppGrid items={dockItems} className="dock" label="Dock" />
      </div>

      {menu?.kind === "add" && (
        <Menu label="Add" anchor={menu.anchor} align="end" onClose={closeMenu}>
          <MenuItem icon="add-01" onClick={() => setSheet({ kind: "create" })}>Create…</MenuItem>
          <MenuItem icon="git-branch" onClick={() => window.open(AGENTS_DOCS, "_blank", "noopener,noreferrer")}>Build with agents</MenuItem>
          <MenuSeparator />
          <MenuItem icon="file-01" onClick={appFile.pick}>App file…</MenuItem>
          <MenuItem icon="link-01" onClick={() => setSheet({ kind: "url" })}>Open by URL…</MenuItem>
        </Menu>
      )}
      {menu?.kind === "filter" && (
        <Menu label="Filter apps" anchor={menu.anchor} align="end" onClose={closeMenu}>
          {(Object.keys(FILTERS) as Filter[]).map((f) => (
            <MenuItem
              key={f}
              checked={filters.has(f)}
              keepOpen
              onClick={() => setFilters((on) => new Set(on.has(f) ? [...on].filter((o) => o !== f) : [...on, f]))}
            >
              {FILTERS[f]}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuItem disabled={filters.size === 0} keepOpen onClick={() => setFilters(new Set())}>Reset</MenuItem>
        </Menu>
      )}
      {menuDraft && (
        <Menu {...position} label={menuDraft.name} onClose={closeMenu}>
          <MenuItem icon="pencil-edit-02" onClick={() => editDraft(menuDraft.id)}>Edit</MenuItem>
          <MenuItem icon="add-01" onClick={() => void addDraft(menuDraft.id)}>Add to home screen</MenuItem>
          <MenuSeparator />
          <MenuItem icon="delete-02" danger onClick={() => confirmDeleteDraft(menuDraft)}>Delete</MenuItem>
        </Menu>
      )}
      {menuApp && (
        <Menu {...position} label={menuApp.name} onClose={closeMenu}>
          <MenuItem icon="add-01" onClick={() => void makeNew(menuApp.id).catch(fail)}>New</MenuItem>
          <MenuItem icon="information-circle" onClick={() => setSheet({ kind: "info", appId: menuApp.id })}>App info</MenuItem>
          {!menuApp.remote && (
            <MenuItem
              icon="download-01"
              onClick={() => void downloadApp(menuApp.id).catch((e: Error) => setError(`Could not save ${menuApp.name}: ${e.message}`))}
            >
              Download
            </MenuItem>
          )}
          {!forkRefusal(menuApp) && (
            <MenuItem icon="copy-01" onClick={() => setSheet({ kind: "confirm", ...forkConfirm(menuApp), run: () => runFork(menuApp) })}>
              Fork…
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuItem icon="delete-02" danger onClick={() => void confirmRemoveApp(menuApp).catch(fail)}>Remove</MenuItem>
        </Menu>
      )}
      {infoApp && (
        <Suspense fallback={null}>
          <AppInfo
            app={infoApp}
            onClose={() => setSheet(null)}
            files={{
              files: files.filter((f) => f.app.id === infoApp.id),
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
        </Suspense>
      )}
      {sheet?.kind === "create" && (
        <Suspense>
          <CreateAppDialog onClose={() => setSheet(null)} onSubmit={createDraft} />
        </Suspense>
      )}
      {sheet?.kind === "url" && <AddAppSheet onClose={() => setSheet(null)} onSubmit={async (url) => go((await openRemoteApp(url)).id)} />}
      {sheet?.kind === "trash" && (
        <TrashSheet
          files={trashed}
          onClose={() => setSheet(null)}
          onRestore={async (t) => {
            await restoreFile(t);
            setRelist((n) => n + 1);
          }}
          onPurge={(t) => confirmPurge(t)}
        />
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
          onConfirm={() => {
            const run = sheet.run;
            setSheet(null);
            void run().catch(fail);
          }}
        />
      )}
    </div>
  );
}
