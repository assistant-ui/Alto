import { ArrowUpDownIcon, ComputerIcon, FilterIcon, PaintBoardIcon, UnfoldLessIcon, UnfoldMoreIcon } from "@hugeicons/core-free-icons";
import { createContext, lazy, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import { AppName, FileName, Name, extOf, oursOf } from "../../components/file-name";
import { canMove, canRename, changeFile, newFileIn } from "../../files/change-file";
import { deleteAsk, deleteGuards } from "../../files/trash/delete-question";
import { ErrorBoundary, LazyPart } from "../../components/error-boundary";
import { reportMessage, type SidebarPart } from "../../../../../packages/protocol/src/error-reports";
import { fileShellError } from "../../platform/telemetry/error-filing";
import { isStaleChunk } from "../../platform/browser/chunk-retry";
import { daysAgo } from "alto-ui/ago";
import { folderPicture } from "alto-ui/folder";
import { initials } from "alto-ui/first-letter";
import { shortcutKey } from "alto-ui/keys";
import { appPin, folderPin, pinnedThings, setPinned, usePinned } from "./pinned";
import { useLocation, useNavigate } from "react-router";
import { Sidebar, SidebarAccount, SidebarFold, SidebarFolder, SidebarGroup, SidebarItem, SidebarNote, SidebarSection, type RowPreview } from "alto-ui/kit/sidebar";
import { Icon as KitIcon } from "alto-ui/kit/icons";
import { usePeek } from "alto-ui/kit/peek";
import { useAccounts, useCloudSignIn } from "../../account/identity/host-accounts";
import { useAssistantShown } from "../../agents/assistant/assistant";
import { CHAT_ENTRY, isBrowseApp, isExploreApp } from "../../apps/catalog/public-apps";
import { mine } from "../../apps/records/brought";
import { useAddMenu } from "../../apps/new-app";
import { lastApps, listApps, onAppsChanged } from "../../apps/records/store";
import type { AppSummary } from "../../apps/records/model";
import { glassParts, onThemeChanged, sidebarFloats } from "../theme";
import { useAddedApps } from "../../apps/catalog/added-apps";
import { useOpenedApps } from "../../apps/records/opened-apps";
import { useRemovals } from "../../apps/records/remove-app";
import { isAppItself } from "../../files/livefile/names";
import type { DrawnAt } from "../tabs/live-tab";
import { PagePictures } from "../tabs/page-pictures";
import { NEW_TAB_ID, startId } from "../tabs/tab-ids";
import { isUnread } from "../../account/session";
import { deleteDraftText, listDevApps, onDevAppsChanged, promotedApp, type DevAppSummary } from "../../developer/dev-store";
import { openHomeFile } from "../../files/opening/open-file";
import { MAC_PAGE, onMac, useMacAppOut } from "../../platform/desktop/mac-app";
import { altoDesktop, useTitleBar, windowDrag } from "../../platform/desktop/alto-desktop";
import { useHomeView } from "../home/home-view";
import { failed } from "../panels/say";
import { signIn } from "../../account/sign-in/sign-in";
import { stillComing, unlisted } from "../../files/listing/tree";
import { hasKept } from "../../files/listing/kept-files";
import { useFiles } from "../../files/listing/use-files";
import { browseAt, openBrowse } from "../../files/browser/open-browse";
import { CLOUD } from "../../../../../packages/protocol/src/live-workers";
import { deviceChoices, deviceStore } from "../../platform/storage/device-store";
import { useKept } from "../../platform/storage/use-kept";
import { useOpenApp } from "../../files/opening/use-open-app";
import { useStorePlace } from "../../apps/catalog/store-role";
import { PRODUCT_NAME } from "../../name";
import { activeAppId } from "../tabs/navigation/addresses";
import { goAsLink } from "../tabs/navigation/history";
import { AppIcon } from "../../components/app-icon";
import { Avatar } from "../../components/avatar";
import { Button, IconButton } from "../../components/button";
import { AltoMenu, GuestFigure } from "../header/header-menus";
import { usePages } from "../header/header-nav";
import { Usage } from "../../account/usage/usage";
import { ConfirmDialog } from "../../components/home-sheets";
import { useAppActs } from "../../apps/catalog/app-acts";
import { pickIcons, useIconSet, type Icons } from "../../components/icon-set";
import { Menu, MenuItem, MenuSeparator, MenuSub } from "../../components/menu";
import { useHelp } from "../header/help";
import { Icon, IconSwap } from "../../components/icon";
import { UnderPanel } from "../../components/under-panel";
import { PinItem } from "../../components/pin-button";
import { DEVICE, hostLabel } from "../../files/location";
import { HostIcon } from "../../components/glyph";
import { FileTree, Files, folderKey, moveFile, MoveTo, useFolderAsk } from "./file-tree";
import { typeOf, typesOf, type FileType } from "./file-types";
import { More } from "./row-more";
import { AppPicture, FilePicture, IconPicture, PagePicture, type IconOf } from "./row-picture";
import { Tooltip } from "../../components/tooltip";
import { flatBar } from "../../components/looks";
import type { HomeFile } from "../../files/listing/entries";

const RenameDialog = lazy(() => import("../../components/rename-dialog").then((m) => ({ default: m.RenameDialog })));

/** Its width at first, and the least and the most a drag of its edge makes it: Agentbase's, in px, as the shell's rem is 14. */
const WIDTH = 288;
const LIMITS = [192, 448] as const;
/** The least where the window's own buttons are in its top row, before Alto's. */
const UNDER_TITLE_BAR = [232, 448] as const;
/** The most Recents has: Search has them all. In one list it is all there is, and these many until all are asked for. */
const RECENTS = 20;
const IN_LIST = 30;
/** How many files an app shows until all are asked for. */
const OF_APP = 10;
/** How many apps Apps has until all are asked for, so Recents is in sight under them. */
const APPS = 5;

/**
 * Alto's sidebar, a column along the window's start, from its top to its foot: whether it is open and how wide, kept for this
 * device. On a `phone` it is the header's menu instead (NavMenu), over the page under the header, and going
 * anywhere puts it away, as does what acts on the page under it: Tips, a pick in Home's Customize. ⌘B or Ctrl+B opens and closes
 * it. `away`: not there at all, and what is kept stays. While it is shut, the pointer resting on its toggle floats it, as a card,
 * over the page (`peek`) till the pointer has left both; a press of the toggle then keeps it open.
 */
export function useNavSidebar(phone: boolean, away = false) {
  const { key } = useLocation();
  const [kept, set] = useKept("alto:nav-sidebar", true);
  const [keptWidth, setWidth] = useKept("alto:nav-width", WIDTH);
  const limits = useTitleBar() ? UNDER_TITLE_BAR : LIMITS;
  const width = Math.max(limits[0], keptWidth);
  const [up, setUp] = useState(false);
  const view = useHomeView();
  useEffect(() => setUp(false), [key, phone, view]);
  const open = !phone && !away && kept;
  const { peek, onRest } = usePeek(!phone && !away && !kept, ".nav-panel, .nav-toggle");
  /** The pointer is still where it rested to have the sidebar peek in: a press there keeps it open, whatever of the card is under it. */
  const [resting, setResting] = useState(false);
  const rest = (on: boolean) => (setResting(on), onRest(on));
  // The open sidebar has a toggle of its own, and the header another while it is shut: the one pressed goes, so the other has the focus.
  const pressed = useRef(false);
  const toggle = () => {
    if (away) return;
    if (phone) return setUp((was) => !was);
    pressed.current = !!document.activeElement?.closest(".nav-toggle");
    set(!kept);
  };
  useEffect(() => {
    if (pressed.current) document.querySelector<HTMLElement>(`${open ? ".nav-panel" : ".nav-bar"} .nav-toggle`)?.focus();
    pressed.current = false;
  }, [open]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcutKey(e) !== "b" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.defaultPrevented) return;
      if (document.querySelector("dialog:modal")) return;
      e.preventDefault();
      if (!e.repeat) toggle();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });
  return { phone, open, setOpen: set, peek: peek === "in", resting, onRest: rest, width, limits, setWidth, sheet: phone && up, setSheet: setUp, toggle };
}

/**
 * The sidebar's toggle, first in its top row, and in the window's while it is shut, before Back and Forward: its icon and its name say whether the panel is open, with no tint; shut, the panel floats in while the pointer rests on it. On a phone it is the
 * header's menu button, first in that row, as Base's NavBar has one while it is collapsed: three lines, which a cross takes
 * the place of while the menu is open.
 */
