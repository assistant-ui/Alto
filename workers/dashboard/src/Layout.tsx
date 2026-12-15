import { Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import { useReorder } from "./components/useReorder";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { AppIcon } from "./components/AppIcon";
import { ErrorBoundary, errorText } from "./components/ErrorBoundary";
import { DropToInstall } from "./components/DropToInstall";
import { InstallLink } from "./components/InstallLink";
import { PwaPrompts } from "./components/PwaPrompts";
import { AllowSheet, DbatBroker } from "./lib/dbat";
import { closeTab, getTabs, lastUsedTab, openTab, reorderTabs, useIsAwake, useTabInfo, useTabs } from "./lib/tabs";
import { closeSide, isWide, openFromApp, pruneSide, setMain, sideId, useWindows } from "./lib/windows";
import { HomeTab } from "./components/HomeTab";
import { HeaderMenus } from "./components/HeaderMenus";
import { OPEN_HISTORY, OPEN_LIVE_FILE, OPEN_SETTINGS, OPEN_SHARE, type SettingsPane } from "./lib/sandbox";
import { anyPrompt, onAnyPrompt } from "./lib/prompt-kinds";
import { currentPick, onPicks } from "./lib/picker";
import { AppHost, activeAppId, markOpened } from "./pages/AppView";
import { withParam } from "./lib/app-url";
import { abandon, abandonOpenings, cancelPreload, hover, openWhenReady, preload, unhover } from "./lib/opening";

const FilePicker = lazy(() => import("./components/FilePicker").then((m) => ({ default: m.FilePicker })));
const ShareSheet = lazy(() => import("./components/ShareSheet").then((m) => ({ default: m.ShareSheet })));
const HistorySheet = lazy(() => import("./components/HistorySheet").then((m) => ({ default: m.HistorySheet })));
const PermissionPrompts = lazy(() => import("./components/PermissionPrompts").then((m) => ({ default: m.PermissionPrompts })));
const VoiceNotice = lazy(() => import("./components/VoiceNotice").then((m) => ({ default: m.VoiceNotice })));
const AgentBridge = lazy(() => import("./components/AgentBridge").then((m) => ({ default: m.AgentBridge })));
const QuickOpen = lazy(() => import("./components/QuickOpen").then((m) => ({ default: m.QuickOpen })));
const SettingsDialog = lazy(() => import("./components/Settings").then((m) => ({ default: m.SettingsDialog })));

/**
 * The pane an address opens Settings at, over Home. Settings has no page, but sign-ins still come back to these: a
 * provider's to /settings/<provider>, a host's and the cloud's to /accounts.
 */
function paneAt(pathname: string): SettingsPane | undefined {
  const path = pathname.replace(/\/+$/, "");
  if (path === "/accounts") return "accounts";
  if (path === "/settings") return "ai";
  if (path.startsWith("/settings/")) return "connections";
  return undefined;
}

export function Layout() {
  const location = useLocation();
  const navigate = useNavigate();
  const inApp = Boolean(activeAppId(location.pathname));
  // The windows (src/lib/windows.ts): the route is the main window; on a wide
  // screen, a file an app opened shows beside it.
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
  const side = wide && active && kept && kept !== active && tabs.includes(kept) ? kept : undefined;
  // The file the side window shows was opened too (a preload behind what shows isn't).
  useEffect(() => {
    if (side) markOpened(side);
  }, [side]);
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
  useEffect(() => {
    const open = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      const from = activeAppId(window.location.pathname);
      if (openFromApp(id, { wide: isWide(), from })) return void openTab(id);
      openWhenReady(id, () => navigate(`/apps/${id}`));
    };
    window.addEventListener(OPEN_LIVE_FILE, open);
    // The shell's own ways in (its menu, Home's dock, the "Set up AI" prompt), or an app's appos.openSettings().
    const settings = (e: Event) => setSettings((e as CustomEvent<SettingsPane | null>).detail ?? "ai");
    window.addEventListener(OPEN_SETTINGS, settings);
    // Home's or the Files app's "Share…" (with the file's title), or an app's appos.share(id).
    const share = (e: Event) => setShare((e as CustomEvent<{ appId: string; liveWorker: string; title?: string }>).detail);
    window.addEventListener(OPEN_SHARE, share);
    // The Files app's "History…".
    const history = (e: Event) => setHistory((e as CustomEvent<{ appId: string; liveWorker: string; title?: string }>).detail);
    window.addEventListener(OPEN_HISTORY, history);
    return () => {
      window.removeEventListener(OPEN_LIVE_FILE, open);
      window.removeEventListener(OPEN_SETTINGS, settings);
      window.removeEventListener(OPEN_SHARE, share);
      window.removeEventListener(OPEN_HISTORY, history);
    };
  }, [navigate]);
  // A tap on a pushed notice while appOS is open (src/sw.js): what it opens, opens here.
  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    const open = (e: MessageEvent<{ type?: unknown; path?: unknown }>) => {
      if (e.data?.type === "appos:open" && typeof e.data.path === "string" && /^\/(?![/\\])/.test(e.data.path)) navigate(e.data.path);
    };
    sw.addEventListener("message", open);
    return () => sw.removeEventListener("message", open);
  }, [navigate]);
  const [share, setShare] = useState<{ appId: string; liveWorker: string; title?: string } | null>(null);
  const [history, setHistory] = useState<{ appId: string; liveWorker: string; title?: string } | null>(null);
  // ⌘K or Ctrl+K: quick open, and again to close it; not over another sheet. Only keys the shell's own page gets: one
  // pressed in an app's frame is the app's, and never reaches here.
  const [finding, setFinding] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== "k" && e.key !== "K") || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.defaultPrevented) return;
      e.preventDefault();
      // Closed as Escape closes it, so focus goes back to where it was.
      const shown = document.querySelector<HTMLDialogElement>("dialog.quick-open");
      if (shown) shown.close();
      else if (!document.querySelector("dialog:modal")) setFinding(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const [settings, setSettings] = useState<SettingsPane | null>(null);
  useEffect(() => {
    const pane = paneAt(location.pathname);
    if (pane) setSettings(pane);
  }, [location.pathname]);
  // Closed at one of its addresses: Home is what shows, so that is where the tab is.
  const closeSettings = () => {
    setSettings(null);
    if (paneAt(window.location.pathname)) navigate("/home", { replace: true });
  };
  const picking = Boolean(useSyncExternalStore(onPicks, currentPick, currentPick));
  const prompting = useSyncExternalStore(onAnyPrompt, anyPrompt, anyPrompt);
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
      <header className="header">
        <HomeTab />
        <AppTabs />
        <HeaderMenus />
      </header>
      <main className={`main${inApp ? " in-app" : ""}`}>
        {/* A page that fails (a lazy page whose download failed) stops alone: the open apps beside it stay. Going elsewhere clears it. */}
        <ErrorBoundary
          resetOn={location.pathname}
          fallback={(error) => (
            <div className="app-message" role="alert">
              <h2>This page stopped</h2>
              <p>{errorText(error)}</p>
              <button onClick={() => window.location.reload()}>Reload</button>
            </div>
          )}
        >
          <Suspense fallback={null}>
            <Outlet />
          </Suspense>
        </ErrorBoundary>
        <AppHost side={side} />
      </main>
      <DropToInstall />
      <InstallLink />
      <PwaPrompts />
      <DbatBroker />
      <AllowSheet />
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
      {settings && (
        <Suspense fallback={null}>
          <SettingsDialog pane={settings} onPane={setSettings} onClose={closeSettings} />
        </Suspense>
      )}
      {share && (
        <Suspense fallback={null}>
          <ShareSheet key={share.liveWorker} appId={share.appId} liveWorker={share.liveWorker} title={share.title} onClose={() => setShare(null)} />
        </Suspense>
      )}
      {history && (
        <Suspense fallback={null}>
          <HistorySheet key={history.liveWorker} appId={history.appId} liveWorker={history.liveWorker} title={history.title} onClose={() => setHistory(null)} />
        </Suspense>
      )}
      {finding && (
        <Suspense fallback={null}>
          <QuickOpen onClose={() => setFinding(false)} />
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
    // A tab closed as it wakes doesn't come back when its app paints.
    abandon(id);
    closeTab(id);
    if (active) {
      const next = lastUsedTab(id);
      navigate(next ? `/apps/${next}` : "/home");
    }
  };
  return (
    <li
      ref={ref}
      className={`app-tab${active ? " active" : ""}${info?.error ? " has-error" : ""}`}
      role="tab"
      aria-selected={active}
      data-id={id}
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
      title={info?.title}
    >
      <NavLink
        to={`/apps/${id}`}
        className="app-tab-link"
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onClick={(e) => {
          // The click that ends a drag doesn't select the tab.
          if (reorder.consumeClick(e.detail)) {
            e.preventDefault();
            return;
          }
          // The selected tab is where the person is: clicking it again leaves the URL and its Forward history alone.
          if (active && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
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
