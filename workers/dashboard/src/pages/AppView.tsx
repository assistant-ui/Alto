import { setFileAddress, tabAt } from "../lib/file-addresses";
import { fileRemoveFailed, fileShellError, noLongerOpens, reportOpenRefusal } from "../lib/error-filing";
import { errorMessage } from "../lib/error-reports";
import { publisherLabel } from "../lib/publisher";
import { lazy, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import {
  getApp,
  listApps,
  onAppsChanged,
  sourceLabel,
  updateApp,
  type AppSummary,
  type InstalledApp,
  type VerifiedSummary,
} from "../lib/apps";
import { eraseAppData, launch, launchLinks, openSettings, sandboxOrigin, type AccessProblem, type OpenTiming } from "../lib/sandbox";
import { primeSalt, runsOn } from "../lib/origins";
import { APPS, db, LIVE_FILES, META } from "../lib/db";
import { loadAccount, ownCloudTree, useAccount, type Account } from "../lib/cloud";
import { signIn } from "../lib/sign-in";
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
import { opened, ready, useOpenings } from "../lib/opening";
import { movesIn } from "../lib/moves-in";
import { getLiveFile, liveFileTitle, listLiveFiles, onLiveFilesChanged, removeAppConfirm, removeAppWithFiles, updateLiveFile, type LiveFile } from "../lib/live-files";
import { isStartId } from "../lib/tab-ids";
import { forgetAiNotNow, frameAllowFor, grantsOf, onPermissionsChanged, requestPermission, withFileNetwork, type Grants } from "../lib/permissions";
import { fileOnLocalNetwork } from "../lib/live-workers/saved-hosts";
import { appUrl, cleanAppPath, moveFor, pageAt, pageStep } from "../lib/app-url";
import { ErrorBoundary, errorText } from "../components/ErrorBoundary";
import { StartPane } from "../start/StartPane";
import { ConfirmDialog } from "../components/HomeSheets";
import { ForkButton } from "../components/ForkButton";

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
  // Start pages are not live files.
  if (isStartId(id)) return;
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
      timing && `Opened in ${timing.ms} ms (${timing.path})`,
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

/** How long a closed or sleeping tab's frame lives on, hidden, before it is removed (AppHost). */
const LINGER_MS = 1200;

/**
 * Open tabs' panes. Only active, side-window, start-page, and recently used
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
          if (isStartId(t)) continue;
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
    if (isStartId(id) || id === active || id === side || awakeSet.has(id) || openingSet.has(id)) wanted.add(id);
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

/** One open tab's content: an app's frame or an app's start page.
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
  return isStartId(id) ? <StartPane id={id} active={active} side={side} /> : <AppPane id={id} active={active} side={side} behind={behind} />;
}

function AppPane({ id, active, side, behind }: PaneProps) {
  const [app, setApp] = useState<InstalledApp | null | undefined>(undefined);
  /** The installed app as the open found it: its name and icon while a queued update activates. */
  const [installed, setInstalled] = useState<InstalledApp | undefined>(undefined);
  const [liveFile, setLiveFile] = useState<LiveFile | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | undefined>(undefined);
  const [generation, setGeneration] = useState(0);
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
  // The app's own history state on that page, and whether the shell owns the page's history: the pane the route names
  // does (inject.ts appos:own-history), so each in-app step is a step of the shell's that names its page (showInUrl).
  const atState = useRef<unknown>(null);
  const ownsHistory = useRef(routed);
  ownsHistory.current = routed;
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
  // The file is on a host on the person's own network: the frame gets the local network (withFileNetwork).
  const [fileNetwork, setFileNetwork] = useState(false);
  const bundleDid = app?.bundleId;
  const grants = held && held.did === bundleDid ? held.grants : undefined;
  const grantsRead = grants !== undefined;
  const heldDid = held?.did;
  // The person opened the app, or brought its pane back into view (a recent app's pane stays mounted, hidden): an AI or
  // Connect notice they closed may show again. An app's own restart keeps this pane, and its visibility.
  const inSight = active;
  useEffect(() => {
    if (inSight && bundleDid) forgetAiNotNow(bundleDid);
  }, [inSight, bundleDid]);
  // An app that lists "notifications" in appos.apis is asked, as it comes into view, whether its notices may reach the
  // person's devices (src/lib/push.ts): signed in only, and only while there's no answer (requestPermission). It runs
  // meanwhile.
  const notifies = !!app?.apis?.includes("notifications");
  useEffect(() => {
    if (inSight && notifies && app) void requestPermission(app, "notifications");
    // Per signer and each time it comes into view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inSight, notifies, bundleDid]);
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
        const onNetwork = await fileOnLocalNetwork(g.actor);
        if (cancelled) return;
        setFileNetwork(onNetwork);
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
    const allow = withFileNetwork(frameAllowFor(app.permissions, grants, app.apis), fileNetwork);
    const early = takeStoreBoot(slot.current, app, allow);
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
    // A share link's landing, else the page the URL names (a reload, a copied link), else the page this tab was last on
    // before hibernating or reloading. After appos.restart(), the page the app was on.
    const linked = restartAt.current === undefined ? takeStartPath(id) : undefined;
    const startPath =
      restartAt.current ??
      linked ??
      (routed ? pageAt(id, { pathname: window.location.pathname, search: window.location.search, hash: window.location.hash, state: (window.history.state as { usr?: unknown } | null)?.usr })?.path : undefined) ??
      getTabPath(id);
    restartAt.current = undefined;
    at.current = undefined;
    atState.current = null;
    const origin = sandboxOrigin(runsOn(app));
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
        onLocation: (path, step) => {
          at.current = cleanAppPath(path);
          atState.current = step.state;
          setTabPath(id, at.current);
          showInUrl(id, at.current, navigateNow.current, step);
          // A page that just loaded hasn't heard yet whether the shell owns its history.
          if (step.owned !== undefined && step.owned !== ownsHistory.current)
            iframe.contentWindow?.postMessage({ type: "appos:own-history", own: ownsHistory.current }, origin);
        },
        // The new frame's allow is read as it loads: the grants first, as they are now.
        onRestart: () =>
          void grantsOf(app.bundleId).then((now) => {
            restartAt.current = at.current;
            setHeld({ did: app.bundleId, grants: now });
            setGeneration((g) => g + 1);
          }),
      },
      { startPath, liveFile, early, paints: true, hold: () => holdAwake(id) },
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
    // A generation bump starts a launch. A changed grant waits for the next launch.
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
    if (app && frame.current && grants) frame.current.allow = withFileNetwork(frameAllowFor(app.permissions, grants, app.apis), fileNetwork);
  }, [app, grants, fileNetwork]);

  // The pane the route names owns its app's history; one beside or behind it leaves the frame's history to the frame.
  // Before the app's page has loaded, its first appos:location is told instead (onLocation).
  useEffect(() => {
    if (app && loaded) frame.current?.contentWindow?.postMessage({ type: "appos:own-history", own: routed }, sandboxOrigin(runsOn(app)));
  }, [routed, app, loaded]);

  // The URL moved (back or forward, a tab's link): a page it names goes to the app, which moves as for its own back
  // (appos:navigate, with the step's history state); the file's URL alone shows where the app is.
  useEffect(() => {
    if (!routed || !app || at.current === undefined) return;
    setTabPath(id, at.current);
    const wanted = moveFor(id, location, { path: at.current, state: atState.current });
    if (wanted === undefined) showInUrl(id, at.current, navigate, { push: false, state: atState.current });
    else if (wanted)
      frame.current?.contentWindow?.postMessage({ type: "appos:navigate", path: wanted.path, state: wanted.state }, sandboxOrigin(runsOn(app)));
  }, [routed, app, id, location, navigate]);

  // What the header tab shows: name, icon and tooltip. While a queued update activates, the installed
  // app's.
  const shown = app ?? installed;
  const verified = identity ?? shown?.sandbox?.identity;
  // A file kept on this device only, its frame's storage a cache WebKit wipes at every quit (appos.keep outlasts it): an
  // app on MOVES_IN moves it to the person's host once they sign in.
  const local = liveFile?.kind === "local" && !liveFile.live && !liveFile.actors;
  const onDevice = !app || !local ? undefined : !movesIn(app) ? "device-only" : account.status === "signed-out" ? "until-sign-in" : undefined;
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
      showInUrl(id, at.current, navigateNow.current, { push: false, state: atState.current });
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
      ) : error && app && (errorCode === "below-floor" || errorCode === "verify") ? (
        <TooOld app={app} actor={liveFile?.actor} detail={error} floor={errorCode === "below-floor"} onUpdated={() => setGeneration((g) => g + 1)} />
      ) : error && app && noLongerOpens(errorCode) ? (
        <NoLongerOpens app={app} detail={error} />
      ) : error ? (
        <div className="app-message" role="alert">
          <h2>{app?.name ?? "This app"} can't open</h2>
          <p>{error}</p>
          {/* Its publisher can't be reached to check it: the person may make the build that is here their own. */}
          {errorCode === "publisher-unavailable" && app && <ForkButton app={app} />}
        </div>
      ) : (
        !loaded && (
          <div className="app-message app-loading" role="status">
            Opening {shown?.name ?? "app"}…
          </div>
        )
      )}
      {app && (access || onDevice) && (
        <AccessBar
          problem={access ?? onDevice!}
          account={account}
          file={liveFile ? liveFileTitle(liveFile, app) : app.name}
          onSignIn={() => signIn(launchLinks.get(id) ?? `/apps/${id}`)}
          onSwitch={() => openSettings("accounts")}
          onRetry={() => void loadAccount(true).then(() => setGeneration((g) => g + 1))}
        />
      )}
      <div ref={slot} style={{ display: "contents" }} />
    </div>
  );
}

