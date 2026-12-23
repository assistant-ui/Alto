import { Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import { useReorder } from "./components/useReorder";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { AppIcon } from "./components/AppIcon";
import { FileGlyph } from "./components/Glyph";
import { Icon } from "./components/Icon";
import { ErrorBoundary, LazyPart, errorText } from "./components/ErrorBoundary";
import { DropToInstall } from "./components/DropToInstall";
import { InstallLink } from "./components/InstallLink";
import { PwaPrompts, UpdateBar } from "./components/PwaPrompts";
import { AllowSheet, DbatBroker, useAllowWanted } from "./lib/dbat";
import { useAccount } from "./lib/cloud";
import { closeTab, getTabInfo, getTabs, lastUsedTab, openTab, reorderTabs, useIsAwake, useTabBadge, useTabInfo, useTabs } from "./lib/tabs";
import { closeSide, isWide, openFromApp, pruneSide, setMain, sideId, useWindows } from "./lib/windows";
import { HomeTab } from "./components/HomeTab";
import { Menu, MenuItem, MenuSeparator } from "./components/Menu";
import { AltoFace } from "./components/AltoFace";
import { TabTools } from "./components/TabTools";
import { AgentItems, TabMenu, showAgent } from "./components/TabMenu";
import { AgentDots } from "./components/AgentDots";
import { PinnedAgents } from "./components/PinnedAgents";
import { useFileAgents, useTabFile } from "./lib/file-agents";
import { WithSidebar, useSidebar } from "./components/Sidebar";
import { NavToggle, WithNavSidebar, useNavSidebar } from "./components/NavSidebar";
import { Wallpaper } from "./components/Wallpaper";
import { HistoryButtons } from "./components/HistoryButtons";
import { HeaderMenus } from "./components/HeaderMenus";
import { SkeletonWait } from "./components/SkeletonReveal";
import { AddMenu, NewAppMenu, useNewApp } from "./components/NewApp";
import { OPEN_FORK, OPEN_HISTORY, OPEN_LIVE_FILE, OPEN_NEW_APP, OPEN_QUICK, OPEN_SETTINGS, OPEN_SHARE, type ForkAsk, type SettingsPane } from "./lib/sandbox";
import { OPEN_AGENT_SESSION } from "./lib/agent-start";
import { anyPrompt, onAnyPrompt } from "./lib/prompt-kinds";
import { toggleTheme } from "./lib/theme";
import { currentPick, onPicks } from "./lib/picker";
import { saveTab } from "./lib/drafts";
import { SaveDraft } from "./components/SaveDraft";
import { Said } from "./components/Said";
import { isBuiltinId } from "./lib/tab-ids";
import { AppHost, activeAppId, markOpened } from "./pages/AppView";
import { withParam } from "./lib/app-url";
import { abandon, abandonOpenings, cancelPreload, hover, openAt, preload, unhover } from "./lib/opening";
import { floatBar, headerMenu, homeTab, appMessage, pageWait } from "./components/looks";

const appTabName = "app-tab-name overflow-hidden text-ellipsis whitespace-nowrap [.app-tab.has-error_&]:text-danger";

const FilePicker = lazy(() => import("./components/FilePicker").then((m) => ({ default: m.FilePicker })));
const HistorySheet = lazy(() => import("./components/HistorySheet").then((m) => ({ default: m.HistorySheet })));
const ShareSheet = lazy(() => import("./components/ShareSheet").then((m) => ({ default: m.ShareSheet })));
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

/** What is under a phone's header where a page scrolls under it: that page's ground (Explore's is its own, explore/in-shell.css), solid behind the icons and gone just below them. */
const phoneGround = "max-desk:before:content-[''] max-desk:before:absolute max-desk:before:inset-x-0 max-desk:before:top-0 max-desk:before:-bottom-2 max-desk:before:-z-1 max-desk:before:[background:linear-gradient(var(--page-ground,var(--bg))_70%,transparent)]";

export function Layout() {
  const location = useLocation();
  const navigate = useNavigate();
  const inApp = Boolean(activeAppId(location.pathname));
  // Home is the page, or behind Settings at one of its addresses: its wallpaper is behind the header and the page.
  const onHome = location.pathname.replace(/\/+$/, "") === "" || paneAt(location.pathname) !== undefined;
  // The windows (src/lib/windows.ts): the route is the main window; on a wide
  // screen, a file an app opened shows beside it.
  const windows = useWindows();
  const tabs = useTabs();
  const active = activeAppId(location.pathname);
  // The sidebar is the chat with Alto, which Alto's face opens: Home's, in its dock, and the one in the corner of the other pages. Chat is that assistant's own page, and a draft has it in its corner, so there it is away.
  const chatBar = useSidebar();
  const chat = !/^\/(chat|dev)(\/|$)/.test(location.pathname);
  const sidebar = chat ? chatBar : { ...chatBar, open: false, panel: false, popup: false };
  // Alto's own sidebar, in a left panel at the start: where to go (NavSidebar.tsx).
  const nav = useNavSidebar(sidebar.phone);
  const signedOut = useAccount().status === "signed-out";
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
  // An app opened another file (alto.newLiveFile(), alto.files.openInApp(), a
  // page's new window): beside it on a wide screen, else in its place, where
  // back returns to the app that asked.
  useEffect(() => {
    const open = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      const from = activeAppId(window.location.pathname);
      if (openFromApp(id, { wide: isWide(), from })) return void openTab(id);
      openAt({ id }, navigate);
    };
    window.addEventListener(OPEN_LIVE_FILE, open);
    // The shell's own ways in (its menu, the "Set up AI" prompt), or an app's alto.openSettings().
    const settings = (e: Event) => {
      const { pane, setting } = (e as CustomEvent<{ pane: SettingsPane; setting?: string }>).detail;
      setSetting(setting);
      setSettings(pane);
    };
    window.addEventListener(OPEN_SETTINGS, settings);
    // Home's or the Files app's "Share…" (with the file's title), or an app's alto.share(id); with no liveWorker, a file still on this device.
    const share = (e: Event) => setShare((e as CustomEvent<{ appId: string; liveWorker: string; title?: string }>).detail);
    window.addEventListener(OPEN_SHARE, share);
    // The Files app's "Version history…".
    const history = (e: Event) => setHistory((e as CustomEvent<{ appId: string; liveWorker: string; title: string }>).detail);
    window.addEventListener(OPEN_HISTORY, history);
    // An app's alto.agents.show: that session's page in Agents.
    const agent = (e: Event) => navigate(`/agents/${encodeURIComponent((e as CustomEvent<string>).detail)}`);
    window.addEventListener(OPEN_AGENT_SESSION, agent);
    return () => {
      window.removeEventListener(OPEN_AGENT_SESSION, agent);
      window.removeEventListener(OPEN_LIVE_FILE, open);
      window.removeEventListener(OPEN_SETTINGS, settings);
      window.removeEventListener(OPEN_SHARE, share);
      window.removeEventListener(OPEN_HISTORY, history);
    };
  }, [navigate]);
  // A tap on a pushed notice while Alto is open (src/sw.js): what it opens, opens here.
  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    const open = (e: MessageEvent<{ type?: unknown; path?: unknown }>) => {
      if (e.data?.type === "alto:open" && typeof e.data.path === "string" && /^\/(?![/\\])/.test(e.data.path)) navigate(e.data.path);
    };
    sw.addEventListener("message", open);
    return () => sw.removeEventListener("message", open);
  }, [navigate]);
  const add = useNewApp();
  // New › App in Browse.
  useEffect(() => {
    window.addEventListener(OPEN_NEW_APP, add.start);
    return () => window.removeEventListener(OPEN_NEW_APP, add.start);
  }, [add.start]);
  // Fork in Browse.
  useEffect(() => {
    const fork = (e: Event) => {
      const { app, answer } = (e as CustomEvent<ForkAsk>).detail;
      answer(add.fork(app));
    };
    window.addEventListener(OPEN_FORK, fork);
    return () => window.removeEventListener(OPEN_FORK, fork);
  }, [add.fork]);
  const [share, setShare] = useState<{ appId: string; liveWorker: string; title?: string } | null>(null);
  const [history, setHistory] = useState<{ appId: string; liveWorker: string; title: string } | null>(null);
  // ⌘K or Ctrl+K: quick open, and again to close it; not over another sheet. Only keys the shell's own page gets: one
  // pressed in an app's frame is the app's, and never reaches here.
  const [finding, setFinding] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== "k" && e.key !== "K") || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.defaultPrevented) return;
      e.preventDefault();
      // Closed as Escape closes it, so focus goes back to where it was.
      const shown = document.querySelector<HTMLDialogElement>("dialog.find");
      if (shown) shown.close();
      else if (!document.querySelector("dialog:modal")) setFinding(true);
    };
    // A button for it: Developer's gooey plus.
    const asked = () => setFinding(true);
    document.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_QUICK, asked);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_QUICK, asked);
    };
  }, []);
  // ⌘S or Ctrl+S while focus is in the shell over an open app tab: Save for its file (lib/drafts.ts). One pressed in the
  // app comes from its frame (sandbox.ts alto:save-key).
  useEffect(() => {
    const onSaveKey = (e: KeyboardEvent) => {
      if ((e.key !== "s" && e.key !== "S") || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.defaultPrevented) return;
      const tab = activeAppId(window.location.pathname);
      if (!tab) return;
      // Over a dialog (Save itself) and a start page too: never the browser's own "Save page".
      e.preventDefault();
      if (!e.repeat && !isBuiltinId(tab) && !document.querySelector("dialog:modal")) void saveTab(tab);
    };
    document.addEventListener("keydown", onSaveKey);
    return () => document.removeEventListener("keydown", onSaveKey);
  }, []);
  // D: the other theme, light or dark. Not with a modifier, held down, or while typing. Only keys the shell's own page
  // gets: one pressed in an app's frame is the app's.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== "d" && e.key !== "D") || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat || e.defaultPrevented) return;
      const at = e.target instanceof Element ? e.target : null;
      if (at?.closest("input, textarea, select, [contenteditable]")) return;
      toggleTheme();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const [settings, setSettings] = useState<SettingsPane | null>(null);
  // The setting Search opened it at, brought into view as it opens.
  const [setting, setSetting] = useState<string>();
  useEffect(() => {
    const pane = paneAt(location.pathname);
    if (pane) setSettings(pane);
  }, [location.pathname]);
  // Closed at one of its addresses: Home is what shows, so that is where the tab is.
  const closeSettings = () => {
    setSettings(null);
    setSetting(undefined);
    if (paneAt(window.location.pathname)) navigate("/", { replace: true });
  };
  // A host's Allow sheet (back from Add account's connect) needs its tap: Settings steps aside, and comes back after.
  const allowWanted = useAllowWanted();
  const picking = Boolean(useSyncExternalStore(onPicks, currentPick, currentPick));
  const prompting = useSyncExternalStore(onAnyPrompt, anyPrompt, anyPrompt);
  const [voiceShown, setVoiceShown] = useState(false);
  const [bridgeReady, setBridgeReady] = useState(false);
  useEffect(() => {
    setBridgeReady(true);
    const show = () => setVoiceShown(true);
    window.addEventListener("alto:voice-notice", show, { once: true });
    return () => window.removeEventListener("alto:voice-notice", show);
  }, []);
  return (
    <AddMenu value={add}>
    <div data-deploy-check="shell" className={`shell fixed top-[var(--vv-top,0px)] left-0 right-0 h-[var(--vv-height,100dvh)] flex flex-col overflow-hidden bg-background [--header-h:calc(48px_+_var(--safe-top))] [--chrome-border:color-mix(in_srgb,var(--border)_60%,var(--bg))] [--chrome-inner-border:color-mix(in_srgb,var(--border)_50%,var(--bg))] [--chrome-shadow:0_1px_2px_rgb(0_0_0_/_0.04),0_8px_24px_rgb(0_0_0_/_0.06)] [--tab-surface:var(--bg)] [--bar-surface:var(--kit-surface)] [--bar-shadow:var(--kit-shadow-pill)] [--bar-icon:var(--kit-icon)] [--bar-hover:var(--kit-hover)] [--bar-press:var(--kit-press)] ${inApp ? " in-app" : ""}${sidebar.panel ? " chat-docked" : ""}`}>
      {/* The shell in panels: the header and the page, beside them the sidebar, which is the chat, and before them the one that goes places (NavSidebar.tsx). */}
      <WithSidebar sidebar={sidebar}>
        <WithNavSidebar nav={nav} onHome={onHome}>
        {onHome && <Wallpaper />}
        {/* The header has no ground or line of its own: its bars float over the page, Home and then the open apps'
           tabs at its start, New app, the pinned agents, Search and the account at its end. Home and Developer scroll under them
           (.main's padding keeps their start clear), and an app's pane starts below (.app-host). The bars are 32px
           with 8px around them; in an app on a desktop, the active tab is 42px and runs down into the app window's
           frame. --header-h is the header's height, with the status bar's inset. On a phone its icons are flat, with no
           bar of their own: a page that scrolls under them fades out there (phoneGround), as its words ran through them. */}
        <header className={`header absolute top-0 left-0 right-0 z-10 h-[var(--header-h)] min-w-0 flex items-center gap-1.5 max-desk:gap-0.5 max-desk:[--bar-surface:transparent] max-desk:[--bar-shadow:none] pt-[var(--safe-top)] pr-[max(8px,var(--safe-right))] pb-0 pl-[max(8px,var(--safe-left))] pointer-events-none [&.header]:[&>*]:pointer-events-auto ${chat && !onHome && !inApp ? phoneGround : ""}`}>
          {/* Bars that float over the page: the sidebar's toggle, Back and Forward, Home and the open apps' tabs, then at the end Update (while a new version waits), Create (Home only), the agents pinned to the top bar (PinnedAgents), Search and the person, whose menu has Agents and Home's View and Help (HeaderMenus). While the sidebar is open it has its toggle, Back and Forward, Home, Create, Search and the person, and the header has the rest. A phone has fewer: no Back and Forward (its own back does that), and Home and the open apps under one button (PhoneTabs). */}
          {!nav.open && (
            <div className={floatBar}>
              <NavToggle nav={nav} />
            </div>
          )}
          {!sidebar.phone && !nav.open && <HistoryButtons />}
          {sidebar.phone ? (
            <PhoneTabs />
          ) : (
            <>
              {!nav.open && (
                <div className={floatBar}>
                  <HomeTab />
                </div>
              )}
              <AppTabs />
            </>
          )}
          <div className="float-end ml-auto flex-none flex items-center gap-1.5 !pointer-events-none [&>*]:pointer-events-auto">
            <UpdateBar />
            {/* Signed out, Create is beside Sign in (HeaderMenus). */}
            {onHome && !nav.open && !signedOut && <NewAppMenu start={add.start} />}
            <PinnedAgents />
            <HeaderMenus onHome={onHome} nav={nav.open} phone={sidebar.phone} />
          </div>
        </header>
        {/* On a phone, Home pulls down to load again, drawn by Home itself (components/usePullToRefresh.ts), so it
           works where the browser has no pull of its own (a home-screen web app, a web view) and nothing bounces
           anywhere. .main doesn't bounce under Home either, so only the pull moves it. Only on Home (.home-dashboard,
           pages/Dashboard.tsx), not every .home: an agent's session (pages/Agents.tsx) is a .home too, and a pull
           there is its own. */}
        <main className={`main [&:has(.home-dashboard)]:[overscroll-behavior-y:none] relative flex-1 min-h-0 flex overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable] [overscroll-behavior:contain] [-webkit-overflow-scrolling:touch] pt-[var(--header-h)] pb-[var(--safe-bottom)] ${inApp ? " in-app [&.in-app]:overflow-hidden [&.in-app]:[scrollbar-gutter:auto]" : ""}`}>
          {/* A page that fails (a lazy page whose download failed) stops alone: the open apps beside it stay. Going elsewhere clears it. */}
          <ErrorBoundary
            resetOn={location.pathname}
            fallback={(error) => (
              <div className={appMessage} role="alert">
                <h2>This page stopped</h2>
                <p>{errorText(error)}</p>
                <button onClick={() => window.location.reload()}>Reload</button>
              </div>
            )}
          >
            <Suspense fallback={<SkeletonWait label="Opening the page" className={pageWait} />}>
              <Outlet />
            </Suspense>
          </ErrorBoundary>
          <AppHost side={side} />
        </main>
        </WithNavSidebar>
      </WithSidebar>
      {/* Alto's face in the bottom right corner of the shell's own pages, but Home, whose dock has it, and Chat, which is the assistant's page: it opens the chat in its small panel over it (Sidebar.tsx). Not over an open app, nor while the chat is docked. */}
      {chat && !onHome && !inApp && !sidebar.panel && (
        <button
          type="button"
          className="chat-face fixed right-4 bottom-[calc(14px_+_var(--safe-bottom))] z-30 size-10 p-0 border-0 rounded-full bg-transparent [box-shadow:var(--kit-shadow-pill)] [transition:transform_150ms_ease-in-out] hover:[transform:scale(1.06)] focus-visible:[outline:2px_solid_var(--ring)] focus-visible:outline-offset-2 motion-reduce:[transition:none]"
          aria-label="Ask Alto"
          aria-expanded={sidebar.popup}
          onClick={sidebar.toggle}
        >
          <AltoFace size={40} />
        </button>
      )}
      {add.dialogs}
      <DropToInstall />
      <Said />
      <InstallLink />
      <PwaPrompts />
      <DbatBroker />
      <AllowSheet />
      {prompting && (
        <LazyPart>
          <PermissionPrompts />
        </LazyPart>
      )}
      {voiceShown && (
        <LazyPart>
          <VoiceNotice />
        </LazyPart>
      )}
      {picking && (
        <LazyPart>
          <FilePicker />
        </LazyPart>
      )}
      {bridgeReady && (
        <LazyPart background>
          <AgentBridge />
        </LazyPart>
      )}
      {settings && !allowWanted && (
        <LazyPart>
          <SettingsDialog pane={settings} setting={setting} onPane={setSettings} onClose={closeSettings} />
        </LazyPart>
      )}
      {share && (
        <LazyPart>
          <ShareSheet key={share.liveWorker} appId={share.appId} liveWorker={share.liveWorker} title={share.title} onClose={() => setShare(null)} />
        </LazyPart>
      )}
      {history && (
        <LazyPart>
          <HistorySheet key={history.liveWorker} appId={history.appId} liveWorker={history.liveWorker} title={history.title} onClose={() => setHistory(null)} />
        </LazyPart>
      )}
      {finding && (
        <LazyPart>
          <QuickOpen onClose={() => setFinding(false)} />
        </LazyPart>
      )}
    </div>
    </AddMenu>
  );
}