export function NavToggle({ nav: { phone, open, peek, onRest, sheet, toggle } }: { nav: ReturnType<typeof useNavSidebar> }) {
  if (phone)
    return (
      <IconButton className="nav-toggle" label={sheet ? "Close menu" : "Open menu"} aria-expanded={sheet} aria-controls="nav-menu" onClick={toggle}>
        <IconSwap name={sheet ? "cancel-01" : "menu-01"} />
      </IconButton>
    );
  const label = `${open ? "Hide" : "Show"} sidebar`;
  return (
    // Its tip is beside it: under it is the panel. Floating in, the panel says it, with Alto's name there.
    <Tooltip
      off={peek}
      side="right"
      shortcut="mod+b"
      trigger={
        <IconButton
          className="nav-toggle"
          label={label}
          icon={open ? "sidebar-left" : "layout-align-left"}
          onClick={toggle}
          onPointerEnter={(e) => e.pointerType === "mouse" && onRest(true)}
          onPointerLeave={() => onRest(false)}
        />
      }
    >
      {label}
    </Tooltip>
  );
}

// A section's chevron shows while the section is folded, and while the pointer is on it or the keys are on its name.
const quietChevrons = "can-hover:[&_.sidebar-section:not(:hover)>.sidebar-label>[aria-expanded=true]:not(:focus-visible)>svg]:opacity-0 [&_.sidebar-label>button>svg]:[transition:rotate_200ms_cubic-bezier(0.4,0,0.2,1),opacity_120ms_ease-out]";
// The kit's sidebar (alto-ui/kit/sidebar.css) in the shell: its type, its hairline, and the shell's own icons and faces at the kit's sizes. A section's button that has its blue dot (a filter is set) shows without the pointer, so the dot is seen.
const navLook = `${quietChevrons} nav-sidebar flex-1 min-h-0 text-ui leading-ui [--icon:16px] [&_.sidebar-end:has([data-badge=on])]:opacity-100! [&_:is(.sidebar-end,.sidebar-chevron)_button:focus-visible]:outline-none! [&_:is(.sidebar-end,.sidebar-chevron)_button:focus-visible]:bg-hover [&_.sidebar-foot]:[--line:var(--border)] [&_.icon-tile]:rounded-xs [&_.sidebar-account>.avatar]:w-5 [&_.sidebar-account>.avatar]:h-5 [&_.sidebar-account>.avatar]:border-none [&_.sidebar-account>.avatar]:bg-foreground [&_.sidebar-account>.avatar]:text-background [&_.sidebar-account>.avatar]:text-[length:9px]`;

// Build the rows inside their boundary too. A failed section comes back when the sidebar reopens.
function SidebarContent({ draw }: { draw: () => ReactNode }) {
  return draw();
}

const sidebarPart = (part: SidebarPart, draw: () => ReactNode) => (
  <ErrorBoundary
    fallback={(error) => {
      if (isStaleChunk(error)) throw error; // The panel offers to reload.
      return null;
    }}
    onError={(error) => fileShellError("part/sidebar", reportMessage(error), part)}
  >
    <SidebarContent draw={draw} />
  </ErrorBoundary>
);

/** Whether the sidebar is there, open or floating, or on a phone the menu that is it, for a page that has the person in its corner: its foot has them then. */
export const NavOpen = createContext(false);

/**
 * The sidebar, a flat column along the window's start, from its top to its foot, or a card as Customize says and while it peeks in, of glass unless Customize says not (UnderPanel). Its top row is level with the tabs: its toggle, where it is while the sidebar is shut too, so it is under the pointer as the sidebar peeks in, Alto's name, small, which goes Home, and at the end `search`: Search and the notifications. On a
 * phone, the header's menu.
 */
/** `onNew`: goes to the new tab, the one that is open or one it opens; `onPage`: to one of the shell's pages, by its address (both the layout's). */
export function NavPanel({ nav, search, onHome, onNew, onPage }: { nav: ReturnType<typeof useNavSidebar>; search: ReactNode; onHome: boolean; onNew: () => void; onPage: (href: string) => void }) {
  const { phone, open, setOpen, peek, width, limits, setWidth, sheet, setSheet } = nav;
  const glass = useSyncExternalStore(onThemeChanged, glassParts).sidebar;
  const floats = useSyncExternalStore(onThemeChanged, sidebarFloats);
  const titleBar = useTitleBar();
  return (
    <>
      {!phone && (
        <div className="nav-panel contents [--header-h:0px] [&>:is(.under-panel,.panel-edge)]:z-10">
          <UnderPanel label="Sidebar" open={open || peek} floating={peek} flat={!peek && !floats} clear={glass} onOpen={setOpen} width={width} limits={limits} onWidth={setWidth}>
            <div className={`flex-none h-[var(--bar-h)] pt-[var(--safe-top)] flex items-center pl-[max(12px,env(titlebar-area-x,0px))] pr-2 ${titleBar ? windowDrag : ""}`}>
              <div className={flatBar}>
                {sidebarPart("header", () => <NavToggle nav={nav} />)}
              </div>
              <a className="flex-none ml-1 h-7 px-2 flex items-center rounded-full text-ink text-body leading-none font-book no-underline outline-none [transition:background-color_80ms_ease-out] [&:is(:hover,:focus-visible)]:bg-kit-hover" aria-label={`${PRODUCT_NAME}: Home`} href="/" onClick={(e) => plain(e) && onPage("/")} translate="no">
                {PRODUCT_NAME}
              </a>
              <div className={`${flatBar} ml-auto`}>{sidebarPart("search", () => search)}</div>
            </div>
            <div className={`${navLook} pt-2`}>
              <Places onHome={onHome} onNew={onNew} onPage={onPage} />
            </div>
          </UnderPanel>
        </div>
      )}
      {!phone && sidebarPart("pictures", () => <PagePictures />)}
      {sheet && <NavMenu onHome={onHome} onClose={() => setSheet(false)} onNew={onNew} onPage={onPage} />}
    </>
  );
}

/** Whether a press of a link is this page's to answer, and takes it: with a key held it opens as any link does. */
const plain = (e: MouseEvent) => !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) && (e.preventDefault(), true);

// A row of the menu, as Base's NavBar has one in its sheet (.os-navbar-sheetlink): 56px over a hairline, 18px words, quiet until it is where the person is or the pointer is on it.
const menuLink =
  "flex items-center justify-between gap-2 w-full min-h-14 py-0 px-1 border-0 border-b border-b-border rounded-none bg-transparent text-ink-secondary text-[length:18px] leading-6 [font-family:inherit] font-normal text-start no-underline outline-none [transition:color_150ms_ease-out] [&:is(:hover,:focus-visible,[aria-current=page],[aria-expanded=true])]:text-ink";

/**
 * A phone's menu, which the header's first button opens: Base's NavBar as it is while collapsed (base-omega-six.vercel.app/NavBar,
 * .os-navbar-sheet). It fills the window under the header, coming in from 6px over its place: Home and the shell's
 * other pages, each a row over a hairline; Pinned, Files, Apps and Recents, each a row that folds its own open under it (MenuFold); Docs and Trash;
 * and at its foot New, a new tab, and signed out Sign in under it, each as wide as the window. A pick puts it away, and so does Escape.
 * It has the focus as it opens, what it covers is inert, and the button has the focus again as it closes.
 */
