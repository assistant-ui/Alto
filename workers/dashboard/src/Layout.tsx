import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent } from "react";
import { useReorder } from "./components/useReorder";
import { NavLink, Outlet, useLocation, useNavigate, useNavigationType } from "react-router";
import { AppIcon } from "./components/AppIcon";
import { Icon } from "./components/Icon";
import { IconButton } from "./components/Button";
import { ErrorBoundary, LazyPart, errorText } from "./components/ErrorBoundary";
import { DropToInstall } from "./components/DropToInstall";
import { InstallLink } from "./components/InstallLink";
import { UpdateBar } from "./components/UpdateBar";
import { AllowSheet, DbatBroker, useAllowWanted } from "./lib/dbat";
import { getTabInfo, getTabs, openTab, reorderTabs, setTabInfo, setTabPath, useIsAwake, useTabBadge, useTabInfo, useTabs } from "./lib/tabs";
import { closeSide, isWide, openFromApp, pruneSide, setMain, sideId, useWindows } from "./lib/windows";
import { appManifest } from "./lib/hosted";
import { AddressBar, loadAddressField } from "./components/AddressBar";
import { usePages } from "./components/HeaderNav";
import { loadMenus } from "./components/Menu";
import { AltoFace } from "./components/AltoFace";
import { TabMenu, showAgent } from "./components/TabMenu";
import { TabIcon, tabHref, useCloseTab } from "./components/TabParts";
import { AllTabs, type AllTabsHandle } from "./components/AllTabs";
import { useLeftPages } from "./components/LiveTab";
import { PEEK_OUT_MS, TabPreview, type Peek } from "./components/TabPreview";
import { AgentDots } from "./components/AgentDots";
import { PinnedAgents } from "./components/PinnedAgents";
import { useFileAgents, useTabFile } from "./lib/file-agents";
import { AssistantButton, ChatPanel, useSidebar } from "./components/Sidebar";
import { NavPanel, NavToggle, useNavSidebar } from "./components/NavSidebar";
import { askName, assistantNow, isAssistantKey, pickedApp, toggleChat, useAssistant } from "./lib/assistant";
import { Wallpaper } from "./components/Wallpaper";
import { HeaderMenus } from "./components/HeaderMenus";
import { SkeletonWait } from "./components/SkeletonReveal";
import { AddMenu, useNewApp } from "./components/NewApp";
import { OPEN_FORK, OPEN_LIVE_FILE, OPEN_NEW_APP, OPEN_QUICK, OPEN_SETTINGS, OPEN_SHARE, type ForkAsk, type SettingsPane } from "./lib/sandbox";
import { OPEN_AGENT_SESSION } from "./lib/agent-start";
import { OPEN_DRAFT, type DraftShown } from "./lib/shell-actions";
import { CHAT_ENTRY } from "./lib/public-apps";
import { anyPrompt, onAnyPrompt } from "./lib/prompt-kinds";
import { toggleTheme } from "./lib/theme";
import { onThisMac, useTitleBar, windowBar } from "./lib/alto-desktop";
import { currentPick, onPicks } from "./lib/picker";
import { saveTab } from "./lib/drafts";
import { SaveDraft } from "./components/SaveDraft";
import { Said } from "./components/Said";
import { HOME_TAB_ID, NEW_TAB_ID, PAGE_TABS, STORE_ID, STORE_PATH, isBuiltinId, pageTabAt } from "./lib/tab-ids";
import { useBrought } from "./lib/brought";
import { useStorePlace } from "./lib/store-role";
import { AppHost, activeAppId, markOpened } from "./pages/AppView";
import { PRODUCT_NAME } from "./name";
import { useGoHome } from "./lib/use-go-home";
import { withParam } from "./lib/app-url";
import { abandonOpenings, cancelPreload, hover, openAt, preload, unhover } from "./lib/opening";
import { floatBar, appMessage, pageWait } from "./components/looks";

const appTabName = "app-tab-name overflow-hidden text-ellipsis whitespace-nowrap [.app-tab.has-error_&]:text-danger";

const TabTools = lazy(() => import("./components/TabTools").then((m) => ({ default: m.TabTools })));
const FilePicker = lazy(() => import("./components/FilePicker").then((m) => ({ default: m.FilePicker })));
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