/** A tab's picture: its app's icon, or for a file of the app a page with that icon on its corner, as the sidebar, Library and Search draw a file (components/Glyph.tsx). */
function TabIcon({ info, name, appKey, size }: { info: ReturnType<typeof useTabInfo>; name: string; appKey: string; size: number }) {
  return info?.file ? <FileGlyph app={{ ...info.file, icon: info.icon }} size={size} /> : <AppIcon name={name} icon={info?.icon} appKey={info?.appKey ?? appKey} />;
}

/** A badge in words, for a screen reader, as iOS says an app's. */
const badgeWords = (count: number) => (count > 99 ? "more than 99 new items" : count === 1 ? "1 new item" : `${count} new items`);

/** The count an app put on its tab (alto.setBadge), as quiet as the tab's dev tag; nothing at 0. */
function TabBadge({ count }: { count: number }) {
  if (!count) return null;
  return (
    <>
      <span className="tab-badge flex-none min-w-4 h-4 py-0 px-1.5 rounded-full bg-accent-soft text-caption leading-[16px] font-book text-accent-ink text-center tabular-nums select-none" aria-hidden>
        {count > 99 ? "99+" : count}
      </span>
      <span className="sr-only">{badgeWords(count)}</span>
    </>
  );
}

type Reorder = ReturnType<typeof useReorder<string>>;