function NavMenu({ onHome, onClose, onNew, onPage }: { onHome: boolean; onClose: () => void; onNew: () => void; onPage: (href: string) => void }) {
  const navigate = useNavigate();
  const signedOut = useAccounts().cloud.status === "signed-out";
  const { signInLabel } = useCloudSignIn();
  const pages = usePages();
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const it = menu.current!;
    it.focus({ preventScroll: true });
    // Not from another button of the header, which stays in reach. In Safari a press of a button leaves the focus nowhere (the body).
    return () => void ((it.contains(document.activeElement) || document.activeElement === document.body) && document.querySelector<HTMLElement>(".header .nav-toggle")?.focus());
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog:modal, [role=menu]")) return;
      e.preventDefault();
      onClose();
      document.querySelector<HTMLElement>(".header .nav-toggle")?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  // A link, so it opens in a new browser tab as one does.
  const to = (href: string, go: () => void = () => goAsLink(href, navigate)) => ({
    href,
    onClick: (e: MouseEvent) => {
      if (!plain(e)) return;
      onClose();
      go();
    },
  });
  return (
    // A dialog, as what is drawn over the page is known by that (OVER).
    <div ref={menu} id="nav-menu" role="dialog" aria-label="Menu" tabIndex={-1} className="nav-menu outline-none absolute inset-x-0 top-[var(--header-h)] bottom-0 z-40 flex flex-col bg-background motion-safe:[animation:nav-menu-in_250ms_var(--kit-ease)_both]">
      <nav className="flex-1 min-h-0 overflow-auto pt-2 pr-[max(16px,var(--safe-right))] pb-4 pl-[max(16px,var(--safe-left))]" aria-label="Main menu">
        <a className={menuLink} aria-current={onHome ? "page" : undefined} {...to("/", () => onPage("/"))}>
          Home
        </a>
        {sidebarPart("pages", () => pages.first.map((p) => (
          <a key={p.href} className={menuLink} aria-current={p.selected ? "page" : undefined} {...to(p.href, () => onPage(p.href))}>
            <FileName name={p.name} ours={!p.picked} />
          </a>
        )))}
        {/* What a fold has is the kit's sidebar rows, at the size Base's menu has what is under a row: 40px, 16px words, 10px corners; a row that is a button is plain here as in the sidebar, whose own rule for that this isn't in. A pick of one puts the menu away; a button that opens a menu, or folds rows, isn't one, nor is Show more, which keeps its press to itself. */}
        <div
          className={`${navLook} text-[length:16px]! leading-[22px]! [&_.sidebar-item>:is(a,button)]:h-10! [&_.sidebar-item>:is(a,button)]:rounded-[10px]! [--sidebar-pad:16px] [&_.sidebar-item>button]:border-0 [&_.sidebar-item>button]:bg-transparent [&_.sidebar-item>button]:[font:inherit] [&_.sidebar-item>.sidebar-end]:top-1.5! [&_.sidebar-end]:opacity-100!`}
          onClick={(e) => (e.target as Element).closest(".sidebar-item > :is(a, button):not([aria-expanded])") && onClose()}
        >
          {sidebarPart("sections", () => <Sections Section={MenuFold} />)}
        </div>
        {sidebarPart("pages", () => pages.last.map((p) => (
          <a key={p.href} className={menuLink} aria-current={p.selected ? "page" : undefined} {...to(p.href)}>
            {p.name}
          </a>
        )))}
      </nav>
      <div className="flex-none flex flex-col gap-2 pt-4 pr-[max(16px,var(--safe-right))] pb-[calc(16px_+_var(--safe-bottom))] pl-[max(16px,var(--safe-left))]">
        <Button className={wide} onClick={() => (onClose(), onNew())}>
          New
        </Button>
        {signedOut && (
          <Button outlined className={wide} onClick={() => signIn()}>
            {signInLabel}
          </Button>
        )}
      </div>
    </div>
  );
}

/** A row of the menu that folds what it has open under itself, as Base's NavBar has one (.os-navbar-acc): a chevron at its end turns over, and its rows open in 250ms. `end`: a button beside the chevron. */
function MenuFold({ label, end, children }: { label: string; end?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button type="button" className={menuLink} aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
        <span className={`flex-none text-(color:--kit-ink-2) motion-safe:[transition:rotate_250ms_var(--kit-ease)] ${open ? "rotate-180" : ""}`}>
          <Icon name="arrow-down-01" size={20} />
        </span>
      </button>
      {end && <div className="absolute top-3.5 right-9">{end}</div>}
      <div className={`grid motion-safe:[transition:grid-template-rows_250ms_var(--kit-ease)] ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`} inert={!open}>
        <div className={`min-h-0 overflow-hidden ${open ? "pt-2 pb-3 border-b border-b-border" : ""}`}>{children}</div>
      </div>
    </div>
  );
}

// A row's picture, on the card beside the sidebar.
const pageOf = (at: "/" | DrawnAt, icon: ReactNode): RowPreview => (on) => <PagePicture at={at} icon={icon} on={on} />;
const fileOf = (file: HomeFile): RowPreview => (on) => <FilePicture file={file} on={on} />;
const appOf = (app: AppSummary, file?: HomeFile): RowPreview => (on) => <AppPicture app={app} file={file} on={on} />;
const iconOf = (of: IconOf | undefined, icon: ReactNode): RowPreview => () => <IconPicture of={of}>{icon}</IconPicture>;
const rowPicture = (p: { drawn?: DrawnAt; media: ReactNode }) => (p.drawn ? pageOf(p.drawn, p.media) : iconOf(undefined, p.media));

/**
 * What is in the panel, laid out as Agentbase's, under its top row (NavPanel): Home; New, a new tab, and under it the shell's other pages,
 * each lit while that is where the person is; then Pinned, Files, Apps and Recents (Sections); then Docs and Trash; and at its foot the person, over Alto's menu. Each row has its picture on a card beside the sidebar, while the pointer rests on it.
 */
function Places({ onHome, onNew, onPage }: { onHome: boolean; onNew: () => void; onPage: (href: string) => void }) {
  const navigate = useNavigate();
  const pages = usePages();
  const { pathname } = useLocation();
  const newTab = `/apps/${NEW_TAB_ID}` as const;
  const onNewTab = pathname === newTab;
  // A link, so it opens in a new browser tab as one does.
  const to = (href: string, go: () => void = () => goAsLink(href, navigate)) => ({
    href,
    onClick: (e: MouseEvent) => plain(e) && go(),
  });
  return (
    <Sidebar
      label={PRODUCT_NAME}
      nav={sidebarPart("pages", () => (
        <>
          <SidebarItem media={<Icon name="home-01" />} selected={onHome} preview={pageOf("/", <Icon name="home-01" />)} {...to("/", () => onPage("/"))}>
            Home
          </SidebarItem>
          <SidebarItem media={<Icon name="add-01" />} selected={onNewTab} preview={pageOf(newTab, <Icon name="add-01" />)} {...to(newTab, onNew)}>
            New
          </SidebarItem>
          {pages.first.map((p) => (
            <SidebarItem key={p.href} media={p.media} selected={p.selected} preview={rowPicture(p)} {...to(p.href, () => onPage(p.href))}>
              <FileName name={p.name} ours={!p.picked} />
            </SidebarItem>
          ))}
        </>
      ))}
      last={sidebarPart("pages", () => (
        <>
          {pages.last.map((p) => (
            <SidebarItem key={p.href} media={p.media} selected={p.selected} preview={rowPicture(p)} {...to(p.href)}>
              {p.name}
            </SidebarItem>
          ))}
        </>
      ))}
      foot={
        // The person (a guest's Sign in without the arrows a name has, as the page's corner has it), and beside them what is left of their usage, and on a Mac Alto for Mac, except in it.
        <div className="flex items-center gap-1 [&>.sidebar-account]:flex-1 [&>.sidebar-account]:min-w-0 [&>.sidebar-account:has(.guest-figure)>svg]:hidden">
          {sidebarPart("account", () => <Person onHome={onHome} />)}
          {sidebarPart("account", () => <Usage />)}
          {sidebarPart("account", () => <GetMac />)}
        </div>
      }
    >
      {sidebarPart("sections", () => <Sections />)}
    </Sidebar>
  );
}

/** A button as wide as the menu and 44px high: its foot's New and Sign in. */
const wide = "w-full h-11! text-body! font-medium!";

