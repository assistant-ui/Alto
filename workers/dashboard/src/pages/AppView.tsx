import { setFileAddress, tabAt } from "../lib/file-addresses";
import { fileAppErrorReport, fileShellError, noLongerOpens, reportOpenRefusal } from "../lib/error-filing";
import { removeApps } from "../lib/remove-app";
import { errorMessage } from "../lib/error-reports";
import { publisherLabel } from "../lib/publisher";
import { lazy, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import {
  asQueued,
  getApp,
  isDevBuild,
  listApps,
  onAppsChanged,
  sourceLabel,
  updateApp,
  type AppSummary,
  type InstalledApp,
  type VerifiedSummary,
} from "../lib/apps";
import { launch, launchLinks, openSettings, sandboxOrigin, type AccessProblem, type OpenTiming } from "../lib/sandbox";
import { primeSalt, runsOn } from "../lib/origins";
import { focusFrame, opening } from "../lib/frame-focus";
import { APPS, LIVE_FILES, META, transaction } from "../lib/db";
import { loadAccount, useAccount, type Account } from "../lib/cloud";
import { followEntry } from "../lib/drive-entry";
import { signIn } from "../lib/sign-in";
import { CLOUD, parseLiveWorkerId } from "../lib/live-workers/model";
import {
  clearTabBadges,
  closeTab,
  getTabInfo,
  getTabPath,
  frameGone,
  frameKept,
  holdAwake,
  isAwake,
  isHeld,
  onRelaunch,
  openTab,
  returnStartPath,
  setTabBadge,
  setTabInfo,
  setTabPath,
  setTabSelection,
  syncVisibleTabs,
  takeStartPath,
  useAwakeTabs,
  useTabInfo,
  useTabs,
  type TabInfo,
} from "../lib/tabs";
import { closeSide, sideBack, sideForward, useWindows } from "../lib/windows";
import { can } from "../lib/wm";
import { isUnsaved, lastWord, whenQuiet, whileUnsaved, type Unsaved, type Waits } from "../lib/build-moves";
import { holds } from "../lib/let-go";
import { appForHostFile, appForOpen, matchBackend, takesUpdates, updateGone, updateToFloor, type FloorUpdate } from "../lib/updates";
import { allowedKeys, parseDid } from "../lib/swbn/identity";
import { takeStoreBoot } from "../lib/store-boot";
import { opened, openingPath, ready, useOpenings } from "../lib/opening";
import { PageSkeleton } from "../components/SkeletonReveal";
import { getLiveFile, isAppItself, liveFileTitle, listLiveFiles, onLiveFilesChanged, removeAppConfirm, updateLiveFile, type LiveFile } from "../lib/live-files";
import { NEW_TAB_ID, isBuiltinId, isPageTabId, isStartId, startId } from "../lib/tab-ids";
import { forgetAiNotNow, frameAllowFor, grantsOf, onPermissionsChanged, requestPermission, withFileNetwork, type Grants } from "../lib/permissions";
import { fileOnLocalNetwork } from "../lib/live-workers/saved-hosts";
import { appUrl, cleanAppPath, moveFor, pageAt, pageStep } from "../lib/app-url";
import { ErrorBoundary, errorText } from "../components/ErrorBoundary";
import { StartPane } from "../start/StartPane";
import { NewTabPane } from "../start/NewTabPane";
import { ConfirmDialog } from "../components/HomeSheets";
import { ForkButton } from "../components/ForkButton";
import { Button, ghostButton } from "../components/Button";
import { accountNeeded } from "../lib/picker";
import { Icon } from "../components/Icon";
import { background } from "../lib/stale-chunks";
import { OpenedBar } from "../components/OpenedBar";
import { useBrought } from "../lib/brought";
import { appLoading, appMessage, activeLook, appFrame, appPane } from "../components/looks";

/** Reads a live file, its installed app, permissions and salt in one readonly IndexedDB transaction. */
async function readPaneRecord(id: string): Promise<{
  liveFile?: LiveFile;
  installed?: InstalledApp;
  grants: Grants;
}> {
  const tx = await transaction([LIVE_FILES, APPS, META], "readonly");
  return new Promise((resolve, reject) => {
    let liveFile: LiveFile | undefined;
    let installed: InstalledApp | undefined;
    let allPerms: Record<string, Grants> | undefined;
    let storedSalt: unknown;
    let saltKept: unknown;
    tx.onerror = () => reject(tx.error);
    // Aborted without a request's error (the browser's own): it settles too.
    tx.onabort = () => reject(tx.error ?? new Error("Couldn't read this app's data on this device."));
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
 * live files still open. A LiveWorker id (a host's file, as `alto host new` prints its link) opens that file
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
  // Built-in tabs (start pages) are not live files.
  if (isBuiltinId(id)) return;
  void getLiveFile(id).then((g) => {
    if (g) void updateLiveFile(g.id, { openedAt: Date.now() });
  });
}

/** The id of the app tab the route points at, if any: /apps/<id>, then the page its app is on (src/lib/app-url.ts). */
export function activeAppId(pathname: string): string | undefined {
  return tabAt(pathname)?.id;
}

/** What the tab of `shown`, open on `liveFile`, says; `all`: this device's live files. */
function tabInfoOf(
  shown: AppSummary,
  liveFile: LiveFile | undefined,
  all: LiveFile[],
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
    ...(liveFile && !isAppItself(shown, liveFile, all) && { file: { bundleId: shown.bundleId, extension: shown.extension } }),
    error: extra?.error ?? undefined,
    dev: isDevBuild(shown),
    app: { did: shown.bundleId, name: shown.name },
    fileTitle: liveFile?.title,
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

/** An open file's backend is asked which build it runs (matchBackend) this long after its app shows, and this often while the person sees it. */
const MATCH_AFTER_MS = 3000;
const MATCH_EVERY_MS = 10 * 60 * 1000;
/** A closed update notice comes back after this long, while the update still waits. */
const NOTICE_AGAIN_MS = 24 * 60 * 60 * 1000;

/** How long something a page wrote may stay unsaved, with the app waiting to move on it, before the tab says so. */
const UNSAVED_MS = 3 * 60 * 1000;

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

  // Another tab of this browser signed out, or someone else in: this page goes on, but the badges were the person's before.
  const account = useAccount();
  const user = account.status === "signed-in" ? account.user.id : account.status === "signed-out" ? null : undefined;
  const lastUser = useRef(user);
  useEffect(() => {
    if (user === undefined || user === lastUser.current) return;
    if (lastUser.current) clearTabBadges();
    lastUser.current = user;
  }, [user]);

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
              setTabInfo(t, tabInfoOf(app, g, liveFiles));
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
    // Open apps. Always mounted, so app frames survive navigation; hidden unless the route is an app tab. Inactive
    // frames keep their size, so their scroll positions survive too. They fill what is under the header, edge to edge:
    // the header's line is all there is between (Layout.tsx). A new tab's page reaches up under the header, but not beside
    // a side window, whose bar is at the host's top.
    <div className={`app-host absolute top-[var(--header-h)] [&:has(.new-tab-pane.active):not(:has(.side-bar))]:top-0 right-[var(--safe-right)] bottom-0 left-[var(--safe-left)] bg-background invisible pointer-events-none ${active ? " active [&:is(.home-tab,_.app-tab)]:bg-selected [&.active]:visible [&.active]:pointer-events-auto" : ""} group-data-all-tabs/main:bg-transparent [&:is(:not(:has(.new-tab-pane.active)),:has(.side-bar))_.new-tab-pane]:[--header-h:0px]`} aria-hidden={active ? undefined : true}>
      {/* Clear of the sides already, so what is in it counts them as nothing. */}
      <div className="app-host-inner [--safe-left:0px] [--safe-right:0px] absolute inset-0 overflow-hidden bg-background group-data-all-tabs/main:bg-transparent">
        {mounted.map((id) => (
          <TabPane key={id} id={id} active={id === active || id === side} side={id === side} behind={openingSet.has(id)} />
        ))}
        {openings.length > 0 && <div className="app-cover absolute inset-0 -z-1 visible bg-background pointer-events-none" />}
        {side && <SideWindow id={side} />}
      </div>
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
      {/* The side window's bar, over its pane. */}
      <div className="side-bar group-data-all-tabs/main:hidden! absolute top-0 right-0 left-1/2 h-[33px] flex items-center gap-0.5 py-0 px-1.5 bg-background border-b border-b-border border-l border-l-border" data-side-window={id}>
        <button className={ghostButton} aria-label="Back" title="Back" disabled={!steps.back} onClick={sideBack}>
          ←
        </button>
        <button className={ghostButton} aria-label="Forward" title="Forward" disabled={!steps.forward} onClick={sideForward}>
          →
        </button>
        <span className="side-bar-name flex-1 min-w-0 py-0 px-1.5 overflow-hidden text-ellipsis whitespace-nowrap text-ui text-muted-foreground">{info?.name ?? "…"}</span>
        <button className={ghostButton} title="Open in the main window" onClick={() => navigate(`/apps/${id}`)}>
          Open here
        </button>
        <button className={ghostButton} aria-label="Close the side window" title="Close" onClick={closeSide}>
          ✕
        </button>
      </div>
    </>
  );
}

/** One open tab's content: an app's frame, or an app's start page.
 * `active`: shown. `side`: shown in the side window (src/lib/windows.ts), beside the active tab. `behind`: a file opening (src/lib/opening.ts), its
 * pane laid out and painting under what shows. */
type PaneProps = { id: string; active: boolean; side?: boolean; behind?: boolean };

/** One tab's pane; one that fails to render says so in its place, and the rest of the shell runs on. */
export function TabPane(props: PaneProps) {
  const { id, active, side } = props;
  return (
    <ErrorBoundary
      fallback={(error, reset) => (
        <div className={`${appPane}${active ? ` ${activeLook}` : ""}${side ? " side" : ""}`} data-app-id={id} inert={!active}>
          <div className={appMessage} role="alert">
            <h2>This tab stopped</h2>
            <p>{errorText(error)}</p>
            <button onClick={reset}>Open again</button>
            <Link className={ghostButton} to="/" onClick={() => closeTab(id)}>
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
  // A page of the shell that is open as a tab has no pane: the page is its route's (Layout.tsx).
  if (isPageTabId(id)) return null;
  return id === NEW_TAB_ID ? (
    <NewTabPane active={active} side={side} />
  ) : isStartId(id) ? (
    <StartPane id={id} active={active} side={side} />
  ) : (
    <AppPane id={id} active={active} side={side} behind={behind} />
  );
}

function AppPane({ id, active, side, behind }: PaneProps) {
  const [app, setApp] = useState<InstalledApp | null | undefined>(undefined);
  /** The app's newer build, applied by this tab or another while this frame runs `app`: the frame moves to it at a quiet moment (build-moves.ts). */
  const [next, setNext] = useState<InstalledApp>();
  /** What the frame waits for before it moves; "closed" once the person closed the notice (at `closedAt`). */
  const [waits, setWaits] = useState<Waits | "closed">();
  const closedAt = useRef(0);
  /** Tells the reads of the app's record which build the frame runs now. */
  const moved = useRef<(a: InstalledApp) => void>(undefined);
  /** When the open file's backend was last asked which build it runs. */
  const matchedAt = useRef(0);
  /** The installed app as the open found it: its name and icon while a queued update activates. */
  const [installed, setInstalled] = useState<InstalledApp | undefined>(undefined);
  const [liveFile, setLiveFile] = useState<LiveFile | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | undefined>(undefined);
  const [generation, setGeneration] = useState(0);
  /** The app is to move to another DID, and the frame keeps text not known to be saved (let-go.ts): said once that has lasted UNSAVED_MS, until it is saved. */
  const [sayUnsaved, setSayUnsaved] = useState<Unsaved | "closed">();
  /** Its frame is away while the app moves to another DID (let-go.ts). */
  const [paused, setPaused] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [timing, setTiming] = useState<OpenTiming | null>(null);
  const [identity, setIdentity] = useState<VerifiedSummary | null>(null);
  const [access, setAccess] = useState<AccessProblem | null>(null);
  /** The file never opened here, for `access`: FileShut stands over whatever its app draws instead. */
  const [unread, setUnread] = useState(false);
  const account = useAccount();
  // Signed in since, from another tab: an app that had no file starts over, and asks for one again.
  const retry = access === "needs-account" && account.status === "signed-in";
  useEffect(() => {
    if (retry) setGeneration((g) => g + 1);
  }, [retry]);
  const navigate = useNavigate();
  const location = useLocation();
  const frame = useRef<HTMLIFrameElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  // Each launch's frame asks the person nothing until its pane shows: not while it loads behind what shows (a hover
  // or press warming it up) or as a tab in the background. `seen` settles once it shows.
  const seen = useRef<{ promise: Promise<void>; settle: () => void }>(undefined);
  const showing = active && !behind;
  const isShowing = useRef(showing);
  isShowing.current = showing;
  useEffect(() => {
    if (showing) seen.current?.settle();
  }, [showing]);
  // The pane the route names (the main window) shows its app's page in the URL, and
  // follows the URL when back, forward or a link moves it (src/lib/app-url.ts). `at`: the page the app last said it
  // is on (alto:location), cleaned; undefined before it says, or when its path doesn't pass.
  const routed = active && !side;
  const at = useRef<string | undefined>(undefined);
  // The app's own history state on that page, and whether the shell owns the page's history: the pane the route names
  // does (inject.ts alto:own-history), so each in-app step is a step of the shell's that names its page (showInUrl).
  const atState = useRef<unknown>(null);
  const ownsHistory = useRef(routed);
  ownsHistory.current = routed;
  const restartAt = useRef<string | undefined>(undefined);
  const navigateNow = useRef(navigate);
  navigateNow.current = navigate;
  // The mic, the clipboard and the local network go into the frame only once the app has the grant (frameAllowFor in
  // src/lib/permissions.ts); alto.voice needs no delegation. The app asks for the clipboard when it needs it; an app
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
  // An app that lists "notifications" in alto.apis is asked, as it comes into view, whether its notices may reach the
  // person's devices (src/lib/push.ts): signed in only, and only while there's no answer (requestPermission). It runs
  // meanwhile.
  // One only opened, not added, sends none, so it isn't asked about.
  const brought = useBrought(id);
  const notifies = !!app && !app.brought && !!app.apis?.includes("notifications");
  useEffect(() => {
    if (inSight && notifies && app) void background(requestPermission(app, "notifications"));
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
      if (changed === undefined || changed === bundleDid) read();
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
    let current: InstalledApp | undefined;
    const keep = (a: InstalledApp | undefined) => {
      const same = current && a && current.hash === a.hash && current.runsOn === a.runsOn;
      // Another build of the app this frame runs waits for a quiet moment. A push from this machine doesn't: its maker
      // waits to see it. Nor does an app that moved to another origin, whose old one is going.
      if (current && a && !same && current.runsOn === a.runsOn && current.bundleId === a.bundleId && !isDevBuild(a))
        // The same build read again keeps its wait, and its notice closed.
        return setNext((was) => (was?.hash === a.hash ? was : a));
      setNext(undefined);
      if (same) return;
      current = a;
      setApp(a ?? null);
    };
    moved.current = (a) => (current = a);
    // Automatic updates are staged in the background. Only an activation or explicit install changes the hash, in every
    // tab at once: each hears of it (onAppsChanged), and one that slept reads it as it comes back.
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
          setInstalled(asQueued(base));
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
    const woke = () => document.visibilityState === "visible" && opened && reread();
    document.addEventListener("visibilitychange", woke);
    // An update, push or promote can replace the bundle while the app is open.
    const offApps = onAppsChanged(() => {
      if (opened) reread();
      else changed = true;
    });
    // A renamed live file shows its new title.
    const offLiveFiles = onLiveFilesChanged(() => void getLiveFile(id).then((g) => !cancelled && g && setLiveFile(g)));
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", woke);
      offApps();
      offLiveFiles();
    };
  }, [id]);

  /** Runs the app's build `a` in a new frame, on the page the app is on. */
  const moveTo = (a: InstalledApp) => {
    moved.current?.(a);
    restartAt.current = at.current;
    setNext(undefined);
    setApp(a);
  };
  /** The app's frame, and those of other apps' pages it shows over it (embeds.ts), which go with it. */
  const frames = () => [...(slot.current?.querySelectorAll<HTMLIFrameElement>(":scope > iframe, .app-embeds > .loaded > iframe") ?? [])];
  /** Update, pressed: the app gets a moment to save, and goes whatever it says. */
  const update = (a: InstalledApp) => {
    close();
    void lastWord(frames()).then(() => moveTo(a));
  };
  const close = () => {
    closedAt.current = Date.now();
    setWaits("closed");
  };
  // The newer build: at once in a frame that shows nothing yet (or an error), else once nothing in it waits.
  useEffect(() => {
    setWaits(undefined);
    if (!next) return;
    if (!loaded || error) return moveTo(next);
    return whenQuiet({
      frames,
      working: () => isHeld(id),
      looked: () => isShowing.current && document.visibilityState === "visible",
      move: () => moveTo(next),
      // Closed, the notice is back a day later: an app may say "not now" for as long as it likes.
      waits: (why) => setWaits((was) => (was === "closed" && Date.now() - closedAt.current < NOTICE_AGAIN_MS ? was : why)),
      // Which app's text the page's agent can't tell is saved, or which app says "not now" (alto.onRestart): the app and
      // a fixed code, nothing of the text.
      held: (why) =>
        app && fileAppErrorReport(app, liveFile?.actor, { code: "update-held", message: why === "app" ? "The app has said it isn't saved for 10 minutes, and an update waits." : "Text not known to be saved has kept an update waiting for 10 minutes." }),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, next, loaded, error]);

  // The app moves to another DID (let-go.ts): the frame goes, at a moment nothing in it waits, and comes back on the page
  // it was on, as the app then is.
  const runsApp = app?.id;
  useEffect(() => {
    if (!runsApp) return;
    const use = {
      frames,
      working: () => isHeld(id),
      looked: () => isShowing.current && document.visibilityState === "visible",
    };
    // A move asks only every few minutes: from the first time text holds it, the frame is asked here till it is saved.
    let stop: (() => void) | undefined;
    const saved = () => {
      stop?.();
      stop = undefined;
      setSayUnsaved(undefined);
    };
    const release = holds({
      appId: runsApp,
      running: () => !!frame.current?.isConnected,
      use,
      held: (why) => {
        if (isUnsaved(why)) stop ??= whileUnsaved({ ...use, after: UNSAVED_MS, say: (now) => setSayUnsaved((was) => (was === "closed" ? was : now)), end: saved });
      },
      pause: () => {
        restartAt.current = at.current;
        // Now, not as React gets to it: what someone does in the meantime would go with it.
        frame.current?.remove();
        setLoaded(false);
        setPaused(true);
      },
      resume: () => setPaused(false),
    });
    return () => {
      release();
      saved();
    };
  }, [id, runsApp]);

  // The file's backend may move to a newer build while the page is open: the page follows (matchBackend).
  const backend = liveFile?.kind === "cloud" ? liveFile.actor : undefined;
  useEffect(() => {
    if (!app || !backend || !showing || !loaded || error) return;
    const ask = () => {
      if (document.visibilityState !== "visible" || Date.now() - matchedAt.current < MATCH_EVERY_MS) return;
      matchedAt.current = Date.now();
      void matchBackend(app, backend).catch(() => {});
    };
    const first = setTimeout(ask, MATCH_AFTER_MS);
    const timer = setInterval(ask, MATCH_EVERY_MS / 10);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [app, backend, showing, loaded, error]);

  useEffect(() => {
    if (!app || !slot.current || !grantsRead || paused) return;
    const allow = withFileNetwork(frameAllowFor(app.permissions, grants, app.apis), fileNetwork);
    const early = takeStoreBoot(slot.current, app, allow);
    const iframe = early?.iframe ?? document.createElement("iframe");
    iframe.className = appFrame;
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
    setUnread(false);
    // A share link's landing, else the page the open it is for asked for (it may still be behind what shows), else the
    // page the URL names (a reload, a copied link), else the page this tab was last on
    // before hibernating or reloading. After alto.restart(), the page the app was on.
    const linked = restartAt.current === undefined ? takeStartPath(id) : undefined;
    const startPath =
      restartAt.current ??
      linked ??
      openingPath(id) ??
      (routed ? pageAt(id, { pathname: window.location.pathname, search: window.location.search, hash: window.location.hash, state: (window.history.state as { usr?: unknown } | null)?.usr })?.path : undefined) ??
      getTabPath(id);
    restartAt.current = undefined;
    at.current = undefined;
    atState.current = null;
    const origin = sandboxOrigin(runsOn(app));
    let ran = false;
    /** The app's page was sent on as it loaded (onLocation), and hasn't answered yet that the shell owns its history. */
    let leaving = false;
    const seenNow = () => {
      let settle = () => {};
      const promise = new Promise<void>((r) => (settle = r));
      seen.current = { promise, settle };
      if (isShowing.current) settle();
      return promise;
    };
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
        onAccess: (problem, unread) => {
          setAccess(problem);
          setUnread(unread);
        },
        onLocation: (path, step) => {
          const first = at.current === undefined;
          at.current = cleanAppPath(path);
          // Sent on as it loaded, the page says where it was, on hearing who owns its history, and before that whenever its
          // router moves: the address stays. Its next word is from where it was sent.
          if (leaving) {
            if (step.owned) leaving = false;
            return;
          }
          atState.current = step.state;
          setTabPath(id, at.current);
          // The address named another page while the app launched: it goes there, and the address stays.
          const asked =
            first && at.current !== undefined && ownsHistory.current
              ? moveFor(id, { pathname: window.location.pathname, search: window.location.search, hash: window.location.hash, state: (window.history.state as { usr?: unknown } | null)?.usr }, { path: at.current, state: atState.current })
              : undefined;
          // A page that just loaded hasn't heard yet whether the shell owns its history: before a move, which it takes by that.
          const tellsOwner = step.owned !== undefined && step.owned !== ownsHistory.current;
          if (tellsOwner) iframe.contentWindow?.postMessage({ type: "alto:own-history", own: ownsHistory.current }, origin);
          if (asked) {
            leaving = tellsOwner;
            iframe.contentWindow?.postMessage({ type: "alto:navigate", path: asked.path, state: asked.state }, origin);
          } else showInUrl(id, at.current, navigateNow.current, step);
        },
        onBadge: (count) => setTabBadge(id, count),
        onSelection: (selection) => setTabSelection(id, selection),
        // The new frame's allow is read as it loads: the grants first, as they are now.
        // The build too, as it is now: its origin no longer opens the one before.
        onRestart: () =>
          void Promise.all([grantsOf(app.bundleId), getApp(app.id)]).then(([now, newest]) => {
            setHeld({ did: app.bundleId, grants: now });
            if (newest && newest.hash !== app.hash) return moveTo(newest);
            restartAt.current = at.current;
            setGeneration((g) => g + 1);
          }),
      },
      { startPath, liveFile, early, paints: true, hold: () => holdAwake(id), looked: () => isShowing.current && document.visibilityState === "visible", seen: seenNow() },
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
  }, [app, generation, grantsRead, paused]);

  // A link opened this file (tabs.ts relaunchTab).
  const runs = useRef(false);
  runs.current = loaded && !error && !access;
  useEffect(
    () =>
      onRelaunch((tab) => {
        if (tab !== id) return;
        if (runs.current) takeStartPath(id);
        else setGeneration((g) => g + 1);
      }),
    [id],
  );

  useEffect(() => {
    frame.current?.classList.toggle("loaded", loaded && !error);
  }, [loaded, error]);

  // Under a message the frame takes no key or focus.
  const covered = unread || access === "needs-account";
  useEffect(() => {
    if (frame.current) frame.current.inert = covered;
  }, [covered, generation, loaded]);

  // Opening behind what shows (src/lib/opening.ts): the open goes on once the app has painted, or has something to say.
  // A frame kept (a sleeping tab's lingering one, chosen again) is ready already: its new open is told so at once.
  const settled = loaded || !!error || app === null;
  useEffect(() => {
    if (settled) return ready(id);
  }, [id, settled, behind]);

  // The app the route shows takes the keyboard once it's there (frame-focus.ts).
  useEffect(() => {
    if (routed) opening();
  }, [routed]);
  useEffect(() => {
    if (routed && loaded && !error && !covered && frame.current) focusFrame(frame.current);
  }, [routed, loaded, error, covered]);

  // A grant change applies on the next navigation without restarting a running app.
  useEffect(() => {
    if (app && frame.current && grants) frame.current.allow = withFileNetwork(frameAllowFor(app.permissions, grants, app.apis), fileNetwork);
  }, [app, grants, fileNetwork]);

  // The pane the route names owns its app's history; one beside or behind it leaves the frame's history to the frame.
  // Before the app's page has loaded, its first alto:location is told instead (onLocation).
  useEffect(() => {
    if (app && loaded) frame.current?.contentWindow?.postMessage({ type: "alto:own-history", own: routed }, sandboxOrigin(runsOn(app)));
  }, [routed, app, loaded]);

  // The URL moved (back or forward, a tab's link): a page it names goes to the app, which moves as for its own back
  // (alto:navigate, with the step's history state); the file's URL alone shows where the app is.
  useEffect(() => {
    if (!routed || !app || at.current === undefined) return;
    setTabPath(id, at.current);
    const wanted = moveFor(id, location, { path: at.current, state: atState.current });
    if (wanted === undefined) showInUrl(id, at.current, navigate, { push: false, state: atState.current });
    else if (wanted)
      frame.current?.contentWindow?.postMessage({ type: "alto:navigate", path: wanted.path, state: wanted.state }, sandboxOrigin(runsOn(app)));
  }, [routed, app, id, location, navigate]);

  // What the header tab shows: name, icon and tooltip. While a queued update activates, the installed
  // app's, by that update's name and icon.
  const shown = app ?? installed;
  const verified = identity ?? shown?.sandbox?.identity;
  // A cloud file's tab shows its own name and address (src/lib/file-addresses.ts), once the cloud says them.
  const actor = liveFile?.actor;
  const extension = shown?.extension;
  useEffect(() => {
    if (!actor || parseLiveWorkerId(actor)?.host !== CLOUD) return;
    /** Its name when last read: only another one than that is news. */
    let last: string | undefined;
    const entry = followEntry(actor, () => {
      const before = getLiveFile(id);
      return (file) => {
        if (!file) return;
        const { title: name, path } = file;
        // A file goes by its owner's name for it, now and after they rename it anywhere, in its tab and wherever else it shows.
        // One of the person's own that was named here since the listing was asked for keeps that newer name.
        if (name) {
          const news = name !== last;
          last = name;
          void Promise.all([getLiveFile(id), before]).then(([g, was]) => {
            const theirs = file.role !== "owner";
            const title = theirs || !g?.title || (news && g.title === was?.title) ? name : g.title;
            if (g && (g.title !== title || !!g.theirs !== theirs)) void updateLiveFile(id, { title, theirs });
          });
        }
        if (!path) return;
        const shownPath = extension && !path.toLowerCase().endsWith(`.${extension.toLowerCase()}`) ? `${path}.${extension}` : path;
        setFileAddress(id, { path, shown: shownPath });
        showInUrl(id, at.current, navigateNow.current, { push: false, state: atState.current });
      };
    });
    return entry.stop;
  }, [id, actor, extension]);
  useEffect(() => {
    if (!shown) return;
    let gone = false;
    // Again as the files change: whether this one is a file or the app goes by the others (isAppItself).
    const say = () => void listLiveFiles().then((all) => gone || setTabInfo(id, tabInfoOf(shown, liveFile, all, { verified, timing, error })), () => {});
    say();
    const off = onLiveFilesChanged(say);
    return () => {
      gone = true;
      off();
    };
  }, [id, shown, liveFile, timing, verified, error]);

  return (
    <div
      className={`${appPane}${active ? ` ${activeLook}` : ""}${side ? " side" : ""}${behind ? " behind [.app-host_&]:visible [.app-host_&]:-z-2 [.app-host_&]:pointer-events-none" : ""}`}
      data-app-id={id}
      inert={!active}
    >
      {brought && !brought.brought!.quiet && <OpenedBar app={brought} verifiedId={identity?.id} />}
      {app === null ? (
        <div className={appMessage}>
          <p>This file is no longer here.</p>
          <Link className={ghostButton} to="/" onClick={() => closeTab(id)}>
            Close tab
          </Link>
        </div>
      ) : error && app && (errorCode === "below-floor" || errorCode === "verify") ? (
        <TooOld app={app} actor={liveFile?.actor} detail={error} floor={errorCode === "below-floor"} onUpdated={() => setGeneration((g) => g + 1)} />
      ) : error && app && errorCode === "gone" && takesUpdates(app) ? (
        <Gone app={app} onUpdated={() => setGeneration((g) => g + 1)} />
      ) : error && app && noLongerOpens(errorCode) ? (
        <NoLongerOpens app={app} detail={error} />
      ) : error ? (
        <div className={appMessage} role="alert">
          <h2>{app?.name ?? "This app"} can't open</h2>
          <p>{error}</p>
          {/* Its publisher can't be reached to check it: the person may make the build that is here their own. */}
          {errorCode === "publisher-unavailable" && app && <ForkButton app={app} />}
        </div>
      ) : access === "needs-account" && app ? (
        // Its start page after, which goes on to a new file or the app's own.
        <div className={appMessage} role="status">
          <h2>{app.name}</h2>
          <p>{accountNeeded(app)}</p>
          <Button onClick={() => signIn(`/apps/${startId(app.id)}`)}>Sign in</Button>
        </div>
      ) : access && unread && app ? (
        <FileShut problem={access} app={app.name} account={account} onSignIn={() => signIn(launchLinks.get(id) ?? `/apps/${id}`)} onSwitch={() => openSettings("accounts")} />
      ) : (
        !loaded && (
          // Over the frame until the app has painted: a page's skeleton (PageSkeleton), never words. It fades in late,
          // so an open that would show it only for a moment doesn't flash it.
          <div className={`${appMessage} ${appLoading}`} role="status" aria-label={`Opening ${shown?.name ?? "app"}`}>
            <PageSkeleton />
          </div>
        )
      )}
      {app && access && access !== "needs-account" && access !== "missing" && !unread && (
        <AccessBar
          problem={access}
          account={account}
          file={liveFile ? liveFileTitle(liveFile, app) : app.name}
          onSignIn={() => signIn(launchLinks.get(id) ?? `/apps/${id}`)}
          onSwitch={() => openSettings("accounts")}
          onRetry={() => void loadAccount(true).then(() => setGeneration((g) => g + 1))}
        />
      )}
      <div ref={slot} style={{ display: "contents" }} />
      {app && !next && sayUnsaved && sayUnsaved !== "closed" && <UnsavedNotice name={app.name} why={sayUnsaved} onClose={() => setSayUnsaved("closed")} />}
      {app && next && waits && waits !== "offline" && waits !== "closed" && <UpdateNotice name={app.name} waits={waits} onUpdate={() => update(next)} onClose={close} />}
    </div>
  );
}

/** Where a notice about the app's frame stands: under where apps have their bars, at the top and the foot. */
const frameNotice = "app-update absolute z-2 inset-x-0 top-14 w-max max-w-[calc(100%_-_24px)] mx-auto flex items-center gap-1 py-1 pr-1 pl-3.5 border border-border rounded-full bg-background text-foreground text-ui [box-shadow:0_4px_16px_rgb(0_0_0_/_0.1)] [&>span]:min-w-0 [&_button]:flex-none";

const CloseNotice = ({ onClose }: { onClose: () => void }) => (
  <button type="button" className={ghostButton} aria-label="Close" onClick={onClose}>
    <Icon name="cancel-01" size={14} />
  </button>
);

/** Something written here hasn't been saved for UNSAVED_MS, and the app's move waits for it (let-go.ts). */
function UnsavedNotice({ name, why, onClose }: { name: string; why: Unsaved; onClose: () => void }) {
  return (
    <div className={frameNotice} role="status" data-unsaved={why}>
      <span>
        Something you {why === "app" ? "did" : "wrote"} in {name} isn't saved yet. {why === "text" ? "Copy it before you close this tab." : "Keep this tab open."}
      </span>
      <CloseNotice onClose={onClose} />
    </div>
  );
}

/**
 * The app has a newer build here and its frame is in use: it moves by itself once it isn't (build-moves.ts), or now, on
 * Update.
 */
function UpdateNotice({ name, waits, onUpdate, onClose }: { name: string; waits: Waits; onUpdate: () => void; onClose: () => void }) {
  return (
    <div className={frameNotice} role="status" data-update-waits={waits}>
      <span>
        {name} has an update.{isUnsaved(waits) ? " What you did here may not be saved yet." : ""}
      </span>
      <button type="button" className={ghostButton} onClick={onUpdate}>
        Update
      </button>
      <CloseNotice onClose={onClose} />
    </div>
  );
}

/**
 * An installed app that can no longer open (error-filing.ts noLongerOpens): this copy can't be verified anymore. The
 * person can remove it, or fork it (the build that is here becomes their own app, without the publisher's sign-ins:
 * ForkButton); the check's words (a re-sign hint) show only for an app from `alto dev`.
 */
function NoLongerOpens({ app, detail }: { app: InstalledApp; detail: string }) {
  const dev = app.id.startsWith("dev-");
  return (
    <div className={appMessage} role="status" data-no-longer-opens>
      <h2>{app.name} can no longer open</h2>
      <p>This copy can't be verified anymore, so Alto won't run it. You can remove it from this device.</p>
      {dev && <p>{detail}</p>}
      <RemoveApp app={app} className="danger" />
      <ForkButton app={app} />
    </div>
  );
}

/**
 * An app whose build its host no longer keeps (code "gone": a feed keeps only its newest few), with a feed: the person
 * updates it now, with its data (updates.ts updateGone: a staged build first, a build that wants new hosts asked about
 * once a press). Removing it stays, second.
 */
function Gone({ app, onUpdated }: { app: InstalledApp; onUpdated: () => void }) {
  const [updating, setUpdating] = useState(false);
  const [failed, setFailed] = useState<string>();
  const update = async () => {
    setUpdating(true);
    setFailed(undefined);
    const r = await updateGone(app.id).catch((e: unknown) => ({ status: "failed" as const, error: errorMessage(e) }));
    if (r.status === "updated") return onUpdated();
    setUpdating(false);
    setFailed(
      r.status === "failed" ? r.error
      : r.status === "held" ? `${app.name}'s newest version wants to reach ${r.hosts.join(", ")}. Allow it to update.`
      : `No newer version of ${app.name} is available yet. Its data is kept. Try again later.`,
    );
  };
  return (
    <div className={appMessage} role="status" data-gone>
      <h2>This version of {app.name} is no longer available</h2>
      <p>Update it to keep using it. Its data is kept.</p>
      {failed && <p role="alert">{failed}</p>}
      <button disabled={updating} aria-busy={updating} onClick={() => void update()}>
        {updating ? `Updating ${app.name}…` : "Update"}
      </button>
      <RemoveApp app={app} className={ghostButton} />
    </div>
  );
}

/** Remove, asked first with its files counted (removeAppConfirm), for an app that can't open as it is. */
function RemoveApp({ app, className }: { app: InstalledApp; className: string }) {
  const [failed, setFailed] = useState<string>();
  const [asking, setAsking] = useState<{ title: string; text: string; action: string; local: string[] }>();
  const ask = () => removeAppConfirm(app).then(setAsking, (e: unknown) => setFailed(shownError(e)));
  const navigate = useNavigate();
  // To Home, as its own Remove: the app is gone from there at once and erased behind it, and back there with why if that
  // fails. Its tabs close with it (AppHost).
  const remove = () => {
    void removeApps([{ id: app.id, local: asking?.local, install: app.install }]);
    setAsking(undefined);
    navigate("/");
  };
  return (
    <>
      {failed && <p role="alert">{failed}</p>}
      <button className={className} onClick={() => void ask()}>
        Remove {app.name}
      </button>
      {asking && <ConfirmDialog title={asking.title} text={asking.text} action={asking.action} onClose={() => setAsking(undefined)} onConfirm={remove} />}
    </>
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
    <div className={appMessage} role="status" data-too-old>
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

/** The signed-in person, as a message about their access names them. */
function whoIs(account: Account) {
  const user = account.status === "signed-in" ? account.user : undefined;
  return user?.name && user.email ? `${user.name} (${user.email})` : (user?.name ?? user?.email ?? "another account");
}

/**
 * A file that didn't open here, in place of what its app draws without it (an empty board, say): why, and what to do. A
 * link without a key brings most people here, so it speaks to whoever got one.
 */
function FileShut({ problem, app, account, onSignIn, onSwitch }: { problem: AccessProblem; app: string; account: Account; onSignIn: () => void; onSwitch: () => void }) {
  const [title, text, action, act] =
    problem === "signed-out"
      ? [`Sign in to open this ${app} file`, "It's in someone's account and opens for the people it's shared with. Sign in or create an account.", "Sign in", onSignIn]
      : problem === "not-member"
        ? [`This ${app} file isn't shared with you`, `You're signed in as ${whoIs(account)}. Ask the person who sent you the link to share the file with you, or switch to the account they shared it with.`, "Switch account", onSwitch]
        : [`This ${app} file isn't here`, "It was deleted, or the link is incomplete. Ask the person who sent it to send it again. If the file is yours, look in Trash."];
  return (
    <div className={appMessage} role="status" data-access={problem}>
      <h2>{title}</h2>
      <p>{text}</p>
      {act && <Button onClick={act}>{action}</Button>}
    </div>
  );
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
  problem: Exclude<AccessProblem, "needs-account" | "missing">;
  account: Account;
  file: string;
  onSignIn: () => void;
  onSwitch: () => void;
  onRetry: () => void;
}) {
  const [text, action, act] =
    problem === "signed-out"
      ? ["You're signed out of Alto.", "Sign in", onSignIn]
      : problem === "sign-in-required"
        ? ["Sign in to use this app.", "Sign in", onSignIn]
      : problem === "not-member"
          ? [`You're signed in as ${whoIs(account)}, who isn't on ${file}.`, "Switch account", onSwitch]
      : problem === "no-answer"
          ? ["Alto can't reach this file right now.", "Try again", onRetry]
          : ["Alto can't reach your account right now. It keeps trying.", "Try again", onRetry];
  return (
    // What's wrong with the person's access to the frame's file: above the frame, over its skeleton.
    <div className="app-access relative z-2 flex items-center justify-center flex-wrap gap-[6px_12px] py-2 px-4 border-b border-b-border bg-background text-foreground text-ui text-center [&_span]:min-w-0 [&_span]:wrap-anywhere" role="status" data-access={problem}>
      <span>{text}</span>
      <button type="button" onClick={act}>
        {action}
      </button>
    </div>
  );
}