/**
 * An installed app that can no longer open (error-filing.ts noLongerOpens): this copy can't be verified anymore. The
 * person can remove it, or fork it (the build that is here becomes their own app, without the publisher's sign-ins:
 * ForkButton); the check's words (a re-sign hint) show only for an app from `appos dev`.
 */
function NoLongerOpens({ app, detail }: { app: InstalledApp; detail: string }) {
  const dev = app.id.startsWith("dev-");
  const [failed, setFailed] = useState<string>();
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
      fileRemoveFailed("an app that can no longer open", e, seconds());
    } finally {
      setRemoving(false);
    }
  };
  return (
    <div className="app-message" role="status" data-no-longer-opens>
      <h2>{app.name} can no longer open</h2>
      <p>This copy can't be verified anymore, so appOS won't run it. You can remove it from this device.</p>
      {dev && <p>{detail}</p>}
      {failed && <p role="alert">{failed}</p>}
      <button className="danger" disabled={removing} aria-busy={removing} onClick={() => void ask()}>
        {removing ? `Removing ${app.name}…` : `Remove ${app.name}`}
      </button>
      <ForkButton app={app} />
      {asking && <ConfirmDialog title={asking.title} text={asking.text} action={asking.action} onClose={() => setAsking(undefined)} onConfirm={() => void remove()} />}
    </div>
  );
}