/** Countermelody opens a file in a web view under a bar of its own, and names itself in the user agent (apps/ios-chat FileView): the shell draws no header there, nor its sidebar, whose toggle is in it. */
const NATIVE_BAR = /\bAltoAgents\//.test(navigator.userAgent);

/** The draft whose page the route is (pages/Dev.tsx), if any: what is in front there. */
const draftAt = (pathname: string) => /^\/dev\/(dev-[^/]+)/.exec(pathname)?.[1];

export function Layout() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const navigate = useNavigate();
  const inApp = Boolean(activeAppId(location.pathname));
  // Alto Desktop's own part is over this tab (pages/Agents.tsx), the corner Alto's face is in too: it is in the header there.
  const thisMac = onThisMac(location.pathname);
  // Home is the page, or behind Settings at one of its addresses: its wallpaper is behind the page.
  const onHome = location.pathname.replace(/\/+$/, "") === "" || paneAt(location.pathname) !== undefined;
  // The windows (src/lib/windows.ts): the route is the main window; on a wide
  // screen, a file an app opened shows beside it.
  const windows = useWindows();
  const tabs = useTabs();
  const active = activeAppId(location.pathname);
  // The sidebar is the person's assistant, or the chat with Alto, which its face opens, in the corner of the shell's pages. Where Alto's own chat is the page it is away, and with no app picked on a draft's too, whose corner has that chat.
  const assistant = useAssistant();
  const chat = !!CHAT_ENTRY || !(assistant ? /^\/chat(\/|$)/ : /^\/(chat|dev)(\/|$)/).test(location.pathname);
  const chatBar = useSidebar(!chat);
  const picked = pickedApp(assistant);
  const phoneNow = useRef(chatBar.phone);
  phoneNow.current = chatBar.phone;
  const dockNow = useRef(chatBar.dock);
  dockNow.current = chatBar.dock;
  const sidebar = chat ? chatBar : { ...chatBar, open: false, panel: false, popup: false };
  // Alto's own sidebar, in a panel under the header at the window's start: where to go (NavSidebar.tsx).
  const nav = useNavSidebar(sidebar.phone, NATIVE_BAR);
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
  // A page of the shell that opens as a tab (lib/tab-ids.ts PAGE_TABS) has its tab in the strip while the person is on
  // it, however they came, and the tab remembers where in the page they were. Explore is a page only while no app has
  // the store's role: that app opens in a tab of its own.
  const pages = usePages();
  const storeIsApp = !!useStorePlace().did;
  const pageTab = pageTabAt(location.pathname);
  const pageName = pages.find((p) => p.href === PAGE_TABS[pageTab ?? ""])?.name;
  const pageAt = location.pathname + location.search;
  useEffect(() => {
    if (!pageTab || !pageName || (pageTab === "page-explore" && storeIsApp)) return;
    openTab(pageTab);
    setTabPath(pageTab, pageAt);
  }, [pageTab, pageName, pageAt, storeIsApp]);
  useEffect(() => setTabInfo(HOME_TAB_ID, { name: PRODUCT_NAME, appKey: HOME_TAB_ID, title: PRODUCT_NAME }), []);
  // Each of those tabs says its page's name, also one kept from an earlier visit, which no page is open to say it for.
  useEffect(() => {
    for (const id of tabs) {
      const name = pages.find((p) => p.href === PAGE_TABS[id])?.name;
      if (name && getTabInfo(id)?.name !== name) setTabInfo(id, { name, appKey: id, title: name });
    }
  });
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
      // Browse opens the store by its id, as when it was a tab.
      if (id === STORE_ID) return void navigate(STORE_PATH);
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
    // An app's alto.agents.show: that session's page in Agents.
    const agent = (e: Event) => navigate(`/agents/${encodeURIComponent((e as CustomEvent<string>).detail)}`);
    window.addEventListener(OPEN_AGENT_SESSION, agent);
    // An app's alto.drafts: that draft's page.
    const draft = (e: Event) => {
      const { id, by } = (e as CustomEvent<DraftShown>).detail;
      navigate(`/dev/${encodeURIComponent(id)}`);
      // The assistant's own: its panel is beside it, where the conversation goes on. A phone has no beside.
      if (assistantNow()?.did === by && !phoneNow.current) dockNow.current();
    };
    window.addEventListener(OPEN_DRAFT, draft);
    return () => {
      window.removeEventListener(OPEN_AGENT_SESSION, agent);
      window.removeEventListener(OPEN_DRAFT, draft);
      window.removeEventListener(OPEN_LIVE_FILE, open);
      window.removeEventListener(OPEN_SETTINGS, settings);
      window.removeEventListener(OPEN_SHARE, share);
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
  // ⌘K or Ctrl+K: Search, in the header's bar (on a phone, its dialog), and again to close it; not over another sheet. Only keys the shell's own page gets: one
  // pressed in an app's frame is the app's, and never reaches here.
  const [finding, setFinding] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== "k" && e.key !== "K") || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.defaultPrevented) return;
      e.preventDefault();
      // Closed as Escape closes it, so focus goes back to where it was.
      const shown = document.querySelector<HTMLDialogElement>("dialog.find");
      if (shown) shown.close();
      else if (!document.querySelector("dialog:modal")) setFinding((on) => !on);
    };
    // Buttons for it: the header's bar, Developer's gooey plus.
    const asked = () => setFinding(true);
    document.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_QUICK, asked);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_QUICK, asked);
    };
  }, []);
  // ⌘. or Ctrl+.: the assistant's panel, and again to close it. One pressed in an app that does nothing with it comes from
  // its frame (sandbox.ts alto:assistant-key). With no assistant picked, the key is the browser's.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isAssistantKey(e) || e.defaultPrevented || !assistantNow() || document.querySelector("dialog:modal")) return;
      e.preventDefault();
      if (!e.repeat) toggleChat();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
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
  // The menus' code and the header's field's, once the shell is up and idle, so the first opens at once (components/Menu.tsx, AddressBar.tsx).
  useEffect(() => {
    const load = () => {
      void loadMenus().catch(() => {});
      loadAddressField();
    };
    if (typeof requestIdleCallback === "function") requestIdleCallback(load, { timeout: 4000 });
    else setTimeout(load, 1500);
  }, []);
  useEffect(() => {
    setBridgeReady(true);
    const show = () => setVoiceShown(true);
    window.addEventListener("alto:voice-notice", show, { once: true });
    return () => window.removeEventListener("alto:voice-notice", show);
  }, []);
  // All tabs (components/AllTabs.tsx): put away as another tab or page comes to the front, but not as one takes the place of a tab closed there.
  const [allTabs, setAllTabs] = useState(false);
  const allOpen = useMemo(() => [HOME_TAB_ID, ...tabs], [tabs]);
  const zoom = useRef<AllTabsHandle>(null);
  const staying = useRef(false);
  const main = useRef<HTMLElement>(null);
  useLeftPages(main);
  const front = active ?? pageTab ?? location.pathname;
  // Going to what is in front already counts too (a pick in the header's search); the URL put right in its place doesn't.
  const went = useRef(location.key);
  if (navigationType !== "REPLACE") went.current = location.key;
  useLayoutEffect(() => {
    if (staying.current) staying.current = false;
    else setAllTabs(false);
  }, [front, went.current]);
  // The header's top row is a phone's higher, for a finger; under it the tabs have a row of their own.
  // As the window's title bar the top row is 40px, as high as the browser's and macOS's own, so what is in it is level with the window's buttons.
  const titleBar = useTitleBar();
  const top = titleBar ? 40 : sidebar.phone ? 52 : 48;
  const under = (px: number) => (NATIVE_BAR ? "0px" : titleBar ? `${px}px` : `calc(${px}px + var(--safe-top))`);
  const headerH = under(top + 43);
  // Beside an open panel the page keeps to the room that is left, 8px from the card.
  const beside = { marginLeft: nav.open ? nav.width + 16 : 0, marginRight: sidebar.panel ? sidebar.width + 16 : 0 };
  return (
    <AddMenu value={add}>
    <div data-deploy-check="shell" style={{ "--header-h": headerH } as CSSProperties} className={`shell fixed top-[var(--vv-top,0px)] left-0 right-0 h-[var(--vv-height,100dvh)] flex flex-col overflow-hidden bg-background [--bar-surface:var(--kit-surface)] [--bar-shadow:var(--kit-shadow-pill)] [--bar-icon:var(--kit-icon)] [--bar-hover:var(--kit-hover)] [--bar-press:var(--kit-press)] [&:has(.panel-edge[data-sizing])_iframe]:pointer-events-none ${inApp ? " in-app" : ""}`}>
        {/* The header is the window's top, from edge to edge, and under it are the page and the panels that open beside it, as an app's are under its bar (apps/pages): at the start the sidebar that goes places (NavSidebar.tsx), at the end the one that is the assistant or the chat (Sidebar.tsx). */}
        {onHome && <Wallpaper />}
        {allTabs && <AllTabs ref={zoom} tabs={allOpen} front={active ?? pageTab ?? (onHome ? HOME_TAB_ID : undefined)} beside={beside} onStay={() => (staying.current = true)} onClose={() => setAllTabs(false)} />}
        {/* The header, as a site's: a pane of glass over a line, as the floating chat is one, so the page that scrolls
           under it (and Home's wallpaper) shows through, blurred, with no bars of its own for what is in it
           (--bar-surface, --bar-shadow). --header-h is its height, with the status bar's inset: the page, an app's pane
           (.app-host) and the panels start under it. It is two rows, a line under each. The top one has in the
           middle the bar that says which app is in front, and searches (AddressBar); and at its end what one can do:
           Update (while a new version waits), the agents pinned to the top bar (PinnedAgents), Create and the person
           (HeaderMenus). Under it is what is open: the sidebar's toggle; Alto, which is Home, as a tab that is always there and has no
           Close (HomeTab); the open apps' tabs, the shell's own pages among them (lib/tab-ids.ts PAGE_TABS), and at
           its end two buttons as one group: a new tab, whose page is where one goes from (start/NewTabPane.tsx), so
           the pages have no links here beside their own tabs, and all tabs (AllTabs.tsx). It has no Back and Forward,
           and with a keyboard no button for the assistant: over an open app its keys open it (lib/assistant.ts). A phone's is the same
           made for a finger: the toggle is a menu button (NavSidebar.tsx NavMenu), which has the pages too, Home's tab is
           its face alone, and what is in the rows is 36px. */}
        {!NATIVE_BAR && (
          <header className="header absolute top-0 left-0 right-0 z-10 h-[var(--header-h)] min-w-0 flex flex-col bg-[color-mix(in_srgb,var(--bg)_62%,transparent)] [-webkit-backdrop-filter:blur(28px)_saturate(1.8)] [backdrop-filter:blur(28px)_saturate(1.8)] [box-shadow:inset_0_-1px_color-mix(in_srgb,var(--fg)_8%,transparent)] [--bar-surface:transparent] [--bar-shadow:none] pt-[var(--safe-top)]">
            {/* A line under the top row too, so the two read as two. */}
            <div className={`flex-1 min-h-0 min-w-0 flex items-center gap-1 pr-[max(8px,var(--safe-right))] pl-[max(8px,var(--safe-left))] [box-shadow:inset_0_-1px_var(--border)] ${titleBar ? windowBar : ""}`}>
              {/* As much room before the bar as after it, so it is in the window's middle, until the end needs more; the bar keeps 160px, and past that the pinned agents' names give way. */}
              {!sidebar.phone && <div className="flex-1 basis-0" />}
              <div className={`${sidebar.phone ? "flex-1" : "flex-[0_1_480px]"} min-w-0`}>
                <AddressBar id={active ?? pageTab ?? draftAt(location.pathname)} open={finding && !sidebar.phone} onOpen={() => setFinding(true)} onClose={() => setFinding(false)} />
              </div>
              {/* While a phone's menu is open the bar has the row to itself: the menu's foot has Create and Sign in. */}
              {!nav.sheet && (
                <div className={`${sidebar.phone ? "flex-none" : "flex-1 basis-0 max-w-[calc(100%_-_168px)]"} flex items-center justify-end gap-1`}>
                  <UpdateBar />
                  <PinnedAgents />
                  {/* Alto Desktop's own page has the corner taken: there the assistant's button is in the row. So it is over an open app where the person may have no keys for it: on a phone, and on a touch screen. */}
                  {chat && thisMac && <AssistantButton open={sidebar.open} always />}
                  {chat && inApp && (
                    <div className={sidebar.phone ? "contents" : "hidden no-hover:contents"}>
                      <AssistantButton open={sidebar.open} />
                    </div>
                  )}
                  <HeaderMenus onHome={onHome} />
                </div>
              )}
            </div>
            {/* A phone's open menu is under this row, over the page: any press here but the menu's own button puts it away, also one that goes nowhere (All tabs, the tab in front). */}
            <div onClickCapture={(e) => nav.sheet && !(e.target as Element).closest(".nav-toggle") && nav.setSheet(false)} className="flex-none h-[43px] min-w-0 flex items-center gap-1 pr-[max(8px,var(--safe-right))] pl-[max(8px,var(--safe-left))]">
              <div className={sidebar.phone ? "flex-none flex items-center" : floatBar}>
                <NavToggle nav={nav} />
              </div>
              <AppTabs side={side} onHome={onHome} face={sidebar.phone} onPick={allTabs ? (id) => zoom.current?.leave(id) : undefined} />
              <div role="group" aria-label="Tabs" className={`${sidebar.phone ? "flex-none flex items-center" : floatBar} ml-auto`}>
                <IconButton
                  icon="add-01"
                  label="New tab"
                  tip="New tab"
                  onClick={() => {
                    if (allTabs && tabs.includes(NEW_TAB_ID)) return zoom.current?.leave(NEW_TAB_ID);
                    openTab(NEW_TAB_ID);
                    navigate(`/apps/${NEW_TAB_ID}`);
                  }}
                />
                <IconButton icon="copy-01" label="All tabs" tip="All tabs" aria-expanded={allTabs} onClick={() => (allTabs ? zoom.current?.leave() : setAllTabs(true))} />
              </div>
            </div>
          </header>
        )}
        {/* A page that fills it to the edges (its root has `fills`), as an open app does, scrolls inside itself, so .main keeps no room for a scrollbar. */}
        {/* On a phone, Home pulls down to load again, drawn by Home itself (components/usePullToRefresh.ts), so it
           works where the browser has no pull of its own (a home-screen web app, a web view) and nothing bounces
           anywhere. .main doesn't bounce under Home either, so only the pull moves it. Only on Home (.home-dashboard,
           pages/Dashboard.tsx), not every .home: an agent's session (pages/Agents.tsx) is a .home too, and a pull
           there is its own. */}
        {/* Beside an open panel it keeps to the room that is left (`beside`), so the card covers none of it: it gives way as the card comes in, and keeps up with a drag of the card's edge with no easing between. */}
        {/* Under all tabs it is inert, and lets the cards behind it be pressed: what is open lies over them (AllTabs.tsx). */}
        <main ref={main} style={beside} inert={allTabs} data-all-tabs={allTabs || undefined} className={`main group/main data-all-tabs:overflow-hidden motion-safe:[transition:margin_300ms_var(--kit-ease)] [.shell:has(.panel-edge[data-sizing])_&]:[transition:none] [&:has(.home-dashboard)]:[overscroll-behavior-y:none] relative flex-1 min-h-0 flex overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable] [overscroll-behavior:contain] [-webkit-overflow-scrolling:touch] pt-[var(--header-h)] pr-[var(--safe-right)] pb-[var(--safe-bottom)] pl-[var(--safe-left)] [&:has(>_:is(.fills,.app-host.active))]:overflow-hidden [&:has(>_:is(.fills,.app-host.active))]:[scrollbar-gutter:auto]`}>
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
        <NavPanel nav={nav} onHome={onHome} />
        <ChatPanel sidebar={sidebar} tab={active ?? draftAt(location.pathname)} />
      {/* The assistant in the bottom right corner of the shell's own pages, Alto's face or the app's icon, which opens the chat, or the app, in its small panel over it (Sidebar.tsx). Not over an open app, nor while the chat is docked. */}
      {chat && !inApp && !thisMac && !sidebar.panel && !allTabs && (
        <button
          type="button"
          className="chat-face fixed right-4 bottom-[calc(14px_+_var(--safe-bottom))] z-30 size-10 [--icon:40px] [&_.icon-tile]:rounded-full p-0 border-0 rounded-full bg-transparent [box-shadow:var(--kit-shadow-pill)] outline-none"
          aria-label={askName(assistant)}
          aria-expanded={sidebar.popup}
          onClick={sidebar.toggle}
        >
          {picked ? <AppIcon name={picked.name} icon={picked.icon} appKey={picked.key} /> : <AltoFace size={40} />}
        </button>
      )}
      {add.dialogs}
      <DropToInstall />
      <Said />
      <InstallLink />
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
      {finding && (sidebar.phone || NATIVE_BAR) && (
        <LazyPart>
          <QuickOpen onClose={() => setFinding(false)} />
        </LazyPart>
      )}
    </div>
    </AddMenu>
  );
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

