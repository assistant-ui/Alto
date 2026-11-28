import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import {
  getApp,
  onAppsChanged,
  publisherLabel,
  sourceLabel,
  type InstalledApp,
  type VerifiedSummary,
} from "../lib/apps";
import { launch, launchLinks, sandboxOrigin, type AccessProblem, type OpenTiming } from "../lib/sandbox";
import { loadAccount, signIn, useAccount, type Account } from "../lib/cloud";
import { closeTab, getTabs, openTab, returnStartPath, setTabInfo, takeStartPath, useTabInfo, useTabs } from "../lib/tabs";
import { closeSide, sideBack, sideForward, useWindows } from "../lib/windows";
import { can } from "../lib/wm";
import { updateApp } from "../lib/apps";
import { appForOpen } from "../lib/updates";
import { getLiveFile, liveFileTitle, listLiveFiles, onLiveFilesChanged, updateLiveFile, type LiveFile } from "../lib/live-files";
import { isBrowserId, isBuiltinId, isStoreId, isTerminalId } from "../terminal/bridge";
import { StorePane } from "../store/StorePane";
import { grantsOf, onPermissionsChanged } from "../lib/permissions";
import { BASE_FRAME_ALLOW, frameAllow } from "../lib/swbn/manifest";
import { TerminalPane } from "../terminal/TerminalPane";
import { BrowserPane } from "../browser/BrowserPane";

/** The /apps/:id route: selects (or opens) that live file's tab. `id` is a
 * live file id; an app's first live file has the app's id, so links from before
 * live files still open. The app itself runs in AppHost, outside the routes. */
