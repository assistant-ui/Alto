import { fileRemoveFailed } from "../lib/error-filing";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { installFiles } from "../components/DropToInstall";
import { isIos } from "../lib/pwa";
import { openRemoteApp } from "../lib/remote-apps";
import { Invited } from "../components/Invited";
import { useNavigate } from "react-router";
import {
  AppGrid,
  AppList,
  AppsSkeleton,
  ConfirmDialog,
  OpenUrlSheet,
  TrashSheet,
  type AppsItem,
} from "../components/HomeSheets";
import { Icon, IconSwap } from "../components/Icon";
import { Menu, type MenuItem, type MenuProps } from "../components/Menu";
import { SkeletonReveal } from "../components/SkeletonReveal";
import { downloadApp, getApp, listApps, onAppsChanged, publisherLabel, type AppSummary } from "../lib/apps";
import { filesForkConfirm, forkApp, forkConfirm, forkFiles, forkRefusal, ownedFiles } from "../lib/fork";
import { loadCatalog, storeApp, useStoreAccess, type CatalogApp } from "../lib/catalog";
import { FILES_APP_DID } from "../lib/files-app";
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
import { eraseAppData, openSettings } from "../lib/sandbox";
import { hover, openWhenReady, press, unhover, unpress } from "../lib/opening";
import { releaseLabel } from "../lib/swbn/release";
import { BUILTIN_APPS, STORE_ID } from "../lib/tab-ids";

type Sheet =
  | { kind: "info"; appId: string }
  | { kind: "url" }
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
const madeHere = (a: AppSummary) => a.source?.kind === "push" || a.source?.kind === "dev" || a.source?.kind === "fork";
const passes = (a: AppSummary, on: ReadonlySet<Filter>) =>
  (on.has("made") === on.has("added") || on.has("made") === madeHere(a)) && (!on.has("updates") || Boolean(a.updates?.available));

/** Home's apps as list rows or as the icon grid: kept on this device. */
type View = "list" | "grid";
const VIEW_KEY = "appos:home-view";
const savedView = (): View => {
  try {
    return localStorage.getItem(VIEW_KEY) === "grid" ? "grid" : "list";
  } catch {
    return "list";
  }
};

const AppInfo = lazy(() => import("../components/AppInfo").then((m) => ({ default: m.AppInfo })));

/**
 * Home: the user's apps. Their files are in each app's App info and in the
 * Files app (src/lib/files.ts). At the bottom, the dock: the App Store (its
 * members only), the Files app, Settings and Trash.
 */
