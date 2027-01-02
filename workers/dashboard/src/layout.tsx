import { Suspense, lazy, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent } from "react";
import { TabName } from "./components/file-name";
import { quiet } from "./shell/route-scripts";
import { TabSelection, useTabSlide } from "./components/tabs";
import { useReorder } from "./shell/use-reorder";
import { createPath, NavLink, Outlet, useLocation, useNavigate, useNavigationType } from "react-router";
import { AppIcon } from "./components/app-icon";
import { Icon } from "./components/icon";
import { IconButton } from "./components/button";
import { ErrorBoundary, GONE, IfGone, LazyPart, errorText } from "./components/error-boundary";
import { DropToInstall } from "./apps/install/drop-to-install";
import { InstallLink } from "./apps/install/install-link";
import { AllowSheet, useAllowWanted } from "./runtime/dbat/allow";
import { allowNotNow } from "./runtime/dbat/remote";
import { DbatBroker } from "./runtime/dbat/shell";
import { serviceWorkers } from "../../sandbox/src/service-worker";
import { signInProblem } from "./account/sign-in/sign-in-problem";
import { become } from "./apps/start/become";
import { dropBlank } from "./files/livefile/drop-blank";
import { closeTab, getTabInfo, getTabs, openTab, reorderTabs, useIsAwake, useTabBadge, useTabInfo, useTabInfoVersion, useTabNames, useTabs } from "./shell/tabs/tabs";
import { closeSide, isWide, openDraftBeside, openFromApp, pruneSide, setMain, sideId, useWindows } from "./shell/windows/windows";
import { appManifest } from "./apps/bundles/manifest";
import { BesidePageContext, CustomizeSlot, TellPanePanels, roomOf, type PanePanels } from "./shell/panels/panel-space";
import { Menu, MenuItem, loadMenus } from "./components/menu";
import { shortcutKey } from "alto-ui/keys";
import { AgentDots } from "alto-ui/kit/agent-dots";
import { Tooltip } from "./components/tooltip";
import { TabMenu, showAgent } from "./shell/tabs/tab-menu";
import { TabIcon, tabHref, useCloseTab } from "./shell/tabs/tab-parts";
import { AllTabs, type AllTabsHandle } from "./shell/tabs/all-tabs";
import { useLeftHome } from "./shell/tabs/live-tab";
import { PEEK_OUT_MS, TabPreview, type Peek } from "./shell/tabs/tab-preview";
import { AgentDots as AgentMark } from "./agents/sessions/agent-dots";
import { PinnedAgents } from "./agents/sessions/pinned-agents";
import { useFileAgents, useTabFile } from "./agents/sessions/file-agents";
import { AssistantButton, ChatPanel, useSidebar } from "./shell/sidebar/sidebar";
import { HistoryButtons, useHistoryKeys } from "./shell/header/history-buttons";
import { NavOpen, NavPanel, NavToggle, useNavSidebar } from "./shell/sidebar/nav-sidebar";
import { askName, assistantNow, isAssistantKey, pickedApp, toggleChat, useAssistant, useAssistantShown } from "./agents/assistant/assistant";
import { Wallpaper } from "./shell/home/wallpaper";
import { AccountButton } from "./shell/header/header-menus";
import { TipsBar } from "./shell/header/help";
import { SkeletonWait } from "./components/skeleton-reveal";
import { AddMenu, useNewApp } from "./apps/new-app";
import { Notices, NoticesCorner } from "./shell/notices/notices";
import { OPEN_SETTINGS, SETTINGS_KEY, openSettings } from "./shell/settings/open";
import type { SettingsPane } from "./shell/settings/panes";
import { OPEN_DRAFT, type DraftShown, OPEN_LIVE_FILE, FILL_BLANK, type BlankFilled, OPEN_AGENT_SESSION, OPEN_PAGE, OPEN_FORK, OPEN_NEW_APP, OPEN_QUICK, OPEN_SHARE, type ForkAsk, type ShareAsk } from "./shell/shell-actions";
import { anyPrompt, onAnyPrompt, refuseAll } from "./runtime/permissions/prompt-kinds";
import { glassParts, onThemeChanged, panelsFloat, sidebarFloats, toggleTheme, topBarHides } from "./shell/theme";
import { useTopBarCanHide } from "./shell/header/top-bar";
import { whenCame } from "alto-ui/kit/came";
import { usePeek } from "alto-ui/kit/peek";
import { onThisMac, useTitleBar, windowDrag, windowEnd } from "./platform/desktop/alto-desktop";
import { answerPick, currentPick, onPicks } from "./files/picker/picker";
import { saveTab } from "./files/drafts/drafts";
import { Said } from "./shell/panels/said";
import { useShortcut } from "./shell/use-shortcut";
import { useKept } from "./platform/storage/use-kept";
import { MORE_VIEWS, OPEN_MORE, openMore, type MoreView } from "./shell/panels/more";
import { HOME_ID, LIBRARY_PATH, NEW_TAB_ID, STORE_PATH, isBuiltinId, isDraftId, isPagePane, pageIdAt } from "./shell/tabs/tab-ids";
import { accountNow, guestOf, useAccount } from "./account/session";
import { useBrought } from "./apps/records/brought";
import { isBrowseApp, isExploreApp } from "./apps/catalog/public-apps";
import { storeRole } from "./apps/catalog/store-role";
import { AppHost } from "./shell/tabs/app-host";
import { markOpened } from "./files/opening/pane-record";
import { activeAppId } from "./shell/tabs/navigation/addresses";
import { showSideInUrl } from "./shell/tabs/navigation/history";
import { abandonOpenings, cancelPreload, hover, openAt, preload, unhover } from "./shell/tabs/opening";
import { going, pageShown } from "./platform/telemetry/timing-watch";
import { barButton, barFocus, barInPanel, floatBar, glass, appMessage, pageWait } from "./components/looks";

const appTabName = "app-tab-name overflow-hidden text-ellipsis whitespace-nowrap [.app-tab.has-error_&]:text-danger";