/**
 * A phone's Home and tabs, at the header's start. With no app open it is nothing: Home is Alto's name in the sidebar's
 * sheet. With apps open, a row of tabs would run off the screen, so it is one button for where the person is (Home's mark, or the
 * open app's icon and name) and under it a menu: Home, every open app, the one shown checked, each with its badge (the button has their sum), then for that one its
 * file's agents (TabMenu's AgentItems) and Close.
 */
function PhoneTabs() {
  const tabs = useTabs();
  const active = activeAppId(useLocation().pathname);
  const info = useTabInfo(active ?? "");
  const file = useTabFile(active ?? "");
  const agents = useFileAgents(active ? file : null);
  const navigate = useNavigate();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const count = useTabBadge(...tabs);
  if (!tabs.length) return null;
  const name = active ? (info?.name ?? "…") : "Home";
  // As a tab's press does: one that is asleep paints behind what shows first, so switching never flashes a blank pane.
  const go = (id: string) => openAt({ id }, navigate);
  const close = (id: string) => {
    abandon(id);
    closeTab(id);
    const next = lastUsedTab(id);
    navigate(next ? `/apps/${next}` : "/");
  };
  return (
    <div className={`${floatBar} tabs-bar`}>
      {/* A phone's Home and tabs under one button: Home's mark, or the open app's icon and name, then a chevron for the
         menu of them. A button, where the Home tab is a link. */}
      <button type="button" className={`${homeTab} tabs-button max-w-[44vw] border-none bg-transparent [font-family:inherit] [font-style:inherit] leading-[inherit] text-ui font-book [&>svg]:flex-none [&>svg]:text-(color:--bar-icon) max-desk:w-auto max-desk:py-0 max-desk:pr-1.5 max-desk:pl-1`} aria-haspopup="menu" aria-expanded={!!anchor} aria-label={`${name}: open apps${count ? `, ${badgeWords(count)}` : ""}`} onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
        {active ? <TabIcon info={info} name={name} appKey={active} size={20} /> : <AltoFace size={20} />}
        {active && <span className={appTabName}>{name}</span>}
        <Icon name="arrow-down-01" size={14} />
        {/* After the chevron: every open app's together, not the shown one's alone. */}
        <TabBadge count={count} />
      </button>
      {active && <SaveDraft id={active} file={file} name={name} className="mr-1.5 h-6" />}
      {anchor && (
        // The person's menu, as aiellie.apps' Apps has it (packages/ui/src/kit/kit.css .menu, apps/apps/src/me.tsx):
        // the kit's glass over the page (--kit-*, packages/ui/src/kit/shared.css), its rows a line each with an icon
        // or a face before the words. Over the shell's dark menu shadow (.menu, further down): the kit's, which is
        // dark there too.
        <Menu label="Open apps" anchor={anchor} width={220} className={headerMenu} onClose={() => setAnchor(null)}>
          <MenuItem media={<AltoFace size={20} />} checked={!active} onClick={() => navigate("/")}>
            Home
          </MenuItem>
          <MenuSeparator />
          {tabs.map((id) => (
            <PhoneTab key={id} id={id} active={id === active} onOpen={() => go(id)} />
          ))}
          {active && (
            <>
              <MenuSeparator />
              {file && agents && (
                <>
                  <AgentItems file={file} agents={agents} name={name} />
                  <MenuSeparator />
                </>
              )}
              <MenuItem icon="cancel-01" onClick={() => close(active)}>
                Close {name}
              </MenuItem>
            </>
          )}
        </Menu>
      )}
    </div>
  );
}