/** How long the pointer rests on a tab before its preview shows. */
const PEEK_MS = 300;

type Reorder = ReturnType<typeof useReorder<string>>;

/** Home's tab, and the open apps' tabs. Drag these to reorder (touch: hold, then drag). A right-click, or a touch held still, opens a tab's menu (TabMenu). `face`: Home's is Alto's face alone. `onPick`: what a press does instead of going to the tab, while all tabs show. */
function AppTabs({ side, onHome, face, onPick }: { side: string | undefined; onHome: boolean; face: boolean; onPick?: (id: string) => void }) {
  const tabs = useTabs();
  // The tab shown: an app's, or the tab of the shell's page the person is on.
  const { pathname } = useLocation();
  const active = activeAppId(pathname) ?? pageTabAt(pathname) ?? (onHome ? HOME_TAB_ID : undefined);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  // The tab the pointer rests on, whose preview shows (TabPreview): after a moment, and on the next tab at once while one shows. A press puts it away.
  const [peek, setPeek] = useState<Peek>();
  const peekTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onPeek = (next?: Peek, now?: boolean) => {
    clearTimeout(peekTimer.current);
    if (now || (next && peek)) setPeek(next);
    else if (next) peekTimer.current = setTimeout(() => setPeek(next), PEEK_MS);
    else
      peekTimer.current = setTimeout(() => {
        setPeek((was) => was && { ...was, out: true });
        peekTimer.current = setTimeout(() => setPeek(undefined), PEEK_OUT_MS);
      }, 100);
  };
  useEffect(() => () => clearTimeout(peekTimer.current), []);
  const peeked = peek && !onPick && !menu && peek.id !== active && peek.id !== side && (peek.id === HOME_TAB_ID || tabs.includes(peek.id)) ? peek : undefined;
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
    <HomeTab active={active === HOME_TAB_ID} face={face} onPick={onPick} peeked={peeked?.id === HOME_TAB_ID && !peeked.out} onPeek={onPeek} />
    {/* Open apps: the strip in the header, Base's TabStrip (base-omega-six.vercel.app/TabStrip): tabs 4px
       apart, as wide as they are up to the room there is, narrower as there are more, and then it scrolls sideways.
       Its padding at its sides, which its margin takes back, is where tabs that scroll by fade out, so a press there
       is what is beside the strip's. */}
    <ul
      className="app-tabs relative flex items-center gap-1 flex-initial min-w-0 -mx-4 px-4 pointer-events-none! [&>*]:pointer-events-auto [mask-image:linear-gradient(to_right,transparent,#000_16px,#000_calc(100%_-_16px),transparent)] list-none overflow-x-auto [overscroll-behavior-x:contain] [scroll-padding:0_16px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&[hidden]]:hidden"
      ref={reorder.gridRef}
      role="tablist"
      aria-label="Open apps"
      hidden={tabs.length === 0}
      onScroll={() => onPeek(undefined, true)}
    >
      {tabs.map((id) => (
        <AppTab key={id} id={id} active={id === active} reorder={reorder} onPick={onPick} peeked={peeked?.id === id && !peeked.out} onPeek={onPeek} onMenu={(x, y) => setMenu({ id, x, y })} />
      ))}
    </ul>
    {peeked && <TabPreview peek={peeked} />}
    {/* Outside the tabs: no press in the menu reaches a tab's drag or preload. */}
    {menu && tabs.includes(menu.id) && <AppTabMenu key={menu.id} id={menu.id} active={menu.id === active} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
    </>
  );
}