/** The person: the first signed-in account's face and name, or for a guest Sign in, as the page's corner has it while the sidebar is away (AccountButton). A press opens Alto's menu over it, as wide as it, with Help as rows beside it. */
function Person({ onHome }: { onHome: boolean }) {
  const { accounts, cloud } = useAccounts();
  const first = accounts[0];
  const unread = isUnread(cloud);
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // The tips are Home's.
  const help = useHelp({ tips: onHome });
  const guest = !first && cloud.status === "signed-out";
  const who = first?.label ?? "Account";
  return (
    <>
      <SidebarAccount
        ref={button}
        name={guest ? "Sign in" : who}
        detail={unread && !first ? "Can't check sign-in" : undefined}
        media={guest ? <GuestFigure /> : <Avatar label={who} image={first?.image} text={initials(who)} />}
        aria-label={guest ? `Sign in: ${PRODUCT_NAME} menu` : `${PRODUCT_NAME} menu: ${unread && !first ? "can't check your sign-in" : who}`}
        translate={first ? "no" : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      />
      {open && <AltoMenu anchor={button.current} side="top" align="start" onClose={() => setOpen(false)} help={help.actions} />}
      {help.video}
    </>
  );
}

/** Alto for Mac's page, on a Mac, once a build is out; not in the app itself. */
function GetMac() {
  const navigate = useNavigate();
  const out = useMacAppOut();
  if (!out || !onMac() || altoDesktop()) return null;
  return (
    <div className={flatBar}>
      <IconButton icon="download-01" label="Get Alto for Mac" tip="Get Alto for Mac" onClick={() => goAsLink(MAC_PAGE, navigate)} />
    </div>
  );
}

/**
 * When a file last changed, which is its place in Recents: opening one doesn't move it. As its host says (a file on a
 * host), and no earlier than when it first came to this device, so a file opened here for the first time starts at
 * the top. A file on this device alone has no time of its last change: it stays where it came in.
 */
const changed = (f: HomeFile) => Math.max(f.updated ?? 0, f.liveFile?.createdAt ?? f.at ?? 0);
/** The same for Files and an app's files, which are all there before one is opened: its first opening here doesn't move it either. */
const saved = (f: HomeFile) => f.updated ?? changed(f);

/** One of Recents: a file opened here, an app opened here, or a draft. */
type Recent = {
  /** Its place: when it last changed. */
  at: number;
  /** When it was last used (opened, or changed), which is whether it is in Recents at all. */
  used: number;
  name: string;
} & ({ kind: "file"; file: HomeFile } | { kind: "app"; app: AppSummary } | { kind: "draft"; draft: DevAppSummary });

/** What Filter by has it under: a file's type (typeOf), or the apps or the drafts, all together. */
const APP_ROWS = "apps";
const DRAFTS = "drafts";
const sourceOf = (r: Recent) => (r.kind === "file" ? typeOf(r.file).id : r.kind === "app" ? APP_ROWS : DRAFTS);

/** How the files are laid out (Organize sidebar): in their folders (Files), under their apps (Apps), under where they are kept (Connections), or with everything else in one list (Recents). */
type By = "folder" | "app" | "connection" | "list";
const BY: { value: By; label: string; icon: ComponentProps<typeof MenuItem>["icon"] }[] = [
  { value: "folder", label: "By folder", icon: "folder-01" },
  { value: "app", label: "By app", icon: "grid-view" },
  { value: "connection", label: "By connection", icon: ComputerIcon },
  { value: "list", label: "In one list", icon: "left-to-right-list-bullet" },
];

const ICONS: { value: Icons; label: string }[] = [
  { value: "line", label: "Line" },
  { value: "color", label: "Color" },
];
/** In a file's icon's place until the set in color is here. */
const NO_ICON = { w: 24, h: 24, body: "" };

/** How Recents shows, kept on this device: what is left out of it (`sourceOf`), so a type that is new shows, and of the files wherever they are laid out; how far back it goes, its groups and its order. */
type RecentsView = { hide: string[]; since: "any" | "day" | "week" | "month"; group: "none" | "date"; sort: "recent" | "name" };
/** How Apps shows, kept too: which of them, in what order (Home's own, unless picked), and whether all of them. */
type AppsView = { which: "all" | "files" | "added"; sort: "home" | "used" | "name"; all: boolean };
const WHICH: { value: AppsView["which"]; label: string }[] = [
  { value: "all", label: "All apps" },
  { value: "files", label: "With files" },
  { value: "added", label: "Added by you" },
];
const APP_SORTS: { value: AppsView["sort"]; label: string }[] = [
  { value: "home", label: "Same as Home" },
  { value: "used", label: "Last used" },
  { value: "name", label: "Name" },
];
/** The sections, which Show sections turns off and on. */
const SECTIONS = [
  { value: "pinned", label: "Pinned" },
  { value: "files", label: "Files" },
  { value: "connections", label: "Connections" },
  { value: "apps", label: "Apps" },
  { value: "recents", label: "Recents" },
] as const;
type SectionId = (typeof SECTIONS)[number]["value"];
/** The section that has the files, which always shows. */
const HAS_FILES: Record<By, SectionId> = { folder: "files", app: "apps", connection: "connections", list: "recents" };
const SINCE: { value: RecentsView["since"]; label: string; days: number }[] = [
  { value: "any", label: "Any time", days: Infinity },
  { value: "day", label: "Today", days: 1 },
  { value: "week", label: "Past week", days: 7 },
  { value: "month", label: "Past month", days: 30 },
];
const GROUPS: { value: RecentsView["group"]; label: string }[] = [
  { value: "none", label: "None" },
  { value: "date", label: "Date" },
];
const SORTS: { value: RecentsView["sort"]; label: string }[] = [
  { value: "recent", label: "Last changed" },
  { value: "name", label: "Name" },
];
/** How Files and Connections show, kept too: the order of the files in a folder or a connection. Folders are first, by name. */
type FilesView = { sort: "name" | "changed" };
const FILE_SORTS: { value: FilesView["sort"]; label: string }[] = [
  { value: "name", label: "Name" },
  { value: "changed", label: "Last changed" },
];
const recentsView = deviceStore<RecentsView>("alto:recents", (kept) => {
  const view = (kept && typeof kept === "object" && !Array.isArray(kept) ? kept : {}) as Partial<RecentsView>;
  return {
    group: "none",
    sort: "recent",
    ...view,
    hide: Array.isArray(view.hide) ? view.hide : [],
    since: SINCE.find((s) => s.value === view.since)?.value ?? "any",
  };
});
const setView = (next: Partial<RecentsView>) => recentsView.change((was) => ({ ...was, ...next }));
const appsShown = deviceChoices<AppsView>("alto:sidebar-apps", { which: "all", sort: "home", all: false });
const setAppsView = (next: Partial<AppsView>) => appsShown.change((was) => ({ ...was, ...next }));
const listOf = <T,>(key: string, initial: T[]) => deviceStore<T[]>(key, (kept) => (Array.isArray(kept) ? kept : initial));
const sectionsOff = listOf<SectionId>("alto:sidebar-off", ["recents"]);
const unfoldedApps = listOf<string>("alto:unfolded-apps", []);
const foldersOpen = listOf<string>("alto:open-folders", []);
const hostsFolded = listOf<string>("alto:folded-hosts", []);
/** With `it`, or without it if it was there. */
const flip = <T,>(all: T[], it: T) => (all.includes(it) ? all.filter((a) => a !== it) : [...all, it]);
const none: never[] = [];
/** An app by its id, or its DID where it isn't on this device. */
const foldId = (a: AppSummary) => a.id || a.bundleId;
const idsOf = (apps: AppSummary[] | undefined) => apps && new Set(apps.map((a) => a.id));
/** What an empty section says. */
const hint = "m-0 py-1.5 px-2.5 text-kit-ink-2";
/** The day a thing was last touched, as a group's name. */
const dayOf = (at: number, now: number) => {
  const days = daysAgo(at, now);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? "Previous 7 days" : days < 30 ? "Previous 30 days" : "Older";
};

type SectionComponent = (props: { label: string; end?: ReactNode; keepAs?: string; children: ReactNode }) => ReactNode;

function useSectionSources(Section: SectionComponent) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { goFromHere, launch } = useOpenApp(failed);
  const tree = useFiles();
  // The apps being made.
  const [drafts, setDrafts] = useState<DevAppSummary[]>([]);
  useEffect(() => {
    const read = () => void listDevApps().then(setDrafts, () => {});
    read();
    return onDevAppsChanged(read);
  }, []);
  // One put on Home is that app there, not a draft.
  const [installed, setInstalled] = useState(() => idsOf(lastApps()));
  // The apps here, and when each was opened as an app. Not one being removed, which is off Home already.
  const [listed, setApps] = useState<AppSummary[]>(() => lastApps() ?? []);
  const { removing } = useRemovals();
  const apps = useMemo(() => listed.filter((a) => !removing.has(a.id)), [listed, removing]);
  const opened = useOpenedApps();
  const added = useAddedApps();
  // The apps the rows above are: the assistant's and the store's, and Library.
  const holder = useAssistantShown();
  // Until it is read who that is, it is Chat, which it is for most: its row doesn't come and go.
  const assistant = holder === undefined ? CHAT_ENTRY.id : holder?.did;
  const store = useStorePlace().did;
  const above = useMemo(() => (a: AppSummary) => a.bundleId === store || a.bundleId === assistant || isBrowseApp(a.bundleId) || isExploreApp(a.bundleId), [store, assistant]);
  useEffect(() => {
    let gone = false;
    const read = () =>
      void listApps().then(
        (apps) => {
          if (gone) return;
          setApps(apps);
          setInstalled(idsOf(apps));
        },
        () => gone || setInstalled(new Set()),
      );
    const off = onAppsChanged(read);
    read();
    return () => {
      gone = true;
      off();
    };
  }, []);
  const view = recentsView.use();
  const appsView = appsShown.use();
  const off = sectionsOff.use();
  const [filesView, setFilesView] = useKept<FilesView>("alto:sidebar-files", { sort: "name" });
  // Files turned off, from before this was a choice, had them under their apps.
  const [by, setBy] = useKept<By>("alto:sidebar-by", !off.includes("files") ? "folder" : off.includes("apps") ? "list" : "app");
  const { icons, color, failed: noColor } = useIconSet();
  /** A type's icon, or that of one file of it, by its name: in color the ending says more. */
  const typeIcon = (t: FileType, name = t.like) => (icons === "line" || noColor ? t.icon : (color?.fileMark(t.app, name) ?? NO_ICON));
  /** Whether all of the one list shows. */
  const [listAll, setListAll] = useState(false);
  /** The menu that is open, of which section, and its button. */
  const [menu, setMenu] = useState<{ of: Exclude<SectionId, "pinned">; at: HTMLElement } | null>(null);
  const [deleting, setDeleting] = useState<{ draft: DevAppSummary; text: string }>();
  const tab = activeAppId(pathname);
  // What the person pinned, the newest pin first. What the Pinned section has isn't in Apps or Recents too; with it off, they have it.
  const pins = usePinned();
  const inPinned = off.includes("pinned") ? none : pins;
  const files = useMemo(() => (tree && !(tree instanceof Error) ? tree.files : []), [tree]);
  // Which of them are an app itself, not a file of it, or its home file as its host says.
  const isApp = useMemo(() => {
    const here = files.flatMap((f) => f.liveFile ?? []);
    const apps = new Set(files.filter((f) => f.home || (f.liveFile && isAppItself(f.app, f.liveFile, here))));
    return (f: HomeFile) => apps.has(f);
  }, [files]);
  /** The types of file there are, for Filter by. The apps and the drafts are after them. */
  const types = useMemo(() => typesOf(files.filter((f) => !isApp(f))), [files, isApp]);
  const typeHidden = (f: HomeFile) => view.hide.includes(typeOf(f).id);
  const someHidden = types.some((t) => view.hide.includes(t.id));
  /** The apps whose files are folded out, by their ids (`foldId`). */
  const unfolded = unfoldedApps.use();
  /** Files: all of them but an app itself, and the folders. */
  const folders = tree && !(tree instanceof Error) ? tree.folders : none;
  // One whose folder its host has yet to say comes in with it, not at the top first.
  const treeFile = useMemo(() => (f: HomeFile) => !isApp(f) && !(f.unplaced && tree && !(tree instanceof Error) && stillComing(tree, f.host, f.app.bundleId)), [isApp, tree]);
  /** The folders that are open, by their keys. */
  const openFolders = foldersOpen.use();
  const openFolder = (key: string, open: boolean) => foldersOpen.change((was) => (was.includes(key) === open ? was : flip(was, key)));
  const naming = useFolderAsk(folders, (parent) => parent && openFolder(folderPin(CLOUD, parent), true));
  const signedIn = useAccounts().cloud.status === "signed-in";
  const states = tree && !(tree instanceof Error) ? tree.states : undefined;
  const makeFile = (folder: string) => void newFileIn(folder).then(goFromHere(), failed);

  // A link, so it opens in a new browser tab as one does.
  const to = (href: string) => ({
    href,
    onClick: (e: MouseEvent) => {
      if (!plain(e)) return;
      goAsLink(href, navigate);
    },
  });
  const openFile = (file: HomeFile) => void openHomeFile(file).then(goFromHere(), failed);
  // What a file's menu does to it, as its card on a start page does: Rename for who may (their
  // own file), Share, and Delete, which asks first.
  const [renaming, setRenaming] = useState<HomeFile>();
  const [trashing, setTrashing] = useState<HomeFile>();
  const fileActs = (file: HomeFile) => (
    <>
      <MenuSeparator />
      {canRename(file) && (
        <MenuItem icon="pencil-edit-02" onClick={() => setRenaming(file)}>
          Rename
        </MenuItem>
      )}
      <MenuItem icon="share-03" onClick={() => void changeFile(file, "share").catch(failed)}>
        Share
      </MenuItem>
      {canMove(file) && folders.some((d) => d.host === CLOUD) && <MoveTo folders={folders} at={file.draft ? undefined : file.folder} onPick={(folder) => moveFile(file, folder)} />}
      <MenuSeparator />
      <MenuItem icon="delete-02" danger onClick={() => setTrashing(file)}>
        Delete
      </MenuItem>
    </>
  );
  /** An app's row: a file-based app's start page, where its files are, whatever of its is open; any other app as Home opens it. */
  const openOf = (app: AppSummary) => (app.extension ? goFromHere()(startId(app.id)) : void launch(app.id));
  // An app's menu, as Home's has it for one, and its App info.
  const acts = useAppActs(apps, { openApp: openOf, open: (what) => void what().then(goFromHere(), failed), fail: failed });
  const appParts = (app: AppSummary) => ({
    media: <AppIcon name={app.name} icon={app.icon} appKey={app.key} />,
    // Its start page, or the home file it opens on.
    selected: !!tab && (tab === startId(app.id) || appTabs.has(`${app.id} ${tab}`)),
    // Its home file, else the one opened last, as opening it does.
    preview: appOf(app, files.find((f) => f.app.id === app.id && f.home) ?? files.find((f) => f.app.id === app.id)),
    onClick: () => openOf(app),
    end: <More name={app.name}>{acts.items(app)}</More>,
  });
  const appRow = (app: AppSummary) => (
    <SidebarItem key={app.id} {...appParts(app)}>
      <AppName name={app.name} did={app.bundleId} />
    </SidebarItem>
  );
  /** The tabs that are an app itself, by the app's id. */
  const appTabs = new Set(files.flatMap((f) => (isApp(f) && f.liveFile ? [`${f.app.id} ${f.liveFile.id}`] : [])));
  /** What kind of file it is, and its name. `drag`: it is dragged, by this name. */
  const fileRow = (file: HomeFile, drag?: string) => (
    <SidebarItem
      key={file.key}
      drag={drag}
      media={<KitIcon name={typeIcon(typeOf(file), file.title)} />}
      selected={!!tab && file.liveFile?.id === tab}
      preview={fileOf(file)}
      onClick={() => openFile(file)}
      end={
        <More name={file.title}>
          <MenuItem icon="arrow-up-right-01" onClick={() => openFile(file)}>
            Open
          </MenuItem>
          <MenuItem icon="folder-01" onClick={() => void openBrowse(browseAt(file.host, file.folder)).then(goFromHere(), failed)}>
            Show in Library
          </MenuItem>
          <PinItem pinned={pins.includes(file.key)} onChange={(on) => setPinned(file.key, on)} />
          {fileActs(file)}
        </More>
      }
    >
      <FileName name={file.title} ext={extOf(file)} ours={oursOf(file)} />
    </SidebarItem>
  );
  const choices = <T extends string>(of: { value: T; label: string }[], value: T, pick: (value: T) => void) =>
    of.map((o) => (
      <MenuItem key={o.value} checked={o.value === value} onClick={() => pick(o.value)}>
        {o.label}
      </MenuItem>
    ));
  /** Its files and apps are read, so what is empty is. */
  const ready = !!tree && !(tree instanceof Error) && !!installed;
  const menuButton = (of: Exclude<SectionId, "pinned">, set: boolean) => (
    <IconButton size="md" icon="filter-horizontal" label={set ? "Filter and sort: a filter is set" : "Filter and sort"} tip="Filter and sort" data-badge={set ? "on" : "off"} aria-haspopup="menu" aria-expanded={menu?.of === of} onClick={(e) => setMenu(menu ? null : { of, at: e.currentTarget })} />
  );
  // In every section's menu, as they are of the whole sidebar. The menu goes with the section it is of.
  const organize = (
    <MenuSub icon="sidebar-left" label="Organize sidebar">
      {BY.map((o) => (
        <MenuItem
          key={o.value}
          icon={o.icon}
          checked={o.value === by}
          onClick={() => {
            setBy(o.value);
            // The first time, the files are in sight under their apps.
            if (o.value !== "app") return;
            const withFiles = [...new Set(files.filter(treeFile).map((f) => foldId(f.app)))];
            if (!withFiles.some((id) => unfolded.includes(id))) unfoldedApps.change(() => withFiles);
          }}
        >
          {o.label}
        </MenuItem>
      ))}
    </MenuSub>
  );
  const iconChoice = (
    <MenuSub icon={PaintBoardIcon} label="File icons">
      {choices(ICONS, icons, pickIcons)}
    </MenuSub>
  );
  const showSections = (
    <MenuSub icon="view" label="Show sections">
      {SECTIONS.filter(({ value }) => value === "pinned" || value === "recents" || value === HAS_FILES[by] || (value === "apps" && by !== "list")).map((s) => {
        const has = s.value === HAS_FILES[by];
        return (
          <MenuItem key={s.value} checked={has || !off.includes(s.value)} keepOpen disabled={has} onClick={() => (sectionsOff.change((was) => flip(was, s.value)), s.value === menu?.of && setMenu(null))}>
            {s.label}
          </MenuItem>
        );
      })}
    </MenuSub>
  );
  const hideOne = (id: string) => setView({ hide: flip(view.hide, id) });
  /** The types of file, each on until it is picked off: an app's own, then the plain ones. */
  const typeRows = () => types.flatMap((t, i) => [
    t.plain && i > 0 && !types[i - 1]!.plain && <MenuSeparator key="plain" />,
    <MenuItem key={t.id} icon={typeIcon(t)} checked={!view.hide.includes(t.id)} keepOpen onClick={() => hideOne(t.id)}>
      {t.name}
    </MenuItem>,
  ]);
  const showAllTypes = someHidden && (
    <MenuItem icon="cancel-01" onClick={() => setView({ hide: view.hide.filter((id) => !types.some((t) => t.id === id)) })}>
      Clear filters
    </MenuItem>
  );
  const fileMenu = (toggle: ReactNode) => menu && (
    <Menu label="Filter and sort files" anchor={menu.at} width={200} sideOffset={7} onClose={() => setMenu(null)}>
      {organize}
      <MenuSub icon={ArrowUpDownIcon} label="Sort by">
        {choices(FILE_SORTS, filesView.sort, (sort) => setFilesView({ sort }))}
      </MenuSub>
      <MenuSub icon={FilterIcon} label="Filter by">
        {types.length ? typeRows() : <MenuItem disabled>Nothing to filter yet</MenuItem>}
      </MenuSub>
      {showAllTypes}
      {iconChoice}
      {showSections}
      <MenuSeparator />
      {toggle}
      {signedIn && menu.of === "files" && (
        <MenuItem icon="add-01" onClick={() => naming.ask({ parent: "" })}>
          New folder
        </MenuItem>
      )}
    </Menu>
  );
  const dialogs = (
    <>
      {renaming && (
        <LazyPart name="rename" title="The dialog" onFail={() => setRenaming(undefined)}>
          <RenameDialog name={renaming.title} onClose={() => setRenaming(undefined)} onRename={(name) => changeFile(renaming, "rename", { name })} />
        </LazyPart>
      )}
      {trashing && (
        <ConfirmDialog
          {...deleteAsk([trashing])}
          busy="Deleting…"
          onClose={() => setTrashing(undefined)}
          onConfirm={() =>
            changeFile(trashing, "delete", deleteGuards(trashing))
              .catch(failed)
              .then(() => setTrashing((now) => (now === trashing ? undefined : now)))
          }
        />
      )}
      {acts.info}
      {naming.dialog}
      {deleting && (
        <ConfirmDialog
          key={deleting.draft.id}
          title={`Delete ${deleting.draft.name}?`}
          text={deleting.text}
          action="Delete"
          onClose={() => setDeleting(undefined)}
          onConfirm={() => {
            const gone = deleting.draft.id;
            setDeleting(undefined);
            void import("../../developer/dev-apps").then((m) => m.removeDevApp(gone)).then(() => window.location.pathname === `/dev/${gone}` && navigate("/chat"), failed);
          }}
        />
      )}
    </>
  );
  return {
    Section, tree, files, folders, states, isApp, treeFile, signedIn, apps, installed, drafts, opened, added, above, ready, pins, inPinned,
    by, view, appsView, filesView, off, unfolded, openFolders, openFolder, naming, makeFile, goFromHere, pathname, navigate, to,
    fileRow, appRow, appParts, listAll, setListAll, setDeleting, dialogs, menu, setMenu, menuButton, organize, iconChoice, showSections,
    choices, fileMenu, types, typeHidden, someHidden, typeRows, showAllTypes, hideOne,
  };
}