/** One open app in a phone's menu of them (PhoneTabs): its icon and name, checked while it is the one shown. */
function PhoneTab({ id, active, onOpen }: { id: string; active: boolean; onOpen: () => void }) {
  const info = useTabInfo(id);
  const count = useTabBadge(id);
  const name = info?.name ?? "…";
  return (
    <MenuItem media={<TabIcon info={info} name={name} appKey={id} size={20} />} checked={active} onClick={onOpen}>
      <span className="flex items-center gap-2">
        <span className="min-w-0 overflow-hidden text-ellipsis">{name}</span>
        <TabBadge count={count} />
      </span>
    </MenuItem>
  );
}

/** App tabs, after the system tabs. Drag to reorder (touch: hold, then drag);
 * the system tabs never move. A right-click, or a touch held still, opens a tab's menu (TabMenu). */
function AppTabs() {
  const tabs = useTabs();
  const active = activeAppId(useLocation().pathname);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const reorder = useReorder<string>({
    items: tabs,
    getId: (id) => id,
    onLift: (id, x, y) => {
      unhover(id);
      cancelPreload(id);
      setMenu({ id, x, y });
    },
    onDragStart: () => {
      unhover();
      for (const id of tabs) cancelPreload(id);
      setMenu(null);
    },
    onReorder: reorderTabs,
  });
  return (
    <>
    {/* Open apps: the bar after Home's, as wide as its tabs up to the room there is. Then it scrolls sideways, and its
       round ends cut the tabs that scroll off. */}
    <ul
      className="float-bar h-8 flex items-center gap-0.5 py-0 px-0.5 rounded-full bg-(color:--bar-surface) [box-shadow:var(--bar-shadow)] app-tabs flex-initial min-w-0 m-0 list-none overflow-x-auto [overscroll-behavior-x:contain] [scroll-padding:0_1px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&[hidden]]:hidden desk:[.shell.in-app_&]:self-end desk:[.shell.in-app_&]:h-10.5 desk:[.shell.in-app_&]:-mb-0.5 desk:[.shell.in-app_&]:py-0 desk:[.shell.in-app_&]:px-3.5 desk:[.shell.in-app_&]:-mx-3.5 desk:[.shell.in-app_&]:items-start desk:[.shell.in-app_&]:gap-1 desk:[.shell.in-app_&]:border-none desk:[.shell.in-app_&]:rounded-none desk:[.shell.in-app_&]:bg-transparent desk:[.shell.in-app_&]:[-webkit-backdrop-filter:none] desk:[.shell.in-app_&]:[backdrop-filter:none] desk:[.shell.in-app_&]:shadow-none desk:[.shell.in-app_&]:[scroll-padding:0_14px]"
      ref={reorder.gridRef}
      role="tablist"
      aria-label="Open apps"
      hidden={tabs.length === 0}
    >
      {tabs.map((id) => (
        <AppTab key={id} id={id} active={id === active} reorder={reorder} onMenu={(x, y) => setMenu({ id, x, y })} />
      ))}
    </ul>
    {/* Outside the tabs: no press in the menu reaches a tab's drag or preload. */}
    {menu && tabs.includes(menu.id) && <AppTabMenu key={menu.id} id={menu.id} active={menu.id === active} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
    </>
  );
}

/** Closes tab `id`; the one shown gives way to the last one used, or Home. */
function useCloseTab() {
  const navigate = useNavigate();
  return (id: string, active: boolean) => {
    // A tab closed as it wakes doesn't come back when its app paints.
    abandon(id);
    closeTab(id);
    if (active) {
      const next = lastUsedTab(id);
      navigate(next ? `/apps/${next}` : "/");
    }
  };
}

/** Tab `id`'s menu (TabMenu), at the point it was asked for. */
function AppTabMenu({ id, active, x, y, onClose }: { id: string; active: boolean; x: number; y: number; onClose: () => void }) {
  const name = useTabInfo(id)?.name ?? "…";
  const file = useTabFile(id);
  const agents = useFileAgents(file);
  const closeIt = useCloseTab();
  return <TabMenu name={name} file={file} agents={agents} x={x} y={y} onClose={onClose} onCloseTab={() => closeIt(id, active)} />;
}

function AppTab({ id, active, reorder, onMenu }: { id: string; active: boolean; reorder: Reorder; onMenu: (x: number, y: number) => void }) {
  const info = useTabInfo(id);
  const file = useTabFile(id);
  const agents = useFileAgents(file);
  // The newest session with the file open: the mark at the tab's end opens it in Agents.
  const agent = agents?.attached[0];
  const awake = useIsAwake(id);
  const count = useTabBadge(id);
  const navigate = useNavigate();
  const name = info?.name ?? "…";
  const ref = useRef<HTMLLIElement>(null);

  // The selected tab scrolls into view, again as any tab's name loads: each one moves the tabs after it.
  const names = getTabs().map((tab) => getTabInfo(tab)?.name).join("\n");
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, names]);
  const closeIt = useCloseTab();
  const close = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    closeIt(id, active);
  };
  return (
    // Lifted, with a ring for
    // an edge, which is all the strip's clip has room for. A tab is quiet until it is the one shown, which is filled.
    // It is as wide as its icon and name, up to 180px. Tabs keep their width, and a full strip scrolls. A tab at its
    // narrowest keeps as much of its name as one without the tag. In an app, the shown one runs 10px down into the
    // window: its link's 13px at the bottom keeps its icon and name level with the other tabs', so selecting one moves
    // nothing.
    <li
      ref={ref}
      className={`app-tab hover:bg-(color:--bar-hover) desk:[.shell.in-app_&:not(.active)]:h-8 desk:[.shell.in-app_&:not(.active)]:p-px desk:[.shell.in-app_&:not(.active)]:border desk:[.shell.in-app_&:not(.active)]:border-transparent desk:[.shell.in-app_&:not(.active)]:rounded-full desk:[.shell.in-app_&:not(.active):hover]:border-(color:--chrome-border) desk:[.shell.in-app_&:not(.active):hover]:bg-[color-mix(in_srgb,var(--bg)_70%,transparent)] [.app-tabs.reordering>&.is-dragging]:z-2 [.app-tabs.reordering>&.is-dragging]:bg-background [.app-tabs.reordering>&.is-dragging]:[box-shadow:0_0_0_1px_var(--border)] [.app-tabs.reordering>&.is-dragging]:[transition:none] [&.is-settling]:z-2 [&.is-settling]:bg-background [&.is-settling]:[box-shadow:0_0_0_1px_var(--border)] [&.is-lifted]:bg-selected desk:[.shell.in-app_.app-tabs.reordering>&.active.is-dragging]:h-8 desk:[.shell.in-app_.app-tabs.reordering>&.active.is-dragging]:p-px desk:[.shell.in-app_.app-tabs.reordering>&.active.is-dragging]:rounded-full desk:[.shell.in-app_.app-tabs.reordering>&.active.is-dragging]:border-b desk:[.shell.in-app_.app-tabs.reordering>&.active.is-dragging]:border-b-(color:--chrome-border) desk:[.shell.in-app_&.active.is-settling]:h-8 desk:[.shell.in-app_&.active.is-settling]:p-px desk:[.shell.in-app_&.active.is-settling]:rounded-full desk:[.shell.in-app_&.active.is-settling]:border-b desk:[.shell.in-app_&.active.is-settling]:border-b-(color:--chrome-border) h-7 rounded-full [transition:background-color_150ms_cubic-bezier(0.215,0.61,0.355,1)] relative [-webkit-touch-callout:none] select-none [&:has(.app-tab-agent)]:[--agent-w:22px] [&:has(.save-draft)]:[--save-w:48px] [&:has(.save-draft)]:[--agent-w:48px] [&:has(.save-draft):has(.app-tab-agent)]:[--agent-w:70px] [&:has(.save-draft)_.app-tab-link]:pr-14.5! no-hover:[&.active:has(.save-draft)_.app-tab-link]:pr-20.5! [.app-tabs.reordering>&]:[transition:transform_0.2s_cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:[.app-tabs.reordering>&]:[transition:none]! [--icon:16px] flex-none max-w-45 inline-flex items-center text-ink-secondary [&_.icon-tile]:rounded-xs [&:has(.dev-tag)]:min-w-31 [&&.app-tab]:[&:has(.app-tab-tools)]:min-w-30 can-hover:[&:hover_:is(.app-tab-close,_.app-tab-tools)]:opacity-100 can-hover:[&:hover_:is(.app-tab-close,_.app-tab-tools)]:pointer-events-auto ${active ? " active [&:is(.home-tab,_.app-tab)]:bg-selected [&.app-tab]:text-ink desk:[.shell.in-app_&]:z-2 desk:[.shell.in-app_&]:h-10.5 desk:[.shell.in-app_&]:pt-px desk:[.shell.in-app_&]:px-px desk:[.shell.in-app_&]:pb-0 desk:[.shell.in-app_&]:border desk:[.shell.in-app_&]:border-(color:--chrome-border) desk:[.shell.in-app_&.app-tab]:border-b-0 desk:[.shell.in-app_&]:rounded-[16px_16px_0_0] desk:[.shell.in-app_&]:bg-background desk:[.shell.in-app_&_.app-tab-link]:pt-0 desk:[.shell.in-app_&_.app-tab-link]:px-[9px] desk:[.shell.in-app_&_.app-tab-link]:pb-[13px] desk:[.shell.in-app_&_.app-tab-link]:border desk:[.shell.in-app_&_.app-tab-link]:border-(color:--chrome-inner-border) desk:[.shell.in-app_&.app-tab_.app-tab-link]:border-b-0 desk:[.shell.in-app_&_.app-tab-link]:rounded-[14px_14px_0_0] desk:[.shell.in-app_&_.app-tab-link]:bg-(color:--tab-surface) desk:[.shell.in-app_&_.app-tab-close]:top-[5px] desk:[.shell.in-app_&_.app-tab-close]:right-[calc(5px+var(--agent-w,0px))] desk:[.shell.in-app_&_.app-tab-tools]:top-[5px] desk:[.shell.in-app_&_.app-tab-tools]:right-[calc(27px+var(--agent-w,0px))] desk:[.shell.in-app_&_.app-tab-flare]:block desk:[.shell.in-app_&_.app-tab-flare]:absolute desk:[.shell.in-app_&_.app-tab-flare]:bottom-0 desk:[.shell.in-app_&_.app-tab-flare]:pointer-events-none desk:[.shell.in-app_&_.app-tab-flare-left]:-left-[11px] desk:[.shell.in-app_&_.app-tab-flare-right]:-right-[11px] desk:[.shell.in-app_&_.app-tab-flare-right]:[transform:scaleX(-1)] desk:[.shell.in-app_.app-tabs.reordering>&.is-dragging]:h-8 desk:[.shell.in-app_.app-tabs.reordering>&.is-dragging]:p-px desk:[.shell.in-app_.app-tabs.reordering>&.is-dragging]:rounded-full desk:[.shell.in-app_.app-tabs.reordering>&.is-dragging]:border-b desk:[.shell.in-app_.app-tabs.reordering>&.is-dragging]:border-b-(color:--chrome-border) desk:[.shell.in-app_&.is-settling]:h-8 desk:[.shell.in-app_&.is-settling]:p-px desk:[.shell.in-app_&.is-settling]:rounded-full desk:[.shell.in-app_&.is-settling]:border-b desk:[.shell.in-app_&.is-settling]:border-b-(color:--chrome-border) desk:[.shell.in-app_.app-tabs.reordering>&.is-dragging_.app-tab-link]:pb-0 desk:[.shell.in-app_.app-tabs.reordering>&.is-dragging_.app-tab-link]:rounded-full desk:[.shell.in-app_.app-tabs.reordering>&.is-dragging_.app-tab-link]:border-b desk:[.shell.in-app_.app-tabs.reordering>&.is-dragging_.app-tab-link]:border-b-(color:--chrome-inner-border) desk:[.shell.in-app_&.is-settling_.app-tab-link]:pb-0 desk:[.shell.in-app_&.is-settling_.app-tab-link]:rounded-full desk:[.shell.in-app_&.is-settling_.app-tab-link]:border-b desk:[.shell.in-app_&.is-settling_.app-tab-link]:border-b-(color:--chrome-inner-border) no-hover:[&_:is(.app-tab-close,_.app-tab-tools)]:opacity-100 no-hover:[&_:is(.app-tab-close,_.app-tab-tools)]:pointer-events-auto no-hover:[&_.app-tab-link]:pr-7 no-hover:[&:has(.app-tab-tools)_.app-tab-link]:pr-12.5" : ""}${info?.error ? " has-error" : ""}`}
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
        e.preventDefault();
        // A touch hold lifts the tab for dragging, which opens its menu (AppTabs' onLift).
        if (reorder.touchActive()) return;
        // From the keyboard's menu key there is no point: under the tab.
        const r = e.currentTarget.getBoundingClientRect();
        onMenu(e.clientX || r.left, e.clientY || r.bottom);
      }}
      title={info?.title}
    >
      <NavLink
        to={`/apps/${id}`}
        className="app-tab-link [transition:padding-right_200ms_cubic-bezier(0.215,0.61,0.355,1)] motion-reduce:[transition:none] desk:[.shell.in-app_.app-tab:not(.active):hover_&]:bg-hover [.app-tab:has(.app-tab-tools:is(:focus-visible,_.open))_&]:[mask-image:linear-gradient(to_left,transparent_calc(46px+var(--save-w,0px)),#000_calc(62px+var(--save-w,0px)))] desk:[.shell.in-app_.app-tabs.reordering>.app-tab.active.is-dragging_&]:pb-0 desk:[.shell.in-app_.app-tabs.reordering>.app-tab.active.is-dragging_&]:rounded-full desk:[.shell.in-app_.app-tabs.reordering>.app-tab.active.is-dragging_&]:border-b desk:[.shell.in-app_.app-tabs.reordering>.app-tab.active.is-dragging_&]:border-b-(color:--chrome-inner-border) desk:[.shell.in-app_.app-tab.active.is-settling_&]:pb-0 desk:[.shell.in-app_.app-tab.active.is-settling_&]:rounded-full desk:[.shell.in-app_.app-tab.active.is-settling_&]:border-b desk:[.shell.in-app_.app-tab.active.is-settling_&]:border-b-(color:--chrome-inner-border) flex-1 min-w-0 h-full flex items-center gap-2 py-0 px-2.5 text-inherit text-body leading-body no-underline rounded-full outline-none focus-visible:[box-shadow:inset_0_0_0_2px_var(--muted)] can-hover:[.app-tab:hover_&]:[mask-image:linear-gradient(to_left,transparent_calc(24px+var(--save-w,0px)),#000_calc(40px+var(--save-w,0px)))] can-hover:[.app-tab:has(.app-tab-tools):hover_&]:[mask-image:linear-gradient(to_left,transparent_calc(46px+var(--save-w,0px)),#000_calc(62px+var(--save-w,0px)))] [&&.app-tab-link]:[.app-tab:has(.app-tab-close:focus-visible)_&]:[mask-image:linear-gradient(to_left,transparent_calc(24px+var(--save-w,0px)),#000_calc(40px+var(--save-w,0px)))]"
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
            openAt({ id }, navigate);
          }
        }}
        onAuxClick={(e) => e.button === 1 && close(e)}
      >
        <TabIcon info={info} name={name} appKey={id} size={16} />
        <span className={appTabName}>{name}</span>
        {info?.dev && <span className="dev-tag flex-none h-4 py-0 px-1.5 rounded-full bg-accent-soft text-caption leading-[16px] font-book text-accent-ink select-none">dev</span>}
        <TabBadge count={count} />
      </NavLink>
      {/* A draft's Save, at the tab's end as its agent is, and as level with its name. */}
      <SaveDraft id={id} file={file} name={name} className="absolute top-1 right-2.5 [.app-tab:has(.app-tab-agent)_&]:right-8 desk:[.shell.in-app_.app-tab_&]:top-[5px]" />
      {agent && (
        // The tab's agent: its mark, at the tab's end, before where Close and the tools show (--agent-w moves them). On
        // the shown tab in an app, level with its icon and name, above the 10px it runs down into the window.
        <button
          type="button"
          className="app-tab-agent flex-none w-5 h-5 mr-0.5 desk:[.shell.in-app_.app-tab.active_&]:mb-3 p-0 inline-flex items-center justify-center border-none rounded-[50%] bg-transparent hover:bg-hover focus-visible:[outline:2px_solid_var(--ring)]"
          aria-label={`${agent.name}, in ${name}: open in Agents`}
          title={`${agent.name}: open in Agents`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => showAgent(agent.id)}
        >
          <AgentDots />
        </button>
      )}
      <TabTools file={file} name={name} />
      {/* Over the end of the tab, so it takes no room of its own: it shows while the tab is hovered or it is focused
         from the keyboard, and the name fades out under it. A touch screen has no hover: there the tab that is shown
         has it. A little more to hit than it shows. */}
      <button
        className="app-tab-close desk:[.shell.in-app_.app-tab:not(.active)_&]:top-[5px] desk:[.shell.in-app_.app-tab:not(.active)_&]:right-[calc(5px+var(--agent-w,0px))] focus-visible:opacity-100 focus-visible:pointer-events-auto absolute top-1 right-[calc(4px+var(--agent-w,0px))] w-5 h-5 opacity-0 pointer-events-none p-0 inline-flex items-center justify-center border-none rounded-[50%] bg-transparent text-muted-foreground text-[length:15px] leading-none font-normal [transition:background-color_150ms_cubic-bezier(0.215,0.61,0.355,1),color_150ms_cubic-bezier(0.215,0.61,0.355,1),opacity_150ms_cubic-bezier(0.215,0.61,0.355,1)] after:content-[''] after:absolute after:top-1/2 after:left-1/2 after:w-6 after:h-6 after:[translate:-50%_-50%] hover:bg-hover hover:text-ink"
        aria-label={`Close ${name}`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={close}
      >
        <Icon name="cancel-01" size={14} />
      </button>
      {active && (
        <>
          <TabFlare side="left" />
          <TabFlare side="right" />
        </>
      )}
    </li>
  );
}

