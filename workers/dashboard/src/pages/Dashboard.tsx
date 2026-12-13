import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { AppIcon } from "../components/AppIcon";
import {
  ago,
  AppGrid,
  BuiltinSheet,
  ConfirmDialog,
  Menu,
  OPEN_URL,
  OpenUrlSheet,
  TrashSheet,
  type AppsItem,
  type MenuItem,
} from "../components/HomeSheets";
import { openRemoteApp } from "../lib/remote-apps";
import { downloadApp, getApp, installFromUrl, listApps, onAppsChanged, type AppSummary } from "../lib/apps";
import { useStoreAccess } from "../lib/catalog";
import { useAccount } from "../lib/cloud";
import { onHostsChanged } from "../lib/live-workers/saved-hosts";
import type { LiveWorkerEntry, HostFile } from "../lib/live-workers/hosts";
import type { TrashEntry } from "../lib/backend";
import {
  deleteFile,
  deleteKind,
  homeFiles,
  hostLabel,
  listAllLiveWorkers,
  newFile,
  openApp,
  findOpen,
  openHomeFile,
  purgeFile,
  restoreFile,
  signedInTo,
  trashFiles,
  type HomeFile,
  type HostName,
  type TrashFile,
} from "../lib/files";
import { hiddenLiveWorkers, listLiveFiles, onLiveFilesChanged, removeAppWithFiles, separateWorkspace, type LiveFile } from "../lib/live-files";
import { OPEN_SHARE, eraseAppData } from "../lib/sandbox";
import { hover, openWhenReady, press, unhover, unpress } from "../lib/opening";
import { CLOUD } from "../lib/live-workers/model";
import { releaseLabel } from "../lib/swbn/release";
import { useTabs } from "../lib/tabs";
import { desktop, isBrowserId, isTerminalId, newBrowserId, newTerminalId, STORE_ID } from "../terminal/bridge";

type Sheet =
  | { kind: "info"; appId: string }
  | { kind: "open-url" }
  | { kind: "trash" }
  | { kind: "builtin"; app: Builtin["key"] }
  | { kind: "confirm"; title: string; text: string; action: string; run: () => Promise<void> };

const sheetKeys = new WeakMap<object, number>();
let sheetCount = 0;
const sheetKey = (s: object) => sheetKeys.get(s) ?? (sheetKeys.set(s, ++sheetCount), sheetCount);

/** Built-in desktop apps (appOS Desktop only): shell UI, their tabs are their files. */
interface Builtin {
  key: "terminal" | "browser";
  name: string;
  icon: string;
  subtitle: string;
  numbered: boolean;
  isOwn: (id: string) => boolean;
  newId: () => string;
}

const BUILTINS: Builtin[] = [
  { key: "browser", name: "Browser", icon: "/icons/browser.svg", subtitle: "The web, in appOS", numbered: false, isOwn: isBrowserId, newId: newBrowserId },
  { key: "terminal", name: "Terminal", icon: "/icons/terminal.svg", subtitle: "A shell on this Mac", numbered: true, isOwn: isTerminalId, newId: newTerminalId },
];

/** The built-in apps this desktop build has. */
function builtinApps(): Builtin[] {
  const bridge = desktop();
  if (!bridge) return [];
  return BUILTINS.filter((b) => b.key === "terminal" || (b.key === "browser" && !!bridge.browser));
}

/**
 * What Home shows first. App-centric (decision 26): the apps; opening one
 * goes straight into it. "files" is the files-first Home from before it,
 * kept as Recent files.
 */
export const HOME_VIEW: "apps" | "files" = "apps";
const AppInfo = lazy(() => import("../components/AppInfo").then((m) => ({ default: m.AppInfo })));

/** The view Home was left on: until a reload, Home comes back to it. */
let lastView: "apps" | "files" = HOME_VIEW;

/**
 * Home: the user's apps (decision 26), and behind Recent files, their files
 * from every host the shell is signed in to and this device, newest first
 * (src/lib/files.ts). `query` filters both by name (the canvas launcher's
 * search, src/canvas/Launcher.tsx).
 */
