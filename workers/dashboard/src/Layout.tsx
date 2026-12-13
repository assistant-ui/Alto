import { Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import { useReorder } from "./components/useReorder";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { AppIcon } from "./components/AppIcon";
import { DropToInstall } from "./components/DropToInstall";
import { PwaPrompts } from "./components/PwaPrompts";
import { closeTab, getTabs, lastUsedTab, openTab, reorderTabs, useIsAwake, useTabInfo, useTabs } from "./lib/tabs";
import { closeSide, isWide, openFromApp, pruneSide, setMain, sideId, useWindows } from "./lib/windows";
import { HomeTab } from "./components/HomeTab";
import { OPEN_LIVE_FILE, OPEN_SETTINGS, OPEN_SHARE } from "./lib/sandbox";
import { currentLimitNotice, currentPrompt, currentSetupNotice, onPrompts } from "./lib/permissions";
import { currentOwnerPrompt, onOwnerPrompts } from "./lib/owner-prompts";
import { currentInstallPrompt, onInstallPrompts } from "./lib/app-install";
import { currentConnectionPrompt, onConnectionPrompts } from "./lib/connections-account";
import { currentPick, onPicks } from "./lib/picker";
import { AppHost, activeAppId } from "./pages/AppView";
import { withParam } from "./lib/app-url";
import { abandonOpenings, cancelPreload, hover, openWhenReady, preload, unhover } from "./lib/opening";
import { useLayoutMode } from "./canvas/layoutMode";
import { isBuiltinId } from "./terminal/bridge";

const Canvas = lazy(() => import("./canvas/Canvas").then((m) => ({ default: m.Canvas })));
const FilePicker = lazy(() => import("./components/FilePicker").then((m) => ({ default: m.FilePicker })));
const ShareSheet = lazy(() => import("./components/ShareSheet").then((m) => ({ default: m.ShareSheet })));
const PermissionPrompts = lazy(() => import("./components/PermissionPrompts").then((m) => ({ default: m.PermissionPrompts })));
const VoiceNotice = lazy(() => import("./components/VoiceNotice").then((m) => ({ default: m.VoiceNotice })));
const AgentBridge = lazy(() => import("./components/AgentBridge").then((m) => ({ default: m.AgentBridge })));

const hasActivePrompt = () =>
  Boolean(
    currentPrompt() ||
      currentSetupNotice() ||
      currentLimitNotice() ||
      currentOwnerPrompt() ||
      currentInstallPrompt() ||
      currentConnectionPrompt(),
  );

function subscribePrompts(fn: () => void) {
  const offs = [onPrompts(fn), onOwnerPrompts(fn), onInstallPrompts(fn), onConnectionPrompts(fn)];
  return () => offs.forEach((off) => off());
}

export function Layout() {
  const location = useLocation();
  const navigate = useNavigate();
  const inApp = Boolean(activeAppId(location.pathname));
  // Canvas layout (src/canvas): Home and the open apps as windows on one
  // plane, for Home and app routes. Other pages (Dev, share links) show
  // over it while it stays mounted, so its frames survive, with the header
  // back to leave them.
  const canvas = useLayoutMode() === "canvas";
  const onCanvas = canvas && (inApp || location.pathname === "/");
  // The windows (src/lib/windows.ts): the route is the main window; on a wide
  // screen, in the tabs layout, a file an app opened shows beside it.
  const windows = useWindows();
  const tabs = useTabs();
  const active = activeAppId(location.pathname);
  const [wide, setWide] = useState(isWide);
  useEffect(() => {
    const resize = () => setWide(isWide());
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const kept = sideId(windows);
  const side = !canvas && wide && active && kept && kept !== active && tabs.includes(kept) ? kept : undefined;
  // A link that names a side window (?side=<id>) opens its file's tab.
  useEffect(() => {
    const linked = new URLSearchParams(window.location.search).get("side");
    if (linked) openTab(linked);
  }, []);
  useEffect(() => setMain(location.pathname), [location.pathname]);
  // The person went elsewhere (another tab, a page) while a file was opening behind: it doesn't open over them.
  const where = active ?? location.pathname;
  useEffect(() => abandonOpenings(), [where]);
  // The side window's file opened in the main window: it moved there.
  useEffect(() => {
    if (kept && kept === active) closeSide();
  }, [kept, active]);
  // A closed tab leaves the side window's stack.
  useEffect(() => pruneSide((id) => getTabs().includes(id)), [tabs]);
  // The URL names the side window's screen, so a link or a reload shows both.
  useEffect(() => {
    if ((new URLSearchParams(location.search).get("side") ?? undefined) === side) return;
    // The app's own params stay as they were (src/lib/app-url.ts).
    navigate({ pathname: location.pathname, search: withParam(location.search, "side", side), hash: location.hash }, { replace: true });
  }, [side, location.pathname, location.search, location.hash, navigate]);
  // An app opened another file (appos.newLiveFile(), appos.files.openInApp(), a
  // page's new window): beside it on a wide screen, else in its place, where
  // back returns to the app that asked.
  const canvasNow = useRef(canvas);
  canvasNow.current = canvas;
  useEffect(() => {
    const open = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      const from = activeAppId(window.location.pathname);
      if (!canvasNow.current && openFromApp(id, { wide: isWide(), from })) return void openTab(id);
      openWhenReady(id, () => navigate(`/apps/${id}`));
    };
    window.addEventListener(OPEN_LIVE_FILE, open);
    // The shell's "Set up AI" prompt, or an app's appos.openSettings().
    const settings = () => navigate("/settings");
    window.addEventListener(OPEN_SETTINGS, settings);
    // Home's or the Files app's "Share…" (with the file's title), or an app's appos.openShare(id).
    const share = (e: Event) => setShare((e as CustomEvent<{ appId: string; liveWorker: string; title?: string }>).detail);
    window.addEventListener(OPEN_SHARE, share);
    return () => {
      window.removeEventListener(OPEN_LIVE_FILE, open);
      window.removeEventListener(OPEN_SETTINGS, settings);
      window.removeEventListener(OPEN_SHARE, share);
    };
  }, [navigate]);
  const [share, setShare] = useState<{ appId: string; liveWorker: string; title?: string } | null>(null);
  const picking = Boolean(useSyncExternalStore(onPicks, currentPick, currentPick));
  const prompting = useSyncExternalStore(subscribePrompts, hasActivePrompt, hasActivePrompt);
  const [voiceShown, setVoiceShown] = useState(false);
  const [bridgeReady, setBridgeReady] = useState(false);
  useEffect(() => {
    setBridgeReady(true);
    const show = () => setVoiceShown(true);
    window.addEventListener("appos:voice-notice", show, { once: true });
    return () => window.removeEventListener("appos:voice-notice", show);
  }, []);
  return (
    <div className="shell">
      {/* The canvas is full-window: its launcher (Cmd+K) is Home there. */}
      {!onCanvas && (
        <header className="header">
          <HomeTab />
          <AppTabs />
        </header>
      )}
      {canvas ? (
        <main className={`main${onCanvas ? " in-app on-canvas" : ""}`}>
          {/* On "/" the canvas shows Home itself. */}
          {location.pathname !== "/" && (
            <Suspense fallback={null}>
              <Outlet />
            </Suspense>
          )}
          <Suspense fallback={null}>
            <Canvas hidden={!onCanvas} />
          </Suspense>
        </main>
      ) : (
        <main className={`main${inApp ? " in-app" : ""}`}>
          <Suspense fallback={null}>
            <Outlet />
          </Suspense>
          <AppHost side={side} />
        </main>
      )}
      <DropToInstall />
      <PwaPrompts />
      {prompting && (
        <Suspense fallback={null}>
          <PermissionPrompts />
        </Suspense>
      )}
      {voiceShown && (
        <Suspense fallback={null}>
          <VoiceNotice />
        </Suspense>
      )}
      {picking && (
        <Suspense fallback={null}>
          <FilePicker />
        </Suspense>
      )}
      {bridgeReady && (
        <Suspense fallback={null}>
          <AgentBridge />
        </Suspense>
      )}
      {share && (
        <Suspense fallback={null}>
          <ShareSheet key={share.liveWorker} appId={share.appId} liveWorker={share.liveWorker} title={share.title} onClose={() => setShare(null)} />
        </Suspense>
      )}
    </div>
  );
}

type Reorder = ReturnType<typeof useReorder<string>>;

/** App tabs, after the system tabs. Drag to reorder (touch: hold, then drag);
 * the system tabs never move. */
function AppTabs() {
  const tabs = useTabs();
  const active = activeAppId(useLocation().pathname);
  const reorder = useReorder<string>({
    items: tabs,
    getId: (id) => id,
    onLift: (id) => {
      unhover(id);
      cancelPreload(id);
    },
    onDragStart: () => {
      unhover();
      for (const id of tabs) cancelPreload(id);
    },
    onReorder: reorderTabs,
    axis: "x",
  });
  return (
    <ul
      className="app-tabs"
      ref={reorder.gridRef}
      role="tablist"
      aria-label="Open apps"
      hidden={tabs.length === 0}
    >
      {tabs.map((id) => (
        <AppTab key={id} id={id} active={id === active} reorder={reorder} />
      ))}
    </ul>
  );
}

function AppTab({ id, active, reorder }: { id: string; active: boolean; reorder: Reorder }) {
  const info = useTabInfo(id);
  const awake = useIsAwake(id);
  const navigate = useNavigate();
  const name = info?.name ?? "…";
  const ref = useRef<HTMLLIElement>(null);

  // The selected tab scrolls into view, again once its name has loaded.
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, name]);
  const close = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    closeTab(id);
    if (active) {
      const next = lastUsedTab(id);
      navigate(next ? `/apps/${next}` : "/");
    }
  };
  return (
    <li
      ref={ref}
      className={`app-tab${active ? " active" : ""}${info?.error ? " has-error" : ""}`}
      role="tab"
      aria-selected={active}
      data-id={id}
      data-tab-id={id}
      data-hibernated={!active && !isBuiltinId(id) && !awake ? "" : undefined}
      onPointerMove={(e) => {
        if (e.pointerType === "mouse" && e.buttons === 0 && !active) hover(id, () => id);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse" && e.buttons === 0) unhover(id);
      }}
      onPointerDown={(e) => {
        if (e.button === 0 && !active) preload(id);
        reorder.onPointerDown(id, e);
      }}
      onPointerCancel={() => {
        unhover(id);
        cancelPreload(id);
      }}
      onContextMenu={(e) => {
        // A touch hold lifts the tab for dragging; no native menu.
        if (reorder.touchActive()) e.preventDefault();
      }}
      data-sandbox-origin={info?.origin}
      data-publisher={info?.publisher}
      data-open-ms={info?.openMs}
      data-open-path={info?.openPath}
      title={info?.title}
    >
      <NavLink
        to={`/apps/${id}`}
        className="app-tab-link"
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onClick={(e) => {
          // The click that ends a drag doesn't select the tab.
          if (reorder.consumeClick()) {
            e.preventDefault();
            return;
          }
          // Waking a sleeping tab paints its frame behind what shows first so switching never flashes a blank pane.
          if (!active && !awake && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
            e.preventDefault();
            openWhenReady(id, () => navigate(`/apps/${id}`));
          }
        }}
        onAuxClick={(e) => e.button === 1 && close(e)}
      >
        <AppIcon name={name} icon={info?.icon} appKey={info?.appKey ?? id} />
        <span className="app-tab-name">{name}</span>
      </NavLink>
      <button
        className="app-tab-close"
        aria-label={`Close ${name}`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={close}
      >
        <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden>
          <path d="M2.5 2.5l5 5M7.5 2.5l-5 5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </button>
    </li>
  );
}
