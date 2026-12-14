import { setFileAddress, tabAt } from "../lib/file-addresses";
import { fileShellError, noLongerOpens, reportOpenRefusal } from "../lib/error-filing";
import { errorMessage } from "../lib/error-reports";
import { lazy, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import {
  getApp,
  listApps,
  onAppsChanged,
  publisherLabel,
  sourceLabel,
  updateApp,
  type AppSummary,
  type InstalledApp,
  type VerifiedSummary,
} from "../lib/apps";
import { OPEN_SHARE, eraseAppData, launch, launchLinks, sandboxOrigin, type AccessProblem, type OpenTiming } from "../lib/sandbox";
import { primeSalt, runsOn } from "../lib/origins";
import { APPS, db, LIVE_FILES, META } from "../lib/db";
import { loadAccount, ownCloudTree, signIn, useAccount, type Account } from "../lib/cloud";
import { CLOUD, parseLiveWorkerId } from "../lib/live-workers/model";
import {
  closeTab,
  getTabInfo,
  getTabPath,
  frameGone,
  frameKept,
  holdAwake,
  isAwake,
  openTab,
  returnStartPath,
  setTabInfo,
  setTabPath,
  syncVisibleTabs,
  takeStartPath,
  useAwakeTabs,
  useTabInfo,
  useTabs,
  type TabInfo,
} from "../lib/tabs";
import { closeSide, sideBack, sideForward, useWindows } from "../lib/windows";
import { can } from "../lib/wm";
import { appForHostFile, appForOpen, updateToFloor, type FloorUpdate } from "../lib/updates";
import { allowedKeys, parseDid } from "../lib/swbn/identity";
import { takeStoreBoot } from "../lib/store-boot";
import { openWhenReady, opened, ready, useOpenings } from "../lib/opening";
import { getLiveFile, liveFileTitle, listLiveFiles, onLiveFilesChanged, removeAppConfirm, removeAppWithFiles, updateLiveFile, type LiveFile } from "../lib/live-files";
import { loadRoles } from "../lib/roles-account";
import { isBuiltinId, isStartId, isStoreId, startId } from "../lib/tab-ids";
import { forgetAiNotNow, frameAllowFor, grantsOf, onPermissionsChanged, requestPermission, type Grants } from "../lib/permissions";
import { appPathIn, appUrl, cleanAppPath } from "../lib/app-url";
import { ErrorBoundary, errorText } from "../components/ErrorBoundary";
import { RenameSheet, StartPane, fileMenuItems } from "../start/StartPane";
import { StorePane } from "../store/StorePane";
import { ConfirmDialog, Menu, type MenuItem } from "../components/HomeSheets";
import { AppIcon } from "../components/AppIcon";
import { deleteFile, deleteQuestion, hostLabel, newFromDialog, type HomeFile } from "../lib/files";
import { loadOwnFiles } from "../lib/app-files";
import { classesOf } from "../lib/picker";

/** Reads a live file, its installed app, permissions and salt in one readonly IndexedDB transaction. */
async function readPaneRecord(id: string): Promise<{
  liveFile?: LiveFile;
  installed?: InstalledApp;
  grants: Grants;
}> {
  const database = await db();
  return new Promise((resolve, reject) => {
    const tx = database.transaction([LIVE_FILES, APPS, META], "readonly");
    let liveFile: LiveFile | undefined;
    let installed: InstalledApp | undefined;
    let allPerms: Record<string, Grants> | undefined;
    let storedSalt: unknown;
    let saltKept: unknown;
    tx.onerror = () => reject(tx.error);
    tx.oncomplete = () => {
      primeSalt(storedSalt, saltKept);
      const grants = (installed?.bundleId ? allPerms?.[installed.bundleId] : undefined) ?? {};
      resolve({ liveFile, installed, grants });
    };
    const meta = tx.objectStore(META);
    const permsReq = meta.get("permissions");
    permsReq.onsuccess = () => {
      allPerms = permsReq.result as Record<string, Grants> | undefined;
    };
    const saltReq = meta.get("origin-salt");
    saltReq.onsuccess = () => {
      storedSalt = saltReq.result;
    };
    const keptReq = meta.get("origin-salt-kept");
    keptReq.onsuccess = () => {
      saltKept = keptReq.result;
    };
    const fileReq = tx.objectStore(LIVE_FILES).get(id);
    fileReq.onsuccess = () => {
      liveFile = fileReq.result as LiveFile | undefined;
      if (!liveFile) return;
      const appReq = tx.objectStore(APPS).get(liveFile.app);
      appReq.onsuccess = () => {
        installed = appReq.result as InstalledApp | undefined;
      };
    };
  });
}

const LiveWorkerOpen = lazy(() => import("./LiveWorkerOpen").then((m) => ({ default: m.LiveWorkerOpen })));

/** The /apps/:id route: selects (or opens) that live file's tab. `id` is a
 * live file id; an app's first live file has the app's id, so links from before
 * live files still open. A LiveWorker id (a host's file, as `appos host new` prints its link) opens that file
 * (LiveWorkerOpen). The app itself runs in AppHost, outside the routes. */
export function AppRoute({ tab }: { tab?: string } = {}) {
  const params = useParams();
  const id = tab ?? params.id;
  if (!tab && id && parseLiveWorkerId(id)) {
    const rest = params["*"];
    return <LiveWorkerOpen key={id} id={id} page={rest ? `/${rest}` : undefined} />;
  }
  return <TabRoute id={id} />;
}

function TabRoute({ id }: { id?: string }) {
  // Before the route paints: its tab shows in the same frame as its pane.
  useLayoutEffect(() => {
    if (!id) return;
    openTab(id);
    // Its pane, if it opened behind what showed (src/lib/opening.ts), is the tab's now.
    opened(id);
    markOpened(id);
  }, [id]);
  return null;
}

/** File `id` showed (its tab selected, or beside in the side window): Home's recent files and opening its app come back to it. */
export function markOpened(id: string) {
  // Built-in tabs (the App Store, start pages) are not live files.
  if (isBuiltinId(id)) return;
  void getLiveFile(id).then((g) => {
    if (g) void updateLiveFile(g.id, { openedAt: Date.now() });
  });
}

/** The id of the app tab the route points at, if any: /apps/<id>, then the page its app is on (src/lib/app-url.ts). */
export function activeAppId(pathname: string): string | undefined {
  return tabAt(pathname)?.id;
}

function tabInfoOf(
  shown: AppSummary,
  liveFile?: LiveFile,
  extra?: { verified?: VerifiedSummary | null; timing?: OpenTiming | null; error?: string | null },
): TabInfo {
  const origin = sandboxOrigin(runsOn(shown));
  const verified = extra?.verified ?? shown.sandbox?.identity;
  const timing = extra?.timing;
  const name = liveFile ? liveFileTitle(liveFile, shown) : shown.name;
  const publisher = publisherLabel({ ...shown, verifiedId: verified?.id }).text;
  return {
    name,
    icon: shown.icon,
    appKey: shown.key,
    error: extra?.error ?? undefined,
    title: [
      name,
      publisher,
      `DID: ${shown.bundleId}`,
      `From: ${sourceLabel(shown)}`,
      `Origin: ${origin}`,
      verified?.keysChanged && "Keys changed since install",
      timing && `Opened in ${timing.ms} ms (${timing.path})`,
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

/** How long a closed or sleeping tab's frame lives on, hidden, before it is removed (AppHost). */
const LINGER_MS = 1200;

/**
 * Open tabs' panes. Only active, side-window, built-in, and recently used
 * ("awake", src/lib/tabs.ts) app tabs keep an iframe mounted; older or idle
 * background app tabs hibernate with zero renderer processes and wake behind
 * what shows when selected. Rendered by Layout so route changes never unmount
 * awake frames.
 */
export function AppHost({ side }: { side?: string }) {
  const tabs = useTabs();
  const awake = useAwakeTabs();
  const rawOpenings = useOpenings();
  const active = activeAppId(useLocation().pathname);
  const navigate = useNavigate();
  const awakeSet = new Set(awake);
  // Files opening or hibernated tabs waking (src/lib/opening.ts): their panes load behind what shows.
  const openings = rawOpenings.filter((id) => id !== active && id !== side && !awakeSet.has(id));
  const openingSet = new Set(openings);

  useLayoutEffect(() => {
    syncVisibleTabs([active, side].filter((id): id is string => Boolean(id)), rawOpenings);
  }, [active, side, rawOpenings]);

  // Tabs of deleted live files close; sleeping tabs keep their header name, icon and tooltip fresh from IndexedDB.
  useEffect(() => {
    const sync = () =>
      void Promise.all([listLiveFiles(), listApps()]).then(([liveFiles, apps]) => {
        const byFile = new Map(liveFiles.map((g) => [g.id, g]));
        const byApp = new Map(apps.map((a) => [a.id, a]));
        for (const t of tabs) {
          if (isBuiltinId(t)) continue;
          const g = byFile.get(t);
          if (!g) {
            closeTab(t);
            // The route's own tab: its pane goes with it, so Home (an /apps/ link from another device, Back onto a
            // deleted file).
            if (activeAppId(window.location.pathname) === t) navigate("/", { replace: true });
            continue;
          }
          if (!isAwake(t) || !getTabInfo(t)) {
            const app = byApp.get(g.app);
            if (app) {
              setTabInfo(t, tabInfoOf(app, g));
            }
          }
        }
      });
    sync();
    const offApps = onAppsChanged(sync);
    const offLiveFiles = onLiveFilesChanged(sync);
    return () => {
      offApps();
      offLiveFiles();
    };
  }, [tabs]);

  // Keep mounted panes in stable DOM insertion order so waking a middle tab from `openings` into `awake` (or dragging
  // tabs to reorder them) never moves a connected <iframe> in the DOM, which would reload it. Include `rawOpenings`
  // until AppRoute's layout effect moves an opening file into `tabs` and clears `opened(id)`.
  const wanted = new Set<string>();
  for (const id of tabs) {
    if (isBuiltinId(id) || id === active || id === side || awakeSet.has(id) || openingSet.has(id)) wanted.add(id);
  }
  for (const id of rawOpenings) wanted.add(id);
  const orderRef = useRef<string[]>([]);
  // A pane that goes (its tab closed or put to sleep) stays mounted, hidden, for LINGER_MS: the app's own autosave
  // (Markdown's, Frame's, half a second after the last edit) runs and commits while its frame is alive. Some browsers
  // (WebKit) drop a write the page starts as its frame is removed.
  const lingering = useRef(new Map<string, number>());
  const [, wake] = useState(0);
  const now = Date.now();
  for (const id of orderRef.current) if (!wanted.has(id) && !lingering.current.has(id)) lingering.current.set(id, now + LINGER_MS);
  for (const [id, until] of lingering.current) {
    // Wanted again in time (its tab reopened): the same frame, so what it still has in flight holds it again.
    if (wanted.has(id)) frameKept(id);
    else if (until <= now) frameGone(id);
    else continue;
    lingering.current.delete(id);
  }
  const mounted = orderRef.current.filter((id) => wanted.has(id) || lingering.current.has(id));
  for (const id of wanted) if (!mounted.includes(id)) mounted.push(id);
  orderRef.current = mounted;
  useEffect(() => {
    if (!lingering.current.size) return;
    const next = Math.min(...lingering.current.values());
    const timer = setTimeout(() => wake((n) => n + 1), Math.max(0, next - Date.now()) + 10);
    return () => clearTimeout(timer);
  });

  return (
    <div className={`app-host${active ? " active" : ""}`} aria-hidden={active ? undefined : true}>
      {mounted.map((id) => (
        <TabPane key={id} id={id} active={id === active || id === side} side={id === side} behind={openingSet.has(id)} />
      ))}
      {openings.length > 0 && <div className="app-cover" />}
      {side && <SideWindow id={side} />}
    </div>
  );
}

/**
 * The side window's place and its bar: the two panes share the width, and
 * the bar has back and forward (the side window's own stack), "open in the
 * main window" and close. The panes stay where AppHost mounted them, so no
 * frame reloads when a file moves beside or back.
 */
function SideWindow({ id }: { id: string }) {
  const navigate = useNavigate();
  const info = useTabInfo(id);
  const steps = can(useWindows(), "side");
  const pane = `.app-host .app-pane[data-app-id="${CSS.escape(id)}"]`;
  return (
    <>
      <style>{`${pane}{left:50%;top:33px;border-left:1px solid var(--border)}.app-host .app-pane.active:not([data-app-id="${CSS.escape(id)}"]){right:50%}`}</style>
      <div className="side-bar" data-side-window={id}>
        <button className="ghost" aria-label="Back" title="Back" disabled={!steps.back} onClick={sideBack}>
          ←
        </button>
        <button className="ghost" aria-label="Forward" title="Forward" disabled={!steps.forward} onClick={sideForward}>
          →
        </button>
        <span className="side-bar-name">{info?.name ?? "…"}</span>
        <button className="ghost" title="Open in the main window" onClick={() => navigate(`/apps/${id}`)}>
          Open here
        </button>
        <button className="ghost" aria-label="Close the side window" title="Close" onClick={closeSide}>
          ✕
        </button>
      </div>
    </>
  );
}

/** One open tab's content: an app's frame, the App Store or an app's start page.
 * `active`: shown. `side`: shown in the side window (src/lib/windows.ts), beside the active tab. `behind`: a file opening (src/lib/opening.ts), its
 * pane laid out and painting under what shows. */
type PaneProps = { id: string; active: boolean; side?: boolean; behind?: boolean };

/** One tab's pane; one that fails to render says so in its place, and the rest of the shell runs on. */
export function TabPane(props: PaneProps) {
  const { id, active, side } = props;
  return (
    <ErrorBoundary
      fallback={(error, reset) => (
        <div className={`app-pane${active ? " active" : ""}${side ? " side" : ""}`} data-app-id={id} inert={!active}>
          <div className="app-message" role="alert">
            <h2>This tab stopped</h2>
            <p>{errorText(error)}</p>
            <button onClick={reset}>Open again</button>
            <Link className="ghost" to="/" onClick={() => closeTab(id)}>
              Close tab
            </Link>
          </div>
        </div>
      )}
    >
      <Pane {...props} />
    </ErrorBoundary>
  );
}

function Pane({ id, active, side, behind }: PaneProps) {
  return isStoreId(id) ? (
    <StorePane id={id} active={active} side={side} />
  ) : isStartId(id) ? (
    <StartPane id={id} active={active} side={side} />
  ) : (
    <AppPane id={id} active={active} side={side} behind={behind} />
  );
}

function AppPane({ id, active, side, behind }: PaneProps) {
  const [app, setApp] = useState<InstalledApp | null | undefined>(undefined);
  /** The installed app as the open found it: its name and icon while a queued update activates. */
  const [installed, setInstalled] = useState<InstalledApp | undefined>(undefined);
  const [liveFile, setLiveFile] = useState<LiveFile | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | undefined>(undefined);
  const [generation, setGeneration] = useState(0);
  const [takeover, setTakeover] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [timing, setTiming] = useState<OpenTiming | null>(null);
  const [identity, setIdentity] = useState<VerifiedSummary | null>(null);
  const [access, setAccess] = useState<AccessProblem | null>(null);
  const account = useAccount();
  const navigate = useNavigate();
  const location = useLocation();
  const frame = useRef<HTMLIFrameElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  // The pane the route names (the main window) shows its app's page in the URL, and
  // follows the URL when back, forward or a link moves it (src/lib/app-url.ts). `at`: the page the app last said it
  // is on (appos:location), cleaned; undefined before it says, or when its path doesn't pass.
  const routed = active && !side;
  const at = useRef<string | undefined>(undefined);
  const restartAt = useRef<string | undefined>(undefined);
  const navigateNow = useRef(navigate);
  navigateNow.current = navigate;
  // The mic, the clipboard and the local network go into the frame only once the app has the grant (frameAllowFor in
  // src/lib/permissions.ts); appos.voice needs no delegation. The app asks for the clipboard when it needs it; an app
  // that declares the local network is asked about as it opens, before it launches, and not again once dismissed (requestPermission).
  // The frame launches once they're read: its allow counts only when it navigates. Grants belong to the signer (`did`),
  // so the frame launches only with the grants of the bundle it runs: an update signed by another key reads (and asks)
  // them afresh, and its frame never gets the old signer's.
  const [held, setHeld] = useState<{ did: string; grants: Grants }>();
  const bundleDid = app?.bundleId;
  const grants = held && held.did === bundleDid ? held.grants : undefined;
  const grantsRead = grants !== undefined;
  const heldDid = held?.did;
  // The person opened the app, or brought its pane back into view (a recent app's pane stays mounted, hidden; Settings
  // is a page of its own): an AI notice they closed may show again. An app's own restart keeps this pane, and its
  // visibility.
  const inSight = active;
  useEffect(() => {
    if (inSight && bundleDid) forgetAiNotNow(bundleDid);
  }, [inSight, bundleDid]);
  useEffect(() => {
    if (!app || !bundleDid) return;
    let cancelled = false;
    const read = () => void grantsOf(bundleDid).then((g) => !cancelled && setHeld({ did: bundleDid, grants: g }));
    // The open read this signer's grants already; another signer (an update) is asked about the local network here.
    if (heldDid !== bundleDid)
      void (app.permissions?.includes("local-network") ? requestPermission(app, "local-network") : Promise.resolve()).then(read);
    const off = onPermissionsChanged((changed) => {
      if (changed === bundleDid) read();
    });
    return () => {
      cancelled = true;
      off();
    };
    // Runs per signer: a new hash under the same key keeps its grants.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundleDid]);

  useEffect(() => {
    let cancelled = false;
    let appId: string | undefined;
    const keep = (a: InstalledApp | undefined) =>
      setApp((current) => (current && a && current.hash === a.hash && current.runsOn === a.runsOn ? current : (a ?? null)));
    // Automatic updates are staged in the background. Only an activation or explicit install changes the hash.
    let opened = false;
    let changed = false;
    const reread = () => void (appId && getApp(appId).then((a) => !cancelled && keep(a)));
    void readPaneRecord(id)
      .then(async ({ liveFile: g, installed: raw, grants: initialGrants }) => {
        if (cancelled) return;
        if (!g) return keep(undefined);
        appId = g.app;
        // A host's file of an app with no update feed: the build the host names first (appForHostFile).
        const base = raw && g.kind === "cloud" && g.actor && !g.actors ? await appForHostFile(raw, g.actor) : raw;
        if (cancelled) return;
        if (base?.updates?.pending) {
          setLiveFile(g);
          setInstalled(base);
        }
        const readyApp = base ? await appForOpen(g.app, base) : undefined;
        if (cancelled) return;
        let finalGrants = initialGrants;
        if (readyApp && readyApp.bundleId !== base?.bundleId) {
          finalGrants = await grantsOf(readyApp.bundleId);
        }
        if (readyApp?.permissions?.includes("local-network")) {
          await requestPermission(readyApp, "local-network");
          if (cancelled) return;
          finalGrants = await grantsOf(readyApp.bundleId);
          if (cancelled) return;
        }
        setLiveFile(g);
        if (base) setInstalled(base);
        if (readyApp) setHeld({ did: readyApp.bundleId, grants: finalGrants });
        keep(readyApp);
        opened = true;
        if (changed) reread();
      })
      .catch((e: Error) => {
        if (cancelled) return;
        setError(e.message);
        // Read or update failed before the frame launched: a refusal too (launch files its own). Before the file named
        // its app, or with the app unreadable, it is the shell's own.
        const shell = () => fileShellError("open-failed", errorMessage(e));
        if (!appId) return shell();
        getApp(appId).then((a) => (a ? reportOpenRefusal(a, (e as { code?: unknown }).code, e.message, id) : shell()), shell);
      });
    // A push or promote can replace the bundle while the app is open: reload.
    const offApps = onAppsChanged(() => {
      if (opened) reread();
      else changed = true;
    });
    // A renamed live file shows its new title.
    const offLiveFiles = onLiveFilesChanged(() => void getLiveFile(id).then((g) => !cancelled && g && setLiveFile(g)));
    return () => {
      cancelled = true;
      offApps();
      offLiveFiles();
    };
  }, [id]);

  useEffect(() => {
    if (!app || !slot.current || !grantsRead) return;
    const allow = frameAllowFor(app.permissions, grants, app.apis);
    const early = takeover ? undefined : takeStoreBoot(slot.current, app, allow);
    const iframe = early?.iframe ?? document.createElement("iframe");
    iframe.className = "app-frame";
    iframe.title = app.name;
    iframe.referrerPolicy = "no-referrer";
    iframe.allow = allow;
    if (!early) slot.current.append(iframe);
    frame.current = iframe;
    setError(null);
    setErrorCode(undefined);
    setLoaded(false);
    setTiming(null);
    setIdentity(null);
    setAccess(null);
    const run = takeover;
    setTakeover(false);
    // A share link's landing, else the page the URL names (a reload, a copied link), else the page this tab was last on
    // before hibernating or reloading. After appos.restart(), the page the app was on.
    const linked = restartAt.current === undefined ? takeStartPath(id) : undefined;
    const startPath =
      restartAt.current ??
      linked ??
      (routed ? appPathIn(window.location.pathname, window.location.search, window.location.hash) : undefined) ??
      getTabPath(id);
    restartAt.current = undefined;
    at.current = undefined;
    let ran = false;
    const stop = launch(
      iframe,
      app,
      {
        onError: (message, code) => {
          setError(message);
          setErrorCode(code);
        },
        onAppLoaded: (t) => {
          ran = true;
          setTiming(t);
          setLoaded(true);
        },
        onHide: () => setLoaded(false),
        onIdentity: setIdentity,
        onAccess: setAccess,
        onLocation: (path) => {
          at.current = cleanAppPath(path);
          setTabPath(id, at.current);
          showInUrl(id, at.current, navigateNow.current);
        },
        // The new frame's allow is read as it loads: the grants first, as they are now.
        onRestart: () =>
          void grantsOf(app.bundleId).then((now) => {
            restartAt.current = at.current;
            setHeld({ did: app.bundleId, grants: now });
            setGeneration((g) => g + 1);
          }),
      },
      { takeover: run, startPath, liveFile, early, paints: true, hold: () => holdAwake(id) },
    );
    return () => {
      // Remove the iframe first so its pagehide handler flushes pending writes before launch() drains its data ports.
      iframe.remove();
      frame.current = null;
      stop();
      // Closed before the app ran (a share link reopening its tab): the next launch lands on the link instead. Only a
      // link's path goes back; one from the URL or the tab's memory is read again by the next launch.
      if (linked && !ran) returnStartPath(id, linked);
    };
    // `takeover` is read once per launch; a generation bump starts it. A changed grant waits for the next launch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app, generation, grantsRead]);

  useEffect(() => {
    frame.current?.classList.toggle("loaded", loaded && !error);
  }, [loaded, error]);

  // Opening behind what shows (src/lib/opening.ts): the open goes on once the app has painted, or has something to say.
  // A frame kept (a sleeping tab's lingering one, chosen again) is ready already: its new open is told so at once.
  const settled = loaded || !!error || app === null;
  useEffect(() => {
    if (settled) ready(id);
  }, [id, settled, behind]);

  // The app the route shows takes the keyboard once it's there.
  useEffect(() => {
    if (routed && loaded && !error) frame.current?.focus({ preventScroll: true });
  }, [routed, loaded, error]);

  // A grant change applies on the next navigation without restarting a running app.
  useEffect(() => {
    if (app && frame.current && grants) frame.current.allow = frameAllowFor(app.permissions, grants, app.apis);
  }, [app, grants]);

  // The URL moved (back or forward, a tab's link): a page it names goes to the app, which moves as for its own back
  // (appos:navigate); the file's URL alone shows where the app is.
  useEffect(() => {
    if (!routed || !app || at.current === undefined) return;
    setTabPath(id, at.current);
    const wanted = appPathIn(location.pathname, location.search, location.hash);
    if (wanted === undefined) showInUrl(id, at.current, navigate);
    else if (wanted !== at.current) frame.current?.contentWindow?.postMessage({ type: "appos:navigate", path: wanted }, sandboxOrigin(runsOn(app)));
  }, [routed, app, id, location.pathname, location.search, location.hash, navigate]);

  // What the header tab shows: name, icon and tooltip. While a queued update activates, the installed
  // app's.
  const shown = app ?? installed;
  const verified = identity ?? shown?.sandbox?.identity;
  // A cloud file's tab shows its own address (src/lib/file-addresses.ts), once the cloud names it.
  const actor = liveFile?.actor;
  const extension = shown?.extension;
  useEffect(() => {
    if (!actor || parseLiveWorkerId(actor)?.host !== CLOUD) return;
    let dead = false;
    void ownCloudTree().then(({ named }) => {
      const path = named.get(actor)?.path;
      if (dead || !path) return;
      const shownPath = extension && !path.toLowerCase().endsWith(`.${extension.toLowerCase()}`) ? `${path}.${extension}` : path;
      setFileAddress(id, { path, shown: shownPath });
      showInUrl(id, at.current, navigateNow.current);
    });
    return () => {
      dead = true;
    };
  }, [id, actor, extension]);
  useEffect(() => {
    if (!shown) return;
    setTabInfo(id, tabInfoOf(shown, liveFile, { verified, timing, error }));
  }, [id, shown, liveFile, timing, verified, error]);

  return (
    <div
      className={`app-pane${active ? " active" : ""}${side ? " side" : ""}${behind ? " behind" : ""}`}
      data-app-id={id}
      inert={!active}
    >
      {app === null ? (
        <div className="app-message">
          <p>This file is no longer here.</p>
          <Link className="ghost" to="/" onClick={() => closeTab(id)}>
            Close tab
          </Link>
        </div>
      ) : error && app && errorCode === "below-floor" ? (
        <TooOld app={app} actor={liveFile?.actor} detail={error} onUpdated={() => setGeneration((g) => g + 1)} />
      ) : error && app && noLongerOpens(errorCode) ? (
        <NoLongerOpens app={app} detail={error} />
      ) : error ? (
        <div className="app-message" role="alert">
          <h2>{app?.name ?? "This app"} can't open</h2>
          <p>{error}</p>
          {errorCode === "keys-changed" && (
            <button
              className="danger"
              onClick={() => {
                if (!confirm(`Replace ${app?.name ?? "this app"} with the version signed by the new key? Its data on this device will be erased.`)) return;
                setTakeover(true);
                setGeneration((g) => g + 1);
              }}
            >
              Replace and erase data
            </button>
          )}
        </div>
      ) : (
        !loaded && (
          <div className="app-message app-loading" role="status">
            Opening {shown?.name ?? "app"}…
          </div>
        )
      )}
      {/* Only for apps that make files: an app without any (Files) has nothing to name or share, and its start page
          would offer a New that makes needless copies. */}
      {app && liveFile && (app.extension || classesOf(app).length > 0) && <FileBar app={app} liveFile={liveFile} />}
      {app && access && (
        <AccessBar
          problem={access}
          account={account}
          file={liveFile ? liveFileTitle(liveFile, app) : app.name}
          onSignIn={() => signIn(launchLinks.get(id) ?? `/apps/${id}`)}
          onSwitch={() => navigate("/accounts")}
          onRetry={() => void loadAccount(true).then(() => setGeneration((g) => g + 1))}
        />
      )}
      <div ref={slot} style={{ display: "contents" }} />
    </div>
  );
}

/**
 * The open file's bar, over the app: the app (back to its start page, to pick or make another file), the file's name
 * and where it's stored, and Share for a file in the appOS cloud (the shell's one Share sheet, as appos.share opens
 * it). The name opens the file's menu, the start page's own: Rename, Delete; + makes another file of the app, as the
 * start page's New does. One quiet row, so the app below keeps the room.
 */
function FileBar({ app, liveFile }: { app: InstalledApp; liveFile: LiveFile }) {
  const navigate = useNavigate();
  const title = liveFileTitle(liveFile, app);
  const worker = liveFile.kind === "cloud" && !liveFile.actors && liveFile.actor ? parseLiveWorkerId(liveFile.actor) : undefined;
  const where = liveFile.actors ? `${liveFile.actors.length} files` : worker ? hostLabel(worker.host) : liveFile.live ? "Shared by link" : "This device";
  const share = worker?.host === CLOUD && liveFile.actor;

  // The file as the start page lists it, which Rename and Delete work on; none for one that isn't the person's to
  // list (opened by a link), and then the name is plain text.
  const [file, setFile] = useState<HomeFile | undefined>(undefined);
  useEffect(() => {
    let current = true;
    const load = () =>
      void loadOwnFiles(app).then(
        (own) => current && setFile(own.find((o) => o.file.liveFile?.id === liveFile.id)?.file),
        () => current && setFile(undefined),
      );
    load();
    const off = onLiveFilesChanged(load);
    return () => {
      current = false;
      off();
    };
  }, [app, liveFile.id]);

  const [menu, setMenu] = useState<{ label: string; items: MenuItem[]; x: number; y: number } | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; text: string; action: string; run: () => Promise<void> } | null>(null);
  const [renaming, setRenaming] = useState<HomeFile | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const why = (e: unknown) => setProblem(e instanceof Error ? e.message : String(e));

  // New, as the app's start page offers it: the new file opens in its own tab, and this one stays open.
  const [making, setMaking] = useState(false);
  function newOne() {
    setProblem(null);
    setMaking(true);
    newFromDialog(app)
      .then((made) => made && openWhenReady(made, () => navigate(`/apps/${made}`)))
      .catch(why)
      .finally(() => setMaking(false));
  }

  async function askDelete(f: HomeFile) {
    setProblem(null);
    const del = async () => {
      try {
        await deleteFile(f, eraseAppData);
        // The file is gone: its tab closes, and the app's start page shows what's left.
        closeTab(liveFile.id);
        void navigate(`/apps/${startId(app.id)}`);
      } catch (e) {
        why(e);
      }
    };
    const ask = await deleteQuestion(f);
    if (!ask) return void del();
    if ("refused" in ask) return setProblem(ask.refused);
    setConfirm({ ...ask, run: del });
  }

  return (
    <div className="file-bar">
      <button type="button" className="file-bar-app" onClick={() => navigate(`/apps/${startId(app.id)}`)} title={`All ${app.name} files`}>
        <AppIcon name={app.name} icon={app.icon} appKey={app.key} />
        <span>{app.name}</span>
      </button>
      <span className="file-bar-sep" aria-hidden>
        /
      </span>
      {file ? (
        <button
          type="button"
          className="file-bar-file"
          aria-haspopup="menu"
          aria-expanded={!!menu}
          title="Rename or delete"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ label: title, x: r.left, y: r.bottom + 4, items: fileMenuItems(file, () => setRenaming(file), () => void askDelete(file)) });
          }}
        >
          <span className="file-bar-title">{title}</span>
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M7 10l5 5 5-5" />
          </svg>
        </button>
      ) : (
        <span className="file-bar-title">{title}</span>
      )}
      {problem ? (
        <span className="file-bar-where file-bar-problem" role="alert">
          {problem}
        </span>
      ) : (
        <span className="file-bar-where">{where}</span>
      )}
      <button type="button" className="file-bar-new" disabled={making} onClick={newOne} aria-label={`New ${app.name} file`} title={`New ${app.name} file`}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
      {share && (
        <button type="button" className="file-bar-share" onClick={() => window.dispatchEvent(new CustomEvent(OPEN_SHARE, { detail: { appId: app.id, liveWorker: share, title } }))}>
          Share
        </button>
      )}
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
      {confirm && (
        <ConfirmDialog
          title={confirm.title}
          text={confirm.text}
          action={confirm.action}
          onClose={() => setConfirm(null)}
          onConfirm={() => {
            const go = confirm.run;
            setConfirm(null);
            void go();
          }}
        />
      )}
      {renaming && <RenameSheet file={renaming} onClose={() => setRenaming(null)} onDone={() => setRenaming(null)} />}
    </div>
  );
}

/**
 * An installed app that can no longer open (error-filing.ts noLongerOpens): its publisher retired it, or its signature
 * can't be checked. The person can only remove it, so that's what's offered; the check's words (a re-sign hint) show
 * only to a developer: developer mode, or an app from `appos dev`.
 */
function NoLongerOpens({ app, detail }: { app: InstalledApp; detail: string }) {
  const [dev, setDev] = useState(app.id.startsWith("dev-"));
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    let live = true;
    loadRoles().then((r) => live && r?.devMode && setDev(true), () => {});
    return () => {
      live = false;
    };
  }, []);
  const [asking, setAsking] = useState<{ title: string; text: string; action: string; local: string[] }>();
  // Removing erases the app's origin in a hidden sandbox frame first, which can take many seconds (its companion
  // origin alone may take 10): the button says so meanwhile, or a closed dialog over an unchanged page reads as a
  // Remove that did nothing.
  const [removing, setRemoving] = useState(false);
  const ask = () => removeAppConfirm(app).then(setAsking, (e: unknown) => setFailed(shownError(e)));
  const remove = async () => {
    const local = asking?.local;
    setAsking(undefined);
    setFailed(undefined);
    setRemoving(true);
    const started = performance.now();
    const seconds = () => Math.round((performance.now() - started) / 1000);
    try {
      await removeAppWithFiles(app.id, eraseAppData, local);
      if (seconds() >= 5) fileShellError("remove-slow", `Removing an app that can no longer open took ${seconds()} s`);
    } catch (e) {
      setFailed(shownError(e));
      fileShellError("remove-failed", `Removing an app that can no longer open failed (${removeFailure(e)}) after ${seconds()} s`);
    } finally {
      setRemoving(false);
    }
  };
  return (
    <div className="app-message" role="status" data-no-longer-opens>
      <h2>{app.name} can no longer open</h2>
      <p>Its publisher retired it, or this copy can't be checked anymore. You can remove it from this device.</p>
      {dev && <p>{detail}</p>}
      {failed && <p role="alert">{failed}</p>}
      <button className="danger" disabled={removing} aria-busy={removing} onClick={() => void ask()}>
        {removing ? `Removing ${app.name}…` : `Remove ${app.name}`}
      </button>
      {asking && <ConfirmDialog title={asking.title} text={asking.text} action={asking.action} onClose={() => setAsking(undefined)} onConfirm={() => void remove()} />}
    </div>
  );
}

/**
 * An installed app whose build is below the floor its DID document sets now (boot.ts keepFloor, code "below-floor"). When
 * any source the shell updates from (its feed, its file's host, the cloud) has a build at or above that floor, the
 * person updates it (installed, then opened); only when every source answered and none does is it an app that can no
 * longer open, with Remove (NoLongerOpens). A source that couldn't be asked keeps Update, which asks again.
 */
function TooOld({ app, actor, detail, onUpdated }: { app: InstalledApp; actor?: string; detail: string; onUpdated: () => void }) {
  const [state, setState] = useState<"checking" | "update" | "updating" | "none">("checking");
  const [failed, setFailed] = useState<string>();
  const found = useRef<FloorUpdate>(undefined);
  const look = async () => {
    const r = await updateToFloor(app, await didFloor(app.bundleId), actor);
    found.current = r;
    return r;
  };
  useEffect(() => {
    let live = true;
    void look().then((r) => {
      if (!live) return;
      setState(r.status === "updated" ? "updating" : r.status === "none" ? "none" : "update");
      if (r.status === "unknown") setFailed(`Couldn't check for an update to ${app.name}. Try again in a moment.`);
      if (r.status === "updated") onUpdated();
      // App info keeps what this found: an update to take, or an app that can no longer open. A source that couldn't
      // be asked leaves it as the boot said ("too old to open"): the next open asks again.
      else if (r.status !== "unknown") void updateApp(app.id, { problem: r.status === "found" ? `This version of ${app.name} is too old to open. Update it.` : `${app.name} can no longer open.` }).catch(() => {});
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.id]);
  if (state === "none") return <NoLongerOpens app={app} detail={detail} />;
  const update = async () => {
    setState("updating");
    setFailed(undefined);
    // Asked again when the first look didn't get through.
    const source = found.current?.status === "found" ? found.current : await look().catch((): FloorUpdate => ({ status: "unknown" }));
    if (source.status === "updated") return onUpdated();
    if (source.status === "none") return setState("none");
    const r = source.status === "found" ? await source.install().catch((e: unknown): { status: "failed"; error: string } => ({ status: "failed", error: errorMessage(e) })) : undefined;
    if (r?.status === "updated") return onUpdated();
    found.current = undefined;
    // That source had nothing newer after all (a host's build is named by URL only): ask the rest again.
    if (r?.status === "none") {
      const again = await look().catch((): FloorUpdate => ({ status: "unknown" }));
      if (again.status === "none") return setState("none");
    }
    setFailed(r?.status === "failed" ? r.error : `${app.name} didn't update. Try again in a moment.`);
    setState("update");
  };
  return (
    <div className="app-message" role="status" data-too-old>
      <h2>This version of {app.name} is too old to open</h2>
      <p>Update it to keep using it.</p>
      {failed && <p role="alert">{failed}</p>}
      <button disabled={state !== "update"} aria-busy={state !== "update"} onClick={() => void update()}>
        {state === "checking" ? "Checking for updates…" : state === "updating" ? `Updating ${app.name}…` : "Update"}
      </button>
    </div>
  );
}

/** The floor `did`'s document sets, read from its publisher as the sandbox reads it (allowedKeys). */
async function didFloor(did: string): Promise<number | undefined> {
  const id = parseDid(did);
  return id && id.method !== "key" ? (await allowedKeys(id)).floor : undefined;
}

/**
 * Why a remove failed, in the report's fixed words: "timeout" (the sandbox frame didn't answer in 30 s), "refused/<code>"
 * (the sandbox answered with an error; codes are its own fixed strings), "files-changed", "erase" (the erase failed
 * in the shell, before or after the frame), or "other".
 */
function removeFailure(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  if (code === "no-sandbox") return "timeout";
  if (code === "files-changed" || code === "erase") return code;
  return typeof code === "string" && /^[a-z][a-z-]{0,39}$/.test(code) ? `refused/${code}` : "other";
}

/** What a failed remove says: its error's words, or a sentence when it threw something else. */
const shownError = (e: unknown) => (e instanceof Error && e.message ? e.message : "Couldn't remove it. Try again.");

/**
 * Puts the app's page `path` in the URL in place of what's there (no history entry: the app's own move made one), while
 * the URL names file `id`. Read from the address bar itself, not a render: a page that reports as the person leaves
 * (its first load, as they go Home) must not take the URL back.
 */
function showInUrl(id: string, path: string | undefined, navigate: ReturnType<typeof useNavigate>) {
  const { pathname, search, hash } = window.location;
  if (activeAppId(pathname) !== id) return;
  const url = appUrl(id, path ?? "/", new URLSearchParams(search).get("side") ?? undefined);
  if (url !== pathname + search + hash) void navigate(url, { replace: true });
}

/**
 * What's wrong with the person's access to the file the frame runs, said over it at once, with the one thing to do
 * (AUI-323: a signed-out window or a second account just sat there). Static text, no spinner; gone once a call
 * gets through.
 */
function AccessBar({
  problem,
  account,
  file,
  onSignIn,
  onSwitch,
  onRetry,
}: {
  problem: AccessProblem;
  account: Account;
  file: string;
  onSignIn: () => void;
  onSwitch: () => void;
  onRetry: () => void;
}) {
  const user = account.status === "signed-in" ? account.user : undefined;
  const who = user?.name && user.email ? `${user.name} (${user.email})` : (user?.name ?? user?.email ?? "another account");
  const [text, action, act] =
    problem === "signed-out"
      ? ["You're signed out of appOS.", "Sign in", onSignIn]
      : problem === "sign-in-required"
        ? ["Sign in to use this app.", "Sign in", onSignIn]
      : problem === "not-member"
          ? [`You're signed in as ${who}, who isn't on ${file}.`, "Switch account", onSwitch]
          : ["appOS can't reach your account right now. It keeps trying.", "Try again", onRetry];
  return (
    <div className="app-access" role="status" data-access={problem}>
      <span>{text}</span>
      <button type="button" onClick={act}>
        {action}
      </button>
    </div>
  );
}