/** Only where somebody signed in with drafts here that they haven't said a word about: its code comes then. */
const GuestDrafts = lazy(() => import("./files/drafts/guest-drafts").then((m) => ({ default: m.GuestDrafts })));
function DraftsLeft() {
  const account = useAccount();
  return account.status === "signed-in" && account.guest ? <GuestDrafts /> : null;
}
const DraftBeside = lazy(() => import("./pages/draft-beside").then((m) => ({ default: m.DraftBeside })));
const StoreInfo = lazy(() => import("./apps/catalog/store-info").then((m) => ({ default: m.StoreInfo })));
const FilePicker = lazy(() => import("./files/picker/file-picker").then((m) => ({ default: m.FilePicker })));
const ShareSheet = lazy(() => import("./files/sharing/share-sheet").then((m) => ({ default: m.ShareSheet })));
const SignInProblem = lazy(() => import("./account/sign-in/sign-in-problem-dialog").then((m) => ({ default: m.SignInProblem })));
const PermissionPrompts = lazy(() => import("./runtime/permissions/permission-prompts").then((m) => ({ default: m.PermissionPrompts })));
const VoiceNotice = lazy(() => import("./shell/notices/voice-notice").then((m) => ({ default: m.VoiceNotice })));
const AgentBridge = lazy(() => import("./agents/tools/agent-bridge").then((m) => ({ default: m.AgentBridge })));
const loadQuickOpen = () => import("./shell/search/quick-open");
const QuickOpen = lazy(() => loadQuickOpen().then((m) => ({ default: m.QuickOpen })));
const loadMore = () => import("./shell/panels/more-panel");
const MorePanel = lazy(() => loadMore().then((m) => ({ default: m.MorePanel })));
const AccountsDialog = lazy(() => import("./account/identity/accounts").then((m) => ({ default: m.AccountsDialog })));
const SettingsDialog = lazy(() => import("./shell/settings/settings").then((m) => ({ default: m.SettingsDialog })));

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

/** New tab's keys: ⌥T, since ⌘T is the browser's own in a browser tab; where a window lets ⌘T through (an installed Alto's), it too. */
const NEW_TAB_KEY = "alt+t mod+t";
const ALL_TABS_KEY = "alt+shift+t";

/** Countermelody opens a file in a web view under a bar of its own, and names itself in the user agent (the iOS chat app's FileView): the shell draws no header there, nor its sidebar, whose toggle is in it. */
const NATIVE_BAR = /\bAltoAgents\//.test(navigator.userAgent);

/** The room the sidebar's toggle, Back, Forward and Home take before the tabs while the sidebar is shut, or on the page while the header is put away too, in px: the four, and 6 after them; and what Search takes among them then. */
const NAV_ROOM = 178;
const SEARCH_ROOM = 60;
/** What Back and Forward take before the tabs while the sidebar is open. They stand over the row, not in it: as they come and go the tabs don't jump by it. */
const HISTORY_ROOM = 66;

/** The least a page keeps beside More: with less, More lies over it. */
const PAGE_LEAST = 320;

/** Whether the window is `px` wide or more. */
function useWindowOf(px: number) {
  const query = useMemo(() => matchMedia(`(min-width: ${px}px)`), [px]);
  const watch = useCallback((changed: () => void) => (query.addEventListener("change", changed), () => query.removeEventListener("change", changed)), [query]);
  return useSyncExternalStore(watch, () => query.matches);
}

/** The draft whose page the route is, if any: what is in front there. */
const draftAt = (pathname: string) => /^\/dev\/(dev-[^/]+)/.exec(pathname)?.[1];