// A tab's ground and ink: filled while it is the one shown, and under the pointer, or while its preview shows, the hover's tone.
const tabTone = (active: boolean, peeked: boolean) =>
  active ? " active bg-kit-hover [&.app-tab]:text-ink" : ` hover:bg-[color-mix(in_srgb,var(--kit-hover)_70%,transparent)] [&.app-tab]:hover:text-ink ${peeked ? "bg-[color-mix(in_srgb,var(--kit-hover)_70%,transparent)] [&.app-tab]:text-ink" : ""}`;

/** Home, as the first tab: Alto, drawn as the tabs after it are. It is always there, so it has no Close and no menu, doesn't move, and stays as they scroll by. */
function HomeTab({ active, face, onPick, peeked, onPeek }: { active: boolean; face: boolean; onPick?: (id: string) => void; peeked: boolean; onPeek: (next?: Peek, now?: boolean) => void }) {
  const goHome = useGoHome();
  return (
    <a
      href="/"
      className={`app-tab home-tab-link flex-none h-7 flex items-center gap-1.5 rounded-[10px] text-(color:--kit-ink-3) text-[length:13px] leading-[18px] no-underline outline-none select-none focus-visible:bg-kit-hover motion-safe:[transition:background-color_150ms_var(--kit-ease),color_150ms_var(--kit-ease)] ${face ? "w-9 justify-center" : "pl-2 pr-3"}${tabTone(active, peeked)}`}
      aria-label={`${PRODUCT_NAME}: Home`}
      aria-current={active ? "page" : undefined}
      draggable={false}
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse" && e.buttons === 0) onPeek(active ? undefined : { id: HOME_TAB_ID, tab: e.currentTarget });
      }}
      onPointerLeave={() => onPeek()}
      onPointerDown={() => onPeek(undefined, true)}
      onClick={(e) => {
        if (!onPick || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return goHome(e);
        e.preventDefault();
        onPick(HOME_TAB_ID);
      }}
    >
      <AltoFace size={16} />
      {!face && PRODUCT_NAME}
    </a>
  );
}