export function AppRoute() {
  const { id } = useParams();
  useEffect(() => {
    if (!id) return;
    const opening = !getTabs().includes(id);
    openTab(id);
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

/** The id of the app tab the route points at, if any. */
export function activeAppId(pathname: string): string | undefined {
  return /^\/apps\/([^/]+)$/.exec(pathname)?.[1];
}

/**
 * Every open tab's app, each in its own iframe that stays alive while other
 * tabs or pages show. Only the active tab is visible. Rendered by Layout, so
 * route changes never unmount the frames; closing a tab does. `side`: the
 * file the side window shows (src/lib/windows.ts), beside the active tab's.
 */
export function AppHost({ side }: { side?: string }) {
  const tabs = useTabs();
  const active = activeAppId(useLocation().pathname);

  // Tabs of deleted live files close.
  useEffect(() => {
    const prune = () =>
      void listLiveFiles().then((liveFiles) => {
        const ids = new Set(liveFiles.map((g) => g.id));
        for (const t of tabs) if (!ids.has(t) && !isBuiltinId(t)) closeTab(t);
      });
    prune();
    const offApps = onAppsChanged(prune);
    const offLiveFiles = onLiveFilesChanged(prune);
    return () => {
      offApps();
      offLiveFiles();
    };
  }, [tabs]);

  return (
    <div className={`app-host${active ? " active" : ""}`} aria-hidden={active ? undefined : true}>
      {tabs.map((id) => (
        <TabPane key={id} id={id} active={id === active || id === side} side={id === side} />
      ))}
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

/** One open tab's content: an app's frame, or a built-in terminal, browser or the App Store.
 * `windowed`: shown as a canvas window (src/canvas), always visible. `side`: shown
 * in the side window (src/lib/windows.ts), beside the active tab. */
export function TabPane({ id, active, windowed, side }: { id: string; active: boolean; windowed?: boolean; side?: boolean }) {
  return isTerminalId(id) ? (
    <TerminalPane id={id} active={active} windowed={windowed} side={side} />
  ) : isBrowserId(id) ? (
    <BrowserPane id={id} active={active} windowed={windowed} side={side} />
  ) : isStoreId(id) ? (
    <StorePane id={id} active={active} windowed={windowed} side={side} />
  ) : (
    <AppPane id={id} active={active} windowed={windowed} side={side} />
  );
}

function AppPane({ id, active, windowed, side }: { id: string; active: boolean; windowed?: boolean; side?: boolean }) {
  const [app, setApp] = useState<InstalledApp | null | undefined>(undefined);
  /** The installed app as the open found it: its name and icon while the open waits for an update. */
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
  const frame = useRef<HTMLIFrameElement>(null);
  // The mic is delegated into the frame only once the app has the grant
  // (src/lib/permissions.ts). A change applies from its next navigation, so
  // a running app is never reloaded for it; appos.voice needs no delegation.
  const [mic, setMic] = useState(false);
  useEffect(() => {
    if (!app) return;
    const did = app.bundleId;
    const load = () => void grantsOf(did).then((g) => setMic(g.microphone === "granted"));
    load();
    return onPermissionsChanged(load);
  }, [app]);

  useEffect(() => {
    let appId: string | undefined;
    const keep = (a: InstalledApp | undefined) =>
      setApp((current) => (current && a && current.hash === a.hash ? current : (a ?? null)));
    // The frame opens on the newest build: an update that waited applies first, and the app's feed is checked
    // (briefly), so the frame doesn't relaunch with a newer build a few seconds in. Changes to the apps meanwhile
    // don't launch it; they're read once it opens.
    let opened = false;
    let changed = false;
    const reread = () => void (appId && getApp(appId).then(keep));
    void getLiveFile(id)
      .then(async (g) => {
        if (!g) return keep(undefined);
        appId = g.app;
        setLiveFile(g);
        void getApp(g.app).then((a) => a && setInstalled(a));
        keep(await appForOpen(g.app));
        opened = true;
        if (changed) reread();
      })
      .catch((e: Error) => setError(e.message));
    // A push or promote can replace the bundle while the app is open: reload.
    const offApps = onAppsChanged(() => {
      if (opened) reread();
      else changed = true;
    });
    // A renamed live file shows its new title.
    const offLiveFiles = onLiveFilesChanged(() => void getLiveFile(id).then((g) => g && setLiveFile(g)));
    return () => {
      offApps();
      offLiveFiles();
    };
  }, [id]);

  useEffect(() => {
    if (!app || !frame.current) return;
    setError(null);
    setErrorCode(undefined);
    setLoaded(false);
    setTiming(null);
    setIdentity(null);
    setAccess(null);
    const run = takeover;
    setTakeover(false);
    const startPath = takeStartPath(id);
    let ran = false;
    const stop = launch(
      frame.current,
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
      },
      { takeover: run, startPath, liveFile: liveFile, pinchToCanvas: !!windowed },
    );
    return () => {
      stop();
      // Closed before the app ran (a share link reopening its tab): the next launch lands on the link instead.
      if (startPath && !ran) returnStartPath(id, startPath);
    };
    // `takeover` is read once per launch; a generation bump starts it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app, generation]);

  // What the header tab shows: name, icon, tooltip and test hooks. While the open waits for an update, the installed
  // app's.
  const shown = app ?? installed;
  const verified = identity ?? shown?.sandbox?.identity;
  useEffect(() => {
    if (!shown) return;
    const origin = sandboxOrigin(shown.key);
    setTabInfo(id, {
      name: liveFile ? liveFileTitle(liveFile, shown) : shown.name,
      icon: shown.icon,
      appKey: shown.key,
      origin,
      publisher: publisherLabel({ ...shown, verifiedId: verified?.id }).text,
      openMs: timing?.ms,
      openPath: timing?.path,
      error: error ?? undefined,
      title: [
        liveFile ? liveFileTitle(liveFile, shown) : shown.name,
        publisherLabel({ ...shown, verifiedId: verified?.id }).text,
        `DID: ${shown.bundleId}`,
        `From: ${sourceLabel(shown)}`,
        `Origin: ${origin}`,
        verified?.keysChanged && "Keys changed since install",
        timing && `Opened in ${timing.ms} ms (${timing.path})`,
      ]
        .filter(Boolean)
        .join("\n"),
    });
  }, [id, shown, liveFile, timing, verified, error]);

  return (
    <div
      className={`app-pane${active ? " active" : ""}${windowed ? " windowed" : ""}${side ? " side" : ""}`}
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
      {app && (
        <iframe
          key={generation}
          ref={frame}
          className={`app-frame${loaded && !error ? " loaded" : ""}`}
          title={app.name}
          // Copying and the wake lock (BASE_FRAME_ALLOW), then what the app
          // declared (appos.permissions) or was granted (the mic).
          allow={[...BASE_FRAME_ALLOW, ...(mic ? ["microphone"] : []), ...frameAllow(app.permissions)].join("; ")}
        />
      )}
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
