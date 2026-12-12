import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import {
  getApp,
  listApps,
  onAppsChanged,
  publisherLabel,
  sourceLabel,
  type AppSummary,
  type InstalledApp,
  type VerifiedSummary,
} from "../lib/apps";
import { launch, launchLinks, sandboxOrigin, type AccessProblem, type OpenTiming } from "../lib/sandbox";
import { primeSalt, runsOn } from "../lib/origins";
import { APPS, db, LIVE_FILES, META } from "../lib/db";
import { loadAccount, signIn, useAccount, type Account } from "../lib/cloud";
import {
  closeTab,
  getTabInfo,
  getTabPath,
  getTabs,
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
import { updateApp } from "../lib/apps";
import { appForOpen } from "../lib/updates";
import { takeStoreBoot } from "../lib/store-boot";
import { opened, ready, useOpenings } from "../lib/opening";
import { getLiveFile, liveFileTitle, listLiveFiles, onLiveFilesChanged, updateLiveFile, type LiveFile } from "../lib/live-files";
import { isBrowserId, isBuiltinId, isStartId, isStoreId, isTerminalId } from "../terminal/bridge";
import { askOnOpen, frameAllowFor, grantsOf, onPermissionsChanged, type Grants } from "../lib/permissions";
import { appPathIn, appUrl, cleanAppPath } from "../lib/app-url";
import { ErrorBoundary, errorText } from "../components/ErrorBoundary";

const StorePane = lazy(() => import("../store/StorePane").then((m) => ({ default: m.StorePane })));
const StartPane = lazy(() => import("../start/StartPane").then((m) => ({ default: m.StartPane })));
const TerminalPane = lazy(() => import("../terminal/TerminalPane").then((m) => ({ default: m.TerminalPane })));
const BrowserPane = lazy(() => import("../browser/BrowserPane").then((m) => ({ default: m.BrowserPane })));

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

/** The /apps/:id route: selects (or opens) that live file's tab. `id` is a
 * live file id; an app's first live file has the app's id, so links from before
 * live files still open. The app itself runs in AppHost, outside the routes. */
export function AppRoute() {
  const { id } = useParams();
  // Before the route paints: its tab shows in the same frame as its pane.
  useLayoutEffect(() => {
    if (!id) return;
    const opening = !getTabs().includes(id);
    openTab(id);
    // Its pane, if it opened behind what showed (src/lib/opening.ts), is the tab's now.
    opened(id);
    // Built-in terminals and browsers (desktop shell) are not live files.
    if (isBuiltinId(id)) return;
    void getLiveFile(id).then((g) => {
      const appId = g?.app ?? id;
      // Selecting its tab uses it too: opening the app comes back to it (decision 26).
      if (g) void updateLiveFile(g.id, { openedAt: Date.now() });
      // Opening a file (not selecting its open tab). Its frame checks the app for an update (AppPane).
      if (!opening) return;
      void updateApp(appId, { lastOpenedAt: Date.now() });
    });
  }, [id]);
  return null;
}

/** The id of the app tab the route points at, if any: /apps/<id>, then the page its app is on (src/lib/app-url.ts). */
export function activeAppId(pathname: string): string | undefined {
  return /^\/apps\/([^/]+)(?:\/|$)/.exec(pathname)?.[1];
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
    origin,
    publisher,
    openMs: timing?.ms,
    openPath: timing?.path,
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
            continue;
          }
          if (!isAwake(t) || !getTabInfo(t)) {
            const app = byApp.get(g.app);
            if (app) {
              const prev = getTabInfo(t);
              setTabInfo(t, { ...tabInfoOf(app, g), openMs: prev?.openMs, openPath: prev?.openPath });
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
  // tabs to reorder them) never moves a connected <iframe> in the DOM, which would reload it.
  const wanted = new Set<string>();
  for (const id of tabs) {
    if (isBuiltinId(id) || id === active || id === side || awakeSet.has(id) || openingSet.has(id)) wanted.add(id);
  }
  for (const id of openings) wanted.add(id);
  const orderRef = useRef<string[]>([]);
  const mounted = orderRef.current.filter((id) => wanted.has(id));
  for (const id of wanted) if (!mounted.includes(id)) mounted.push(id);
  orderRef.current = mounted;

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

/** One open tab's content: an app's frame, or a built-in terminal, browser, the App Store or an app's start page.
 * `windowed`: shown as a canvas window (src/canvas), always visible. `side`: shown
 * in the side window (src/lib/windows.ts), beside the active tab. `behind`: a file opening (src/lib/opening.ts), its
 * pane laid out and painting under what shows. */
type PaneProps = { id: string; active: boolean; windowed?: boolean; side?: boolean; behind?: boolean };

/** One tab's pane; one that fails to render says so in its place, and the rest of the shell runs on. */
export function TabPane(props: PaneProps) {
  const { id, active, windowed, side } = props;
  return (
    <ErrorBoundary
      fallback={(error, reset) => (
        <div className={`app-pane${active ? " active" : ""}${windowed ? " windowed" : ""}${side ? " side" : ""}`} data-app-id={id} inert={!active && !windowed}>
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
      <Suspense fallback={null}>
        <Pane {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}

function Pane({ id, active, windowed, side, behind }: PaneProps) {
  return isTerminalId(id) ? (
    <TerminalPane id={id} active={active} windowed={windowed} side={side} />
  ) : isBrowserId(id) ? (
    <BrowserPane id={id} active={active} windowed={windowed} side={side} />
  ) : isStoreId(id) ? (
    <StorePane id={id} active={active} windowed={windowed} side={side} />
  ) : isStartId(id) ? (
    <StartPane id={id} active={active} windowed={windowed} side={side} />
  ) : (
    <AppPane id={id} active={active} windowed={windowed} side={side} behind={behind} />
  );
}

function AppPane({ id, active, windowed, side, behind }: PaneProps) {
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
  // The pane the route names (the main window, or the canvas's focused one) shows its app's page in the URL, and
  // follows the URL when back, forward or a link moves it (src/lib/app-url.ts). `at`: the page the app last said it
  // is on (appos:location), cleaned; undefined before it says, or when its path doesn't pass.
  const routed = active && !side;
  const at = useRef<string | undefined>(undefined);
  const restartAt = useRef<string | undefined>(undefined);
  const navigateNow = useRef(navigate);
  navigateNow.current = navigate;
  // The mic, the clipboard and the local network go into the frame only once the app has the grant (frameAllowFor in
  // src/lib/permissions.ts); appos.voice needs no delegation. The app asks for the clipboard when it needs it; an app
  // that declares the local network is asked about as it opens, before it launches, and not again once dismissed (askOnOpen).
  // The frame launches once they're read: its allow counts only when it navigates. Grants belong to the signer (`did`),
  // so the frame launches only with the grants of the bundle it runs: an update signed by another key reads (and asks)
  // them afresh, and its frame never gets the old signer's.
  const [held, setHeld] = useState<{ did: string; grants: Grants }>();
  const bundleDid = app?.bundleId;
  const grants = held && held.did === bundleDid ? held.grants : undefined;
  const grantsRead = grants !== undefined;
  const heldDid = held?.did;
  useEffect(() => {
    if (!app || !bundleDid) return;
    let cancelled = false;
    const read = () => void grantsOf(bundleDid).then((g) => !cancelled && setHeld({ did: bundleDid, grants: g }));
    // The open read this signer's grants already; another signer (an update) is asked about the local network here.
    if (heldDid !== bundleDid)
      void (app.permissions?.includes("local-network") ? askOnOpen(app, "local-network") : Promise.resolve()).then(read);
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
        // Pre-v3 unsigned rows (if any) migrate once via getApp.
        const base = raw && !raw.bundleId ? await getApp(g.app) : raw;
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
          await askOnOpen(readyApp, "local-network");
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
      .catch((e: Error) => !cancelled && setError(e.message));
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
    const allow = frameAllowFor(app.permissions, grants);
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
    const startPath =
      restartAt.current ??
      takeStartPath(id) ??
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
      { takeover: run, startPath, liveFile, pinchToCanvas: !!windowed, early, paints: true, hold: () => holdAwake(id) },
    );
    return () => {
      // Remove the iframe first so its pagehide handler flushes pending writes before launch() drains its data ports.
      iframe.remove();
      frame.current = null;
      stop();
      // Closed before the app ran (a share link reopening its tab): the next launch lands on the link instead.
      if (startPath && !ran) returnStartPath(id, startPath);
    };
    // `takeover` is read once per launch; a generation bump starts it. A changed grant waits for the next launch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app, generation, grantsRead]);

  useEffect(() => {
    frame.current?.classList.toggle("loaded", loaded && !error);
  }, [loaded, error]);

  // Opening behind what shows (src/lib/opening.ts): the open goes on once the app has painted, or has something to say.
  const settled = loaded || !!error || app === null;
  useEffect(() => {
    if (settled) ready(id);
  }, [id, settled]);

  // The app the route shows takes the keyboard once it's there.
  useEffect(() => {
    if (routed && loaded && !error) frame.current?.focus({ preventScroll: true });
  }, [routed, loaded, error]);

  // A grant change applies on the next navigation without restarting a running app.
  useEffect(() => {
    if (app && frame.current && grants) frame.current.allow = frameAllowFor(app.permissions, grants);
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

  // What the header tab shows: name, icon, tooltip and test hooks. While a queued update activates, the installed
  // app's.
  const shown = app ?? installed;
  const verified = identity ?? shown?.sandbox?.identity;
  useEffect(() => {
    if (!shown) return;
    setTabInfo(id, tabInfoOf(shown, liveFile, { verified, timing, error }));
  }, [id, shown, liveFile, timing, verified, error]);

  return (
    <div
      className={`app-pane${active ? " active" : ""}${windowed ? " windowed" : ""}${side ? " side" : ""}${behind ? " behind" : ""}`}
      data-app-id={id}
      inert={!active && !windowed}
    >
      {app === null ? (
        <div className="app-message">
          <p>This file is no longer here.</p>
          <Link className="ghost" to="/" onClick={() => closeTab(id)}>
            Close tab
          </Link>
        </div>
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