export function Layout() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const navigate = useNavigate();
  const inApp = Boolean(activeAppId(location.pathname));
  // Alto Desktop's own part is over this tab, the corner Alto's eyes are in too: the assistant's button is in the header there.
  const thisMac = onThisMac(location.pathname);
  // Home is the page, or behind Settings at one of its addresses: its wallpaper is behind the page.
  const onHome = location.pathname.replace(/\/+$/, "") === "" || paneAt(location.pathname) !== undefined;
  // The windows: the route is the main window; on a wide
  // screen, a file an app opened shows beside it.
  const windows = useWindows();
  const tabs = useTabs();
  const active = activeAppId(location.pathname);
  // The sidebar is the person's assistant, which Alto's eyes open, in the corner of the shell's pages.
  const assistant = useAssistant();
  /** Who its button shows. */
  const asked = useAssistantShown();
  const sidebar = useSidebar();
  const picked = pickedApp(asked);
  const phoneNow = useRef(sidebar.phone);
  phoneNow.current = sidebar.phone;
  const dockNow = useRef(sidebar.dock);
  dockNow.current = sidebar.dock;
  // Alto's own sidebar, from the window's top at its start: where to go.
  const nav = useNavSidebar(sidebar.phone, NATIVE_BAR);
  /** The assistant's button in the corner, whoever it is. */
  const face = { className: "p-0 border-0 outline-none", "aria-expanded": sidebar.popup, onClick: sidebar.toggle };
  const clear = useSyncExternalStore(onThemeChanged, glassParts);
  const [wide, setWide] = useState(isWide);
  useEffect(() => {
    const resize = () => setWide(isWide());
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const kept = sideId(windows);
  const side = wide && active && kept && kept !== active && tabs.includes(kept) ? kept : undefined;
  // A draft the assistant made, beside the assistant's own tab and no other, on any screen.
  const activeDid = useTabInfo(active ?? "")?.app?.did;
  const draftBeside = active && kept && isDraftId(kept) && assistant && activeDid === assistant.did ? kept : undefined;
  /** On a narrow screen, whether it is over the conversation, which shows first, also after a reload. */
  const [draftOver, setDraftOver] = useState(false);
  // The file the side window shows was opened too (a preload behind what shows isn't).
  useEffect(() => {
    if (side) markOpened(side);
  }, [side]);
  // A link that names a side window (?side=<id>) opens its file's tab.
  useEffect(() => {
    const linked = new URLSearchParams(window.location.search).get("side");
    if (linked && !isDraftId(linked)) openTab(linked);
  }, []);
  useEffect(() => setMain(location.pathname), [location.pathname]);
  /** The shell's page the person is on (PAGE_PATHS), if it is one of those. */
  const page = pageIdAt(location.pathname) ?? (onHome ? HOME_ID : undefined);
  // The person went elsewhere (another tab, a page) while a file was opening behind: it doesn't open over them.
  const where = active ?? location.pathname;
  useEffect(() => abandonOpenings(), [where]);
  // The side window's file opened in the main window: it moved there.
  useEffect(() => {
    if (kept && kept === active) closeSide();
  }, [kept, active]);
  // A closed tab leaves the side window's stack.
  useEffect(() => pruneSide((id) => isDraftId(id) || getTabs().includes(id)), [tabs]);
  // The URL names the side window's screen, so a link or a reload shows both.
  useEffect(() => {
    const beside = side ?? draftBeside;
    if ((new URLSearchParams(location.search).get("side") ?? undefined) === beside) return;
    // Already on the way elsewhere (Close all, the app's next page): what is beside there isn't known yet. It runs again there.
    const now = window.location;
    if (now.pathname + now.search + now.hash !== location.pathname + location.search + location.hash) return;
    showSideInUrl(beside, navigate);
  }, [side, draftBeside, location, navigate]);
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
    // In place of the tab that had no file, with no step of its own: Back goes past it.
    const fill = (e: Event) => {
      const { from, to } = (e as CustomEvent<BlankFilled>).detail;
      become(from, to, navigate, true);
      void dropBlank(from, to).catch(() => {});
    };
    window.addEventListener(FILL_BLANK, fill);
    // The shell's own ways in (its menu, the "Set up AI" prompt), or an app's alto.openSettings().
    const settings = (e: Event) => {
      const { pane, setting } = (e as CustomEvent<{ pane: SettingsPane; setting?: string }>).detail;
      setSetting(setting);
      setSettings(pane);
    };
    window.addEventListener(OPEN_SETTINGS, settings);
    // Home's or the Files app's "Share…" (with the file's title), or an app's alto.share(id); with no liveWorker, a file still on this device.
    const share = (e: Event) => setShare((e as CustomEvent<ShareAsk>).detail);
    window.addEventListener(OPEN_SHARE, share);
    // An app's alto.agents.show: that session's page in Agents.
    const agent = (e: Event) => navigate(`/agents/${encodeURIComponent((e as CustomEvent<string>).detail)}`);
    window.addEventListener(OPEN_AGENT_SESSION, agent);
    // A link in Explore, the app.
    const page = (e: Event) => navigate((e as CustomEvent<string>).detail);
    window.addEventListener(OPEN_PAGE, page);
    // An app's alto.drafts: beside the assistant, where its tab is the one in front and the conversation goes on (a narrow
    // screen stays on the conversation while the app is being made). From anywhere else, that draft's page.
    const draft = (e: Event) => {
      const { id, by, made } = (e as CustomEvent<DraftShown>).detail;
      const front = activeAppId(window.location.pathname);
      if (assistantNow()?.did === by && front && getTabInfo(front)?.app?.did === by) {
        setDraftOver(!made);
        return openDraftBeside(id);
      }
      navigate(`/dev/${encodeURIComponent(id)}`);
      // The assistant's own: its panel is beside it, where the conversation goes on. A phone has no beside.
      if (assistantNow()?.did === by && !phoneNow.current) dockNow.current();
    };
    window.addEventListener(OPEN_DRAFT, draft);
    return () => {
      window.removeEventListener(OPEN_AGENT_SESSION, agent);
      window.removeEventListener(OPEN_PAGE, page);
      window.removeEventListener(OPEN_DRAFT, draft);
      window.removeEventListener(OPEN_LIVE_FILE, open);
      window.removeEventListener(FILL_BLANK, fill);
      window.removeEventListener(OPEN_SETTINGS, settings);
      window.removeEventListener(OPEN_SHARE, share);
    };
  }, [navigate]);
  // A tap on a pushed notice while Alto is open (the service worker's): what it opens, opens here.
  useEffect(() => {
    const sw = serviceWorkers();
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
  const [share, setShare] = useState<ShareAsk | null>(null);
  // ⌘K or Ctrl+K: Search, and again to close it; not over another sheet. Only keys the shell's own page gets: one
  // pressed in an app's frame is the app's, and never reaches here.
  const [finding, setFinding] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcutKey(e) !== "k" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.defaultPrevented) return;
      e.preventDefault();
      if (!e.repeat) setFinding((was) => !was && !document.querySelector("dialog:modal"));
    };
    // Developer's gooey plus.
    const asked = () => setFinding(true);
    document.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_QUICK, asked);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_QUICK, asked);
    };
  }, []);
  const closeFinding = useCallback(() => setFinding(false), []);
  // Going anywhere puts it away.
  useEffect(closeFinding, [location.key, closeFinding]);
  // ⌘. or Ctrl+.: the assistant's panel, and again to close it. One pressed in an app that does nothing with it comes from
  // its frame (alto:assistant-key). Until it is known who the assistant is, the key is the browser's.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isAssistantKey(e) || e.defaultPrevented || !assistantNow() || document.querySelector("dialog:modal")) return;
      e.preventDefault();
      if (!e.repeat) toggleChat();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  // ⌘S or Ctrl+S while focus is in the shell over an open app tab: Save for its file. One pressed in the
  // app comes from its frame (alto:save-key).
  useEffect(() => {
    const onSaveKey = (e: KeyboardEvent) => {
      if (shortcutKey(e) !== "s" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.defaultPrevented) return;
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
      if (shortcutKey(e) !== "d" || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat || e.defaultPrevented) return;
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
  const picking = useSyncExternalStore(onPicks, currentPick, currentPick)?.id;
  const prompting = useSyncExternalStore(onAnyPrompt, anyPrompt, anyPrompt);
  const [voiceShown, setVoiceShown] = useState(false);
  const [bridgeReady, setBridgeReady] = useState(false);
  // The menus' code and Search's once the first page is up and idle.
  useEffect(() => {
    let gone = false;
    const load = () => {
      if (gone) return;
      void loadMenus().catch(() => {});
      void loadQuickOpen().catch(() => {});
      void loadMore().catch(() => {});
    };
    void quiet.then(() => {
      if (typeof requestIdleCallback === "function") requestIdleCallback(load, { timeout: 4000 });
      else setTimeout(load, 1500);
    });
    return () => { gone = true; };
  }, []);
  useEffect(() => {
    setBridgeReady(true);
    const show = () => setVoiceShown(true);
    window.addEventListener("alto:voice-notice", show, { once: true });
    return () => window.removeEventListener("alto:voice-notice", show);
  }, []);
  // All tabs: put away as another tab or page comes to the front, but not as one takes the place of a tab closed there.
  const [allTabs, setAllTabs] = useState(false);
  const zoom = useRef<AllTabsHandle>(null);
  const staying = useRef(false);
  const main = useRef<HTMLElement>(null);
  useLeftHome(main);
  const front = active ?? page ?? location.pathname;
  // Going to what is in front already counts too (a pick in Search), which puts the same address in its own place (openAt);
  // the URL put right in its place doesn't.
  const went = useRef(location);
  const was = useRef(location);
  if (navigationType !== "REPLACE" || (was.current !== location && createPath(was.current) === createPath(location))) went.current = location;
  was.current = location;
  useLayoutEffect(() => {
    if (staying.current) staying.current = false;
    else setAllTabs(false);
  }, [front, went.current]);
  // As the window's title bar the header is 40px, as high as the browser's and macOS's own, so what is in it is level with the window's buttons.
  const titleBar = useTitleBar();
  // Put away (Customize), it is out over the window's top, and slides in over the page while the pointer rests there, a key is in it, or all tabs are open.
  const canHide = useTopBarCanHide();
  const barHides = useSyncExternalStore(onThemeChanged, topBarHides) && canHide;
  const { peek: barPeek, onRest: onTop } = usePeek(barHides, ".header, .top-edge, .nav-bar");
  // While it is in, the frames let the pointer through (below): over an app's, the page isn't told that it left the bar.
  const barOut = barHides && barPeek !== "in" && !allTabs;
  const barH = NATIVE_BAR ? "0px" : titleBar ? "40px" : "calc(43px + var(--safe-top))";
  const headerGlass = clear.header;
  const sidebarFloating = useSyncExternalStore(onThemeChanged, sidebarFloats);
  // More's panel, before the docked chat, which its menu opens: it is there again after a reload, but on a phone, where it is a sheet, it never comes up by itself.
  const [more, setMore] = useKept<{ open: boolean; view: MoreView }>("alto:more", { open: false, view: "tabs" });
  const [moreWidth, setMoreWidth] = useKept("alto:more-width", 296);
  const [moreSheet, setMoreSheet] = useState(false);
  const [toEarlier, setToEarlier] = useState(false);
  const moreOpen = sidebar.phone ? moreSheet : more.open;
  const showMore = (open: boolean) => (setToEarlier(false), sidebar.phone ? setMoreSheet(open) : setMore((was) => ({ ...was, open })));
  const moreButton = useRef<HTMLButtonElement>(null);
  const [moreMenu, setMoreMenu] = useState(false);
  const [moreEver, setMoreEver] = useState(moreOpen);
  if (moreOpen && !moreEver) setMoreEver(true);
  const [customizeSlot, setCustomizeSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const open = (e: Event) => {
      const { view, earlier } = (e as CustomEvent<{ view: MoreView; earlier?: boolean }>).detail;
      setMore({ open: !phoneNow.current, view });
      setMoreSheet(phoneNow.current);
      setToEarlier(!!earlier);
    };
    window.addEventListener(OPEN_MORE, open);
    return () => window.removeEventListener(OPEN_MORE, open);
  }, []);
  // Beside an open panel the page keeps to the room that is left: up to a flat sidebar's line, and 8px from a card.
  const besideNav = nav.open ? nav.width + (sidebarFloating ? 16 : 0) : 0;
  const besideChat = sidebar.panel ? sidebar.width + 16 : 0;
  // The sidebar's outer side is past the window's safe area, which the page adds itself: what is beside it in the shell adds it here.
  const afterNav = nav.open ? (sidebarFloating ? `calc(${nav.width + 8}px + max(8px, var(--safe-left)))` : `calc(${nav.width}px + var(--safe-left))`) : 0;
  const moreFits = useWindowOf(besideNav + besideChat + moreWidth + 16 + PAGE_LEAST);
  const panelsAreCards = useSyncExternalStore(onThemeChanged, panelsFloat);
  const moreTakes = more.open && !sidebar.phone && moreFits ? roomOf(moreWidth, panelsAreCards) : 0;
  const beside = { marginLeft: besideNav, marginRight: besideChat + moreTakes };
  // A new tab's page and an app's start page have the assistant in their corner too, but not with an app beside them, which has that corner. Their panels are their own.
  const [panePanels, setPanePanels] = useState<PanePanels>({ taken: 0, sheet: false });
  // A panel of the shell's own page in front (Explore's, BesidePage): where it goes, and the room it takes.
  const [place, setPlace] = useState<HTMLElement | null>(null);
  const [pageBeside, setPageBeside] = useState<PanePanels>({ taken: 0, sheet: false });
  const besidePage = useMemo(() => (place && !allTabs ? { place, tell: setPageBeside } : undefined), [place, allTabs]);
  const onPane = !!active && isPagePane(active) && !side && !panePanels.frame;
  /** The room the page's panels and More take at its end, which the assistant in the corner and its floating panel keep clear of. Theirs alone (--beside): on .shell, each pixel of a drag would have everything in it styled again. */
  const atEnd = { "--beside": `${(onPane ? panePanels.taken : pageBeside.taken) + (more.open && !sidebar.phone ? moreWidth + 16 : 0)}px` } as CSSProperties;
  /** An app is under the chat's floating panel, and under what the shell says: the one in front, beside it, or a draft's page or an app `alto dev` serves, which have no tab. */
  const appUnder = (inApp && !onPane) || location.pathname.startsWith("/dev/");
  // With the sidebar shut, the window's first buttons (.nav-bar) are over the page while the header is put away, where Customize is at the other end. An app has its own bar there, so over one they come and go with the header.
  const navOnPage = barHides && !allTabs && !nav.open && !(appUnder || side);
  const navRoom = barHides ? NAV_ROOM + SEARCH_ROOM : NAV_ROOM;
  const navAway = barOut && !nav.peek && !navOnPage;
  /** Search, and the notifications at its right wherever it is. */
  const searchButton = (
    <>
      <IconButton icon="search-01" label="Search" tip="Search" shortcut="mod+k" aria-haspopup="dialog" onClick={() => setFinding(true)} />
      <Notices />
    </>
  );
  /** There is one new tab at a time. While it is open the button is off, and the keys go to it. In front already, New has nowhere to go. */
  const newTab = () => {
    if (allTabs && tabs.includes(NEW_TAB_ID)) return zoom.current?.leave(NEW_TAB_ID);
    if (active === NEW_TAB_ID) return;
    openTab(NEW_TAB_ID);
    navigate(`/apps/${NEW_TAB_ID}`);
  };
  /** One of the shell's pages: from all tabs, also when it is the one in front. */
  const goPage = (href: string) => {
    if (allTabs && href === location.pathname) return zoom.current?.leave();
    // Library is an app: its tab, when it is open, as it was left there.
    const library = href === LIBRARY_PATH && tabs.find((tab) => isBrowseApp(getTabInfo(tab)?.app?.did) && !getTabInfo(tab)?.file);
    if (library) return goTab(library);
    navigate(href, { replace: href === location.pathname });
  };
  const frontFile = useTabFile(active ?? "");
  const toolsOf = frontFile && appManifest(frontFile.app).mcp === true && !guestOf(accountNow()) ? frontFile : null;
  const goTab = (id: string) => {
    if (allTabs) return zoom.current?.leave(id);
    if (id !== active) openAt({ id }, navigate);
  };
  const toggleAllTabs = () => (allTabs ? zoom.current?.leave() : setAllTabs(true));
  useShortcut(NEW_TAB_KEY, newTab);
  useHistoryKeys();
  useShortcut(ALL_TABS_KEY, toggleAllTabs);
  useShortcut(SETTINGS_KEY, openSettings);
  return (
    <AddMenu value={add.acts}>
    <NavOpen value={nav.open || nav.peek || nav.sheet}>
    <div style={{ "--bar-h": barH, "--header-h": barHides ? "0px" : barH, "--nav-room": navOnPage ? `${navRoom}px` : "0px" } as CSSProperties} className={`shell fixed top-[var(--vv-top,0px)] left-0 right-0 h-[var(--vv-height,100dvh)] flex flex-col overflow-hidden bg-background [--bar-surface:var(--kit-surface)] [--bar-shadow:var(--kit-shadow-pill)] [--bar-icon:var(--kit-icon)] [--bar-hover:var(--kit-hover)] [--bar-press:var(--kit-press)] data-sizing:[&_iframe]:pointer-events-none ${barPeek === "in" ? "[&_iframe]:pointer-events-none" : ""} ${inApp ? " in-app" : ""}`}>
        {/* The sidebar that goes places is the window's start, from its top to its foot. The header is the top of what is beside it, over the page and the panels that open at its end, the assistant's last. */}
        {/* Behind Home, a new tab's page and an app's start page, the whole window: the panels beside the page are over it too. */}
        {(onHome || (active && isPagePane(active) && !panePanels.frame)) && <Wallpaper />}
        {/* What a phone's open menu covers (`nav.sheet`) is inert, all of it: these tabs, the page and its panels, the chat and Alto's eyes. The header isn't: its button closes the menu. */}
        <div className="contents" inert={nav.sheet}>
          {allTabs && <AllTabs ref={zoom} tabs={tabs} front={active} beside={beside} onStay={() => (staying.current = true)} onNew={newTab} onClose={() => setAllTabs(false)} />}
        </div>
        {/* The header, as a site's: a pane of glass over a line, solid if Customize says so, so the page that scrolls
           under it (and Home's wallpaper) shows through, blurred, with no bars of its own for what is in it
           (--bar-surface, --bar-shadow). --bar-h is its height, with the status bar's inset, and --header-h the room it takes, none while it is put away: the page, an app's pane
           (.app-host) and the panels start under it. It starts where the open sidebar ends, and with that shut leaves room
           for the window's first buttons (.nav-bar). It is one row, of what is open: Back and Forward (while the sidebar is shut they are among those first buttons), the apps' and files' tabs, and after the last
           one a new tab, whose page is where one goes from and searches. The shell's own pages have no tab
           here: the sidebar has them. At its end are, while there are any, the agents pinned
           to it (PinnedAgents) and Home's Tips; then Search while the sidebar is shut, all tabs and More, a menu of panels, as one group. It has,
           with a keyboard, no button for the assistant: over an open app its keys open it;
           nor for the person, who is in the page's corner and the sidebar. A phone's is the same
           made for a finger: first in it is a menu button (NavMenu), which has the pages too, then Home, Search is at its end, and what is in the row is 36px. */}
        {/* What the pointer rests on: under the bar once that is in, so the pointer never leaves both on the way. */}
        {barHides && <div className="top-edge absolute top-0 right-0 z-10 h-1.5" style={{ left: afterNav }} onPointerEnter={(e) => e.pointerType === "mouse" && onTop(true)} onPointerLeave={() => onTop(false)} aria-hidden />}
        {/* The window's first buttons while the sidebar is shut, before the tabs: its toggle, Back and Forward and Home, with its name, lit while that is where the person is; and Search while the header, which has it at its end, is one that is put away. The sidebar has its toggle, Home and Search itself, open or peeking in, and these are out of sight then; but till the pointer has left the toggle a press is still the toggle's, not one of what came in over it. A phone has its own, in the header. */}
        {!NATIVE_BAR && !sidebar.phone && (
          <div
            className={`nav-bar absolute top-0 left-0 z-11 h-[var(--bar-h)] pt-[var(--safe-top)] flex items-center ${nav.open || nav.peek ? "opacity-0" : "motion-safe:[transition:opacity_150ms_150ms_var(--kit-ease),translate_300ms_var(--kit-ease)]"} pl-[max(8px,env(titlebar-area-x,0px),var(--safe-left))] ${navAway ? "not-has-focus-visible:-translate-y-full" : ""} ${navOnPage && barOut && !nav.peek ? "" : barInPanel} ${titleBar ? windowDrag : ""}`}
            inert={nav.open || (nav.peek && !nav.resting)}
          >
            <div className={floatBar}>
              <NavToggle nav={nav} />
              <HistoryButtons />
              {barHides && searchButton}
              <button type="button" className={`${barButton} ${barFocus} flex-none w-[78px] justify-center px-0! not-aria-[current=page]:text-(color:--bar-icon)! aria-[current=page]:bg-kit-hover aria-[current=page]:text-ink`} aria-current={onHome ? "page" : undefined} onClick={() => goPage("/")}>
                <Icon name="home-01" size={16} />
                Home
              </button>
            </div>
          </div>
        )}
        {!NATIVE_BAR && (
          <header style={{ left: afterNav }} className={`header absolute top-0 right-0 z-10 h-[var(--bar-h)] motion-safe:[transition:left_300ms_var(--kit-ease),translate_300ms_var(--kit-ease)] [.shell[data-sizing=drag]_&]:[transition:none] ${barOut ? "not-has-focus-visible:-translate-y-full" : ""} min-w-0 flex flex-col ${headerGlass ? glass : "bg-background"} [box-shadow:inset_0_-1px_color-mix(in_srgb,var(--fg)_8%,transparent)] [--bar-surface:transparent] [--bar-shadow:none] pt-[var(--safe-top)]`}>
            {/* A phone's open menu is under this row, over the page: any press here but the menu's own button puts it away, also one that goes nowhere (All tabs, the tab in front). */}
            <div onClickCapture={(e) => nav.sheet && !(e.target as Element).closest(".nav-toggle") && nav.setSheet(false)} className={`flex-1 min-h-0 min-w-0 flex items-center gap-1 pr-[max(8px,var(--safe-right))] ${sidebar.phone ? "pl-[max(8px,env(titlebar-area-x,0px),var(--safe-left))]" : "pl-2 motion-safe:[transition:margin_300ms_var(--kit-ease)]"} ${titleBar ? `${windowDrag} ${windowEnd}` : ""}`} style={{ marginLeft: sidebar.phone ? 0 : nav.open ? HISTORY_ROOM : `calc(max(8px, env(titlebar-area-x, 0px), var(--safe-left)) + ${navRoom - 10}px)` }}>
              {sidebar.phone && (
                <>
                  <NavToggle nav={nav} />
                  <IconButton icon="home-01" label="Home" tip="Home" className="aria-[current=page]:bg-kit-hover aria-[current=page]:text-ink" aria-current={onHome ? "page" : undefined} onClick={() => goPage("/")} />
                </>
              )}
              {!sidebar.phone && nav.open && (
                <div className="absolute left-2 top-[var(--safe-top)] bottom-0 flex items-center">
                  <div className={floatBar}>
                    <HistoryButtons />
                  </div>
                </div>
              )}
              <AppTabs side={side} onPick={allTabs ? (id) => zoom.current?.leave(id) : undefined} />
              <div className={sidebar.phone ? "contents" : floatBar}>
                <IconButton icon="add-01" label="New tab" tip="New tab" shortcut={NEW_TAB_KEY} disabled={tabs.includes(NEW_TAB_ID)} className="disabled:opacity-40 disabled:pointer-events-none" onClick={newTab} />
              </div>
              {/* The tabs keep some of the row: past that the pinned agents' names give way. */}
              <div className="flex-none max-w-[60%] flex items-center gap-1 ml-auto">
                <PinnedAgents />
                {/* Alto Desktop's own page has the corner taken: there the assistant's button is in the row. So it is over an open app where the person may have no keys for it: on a phone, and on a touch screen. */}
                {thisMac && <AssistantButton open={sidebar.open} always />}
                {inApp && !onPane && (
                  <div className={sidebar.phone ? "contents" : "hidden no-hover:contents"}>
                    <AssistantButton open={sidebar.open} />
                  </div>
                )}
                {onHome && <TipsBar />}
                <div role="group" aria-label="Tabs" className={sidebar.phone ? "flex-none flex items-center" : floatBar}>
                  {/* A phone's, but not over an app, where the tabs need the room; else while the sidebar is shut, as it has its own, also while it peeks in. */}
                  {sidebar.phone ? !(inApp && !onPane) && searchButton : !nav.open && !barHides && <div className={nav.peek ? "invisible" : "contents"}>{searchButton}</div>}
                  <IconButton icon="copy-01" label="All tabs" tip="All tabs" shortcut={ALL_TABS_KEY} aria-expanded={allTabs} onClick={toggleAllTabs} />
                  <IconButton ref={moreButton} icon="more-horizontal" label="More" tip="More" aria-haspopup="menu" aria-expanded={moreMenu} onClick={() => setMoreMenu((was) => !was)} />
                  {moreMenu && (
                    // The panel that is open is checked, and a pick of it puts it away.
                    <Menu label="More" anchor={moreButton.current} align="end" sideOffset={10} onClose={() => setMoreMenu(false)}>
                      {MORE_VIEWS.map((v) => {
                        const on = moreOpen && more.view === v.id;
                        if (v.id === "tools" && !toolsOf && !on) return null;
                        return <MenuItem key={v.id} icon={v.icon} checked={on} onClick={() => (on ? showMore(false) : openMore(v.id))}>{v.label}</MenuItem>;
                      })}
                    </Menu>
                  )}
                </div>
              </div>
            </div>
          </header>
        )}
        {/* A page that fills it to the edges (its root has `fills`), as an open app does, scrolls inside itself, so .main keeps no room for a scrollbar. */}
        {/* On a phone, Home pulls down to load again, drawn by Home itself (usePullToRefresh), so it
           works where the browser has no pull of its own (a home-screen web app, a web view) and nothing bounces
           anywhere. .main doesn't bounce under Home either, so only the pull moves it. Only on Home
           (.home-dashboard), not every .home: Agents has one too, and a pull
           there is its own. */}
        {/* Beside an open panel it keeps to the room that is left (`beside`), so the card covers none of it: it gives way as the card comes in, and keeps up with a drag of the card's edge with no easing between. */}
        {/* Under all tabs it is inert, and lets the cards behind it be pressed: what is open lies over them. */}
        <main ref={main} style={{ ...beside, marginRight: beside.marginRight + pageBeside.taken }} inert={allTabs || nav.sheet} data-all-tabs={allTabs || undefined} className={`main group/main data-all-tabs:overflow-hidden motion-safe:[transition:margin_300ms_var(--kit-ease)] [.shell[data-sizing=drag]_&]:[transition:none] [&:has(.home-dashboard)]:[overscroll-behavior-y:none] relative flex-1 min-h-0 flex overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable] [overscroll-behavior:contain] [-webkit-overflow-scrolling:touch] pt-[var(--header-h)] pr-[var(--safe-right)] pb-[var(--safe-bottom)] pl-[var(--safe-left)] [&:has(>_:is(.fills,.app-host.active))]:overflow-hidden [&:has(>_:is(.fills,.app-host.active))]:[scrollbar-gutter:auto]`}>
          {/* A page that fails (a lazy page whose download failed) stops alone: the open apps beside it stay. Going elsewhere clears it. */}
          <ErrorBoundary
            resetOn={location.pathname}
            fallback={(error) => (
              <div className={appMessage} role="alert">
                <h2>This page stopped</h2>
                <IfGone error={error} gone={GONE}>
                  <p>{errorText(error)}</p>
                  <button onClick={() => window.location.reload()}>Reload</button>
                </IfGone>
              </div>
            )}
          >
            <Suspense fallback={<SkeletonWait label="Opening the page" className={pageWait} />}>
              <RouteShown where={where} page={!active || isBuiltinId(active)} />
              <BesidePageContext value={besidePage}>
                <Outlet />
              </BesidePageContext>
            </Suspense>
          </ErrorBoundary>
          <TellPanePanels value={setPanePanels}>
            <CustomizeSlot value={customizeSlot}>
            <AppHost side={side}>
              {draftBeside && (
                <LazyPart key={draftBeside} name="draft" title="The draft" onFail={closeSide}>
                  <DraftBeside key={draftBeside} id={draftBeside} tab={active!} wide={wide} open={draftOver} onHide={() => setDraftOver(false)} />
                </LazyPart>
              )}
            </AppHost>
            </CustomizeSlot>
          </TellPanePanels>
        </main>
        {/* A page's panel, Explore's (BesidePage): over the page, not in it, where it would scroll, and between the sidebar and the docked chat. */}
        <div
          ref={setPlace}
          inert={nav.sheet}
          className="absolute inset-y-0 overflow-hidden pointer-events-none [&>:not([inert],.pointer-events-none)]:pointer-events-auto motion-safe:[transition:left_300ms_var(--kit-ease),right_300ms_var(--kit-ease)] [.shell[data-sizing=drag]_&]:[transition:none]"
          style={{ left: beside.marginLeft, right: beside.marginRight }}
        />
        {/* More, between the page's own panels and the docked chat. */}
        {moreEver && (
          <div inert={nav.sheet} className="absolute inset-y-0 z-8 overflow-hidden pointer-events-none [&>:not([inert])]:pointer-events-auto motion-safe:[transition:right_300ms_var(--kit-ease)] [.shell[data-sizing=drag]_&]:[transition:none]" style={{ left: 0, right: besideChat }}>
            <LazyPart name="more" title={MORE_VIEWS.find((v) => v.id === more.view)?.label ?? "The panel"} again={{ label: "Open again", run: () => showMore(true) }} resetOn={moreOpen} shows={moreOpen} onFail={() => showMore(false)}>
              <MorePanel
                open={moreOpen}
                view={more.view}
                sheet={sidebar.phone}
                over={!moreFits}
                width={moreWidth}
                onWidth={setMoreWidth}
                onOpen={showMore}
                onClose={() => (showMore(false), moreButton.current?.focus({ preventScroll: true }))}
                tabs={tabs}
                front={active}
                toolsOf={toolsOf}
                onPick={(id) => (setMoreSheet(false), goTab(id))}
                onHome={onHome}
                earlier={toEarlier}
                slot={setCustomizeSlot}
              />
            </LazyPart>
          </div>
        )}
        {/* Explore, the app: its panel is the shell's, in the same place. */}
        {active && isExploreApp(activeDid) && (
          <BesidePageContext value={besidePage}>
            <LazyPart name="explore-info" title="App info" resetOn={active}>
              <StoreInfo key={active} tab={active} />
            </LazyPart>
          </BesidePageContext>
        )}
        <LazyPart
          name="sidebar"
          title="The sidebar"
          again={{ label: "Open again", run: () => (nav.phone ? nav.setSheet(true) : nav.setOpen(true)) }}
          resetOn={`${nav.open} ${nav.peek} ${nav.sheet}`}
          shows={nav.open || nav.peek || nav.sheet}
          onFail={() => (nav.setOpen(false), nav.setSheet(false))}
        >
          <NavPanel nav={nav} search={searchButton} onHome={onHome} onNew={newTab} onPage={goPage} />
        </LazyPart>
        <div className="contents" inert={nav.sheet}>
          <ChatPanel sidebar={sidebar} atEnd={atEnd} appUnder={appUnder} tab={active ?? draftAt(location.pathname) ?? page} />
        </div>
      {/* The assistant in the bottom right corner of the shell's own pages, a new tab's and a start page among them, Alto's eyes or the app's icon, as high as the person's pill, which opens the app in its small panel over it. Not over an open app, nor while the panel is docked. */}
      {(!inApp || onPane) && !thisMac && !sidebar.panel && !allTabs && !(sidebar.phone && moreSheet) && !pageBeside.sheet && !(onPane && panePanels.sheet) && (
        <div className="chat-face fixed flex right-[calc(16px_+_var(--beside))] motion-safe:[transition:right_300ms_var(--kit-ease)] [.shell[data-sizing=drag]_&]:[transition:none] bottom-[calc(18px_+_var(--safe-bottom))] z-30" style={atEnd} inert={nav.sheet}>
          {/* Beside it: over it is the panel. */}
          <Tooltip
            side="left"
            shortcut={asked ? "mod+." : undefined}
            trigger={
              picked ? (
                <button type="button" {...face} className={`${face.className} size-8 rounded-full bg-transparent shadow-kit-pill [--icon:32px] [&_.icon-tile]:rounded-full`} aria-label={askName(asked)}>
                  <AppIcon name={picked.name} icon={picked.icon} appKey={picked.key} />
                </button>
              ) : (
                <AgentDots pill glass={clear.ask} label={askName(asked)} {...face} />
              )
            }
          >
            {askName(asked)}
          </Tooltip>
        </div>
      )}
      {/* The person, or a guest's Sign in, in the other corner of the same pages. A new tab's page and a start page have it themselves. */}
      {!NATIVE_BAR && !thisMac && !inApp && (
        <AccountButton className="fixed left-[max(16px,var(--safe-left))] bottom-[calc(14px_+_var(--safe-bottom))] z-30" away={nav.open || nav.peek || nav.sheet || allTabs || (sidebar.phone && moreSheet) || pageBeside.sheet} onHome={onHome} />
      )}
      <NoStoreTab />
      {add.dialogs}
      <DropToInstall />
      <Said overApp={appUnder} />
      <NoticesCorner />
      <LazyPart name="drafts-left">
        <DraftsLeft />
      </LazyPart>
      <InstallLink />
      <DbatBroker />
      <LazyPart name="allow" title="Alto's question" resetOn={allowWanted} onFail={allowNotNow}>
        <AllowSheet />
      </LazyPart>
      {prompting && (
        <LazyPart name="questions" title="Alto's question" onFail={refuseAll}>
          <PermissionPrompts />
        </LazyPart>
      )}
      {signInProblem() && (
        <LazyPart name="sign-in-problem" title="A notice">
          <SignInProblem />
        </LazyPart>
      )}
      {voiceShown && (
        <LazyPart name="voice-notice" title="A notice">
          <VoiceNotice />
        </LazyPart>
      )}
      {picking && (
        // Each one it shows is its own part: one that fails is a cancel, and the next one shows.
        <LazyPart key={picking} name="picker" title="The file dialog" onFail={() => answerPick(picking, null)}>
          <FilePicker />
        </LazyPart>
      )}
      {bridgeReady && (
        <LazyPart name="agent-bridge">
          <AgentBridge />
        </LazyPart>
      )}
      {settings && !allowWanted && (
        <LazyPart name="settings" title="Settings" again={{ label: "Open again", run: () => setSettings(settings) }} onFail={closeSettings}>
          {/* Accounts is asked for as a pane of Settings, and is a dialog of its own. */}
          {settings === "accounts" ? (
            <AccountsDialog setting={setting} onClose={closeSettings} />
          ) : (
            <SettingsDialog pane={settings} setting={setting} onPane={setSettings} onClose={closeSettings} />
          )}
        </LazyPart>
      )}
      {share && (
        <LazyPart key={share.liveWorker} name="share" title="Share" again={{ label: "Open again", run: () => setShare(share) }} onFail={() => setShare(null)}>
          <ShareSheet app={share.app} liveWorker={share.liveWorker} title={share.title} onClose={() => setShare(null)} />
        </LazyPart>
      )}
      {finding && (
        <LazyPart name="search" title="Search" again={{ label: "Open again", run: () => setFinding(true) }} onFail={closeFinding}>
          <QuickOpen onClose={closeFinding} />
        </LazyPart>
      )}
    </div>
    </NavOpen>
    </AddMenu>
  );
}

/** Beside the route's page, so it is there once that is (its code loaded): the page has shown. An app's pane tells for itself. */
function RouteShown({ where, page }: { where: string; page: boolean }) {
  useEffect(() => {
    if (page) pageShown(where);
    else going(where);
  }, [where, page]);
  return null;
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

/** Explore's app has no tab while nobody's store is an app: the shell's own page is Explore then, also in its place. */
function NoStoreTab() {
  const store = storeRole.use();
  const tabs = useTabs();
  const info = useTabInfoVersion();
  const navigate = useNavigate();
  useEffect(() => {
    if (store !== null) return;
    for (const id of tabs) {
      if (!isExploreApp(getTabInfo(id)?.app?.did)) continue;
      const front = activeAppId(window.location.pathname) === id;
      closeTab(id);
      if (front) navigate(STORE_PATH, { replace: true });
    }
  }, [store, tabs, info, navigate]);
  return null;
}

/** The open apps' tabs. Drag these to reorder (touch: hold, then drag). A right-click, or a touch held still, opens a tab's menu (TabMenu). `onPick`: what a press does instead of going to the tab, while all tabs show. */
function TabStrip({ side, onPick }: { side: string | undefined; onPick?: (id: string) => void }) {
  const tabs = useTabs();
  const active = activeAppId(useLocation().pathname);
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
  // A tab that closed under the pointer and is open again has another element.
  const peeked = peek?.tab.isConnected && !onPick && !menu && peek.id !== active && peek.id !== side && tabs.includes(peek.id) ? peek : undefined;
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
  useTabSlide(reorder.gridRef, active);
  // The selected tab scrolls into view, again as any tab's name loads: each one moves the tabs after it.
  const names = useTabNames();
  useEffect(() => {
    reorder.gridRef.current?.querySelector(":scope > [aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [reorder.gridRef, active, names]);
  return (
    <>
    {/* Open apps: the strip in the header, drawn as the kit's WebPreview has its tabs: 4px
       apart, narrower as there are more, and then it scrolls sideways.
       Its padding at its sides, which its margin takes back, is where tabs that scroll by fade out, so a press there
       is what is beside the strip's. */}
    <ul
      className="app-tabs relative isolate flex items-center gap-1 flex-initial min-w-0 -mx-4 px-4 pointer-events-none! [&>*]:pointer-events-auto [mask-image:linear-gradient(to_right,transparent,#000_16px,#000_calc(100%_-_16px),transparent)] list-none overflow-x-auto [overscroll-behavior-x:contain] [scroll-padding:0_16px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&[hidden]]:hidden"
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
    {menu && tabs.includes(menu.id) && <AppTabMenu key={menu.id} id={menu.id} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
    </>
  );
}
const AppTabs = memo(TabStrip);

// The kit's .doctab: the one shown is on a flat gray, with no line around it, and the others are quiet until the pointer is
// on them, or their preview shows.
const tabShape = "h-7 items-center rounded-[10px] text-(color:--kit-ink-3) select-none motion-safe:[transition:color_150ms_var(--kit-ease)]";
const tabTone = (active: boolean, peeked: boolean) => (active ? "active [&.app-tab]:text-ink" : `[&.app-tab]:hover:text-ink ${peeked ? "[&.app-tab]:text-ink" : ""}`);

/** Tab `id`'s menu (TabMenu), at the point it was asked for. */
function AppTabMenu({ id, x, y, onClose }: { id: string; x: number; y: number; onClose: () => void }) {
  const name = useTabInfo(id)?.name ?? "…";
  const file = useTabFile(id);
  const agents = useFileAgents(file);
  const closeIt = useCloseTab();
  const brought = useBrought(id);
  return <TabMenu name={name} brought={brought} file={file} agents={agents} x={x} y={y} onClose={onClose} onCloseTab={() => void closeIt([id])} />;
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
  const closeIt = useCloseTab();
  const close = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    void closeIt([id]);
  };
  /** Whether the last press on the tab, its buttons included, asked for its menu: the click that ends such a press isn't one. Safari sends it after a Mac's Control-click, and the tab takes it though the menu is open. */
  const asked = useRef(false);
  return (
    // A tab as the kit's WebPreview has one (.doctab): 28px high and 238px wide, narrower as
    // there are more, down to 88px, and then the strip scrolls. What is at its end is always there, each in its own
    // place after the name: its agent, and Close.
    <li
      className={`app-tab ${tabShape} relative w-[238px] min-w-22 shrink grow-0 inline-flex [--icon:14px] [&_.icon-tile]:rounded-xs [-webkit-touch-callout:none] [&:has(.dev-tag)]:min-w-31 [.app-tabs.reordering>&]:[transition:transform_0.2s_cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:[.app-tabs.reordering>&]:[transition:none]! [.app-tabs.reordering>&.is-dragging]:z-2 [&:is(.is-dragging,.is-settling)]:bg-background [&:is(.is-dragging,.is-settling)]:[background-image:linear-gradient(var(--kit-hover),var(--kit-hover))] [.app-tabs.reordering>&.is-dragging]:[transition:none] [&.is-settling]:z-2 [&.is-lifted]:bg-kit-hover ${tabTone(active, peeked)}${info?.error ? " has-error" : ""}`}
      role="tab"
      aria-selected={active}
      data-id={id}
      onPointerEnter={(e) => {
        const tab = e.currentTarget;
        if (e.pointerType === "mouse" && e.buttons === 0) whenCame(e, () => onPeek(active ? undefined : { id, tab }));
      }}
      onPointerMove={(e) => {
        if (e.pointerType === "mouse" && e.buttons === 0 && !active) hover(id, () => id);
      }}
      onPointerLeave={(e) => {
        onPeek();
        if (e.pointerType === "mouse" && e.buttons === 0) unhover(id);
      }}
      onPointerDownCapture={() => (asked.current = false)}
      onPointerDown={(e) => {
        onPeek(undefined, true);
        if (e.button === 0 && !active) preload(id);
        reorder.onPointerDown(id, e);
      }}
      onPointerCancel={() => {
        unhover(id);
        cancelPreload(id);
      }}
      onClickCapture={(e) => {
        // A keyboard click (`detail` 0) ends no press.
        if (!asked.current || !e.detail) return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        // A touch hold lifts the tab for dragging, which opens its menu (AppTabs' onLift).
        if (reorder.touchActive()) return;
        asked.current = true;
        // From the keyboard's menu key there is no point: under the tab.
        const r = e.currentTarget.getBoundingClientRect();
        onMenu(e.clientX || r.left, e.clientY || r.bottom);
      }}
      // The others have their preview, which this would lie over.
      title={active ? info?.title : undefined}
    >
      <TabSelection className={`-z-1 bg-kit-hover [:is(.is-dragging,.is-settling,.is-lifted)>&]:hidden`} />
      <NavLink
        to={tabHref(id)}
        className="app-tab-link flex-1 min-w-0 h-7 flex items-center gap-1.5 py-0 pr-1 pl-2.5 rounded-[inherit] text-inherit text-[length:13px] leading-[18px] no-underline outline-none focus-visible:bg-kit-hover focus-visible:text-ink"
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onClick={(e) => {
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
        <span className={appTabName}><TabName info={info} /></span>
        {info?.dev && <span className="dev-tag flex-none h-4 py-0 px-1.5 rounded-full bg-accent-soft text-caption leading-[16px] font-book text-accent-ink select-none">dev</span>}
        <TabBadge count={count} />
      </NavLink>
      {agent && (
        // The tab's agent: its mark, before Close.
        <button
          type="button"
          className="app-tab-agent flex-none w-5 h-5 mr-1 p-0 inline-flex items-center justify-center border-none rounded-[50%] bg-transparent outline-none [&:is(:hover,:focus-visible)]:bg-kit-press"
          aria-label={`${agent.name}, in ${name}: open in Agents`}
          title={`${agent.name}: open in Agents`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => showAgent(agent.id)}
        >
          <AgentMark />
        </button>
      )}
      {/* Close, last in the tab and always there, as Base's is: 20px, a little more to hit than it shows. */}
      <button
        className="app-tab-close relative flex-none w-5 h-5 mr-1 p-0 inline-flex items-center justify-center border-none rounded-[50%] bg-transparent text-(color:--kit-ink-2) [transition:background-color_150ms_cubic-bezier(0.215,0.61,0.355,1),color_150ms_cubic-bezier(0.215,0.61,0.355,1)] after:content-[''] after:absolute after:top-1/2 after:left-1/2 after:w-6 after:h-6 after:[translate:-50%_-50%] [&:is(:hover,:focus-visible)]:bg-kit-press [&:is(:hover,:focus-visible)]:text-ink outline-none"
        data-many
        aria-label={`Close ${name}`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={close}
      >
        <Icon name="cancel-01" size={12} />
      </button>
    </li>
  );
}