/**
 * An installed app whose build is below the floor its DID document sets now (boot.ts keepFloor, code "below-floor"), or
 * whose build can't be checked anymore (code "verify": signed before signed file lists, say), which any newer build
 * fixes (`floor` false). When
 * any source the shell updates from (its feed, its file's host, the cloud) has a build at or above that floor, the
 * person updates it (installed, then opened). When every source answered and none does, a copy that can't be checked
 * is an app that can no longer open, with Remove (NoLongerOpens); one below the floor stays here with its data, since
 * a newer build may still come: the pane says none is out yet, and Update asks again. So does a source that couldn't
 * be asked.
 */
function TooOld({ app, actor, detail, floor, onUpdated }: { app: InstalledApp; actor?: string; detail: string; floor: boolean; onUpdated: () => void }) {
  const [state, setState] = useState<"checking" | "update" | "updating" | "none">("checking");
  const [failed, setFailed] = useState<string>();
  const found = useRef<FloorUpdate>(undefined);
  const look = async () => {
    const r = await updateToFloor(app, floor ? await didFloor(app.bundleId) : undefined, actor);
    found.current = r;
    return r;
  };
  /** No source has a newer build: the end for a copy that can't be checked, a wait for one below the floor. */
  const none = () => {
    if (!floor) return setState("none");
    setFailed(`No newer version of ${app.name} is available yet. Its data is kept. Try again later.`);
    setState("update");
  };
  useEffect(() => {
    let live = true;
    void look().then((r) => {
      if (!live) return;
      if (r.status === "none") none();
      else setState(r.status === "updated" ? "updating" : "update");
      if (r.status === "unknown") setFailed(`Couldn't check for an update to ${app.name}. Try again in a moment.`);
      if (r.status === "updated") onUpdated();
      // App info keeps what this found: an update to take, or a copy that can't be checked and can no longer open.
      // Otherwise (a source that couldn't be asked, no build at the floor yet) it stays as the boot said ("too old to
      // open"): the next open asks again.
      else if (r.status === "found") void updateApp(app.id, { problem: `This version of ${app.name} is too old to open. Update it.` }).catch(() => {});
      else if (r.status === "none" && !floor) void updateApp(app.id, { problem: `${app.name} can no longer open.` }).catch(() => {});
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
    if (source.status === "none") return none();
    const r = source.status === "found" ? await source.install().catch((e: unknown): { status: "failed"; error: string } => ({ status: "failed", error: errorMessage(e) })) : undefined;
    if (r?.status === "updated") return onUpdated();
    found.current = undefined;
    // That source had nothing newer after all (a host's build is named by URL only): ask the rest again.
    if (r?.status === "none") {
      const again = await look().catch((): FloorUpdate => ({ status: "unknown" }));
      if (again.status === "none") return none();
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
      <ForkButton app={app} />
    </div>
  );
}

/** The floor `did`'s document sets, read from its publisher as the sandbox reads it (allowedKeys). */
async function didFloor(did: string): Promise<number | undefined> {
  const id = parseDid(did);
  return id && id.method !== "key" ? (await allowedKeys(id)).floor : undefined;
}

/** What a failed remove says: its error's words, or a sentence when it threw something else. */
const shownError = (e: unknown) => (e instanceof Error && e.message ? e.message : "Couldn't remove it. Try again.");

/**
 * Puts the app's page `path` in the URL while the URL names file `id`: a step of its own for the app's pushState
 * (`step.push`, once the shell owns the page's history), else in place of what's there. The step records the page and
 * its history state (app-url.ts pageStep), so Back and Forward take the app there, or open it there once its frame is
 * gone. Read from the address bar itself, not a render: a page that reports as the person leaves (its first load, as
 * they go Home) must not take the URL back.
 */
function showInUrl(id: string, path: string | undefined, navigate: ReturnType<typeof useNavigate>, step: { push: boolean; state: unknown }) {
  const { pathname, search, hash } = window.location;
  if (activeAppId(pathname) !== id) return;
  const url = appUrl(id, path ?? "/", new URLSearchParams(search).get("side") ?? undefined);
  const kept = window.history.state as { usr?: Record<string, unknown> } | null;
  // A frame that opens again on a step's page (a hibernated tab woken) has no state of its own yet: the step keeps its.
  const recorded = pageStep(kept?.usr, id);
  const state = step.state ?? (recorded && recorded.path === path ? recorded.state : null);
  const appPage = path === undefined ? undefined : { id, path, state };
  if (step.push && appPage) return void navigate(url, { state: { appPage } });
  const usr = { ...kept?.usr, appPage };
  if (url !== pathname + search + hash) return void navigate(url, { replace: true, state: usr });
  // Only the page is new (the app's root, or its own state): no render, React Router reads it on Back and Forward.
  if (appPage) window.history.replaceState({ ...kept, usr }, "");
}

/**
 * What's wrong with the person's access to the file the frame runs, said over it at once, with the one thing to do
 * (AUI-323: a signed-out window or a second account just sat there). Static text, no spinner; gone once a call
 * gets through. Else, for a file on this device only, where it is kept.
 */
function AccessBar({
  problem,
  account,
  file,
  onSignIn,
  onSwitch,
  onRetry,
}: {
  problem: AccessProblem | "until-sign-in" | "device-only";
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
          : problem === "until-sign-in"
            ? ["Kept on this device until you sign in.", "Sign in", onSignIn]
            : problem === "device-only"
              ? ["Kept on this device only.", undefined, undefined]
              : ["appOS can't reach your account right now. It keeps trying.", "Try again", onRetry];
  return (
    <div className="app-access" role="status" data-access={problem}>
      <span>{text}</span>
      {action && (
        <button type="button" onClick={act}>
          {action}
        </button>
      )}
    </div>
  );
}