/** Tab `id`'s menu (TabMenu), at the point it was asked for. */
function AppTabMenu({ id, active, x, y, onClose }: { id: string; active: boolean; x: number; y: number; onClose: () => void }) {
  const name = useTabInfo(id)?.name ?? "…";
  const file = useTabFile(id);
  const agents = useFileAgents(file);
  const closeIt = useCloseTab();
  const brought = useBrought(id);
  return <TabMenu name={name} brought={brought} file={file} agents={agents} x={x} y={y} onClose={onClose} onCloseTab={() => closeIt(id, active)} />;
}

function AppTab({ id, active, reorder, onPick, peeked, onPeek, onMenu }: { id: string; active: boolean; reorder: Reorder; onPick?: (id: string) => void; peeked: boolean; onPeek: (next?: Peek, now?: boolean) => void; onMenu: (x: number, y: number) => void }) {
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
    // A tab, as Base's TabStrip has one (base-omega-six.vercel.app/TabStrip .os-doctab; the kit's is pieces.css .doctab):
    // 28px high with 10px corners, but 160px wide where Base's is 238, narrower as there are more down to 88px, and then the strip scrolls. A
    // draft stays wider, by what its Save (and its agent) takes, so its name has as much room. It is quiet, in the
    // faint ink, until it is the one shown, which is filled; under the pointer, and while its preview shows, it has the
    // hover's tone, as the header's pages do. What is at its end is always there, each in its own
    // place after the name: Save, its agent, its tools, and Close.
    <li
      ref={ref}
      className={`app-tab relative w-40 min-w-22 shrink grow-0 h-7 inline-flex items-center rounded-[10px] text-(color:--kit-ink-3) [--icon:14px] [&_.icon-tile]:rounded-xs [-webkit-touch-callout:none] select-none motion-safe:[transition:background-color_150ms_var(--kit-ease),color_150ms_var(--kit-ease)] [&:has(.dev-tag)]:min-w-31 [&:has(.app-tab-tools)]:min-w-30 [&:has(.save-draft)]:min-w-34 [&:has(.save-draft):has(.app-tab-agent)]:min-w-40 [.app-tabs.reordering>&]:[transition:transform_0.2s_cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:[.app-tabs.reordering>&]:[transition:none]! [.app-tabs.reordering>&.is-dragging]:z-2 [.app-tabs.reordering>&.is-dragging]:bg-background [.app-tabs.reordering>&.is-dragging]:[box-shadow:0_0_0_1px_var(--border)] [.app-tabs.reordering>&.is-dragging]:[transition:none] [&.is-settling]:z-2 [&.is-settling]:bg-background [&.is-settling]:[box-shadow:0_0_0_1px_var(--border)] [&.is-lifted]:bg-selected ${tabTone(active, peeked)}${info?.error ? " has-error" : ""}`}
      role="tab"
      aria-selected={active}
      data-id={id}
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse" && e.buttons === 0) onPeek(active ? undefined : { id, tab: e.currentTarget });
      }}
      onPointerMove={(e) => {
        if (e.pointerType === "mouse" && e.buttons === 0 && !active) hover(id, () => id);
      }}
      onPointerLeave={(e) => {
        onPeek();
        if (e.pointerType === "mouse" && e.buttons === 0) unhover(id);
      }}
      onPointerDown={(e) => {
        onPeek(undefined, true);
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
      // The others have their preview, which this would lie over.
      title={active ? info?.title : undefined}
    >
      <NavLink
        to={tabHref(id)}
        className="app-tab-link flex-1 min-w-0 h-7 flex items-center gap-1.5 py-0 pr-1 pl-2.5 rounded-[10px] text-inherit text-[length:13px] leading-[18px] no-underline outline-none focus-visible:bg-kit-hover focus-visible:text-ink"
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onClick={(e) => {
          // The click that ends a drag doesn't select the tab.
          if (reorder.consumeClick(e.detail)) {
            e.preventDefault();
            return;
          }
          if (onPick && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
            e.preventDefault();
            onPick(id);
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
        <TabIcon info={info} name={name} id={id} size={14} />
        <span className={appTabName}>{name}</span>
        {info?.dev && <span className="dev-tag flex-none h-4 py-0 px-1.5 rounded-full bg-accent-soft text-caption leading-[16px] font-book text-accent-ink select-none">dev</span>}
        <TabBadge count={count} />
      </NavLink>
      {/* A draft's Save, after its name. */}
      <SaveDraft id={id} file={file} name={name} className="mr-1" />
      {agent && (
        // The tab's agent: its mark, before its tools and Close.
        <button
          type="button"
          className="app-tab-agent flex-none w-5 h-5 mr-1 p-0 inline-flex items-center justify-center border-none rounded-[50%] bg-transparent hover:bg-hover focus-visible:[outline:2px_solid_var(--ring)]"
          aria-label={`${agent.name}, in ${name}: open in Agents`}
          title={`${agent.name}: open in Agents`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => showAgent(agent.id)}
        >
          <AgentDots />
        </button>
      )}
      {file && appManifest(file.app).mcp === true && (
        <LazyPart background>
          <TabTools file={file} name={name} />
        </LazyPart>
      )}
      {/* Close, last in the tab and always there, as Base's is: 20px, a little more to hit than it shows. */}
      <button
        className="app-tab-close relative flex-none w-5 h-5 mr-1 p-0 inline-flex items-center justify-center border-none rounded-[50%] bg-transparent text-(color:--kit-ink-2) [transition:background-color_150ms_cubic-bezier(0.215,0.61,0.355,1),color_150ms_cubic-bezier(0.215,0.61,0.355,1)] after:content-[''] after:absolute after:top-1/2 after:left-1/2 after:w-6 after:h-6 after:[translate:-50%_-50%] [&:is(:hover,:focus-visible)]:bg-hover [&:is(:hover,:focus-visible)]:text-ink outline-none"
        aria-label={`Close ${name}`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={close}
      >
        <Icon name="cancel-01" size={12} />
      </button>
    </li>
  );
}