/** What an install link asks before it installs: the bundle's name and the host it comes from (its publisher). */
function installQuestion(url: string): string {
  let href: URL;
  try {
    href = new URL(url, location.href);
  } catch {
    return `Install the app at ${url}?`;
  }
  const file = href.pathname.replace(/\/+$/, "").split("/").pop() ?? "";
  let name = file;
  try {
    name = decodeURIComponent(file);
  } catch {
    /* left encoded */
  }
  name = name.replace(/\.s?wbn$/i, "") || "this app";
  return `Install ${name} from ${href.host}?\n\nA link asked appOS to install it. Install apps only from publishers you trust.`;
}

export function Dashboard({ query = "" }: { query?: string } = {}) {
  const [view, setViewState] = useState<"apps" | "files">(lastView);
  const setView = (v: "apps" | "files") => {
    lastView = v;
    setViewState(v);
  };
  const [apps, setApps] = useState<Map<string, AppSummary> | null>(null);
  const [liveFiles, setLiveFiles] = useState<LiveFile[]>([]);
  const [liveWorkers, setLiveWorkers] = useState<Map<string, LiveWorkerEntry[]>>(new Map());
  const [trash, setTrash] = useState<Map<string, TrashEntry[]>>(new Map());
  const [others, setOthers] = useState<HostFile[]>([]);
  const [named, setNamed] = useState<Map<string, HostName>>(new Map());
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  /** A file's delete that its host refused: shown under its row, which stays. */
  const [rowError, setRowError] = useState<{ key: string; message: string } | null>(null);
  const [relist, setRelist] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ items: MenuItem[]; label: string; x: number; y: number } | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const closeMenu = useCallback(() => setMenu(null), []);
  // A long press on a phone opens a file's menu, like a right-click; the click that ends it opens nothing.
  const pressed = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const longPress = (open: (x: number, y: number) => void) => ({
    onPointerDown: (e: React.PointerEvent) => {
      pressed.current = false;
      if (e.pointerType !== "touch") return;
      const { clientX: x, clientY: y } = e;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        pressed.current = true;
        open(x, y);
      }, 500);
    },
    onPointerUp: () => window.clearTimeout(timer.current),
    onPointerCancel: () => window.clearTimeout(timer.current),
    onPointerMove: (e: React.PointerEvent) => {
      if (e.pointerType === "touch" && (Math.abs(e.movementX) > 4 || Math.abs(e.movementY) > 4)) window.clearTimeout(timer.current);
    },
  });
  /** A file row's press or hover intent starts its file's frame (src/lib/opening.ts), with the long press's handlers. */
  const pressToOpen = (f: HomeFile, handlers: ReturnType<typeof longPress>) => ({
    ...handlers,
    onPointerMove: (e: React.PointerEvent) => {
      handlers.onPointerMove(e);
      if (e.pointerType === "mouse" && e.buttons === 0 && f.liveFile) hover(f.key, () => f.liveFile?.id);
    },
    onPointerLeave: (e: React.PointerEvent) => {
      if (e.pointerType === "mouse" && e.buttons === 0) unhover(f.key);
    },
    onPointerDown: (e: React.PointerEvent) => {
      handlers.onPointerDown(e);
      if (e.button === 0 && f.liveFile) press(f.key, async () => f.liveFile?.id);
    },
    onPointerCancel: () => {
      handlers.onPointerCancel();
      unhover(f.key);
      unpress(f.key);
    },
  });
  const builtins = builtinApps();
  const tabs = useTabs();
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

  const needsLiveWorkersNow =
    view === "files" || Boolean(query.trim()) || sheet?.kind === "info" || sheet?.kind === "trash";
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

  // Every host's LiveWorkers: after the local Apps grid paints (or immediately when files, trash, search or App info show),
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

  const trashed = useMemo(() => trashFiles([...(apps?.values() ?? [])], trash), [apps, trash]);
  const files = useMemo(
    () => homeFiles([...(apps?.values() ?? [])], liveFiles, liveWorkers, new Set([...hidden, ...trashed.map((t) => t.key)]), others, named),
    [apps, liveFiles, liveWorkers, hidden, trashed, others, named],
  );

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const go = (liveFileId: string) => openWhenReady(liveFileId, () => navigate(`/apps/${liveFileId}`));

  /** An app opened without a file: a file-based app's open tab or start page; any other's home file, else its last-used file, or a new one. */
  const launch = (appId: string) => openApp(appId).then(go, fail);

  // appOS's menu: Open by URL.
  useEffect(() => {
    const show = () => setSheet({ kind: "open-url" });
    window.addEventListener(OPEN_URL, show);
    return () => window.removeEventListener(OPEN_URL, show);
  }, []);

  // /?install=<url> gets an app and opens it (install links), once the person says so: any page can link here.
  const installUrl = params.get("install");
  const handled = useRef(new Set<string>());
  useEffect(() => {
    if (!installUrl) return;
    setParams({}, { replace: true });
    if (handled.current.has(installUrl)) return;
    handled.current.add(installUrl);
    if (!confirm(installQuestion(installUrl))) return;
    installFromUrl(installUrl).then(
      (app) => void openApp(app.id).then(go, fail),
      (e: Error) => setError(`Could not install ${installUrl}: ${e.message}`),
    );
  }, [installUrl, setParams]);

  function openBuiltin(b: Builtin) {
    if (!tabs.some(b.isOwn)) navigate(`/apps/${b.newId()}`);
    else setSheet({ kind: "builtin", app: b.key });
  }

  async function makeNew(appId: string) {
    const app = await getApp(appId);
    if (app) go(await newFile(app));
  }

  /** Deletes a file (after the confirm); a refusal shows under its row. */
  const runDelete = (f: HomeFile) => async () => {
    setRowError(null);
    try {
      await deleteFile(f, eraseAppData);
    } catch (e) {
      setRowError({ key: f.key, message: e instanceof Error ? e.message : String(e) });
      return;
    }
    // Gone from its host: off Home now, and listed again.
    if (f.liveWorker) setLiveWorkers((m) => new Map([...m].map(([k, l]) => [k, l.filter((e) => e.id !== f.liveWorker)])));
    setRelist((n) => n + 1);
  };

  /** Separate: a workspace's files go back on Home one by one; the workspace goes. */
  const runSeparate = async (f: HomeFile) => {
    setRowError(null);
    try {
      await separateWorkspace(f.liveFile!.id, eraseAppData);
    } catch (e) {
      return setRowError({ key: f.key, message: e instanceof Error ? e.message : String(e) });
    }
    setRelist((n) => n + 1);
  };

  /** Delete…: the one confirm, Cancel first. A shared file is only removed from this Home. */
  async function confirmDelete(f: HomeFile) {
    setRowError(null);
    const kind = deleteKind(f);
    if (kind === "remove") return void runDelete(f)();
    if (!(await signedInTo(f.host))) return setRowError({ key: f.key, message: `Sign in to ${hostLabel(f.host)} to delete.` });
    // A file-based app's next New on that host makes it again; any other app makes it as it opens.
    const home = f.home ? (f.app.extension ? ` The next ${f.app.name} file you make there is its home file.` : ` ${f.app.name} makes a new one the next time it opens.`) : "";
    const text = f.workspace
      ? `Only the workspace goes. Its ${f.workspace.length} files stay on their hosts.`
      : kind === "trash"
        ? `It's deleted for good after 30 days. This removes it from ${hostLabel(f.host)} for everyone who has access.`
        : f.liveWorker
          ? `This removes it from ${hostLabel(f.host)} for everyone who has access.`
          : f.liveFile?.live
            ? "It leaves this device. Anyone with its link can still open it."
            : "Its data on this device is deleted. This can't be undone.";
    setSheet({
      kind: "confirm",
      title: kind === "trash" ? `Move ${f.title} to Trash?` : `Delete ${f.title}?`,
      text: text + home,
      action: kind === "trash" ? "Move to Trash" : "Delete",
      run: runDelete(f),
    });
  }

  function fileMenu(f: HomeFile, x: number, y: number) {
    const remove = deleteKind(f) === "remove";
    setMenu({
      label: f.title,
      x,
      y,
      items: [
        ...(f.install ? [] : [{ label: "App info", run: () => setSheet({ kind: "info", appId: f.app.id }) }]),
        ...(f.workspace && f.liveFile ? [{ label: "Separate", run: () => void runSeparate(f) }] : []),
        // A file in the cloud: the shell's Share sheet, the same for every app.
        ...(f.liveWorker && f.host === CLOUD && !f.workspace && !f.install
          ? [{ label: "Share…", run: () => window.dispatchEvent(new CustomEvent(OPEN_SHARE, { detail: { appId: f.app.id, liveWorker: f.liveWorker, title: f.title } })) }]
          : []),
        { separator: !f.install, label: remove ? "Remove from Home" : "Delete…", danger: !remove, run: () => void confirmDelete(f) },
      ],
    });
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

  function confirmRemoveApp(app: AppSummary) {
    setSheet({
      kind: "confirm",
      title: `Remove ${app.name}?`,
      text: "Its files on this device and their data are deleted. Files on your hosts stay there.",
      action: "Remove",
      run: () => removeAppWithFiles(app.id, eraseAppData),
    });
  }

  function appMenuItems(app: AppSummary): MenuItem[] {
    return [
      { label: "New", run: () => void makeNew(app.id).catch(fail) },
      { label: "App info", run: () => setSheet({ kind: "info", appId: app.id }) },
      ...(app.remote
        ? []
        : [{ label: "Download", run: () => void downloadApp(app.id).catch((e: Error) => setError(`Could not save ${app.name}: ${e.message}`)) }]),
      { separator: true, label: "Remove", danger: true, run: () => confirmRemoveApp(app) },
    ];
  }

  const q = query.trim().toLowerCase();
  const matches = (...names: (string | undefined)[]) => !q || names.some((n) => n?.toLowerCase().includes(q));
  const shownFiles = files.filter((f) => matches(f.title, f.app.name));

  const appItems: AppsItem[] = [
    ...[...(apps?.values() ?? [])].map(
      (a): AppsItem => ({
        key: a.id,
        name: a.name,
        icon: a.icon,
        appKey: a.key,
        update: a.updates?.available && releaseLabel(a.updates.available),
        open: () => void launch(a.id),
        press: () => press(a.id, () => findOpen(a.id)),
        unpress: () => unpress(a.id),
        hover: () => hover(a.id, () => findOpen(a.id)),
        unhover: () => unhover(a.id),
        menu: (x, y) => setMenu({ label: a.name, x, y, items: appMenuItems(a) }),
      }),
    ),
    ...builtins.map(
      (b): AppsItem => ({
        key: `builtin:${b.key}`,
        name: b.name,
        icon: b.icon,
        appKey: b.key,
        open: () => openBuiltin(b),
      }),
    ),
    ...(store
      ? [
          {
            key: "store",
            name: "App Store",
            icon: "/icons/store.svg",
            appKey: "store",
            open: () => navigate(`/apps/${STORE_ID}`),
          },
        ]
      : []),
  ].filter((a) => matches(a.name));

  const infoApp = sheet?.kind === "info" ? apps?.get(sheet.appId) : undefined;
  const showFiles = view === "files" || !!q;

  return (
    <div className="home">
      {error && (
        <p className="error home-error" role="alert">
          {error}
        </p>
      )}
      <div className="home-head">
        <h2 id="home-title">{view === "apps" ? "Apps" : "Recent files"}</h2>
        <span className="home-head-actions">
          {trashed.length > 0 && (
            <button type="button" className="ghost home-trash" aria-haspopup="dialog" onClick={() => setSheet({ kind: "trash" })}>
              Trash
            </button>
          )}
          {view === "apps" ? (
            <button type="button" className="ghost home-view" onClick={() => setView("files")}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
                <path d="M8 3.5V8l3 2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.4" />
              </svg>
              Recent files
            </button>
          ) : (
            <button type="button" className="ghost home-view" onClick={() => setView("apps")}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
                {[3, 8, 13].flatMap((x) => [3, 8, 13].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.4" fill="currentColor" />))}
              </svg>
              Apps
            </button>
          )}
        </span>
      </div>
      {/* The apps first; a search (the canvas launcher's "Search apps and files") finds files too.
          It waits for this device's apps: the built-ins alone would show first and then move
          when the apps land ahead of them, under the launcher's arrow keys and Enter. */}
      {(apps || error) && (view === "apps" || q) && appItems.length > 0 && (
        <AppGrid items={appItems} className={view === "apps" ? "home-grid" : "home-found"} />
      )}
      {apps && view === "apps" && !q && apps.size === 0 && <p className="home-empty">No apps yet. Drag an app file here.</p>}
      {apps && showFiles && shownFiles.length === 0 && !(q && appItems.length) && (
        <p className="home-empty">
          {q ? "Nothing matches." : apps.size === 0 ? "No files yet. Drag an app file here." : "No files yet. Open an app."}
        </p>
      )}
      {showFiles && shownFiles.length > 0 && (
        <ul className="files" aria-label={view === "apps" ? "Files" : "Recent files"}>
          {shownFiles.map((f) => (
            <li key={f.key} className="file-row" data-file={f.key} data-host={f.host}>
              <button
                className="file-row-open"
                onClick={(e) => {
                  if (pressed.current) {
                    pressed.current = false;
                    e.preventDefault();
                    return;
                  }
                  void openHomeFile(f).then(go, fail);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  fileMenu(f, e.clientX, e.clientY);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Delete" || (e.key === "Backspace" && e.metaKey)) {
                    e.preventDefault();
                    void confirmDelete(f);
                  }
                }}
                {...pressToOpen(f, longPress((x, y) => fileMenu(f, x, y)))}
              >
                <AppIcon name={f.app.name} icon={f.app.icon} appKey={f.app.key} />
                <span className="file-row-text">
                  <span className="file-row-title">{f.title}</span>
                  <span className="file-row-meta">
                    {[f.title !== f.app.name && f.app.name, f.workspace ? `${f.workspace.length} files` : hostLabel(f.host), f.at !== undefined && ago(f.at)].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </button>
              <button
                className="ghost file-row-more"
                aria-label={`More for ${f.title}`}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  fileMenu(f, r.right - 160, r.bottom + 4);
                }}
              >
                <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
                  <circle cx="3" cy="8" r="1.5" fill="currentColor" />
                  <circle cx="8" cy="8" r="1.5" fill="currentColor" />
                  <circle cx="13" cy="8" r="1.5" fill="currentColor" />
                </svg>
              </button>
              {rowError?.key === f.key && (
                <p className="error file-row-error" role="alert">
                  {rowError.message}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      {menu && <Menu {...menu} onClose={closeMenu} />}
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
      {sheet?.kind === "builtin" &&
        (() => {
          const b = BUILTINS.find((x) => x.key === sheet.app)!;
          return (
            <BuiltinSheet
              name={b.name}
              icon={b.icon}
              subtitle={b.subtitle}
              numbered={b.numbered}
              ids={tabs.filter(b.isOwn)}
              onClose={() => setSheet(null)}
              onOpen={(id) => {
                setSheet(null);
                navigate(`/apps/${id}`);
              }}
              onNew={() => {
                setSheet(null);
                navigate(`/apps/${b.newId()}`);
              }}
            />
          );
        })()}
      {sheet?.kind === "open-url" && (
        <OpenUrlSheet
          onClose={() => setSheet(null)}
          onOpen={async (url) => {
            const g = await openRemoteApp(url);
            go(g.id);
          }}
        />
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