/** Concave outer + inner bezel corner that merges the active tab smoothly into the open window frame. */
function TabFlare({ side }: { side: "left" | "right" }) {
  return (
    <svg
      className={`app-tab-flare hidden desk:[.shell.in-app_.app-tabs.reordering>.app-tab.is-dragging_&]:hidden desk:[.shell.in-app_.app-tab.is-settling_&]:hidden ${side === "left" ? "app-tab-flare-left" : "app-tab-flare-right"}`}
      width="14"
      height="14"
      viewBox="0 0 14 14"
      aria-hidden="true"
    >
      <path d="M 10.5 1 A 10.5 10.5 0 0 1 0 11.5 L 0 14 L 14 14 L 14 1 Z" fill="var(--bg)" />
      <path d="M 12.5 1 A 12.5 12.5 0 0 1 0 13.5 L 0 14 L 14 14 L 14 1 Z" fill="var(--tab-surface)" />
      <path d="M 10.5 0 L 10.5 1 A 10.5 10.5 0 0 1 0 11.5" fill="none" stroke="var(--chrome-border)" strokeWidth="1" />
      <path d="M 12.5 0 L 12.5 1 A 12.5 12.5 0 0 1 0 13.5" fill="none" stroke="var(--chrome-inner-border)" strokeWidth="1" />
    </svg>
  );
}
