import { fileRemoveFailed } from "../lib/error-filing";
import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { Invited } from "../components/Invited";
import { useNavigate } from "react-router";
import { AppIcon } from "../components/AppIcon";
import { ago } from "appos-ui/ago";
import {
  AppGrid,
  ConfirmDialog,
  Menu,
  OPEN_URL,
  OpenUrlSheet,
  TrashSheet,
  type AppsItem,
  type MenuItem,
  useLongPress,
} from "../components/HomeSheets";
import { openRemoteApp } from "../lib/remote-apps";
import { downloadApp, getApp, listApps, onAppsChanged, type AppSummary } from "../lib/apps";
import { useStoreAccess } from "../lib/catalog";
import { useAccount, type CloudTrashed } from "../lib/cloud";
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
import { hiddenLiveWorkers, listLiveFiles, onLiveFilesChanged, removeAppConfirm, removeAppWithFiles, separateWorkspace, type LiveFile } from "../lib/live-files";
import { OPEN_HISTORY, OPEN_SHARE, eraseAppData } from "../lib/sandbox";
import { hover, openWhenReady, press, unhover, unpress } from "../lib/opening";
import { CLOUD, TRASH_DAYS } from "../lib/live-workers/model";
import { releaseLabel } from "../lib/swbn/release";
import { BUILTIN_APPS, STORE_ID } from "../lib/tab-ids";

type Sheet =
  | { kind: "info"; appId: string }
  | { kind: "open-url" }
  | { kind: "trash" }
  | { kind: "confirm"; title: string; text: string; action: string; run: () => Promise<void> };

const sheetKeys = new WeakMap<object, number>();
let sheetCount = 0;
const sheetKey = (s: object) => sheetKeys.get(s) ?? (sheetKeys.set(s, ++sheetCount), sheetCount);

const AppInfo = lazy(() => import("../components/AppInfo").then((m) => ({ default: m.AppInfo })));

/** The view Home was left on (the apps first, then Recent files): until a reload, Home comes back to it. */
let lastView: "apps" | "files" = "apps";

/**
 * Home: the user's apps, and behind Recent files, their files
 * from every host the shell is signed in to and this device, newest first
 * (src/lib/files.ts).
 */
export function Dashboard() {
  const [view, setViewState] = useState<"apps" | "files">(lastView);
  const setView = (v: "apps" | "files") => {
    lastView = v;
    setViewState(v);
  };
  const [apps, setApps] = useState<Map<string, AppSummary> | null>(null);
  const [liveFiles, setLiveFiles] = useState<LiveFile[]>([]);
  const [liveWorkers, setLiveWorkers] = useState<Map<string, LiveWorkerEntry[]>>(new Map());
  const [trash, setTrash] = useState<Map<string, TrashEntry[]>>(new Map());
  const [trashElsewhere, setTrashElsewhere] = useState<CloudTrashed[]>([]);
  const [others, setOthers] = useState<HostFile[]>([]);
  const [named, setNamed] = useState<Map<string, HostName>>(new Map());
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  /** A file's delete that its host refused: shown under its row, which stays. */
  const [rowError, setRowError] = useState<{ key: string; message: string } | null>(null);
  const [relist, setRelist] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ items: MenuItem[]; label: string; x: number; y: number } | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const navigate = useNavigate();
  const closeMenu = useCallback(() => setMenu(null), []);
  // A long press on a phone opens a file's menu, like a right-click.
  const longPress = useLongPress();
  /** A file row's press or hover intent starts its file's frame (src/lib/opening.ts), with the long press's handlers. */
  const pressToOpen = (f: HomeFile, handlers: ReturnType<typeof longPress.handlers>) => ({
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
    view === "files" || sheet?.kind === "info" || sheet?.kind === "trash";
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

  // appOS's menu: Open by URL.
  useEffect(() => {
    const show = () => setSheet({ kind: "open-url" });
    window.addEventListener(OPEN_URL, show);
    return () => window.removeEventListener(OPEN_URL, show);
  }, []);

  async function makeNew(appId: string) {
    // Made either way; opened only when the person is still where they asked.
    const open = goFromHere();
    const app = await getApp(appId);
    if (app) open(await newFile(app));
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
        ? `It's deleted for good after ${TRASH_DAYS} days. This removes it from ${hostLabel(f.host)} for everyone who has access.`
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
        // A file in the cloud: the shell's Share and History sheets, the same for every app.
        ...(f.liveWorker && f.host === CLOUD && !f.workspace && !f.install
          ? [
              { label: "Share…", run: () => window.dispatchEvent(new CustomEvent(OPEN_SHARE, { detail: { appId: f.app.id, liveWorker: f.liveWorker, title: f.title } })) },
              { label: "History…", run: () => window.dispatchEvent(new CustomEvent(OPEN_HISTORY, { detail: { appId: f.app.id, liveWorker: f.liveWorker, title: f.title } })) },
            ]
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

  function appMenuItems(app: AppSummary): MenuItem[] {
    return [
      { label: "New", run: () => void makeNew(app.id).catch(fail) },
      { label: "App info", run: () => setSheet({ kind: "info", appId: app.id }) },
      ...(app.remote
        ? []
        : [{ label: "Download", run: () => void downloadApp(app.id).catch((e: Error) => setError(`Could not save ${app.name}: ${e.message}`)) }]),
      { separator: true, label: "Remove", danger: true, run: () => void confirmRemoveApp(app).catch(fail) },
    ];
  }

  const shownFiles = files;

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
    ...(store
      ? [
          {
            key: "store",
            ...BUILTIN_APPS.store,
            open: () => navigate(`/apps/${STORE_ID}`),
          },
        ]
      : []),
  ];

  const infoApp = sheet?.kind === "info" ? apps?.get(sheet.appId) : undefined;
  const showFiles = view === "files";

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
      <Invited account={account} onAccepted={() => setRelist((n) => n + 1)} />
      {/* It waits for this device's apps: the App Store alone would show first and then move when the apps land ahead of it. */}
      {(apps || error) && view === "apps" && appItems.length > 0 && (
        <AppGrid items={appItems} className="home-grid" />
      )}
      {apps && view === "apps" && apps.size === 0 && <p className="home-empty">No apps yet. Drag an app file here.</p>}
      {apps && showFiles && shownFiles.length === 0 && (
        <p className="home-empty">
          {apps.size === 0 ? "No files yet. Drag an app file here." : "No files yet. Open an app."}
        </p>
      )}
      {showFiles && shownFiles.length > 0 && (
        <ul className="files" aria-label="Recent files">
          {shownFiles.map((f) => (
            <li key={f.key} className="file-row" data-file={f.key} data-host={f.host}>
              <button
                className="file-row-open"
                onClick={(e) => {
                  if (longPress.swallowClick()) return e.preventDefault();
                  void openHomeFile(f).then(goFromHere(), fail);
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
                {...pressToOpen(f, longPress.handlers((x, y) => fileMenu(f, x, y)))}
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