type SectionSources = ReturnType<typeof useSectionSources>;
type SectionProps = { rows: SectionSources };

/**
 * The sidebar's sections, each folded by its name and kept so, Pinned, Files and Apps only while there is something for them. Pinned: what the person pinned. Files: their folders
 * and files as a tree, what is pinned too, as that is where it is. Apps: the ones they added, in Home's order and also while hidden from it.
 * Organize sidebar lays the files out another way in place of Files (By): each folded under its app in Apps, or under where it is kept in Connections, or all of it, apps too, in one list, Recents. Recents, off until it is picked, as its files are in Files: the files and the apps being made (drafts) they had open or worked on last, the last changed
 * first, each with the icon of its kind, and an app only opened, not added. Opening one doesn't move it: only a change to it does. The assistant keeps its conversations itself.
 * Under the pointer all but Pinned have Filter and sort, which also has Organize sidebar, the types of file that show, and which sections do, and each row More. `Section`: what a section is drawn as, the sidebar's or a fold of the phone's menu.
 */
function SectionRows({ Section = SidebarSection }: { Section?: SectionComponent }) {
  const rows = useSectionSources(Section);
  const { by, off } = rows;
  return (
    <>
      {rows.dialogs}
      {!off.includes("pinned") && sidebarPart("pinned", () => <PinnedRows rows={rows} />)}
      {by === "folder" && sidebarPart("files", () => <FileRows rows={rows} />)}
      {by === "connection" && sidebarPart("connections", () => <ConnectionRows rows={rows} />)}
      {by !== "list" && (by === "app" || !off.includes("apps")) && sidebarPart("apps", () => <AppRows rows={rows} />)}
      {sidebarPart("recents", () => showRecents(rows) ? <RecentRows rows={rows} /> : null)}
    </>
  );
}
const Sections = memo(SectionRows);