export function Dashboard() {
  const [apps, setApps] = useState<Map<string, AppSummary> | null>(null);
  const [liveFiles, setLiveFiles] = useState<LiveFile[]>([]);
  const [liveWorkers, setLiveWorkers] = useState<Map<string, LiveWorkerEntry[]>>(new Map());
  const [trash, setTrash] = useState<Map<string, TrashEntry[]>>(new Map());
  const [trashElsewhere, setTrashElsewhere] = useState<CloudTrashed[]>([]);
  const [others, setOthers] = useState<HostFile[]>([]);
  const [named, setNamed] = useState<Map<string, HostName>>(new Map());
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [relist, setRelist] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<Omit<MenuProps, "onClose"> | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<ReadonlySet<Filter>>(new Set());
  /** The Filter button, while its menu is open. */
  const [filterAnchor, setFilterAnchor] = useState<HTMLElement | null>(null);
  const [view, setView] = useState<View>(savedView);
  const showAs = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {}
  };
  const fileInput = useRef<HTMLInputElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const closeMenu = useCallback(() => setMenu(null), []);
  // The App Store: only for its members (workers/dashboard/store.ts).
  const store = useStoreAccess();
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

  function appMenuItems(app: AppSummary): MenuItem[] {
    return [
      { label: "New", icon: "add-01", run: () => void makeNew(app.id).catch(fail) },
      { label: "App info", icon: "information-circle", run: () => setSheet({ kind: "info", appId: app.id }) },
      ...(app.remote
        ? []
        : [{ label: "Download", icon: "download-01" as const, run: () => void downloadApp(app.id).catch((e: Error) => setError(`Could not save ${app.name}: ${e.message}`)) }]),
      ...(forkRefusal(app) ? [] : [{ label: "Fork…", icon: "copy-01" as const, run: () => setSheet({ kind: "confirm", ...forkConfirm(app), run: () => runFork(app) }) }]),
      { separator: true, label: "Remove", icon: "delete-02", danger: true, run: () => void confirmRemoveApp(app).catch(fail) },
    ];
  }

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
    menu: (x, y, anchor) => setMenu({ label: a.name, x, y, anchor, align: anchor ? "end" : "start", items: appMenuItems(a) }),
  });

  // The Files app is in the dock, not the grid: the one here, or for the App Store's members the store's, which the
  // first click adds.
  const filesApp = [...(apps?.values() ?? [])].find((a) => a.bundleId === FILES_APP_DID);
  const noFiles = Boolean(apps) && !filesApp;
  const [storeFiles, setStoreFiles] = useState<CatalogApp>();
  useEffect(() => {
    if (!store || !noFiles) return;
    let stale = false;
    void loadCatalog().then((list) => !stale && setStoreFiles(list.find((c) => c.id === FILES_APP_DID)), () => {});
    return () => {
      stale = true;
    };
  }, [store, noFiles]);

  const allApps = [...(apps?.values() ?? [])].filter((a) => a !== filesApp);
  const needle = query.trim().toLowerCase();
  const appItems = allApps.filter((a) => passes(a, filters) && a.name.toLowerCase().includes(needle)).map(appItem);

  /** A button's menu, under it; a second press closes it. */
  const buttonMenu = (anchor: HTMLElement, label: string, items: MenuItem[]) =>
    setMenu((m) => (m?.anchor === anchor ? null : { label, anchor, align: "end", items }));

  const addMenu = (e: MouseEvent<HTMLButtonElement>) =>
    buttonMenu(e.currentTarget, "Add", [
      { label: "App file…", run: () => fileInput.current?.click() },
      { label: "Open by URL…", run: () => setSheet({ kind: "url" }) },
    ]);

  /** Filter's menu: each filter ticks on and off and the menu stays open; Reset shows every app again. */
  const filterItems: MenuItem[] = [
    ...(Object.keys(FILTERS) as Filter[]).map((f) => ({
      label: FILTERS[f],
      checked: filters.has(f),
      keepOpen: true,
      run: () => setFilters((on) => new Set(on.has(f) ? [...on].filter((o) => o !== f) : [...on, f])),
    })),
    { label: "Reset", separator: true, disabled: filters.size === 0, keepOpen: true, run: () => setFilters(new Set()) },
  ];

  const dockItems: AppsItem[] = [
    ...(store ? [{ key: "store", ...BUILTIN_APPS.store, open: () => navigate(`/apps/${STORE_ID}`) }] : []),
    ...(filesApp
      ? [appItem(filesApp)]
      : store && storeFiles
        ? [
            {
              key: "files",
              name: storeFiles.name,
              icon: storeFiles.icon,
              appKey: storeFiles.id,
              open: () => void storeApp(storeFiles).then((app) => openApp(app.id)).then(goFromHere(), fail),
            },
          ]
        : []),
    { key: "settings", name: "Settings", icon: "/icons/settings.svg", appKey: "settings", open: () => openSettings() },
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
            <button
              type="button"
              className="icon-button small home-search-clear"
              aria-label="Clear search"
              data-tip="Clear"
              // Always there, so it can fade in and out; out of reach while the field is empty.
              data-shown={query ? "" : undefined}
              tabIndex={query ? 0 : -1}
              aria-hidden={!query}
              onClick={() => {
                setQuery("");
                searchInput.current?.focus();
              }}
            >
              <Icon name="cancel-01" />
            </button>
          </label>
          <button
            type="button"
            className="icon-button"
            data-badge={filters.size > 0 ? "on" : "off"}
            aria-label={filters.size === 0 ? "Filter apps" : `Filter apps: ${[...filters].map((f) => FILTERS[f]).join(", ")}`}
            data-tip="Filter"
            aria-haspopup="menu"
            aria-expanded={filterAnchor !== null}
            onClick={(e) => setFilterAnchor(filterAnchor ? null : e.currentTarget)}
          >
            <Icon name="filter-horizontal" size={18} />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={view === "list" ? "Show apps as a grid" : "Show apps as a list"}
            data-tip={view === "list" ? "Grid view" : "List view"}
            onClick={() => showAs(view === "list" ? "grid" : "list")}
          >
            <IconSwap name={view === "list" ? "grid-view" : "left-to-right-list-bullet"} size={18} />
          </button>
          <button type="button" className="home-add" aria-haspopup="menu" aria-expanded={menu?.label === "Add"} onClick={addMenu}>
            <Icon name="add-01" size={18} />
            Add
          </button>
          <input
            ref={fileInput}
            type="file"
            // iOS greys out files of a type it doesn't know: there installFromFile checks the extension.
            accept={isIos() ? "" : ".swbn,.wbn"}
            aria-label="App file to add"
            hidden
            onChange={(e) => {
              const picked = [...(e.target.files ?? [])];
              e.target.value = "";
              installFiles(picked);
            }}
          />
        </div>
      </div>
      <Invited account={account} onAccepted={() => setRelist((n) => n + 1)} />
      <SkeletonReveal loading={!apps} skeleton={<AppsSkeleton view={view} />}>
        {appItems.length > 0 && (
          // Keyed by the view, so a switch fades in as a load does (styles.css .view-in).
          <div key={view} className="view-in">
            {view === "grid" ? <AppGrid items={appItems} className="home-grid" /> : <AppList items={appItems} />}
          </div>
        )}
        {apps && allApps.length === 0 && <p className="home-empty">No apps yet. Drag an app file here.</p>}
        {apps && allApps.length > 0 && appItems.length === 0 && <p className="home-empty">No apps match.</p>}
      </SkeletonReveal>

      <div className="dock-area">
        <AppGrid items={dockItems} className="dock" label="Dock" />
      </div>

      {menu && <Menu {...menu} onClose={closeMenu} />}
      {filterAnchor && <Menu label="Filter apps" anchor={filterAnchor} align="end" items={filterItems} onClose={() => setFilterAnchor(null)} />}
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
      {sheet?.kind === "url" && (
        <OpenUrlSheet onClose={() => setSheet(null)} onOpen={async (url) => go((await openRemoteApp(url)).id)} />
      )}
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