function PinnedRows({ rows }: SectionProps) {
  const { Section, pins, apps, files, folders, appRow, fileRow, goFromHere } = rows;
  const pinned = pinnedThings(pins, apps, files, folders);
  if (!pinned.length) return null;
  return (
    <Section label="Pinned" keepAs="pinned">
      {pinned.map((p) => {
        if ("app" in p) return appRow(p.app);
        if ("folder" in p) {
          const { host, id, name } = p.folder;
          const open = () => void openBrowse(browseAt(host, id)).then(goFromHere(), failed);
          return (
            <SidebarItem
              key={folderPin(host, id)}
              media={<img className="flex-none" src={folderPicture(p.folder, undefined, true)} alt="" width={16} height={16} draggable={false} />}
              preview={iconOf(undefined, <img src={folderPicture(p.folder)} alt="" width={56} height={56} draggable={false} />)}
              onClick={open}
              end={
                <More name={name}>
                  <MenuItem icon="arrow-up-right-01" onClick={open}>
                    Open in Library
                  </MenuItem>
                  <PinItem pinned onChange={(on) => setPinned(folderPin(host, id), on)} />
                </More>
              }
            >
              <Name>{name}</Name>
            </SidebarItem>
          );
        }
        return fileRow(p.file);
      })}
    </Section>
  );
}

function FileRows({ rows }: SectionProps) {
  const { Section, files, treeFile, folders, tree, signedIn, openFolders, openFolder, naming, makeFile, filesView, fileRow, goFromHere,
    typeHidden, someHidden, menuButton, menu, fileMenu } = rows;
  const inTree = useMemo(() => files.filter(treeFile), [files, treeFile]);
  const allOpen = folders.length > 0 && folders.every((d) => openFolders.includes(folderKey(d)));
  if (!inTree.length && !folders.length) return null;
  return (
    <>
      <Section
        label="Files"
        keepAs="files"
        end={
          <>
            {menuButton("files", someHidden)}
            {signedIn && <IconButton size="md" icon="add-01" label="New file" tip="New file" onClick={() => makeFile("")} />}
          </>
        }
      >
        {someHidden && !inTree.some((f) => !typeHidden(f)) && <p className={hint}>Nothing matches.</p>}
        <FileTree
          files={someHidden ? inTree.filter((f) => !typeHidden(f)) : inTree}
          filtered={someHidden}
          folders={folders}
          coming={!tree || tree instanceof Error || tree.states.has(CLOUD)}
          sort={filesView.sort}
          changed={saved}
          open={openFolders}
          onOpen={openFolder}
          row={fileRow}
          onNewFile={makeFile}
          onNewFolder={(parent) => naming.ask({ parent })}
          onEdit={(folder) => naming.ask({ folder, parent: folder.parent })}
          onShow={(d) => void openBrowse(browseAt(d.host, d.id)).then(goFromHere(), failed)}
        />
      </Section>
      {menu?.of === "files" && fileMenu(
        <MenuItem icon={allOpen ? UnfoldLessIcon : UnfoldMoreIcon} disabled={!folders.length} onClick={() => foldersOpen.change(() => (allOpen ? [] : folders.map(folderKey)))}>
          {allOpen ? "Collapse all folders" : "Expand all folders"}
        </MenuItem>
      )}
    </>
  );
}

function ConnectionRows({ rows }: SectionProps) {
  const { Section, files, treeFile, tree, states, signedIn, filesView, makeFile, fileRow, goFromHere, typeHidden, someHidden, menuButton, menu, fileMenu } = rows;
  const inTree = useMemo(() => files.filter(treeFile), [files, treeFile]);
  /** Where the files are kept: the cloud, this device, then any other host, each with its files. */
  const hosts = useMemo(() => {
    const first = [CLOUD, DEVICE];
    const place = (host: string) => (first.includes(host) ? first.indexOf(host) : first.length);
    const has = new Set([...inTree.map((f) => f.host), ...[...(states?.keys() ?? [])].filter((h) => h !== CLOUD), ...(signedIn ? [CLOUD] : [])]);
    return [...has]
      .sort((a, b) => place(a) - place(b) || a.localeCompare(b))
      .map((host) => ({ host, files: inTree.filter((f) => f.host === host).sort((a, b) => (filesView.sort === "changed" ? saved(b) - saved(a) : 0) || a.title.localeCompare(b.title)) }));
  }, [inTree, states, signedIn, filesView.sort]);
  /** The connections that are folded, by their hosts. */
  const foldedHosts = hostsFolded.use();
  if (!hosts.length) return null;
  return (
    <>
      <Section label="Connections" keepAs="connections" end={menuButton("connections", someHidden)}>
        {hosts.map(({ host, files: its }) => {
          const left = its.filter((f) => !typeHidden(f));
          const label = hostLabel(host);
          const state = states?.get(host);
          return (
            <SidebarFolder
              key={host}
              id={host}
              label={label}
              media={<HostIcon host={host} />}
              open={!foldedHosts.includes(host)}
              onFold={() => hostsFolded.change((was) => flip(was, host))}
              end={
                <>
                  <More name={label}>
                    <MenuItem icon="arrow-up-right-01" onClick={() => void openBrowse(browseAt(host)).then(goFromHere(), failed)}>
                      Open in Library
                    </MenuItem>
                  </More>
                  {host === CLOUD && signedIn && <IconButton size="md" icon="add-01" label="New file" tip="New file" onClick={() => makeFile("")} />}
                </>
              }
            >
              <Files files={left} row={fileRow} />
              {left.length === 0 && tree && state !== "loading" && <SidebarNote>{its.length > 0 ? "Nothing matches" : state === "signed-out" ? "Signed out" : state === "unreachable" ? "Doesn't answer" : "No files here"}</SidebarNote>}
            </SidebarFolder>
          );
        })}
      </Section>
      {menu?.of === "connections" && fileMenu(
        <MenuItem icon={foldedHosts.length ? UnfoldMoreIcon : UnfoldLessIcon} onClick={() => hostsFolded.change(() => (foldedHosts.length ? [] : hosts.map((h) => h.host)))}>
          {foldedHosts.length ? "Expand all connections" : "Collapse all connections"}
        </MenuItem>
      )}
    </>
  );
}

function AppRows({ rows }: SectionProps) {
  const { Section, apps, files, tree, isApp, inPinned, opened, added, above, by, view, appsView, unfolded, ready, appRow, appParts, fileRow,
    menuButton, menu, setMenu, someHidden, organize, choices, types, typeRows, showAllTypes, iconChoice, showSections } = rows;
  const add = useAddMenu();
  /**
   * Apps: the person's, but the ones a row above or Pinned has. By app, each has its files, the last changed first, and every file is
   * under one: then also a pinned app that has some, one only opened, and one that isn't on this device.
   */
  const all = useMemo(() => {
    const byApp = new Map<string, HomeFile[]>();
    for (const f of files) byApp.set(f.app.id || f.app.bundleId, [...(byApp.get(f.app.id || f.app.bundleId) ?? []), f]);
    const addedHere = mine(apps);
    const own = new Set(addedHere.map((a) => a.id));
    const rest = by === "app" ? [...byApp.values()].map((its) => its[0]!.app).filter((a) => !own.has(a.id)) : [];
    return [...addedHere, ...rest]
      .map((app) => {
        const its = byApp.get(app.id || app.bundleId) ?? [];
        return {
          app,
          files: its.filter((f) => !isApp(f)).sort((a, b) => saved(b) - saved(a)),
          used: Math.max(opened[app.id]?.last ?? 0, added[app.id] ?? 0, ...its.map((f) => f.at ?? 0)),
        };
      })
      .filter(({ app, files: its }) => (by === "app" && its.length > 0) || (own.has(app.id) && !inPinned.includes(appPin(app.id)) && !above(app)));
  }, [apps, files, isApp, inPinned, opened, added, above, by]);
  /** The ones its filter leaves. */
  const own = useMemo(() => {
    // An app all of whose files are of types that are off is left out with them.
    const some = by !== "app" ? all : all.map((a) => ({ ...a, had: a.files.length > 0, files: a.files.filter((f) => !view.hide.includes(typeOf(f).id)) })).filter((a) => !a.had || a.files.length > 0);
    const left = some.filter((a) => (appsView.which === "files" ? a.files.length > 0 : appsView.which === "added" ? !!added[a.app.id] : true));
    // They come in Home's order (listApps).
    return appsView.sort === "home" ? left : left.sort((a, b) => (appsView.sort === "used" && b.used - a.used) || a.app.name.localeCompare(b.app.name));
  }, [all, added, appsView, view.hide, by]);
  const ownShown = appsView.all ? own : own.slice(0, APPS);
  const folds = own.filter((a) => a.files.length > 0).map((a) => foldId(a.app));
  const fold = (app: AppSummary) => unfoldedApps.change((was) => flip(was, foldId(app)));
  const allUnfolded = folds.length > 0 && folds.every((id) => unfolded.includes(id));
  /** An app that isn't on this device, known by its files alone: a press folds them, and opening one adds it. */
  const awayParts = (app: AppSummary) => ({ media: <AppIcon name={app.name} icon={app.icon} appKey={app.key} />, onClick: () => fold(app) });
  /** An app with its files under it: it opens as any app's row, and the chevron folds them. One with none is its row alone, and so is any while they are elsewhere. */
  const appRows = ({ app, files: its }: (typeof own)[number]) => {
    if (by !== "app" || its.length === 0) return appRow(app);
    const open = unfolded.includes(foldId(app));
    // The same button as its More, filled under the pointer alone: a More is filled while its menu is open.
    const arrow = <IconButton size="md" icon="arrow-right-01" label={`What is in ${app.name}`} aria-expanded={open} className="not-hover:aria-expanded:bg-transparent not-hover:aria-expanded:text-ink-secondary" onClick={() => fold(app)} />;
    return (
      <SidebarFold key={foldId(app)} label={app.name} open={open} fold={arrow} {...(app.id ? appParts(app) : awayParts(app))}>
        <Files files={its} first={OF_APP} row={fileRow} />
      </SidebarFold>
    );
  };
  // Wait for files kept here before putting Apps above them. Keep the menu even when the filter hides every app.
  if (!all.length || (!tree && hasKept())) return null;
  return (
    <>
      <Section
        label="Apps"
        keepAs="apps"
        end={
          <>
            {menuButton("apps", appsView.which !== "all" || (by === "app" && someHidden))}
            <IconButton size="md" icon="add-01" label="New app" tip="New app" onClick={add.start} />
          </>
        }
      >
        {ready && own.length === 0 && <p className={hint}>Nothing matches.</p>}
        {ownShown.map(appRows)}
        {!appsView.all && own.length > APPS && (
          <SidebarItem media={<Icon name="more-horizontal" />} onClick={(e) => (e.stopPropagation(), setAppsView({ all: true }))}>
            Show {own.length - APPS} more
          </SidebarItem>
        )}
      </Section>
      {menu?.of === "apps" && (
        <Menu label="Filter and sort apps" anchor={menu.at} width={200} sideOffset={7} onClose={() => setMenu(null)}>
          {organize}
          <MenuSub icon={ArrowUpDownIcon} label="Sort by">
            {choices(APP_SORTS, appsView.sort, (sort) => setAppsView({ sort }))}
          </MenuSub>
          <MenuSub icon={FilterIcon} label="Filter by">
            {choices(WHICH, appsView.which, (which) => setAppsView({ which }))}
            {by === "app" && types.length > 0 && <MenuSeparator />}
            {by === "app" && typeRows()}
          </MenuSub>
          {by === "app" && showAllTypes}
          {iconChoice}
          {showSections}
          {/* Expanded, all the apps show, so none of the files are out of sight. */}
          {by === "app" && (
            <>
              <MenuSeparator />
              <MenuItem icon={allUnfolded ? UnfoldLessIcon : UnfoldMoreIcon} disabled={!folds.length} onClick={() => (unfoldedApps.change(() => (allUnfolded ? [] : folds)), !allUnfolded && setAppsView({ all: true }))}>
                {allUnfolded ? "Collapse all apps" : "Expand all apps"}
              </MenuItem>
            </>
          )}
        </Menu>
      )}
    </>
  );
}

// When Recents is off it still supplies the menu if no other list has one. Check for a row without building the other lists.
function showRecents({ by, off, ready, apps, above, inPinned, files, isApp, treeFile, folders, states, signedIn }: SectionSources) {
  if (by === "list" || !off.includes("recents")) return true;
  if (!ready) return false;
  if (by === "folder" && (folders.length || files.some(treeFile))) return false;
  if (by === "connection" && (signedIn || files.some(treeFile) || [...(states?.keys() ?? [])].some((h) => h !== CLOUD))) return false;
  if (by === "app" && files.some((f) => !isApp(f))) return false;
  return (by !== "app" && off.includes("apps")) || !mine(apps).some((app) => !inPinned.includes(appPin(app.id)) && !above(app));
}

function RecentRows({ rows }: SectionProps) {
  const { Section, files, isApp, drafts, installed, inPinned, apps, opened, by, added, above, view, listAll, setListAll, ready, states, tree,
    fileRow, appRow, pathname, to, navigate, setDeleting, menuButton, menu, setMenu, organize, choices, types, typeRows, hideOne, iconChoice, showSections } = rows;
  // When each app that keeps no files first ran here and last did, by what this device has of it (`isApp`).
  // A home file on a host says only the last.
  const ran = useMemo(() => {
    const ran = new Map<string, { first: number; last: number }>();
    for (const f of files) {
      if (!f.at || !isApp(f)) continue;
      const was = ran.get(f.app.id);
      ran.set(f.app.id, { first: Math.min(was?.first ?? Infinity, f.liveWorker ? Infinity : (f.liveFile?.createdAt ?? f.at)), last: Math.max(was?.last ?? 0, f.at) });
    }
    return ran;
  }, [files, isApp]);
  const recents = useMemo(
    (): Recent[] => [
      ...files.flatMap((file): Recent[] => {
        if (isApp(file) || inPinned.includes(file.key)) return [];
        // In one list are all of them, also the ones never opened here.
        if (by === "list") return [{ kind: "file", at: saved(file), used: Math.max(file.at ?? 0, saved(file)), name: file.title, file }];
        return file.at ? [{ kind: "file", at: changed(file), used: Math.max(file.at, changed(file)), name: file.title, file }] : [];
      }),
      // An app only opened, which isn't in Apps. It has nothing to change, so it stays where it came in: by when it was
      // first opened here. Not one that opens its last-used file: that is a row above.
      ...apps.flatMap((app): Recent[] => {
        if (inPinned.includes(appPin(app.id))) return [];
        if (!app.brought) {
          if (by !== "list" || above(app)) return [];
          const at = added[app.id] ?? app.addedAt;
          return [{ kind: "app", at, used: Math.max(at, opened[app.id]?.last ?? 0, ran.get(app.id)?.last ?? 0), name: app.name, app }];
        }
        const at = Math.min(opened[app.id]?.first ?? Infinity, ran.get(app.id)?.first ?? Infinity);
        const its = files.filter((f) => f.app.id === app.id && f.at);
        const opensFile = !app.extension && its.length > 0 && !its.some(isApp);
        return at < Infinity && !opensFile ? [{ kind: "app", at, used: Math.max(opened[app.id]?.last ?? 0, ran.get(app.id)?.last ?? 0), name: app.name, app }] : [];
      }),
      ...drafts.flatMap((draft): Recent[] => (installed && !promotedApp(draft, installed) ? [{ kind: "draft", at: draft.updatedAt, used: draft.updatedAt, name: draft.name, draft }] : [])),
    ],
    [files, isApp, ran, drafts, installed, inPinned, apps, opened, by, added, above],
  );
  const hasApps = recents.some((r) => r.kind === "app");
  const hasDrafts = recents.some((r) => r.kind === "draft");
  const filtered = view.since !== "any" || recents.some((r) => view.hide.includes(sourceOf(r)));
  const shown = useMemo(() => {
    const now = Date.now();
    const since = SINCE.find((s) => s.value === view.since)!.days;
    // Which are in it: the ones used last, so one opened today is here whenever it last changed. Then their order,
    // by their last change: opening one doesn't move it.
    const inOrder = (a: Recent, b: Recent) => (view.sort === "name" ? a.name.localeCompare(b.name) : b.at - a.at);
    const left = recents.filter((r) => !view.hide.includes(sourceOf(r)) && daysAgo(r.used, now) < since);
    if (by === "list") return left.sort(inOrder);
    return left
      .sort((a, b) => b.used - a.used)
      .slice(0, RECENTS)
      .sort(inOrder);
  }, [recents, view, by]);
  const inSight = by === "list" && !listAll ? shown.slice(0, IN_LIST) : shown;
  const groups = useMemo(() => {
    if (view.group !== "date") return undefined;
    const now = Date.now();
    const days = new Map<string, Recent[]>();
    for (const r of inSight) days.set(dayOf(r.at, now), [...(days.get(dayOf(r.at, now)) ?? []), r]);
    return ["Today", "Yesterday", "Previous 7 days", "Previous 30 days", "Older"].flatMap((name) => (days.has(name) ? [{ name, rows: days.get(name)! }] : []));
  }, [inSight, view.group]);
  const row = (r: Recent) =>
    r.kind === "file" ? (
      fileRow(r.file)
    ) : r.kind === "app" ? (
      appRow(r.app)
    ) : (
      <SidebarItem
        key={r.draft.id}
        media={<AppIcon name={r.draft.name} icon={r.draft.icon} appKey={r.draft.id} />}
        selected={pathname === `/dev/${r.draft.id}`}
        preview={iconOf({ key: r.draft.id, icon: r.draft.icon }, <AppIcon name={r.draft.name} icon={r.draft.icon} appKey={r.draft.id} />)}
        {...to(`/dev/${r.draft.id}`)}
        end={
          <More name={r.name}>
            <MenuItem icon="arrow-up-right-01" onClick={() => navigate(`/dev/${r.draft.id}`)}>
              Open
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon="delete-02" danger onClick={() => void deleteDraftText(r.draft).then((text) => setDeleting({ draft: r.draft, text }), failed)}>
              Delete
            </MenuItem>
          </More>
        }
      >
        <Name>{r.name}</Name>
      </SidebarItem>
    );
  return (
    <>
      <Section label="Recents" keepAs="recents" end={menuButton("recents", filtered)}>
        {ready && shown.length === 0 && states?.get(CLOUD) !== "loading" && <p className={hint}>{filtered ? "Nothing matches." : unlisted(tree) ?? "What you open shows up here."}</p>}
        {groups?.map((g) => (
          <SidebarGroup key={g.name} label={g.name}>
            {g.rows.map(row)}
          </SidebarGroup>
        )) ?? inSight.map(row)}
        {inSight.length < shown.length && (
          <SidebarItem media={<Icon name="more-horizontal" />} onClick={(e) => (e.stopPropagation(), setListAll(true))}>
            Show {shown.length - inSight.length} more
          </SidebarItem>
        )}
      </Section>
      {menu?.of === "recents" && (
        <Menu label="Filter and sort Recents" anchor={menu.at} width={200} sideOffset={7} onClose={() => setMenu(null)}>
          {organize}
          <MenuSub icon="calendar-03" label="Group by">
            {choices(GROUPS, view.group, (group) => setView({ group }))}
          </MenuSub>
          <MenuSub icon={ArrowUpDownIcon} label="Sort by">
            {choices(SORTS, view.sort, (sort) => setView({ sort }))}
          </MenuSub>
          <MenuSub icon={FilterIcon} label="Filter by">
            {types.length === 0 && !hasApps && !hasDrafts && <MenuItem disabled>Nothing to filter yet</MenuItem>}
            {typeRows()}
            {(hasApps || hasDrafts) && types.length > 0 && <MenuSeparator />}
            {hasApps && (
              <MenuItem icon="grid-view" checked={!view.hide.includes(APP_ROWS)} keepOpen onClick={() => hideOne(APP_ROWS)}>
                Apps
              </MenuItem>
            )}
            {hasDrafts && (
              <MenuItem icon="pencil-edit-02" checked={!view.hide.includes(DRAFTS)} keepOpen onClick={() => hideOne(DRAFTS)}>
                App drafts
              </MenuItem>
            )}
          </MenuSub>
          <MenuSub icon="history" label="Last used">
            {choices(SINCE, view.since, (since) => setView({ since }))}
          </MenuSub>
          {filtered && (
            <MenuItem icon="cancel-01" onClick={() => setView({ hide: [], since: "any" })}>
              Clear filters
            </MenuItem>
          )}
          {iconChoice}
          {showSections}
        </Menu>
      )}
    </>
  );
}
