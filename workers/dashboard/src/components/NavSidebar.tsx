import { lazy, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { canRename, changeFile } from "../lib/change-file";
import { deleteAsk, deleteGuards } from "../lib/delete-question";
import { RenameDialog } from "./RenameDialog";
import { setPinned, usePinned } from "../lib/pinned";
import { useLocation, useNavigate } from "react-router";
import { Sidebar, SidebarAccount, SidebarGroup, SidebarItem, SidebarSection } from "alto-ui/kit/sidebar";
import { useAccounts } from "../lib/accounts";
import { useAssistant } from "../lib/assistant";
import { downloadApp, getApp, listApps, onAppsChanged, type AppSummary } from "../lib/apps";
import { forkRefusal } from "../lib/fork";
import { LazyPart } from "./ErrorBoundary";
import { useOpenedApps } from "../lib/opened-apps";
import { CHAT_ENTRY } from "../lib/public-apps";
import { useRemovals } from "../lib/remove-app";
import { isAppItself } from "../lib/live-files";
import { startId } from "../lib/tab-ids";
import { isUnread } from "../lib/cloud";
import { deleteChat, listChats, type Chat } from "../lib/chats";
import { listDevApps, onDevAppsChanged, promotedApp, type DevAppSummary } from "../lib/dev-store";
import { newOf, openHomeFile, type HomeFile } from "../lib/files";
import { MAC_PAGE, onMac, useMacApp } from "../lib/mac-app";
import { altoDesktop } from "../lib/alto-desktop";
import { applyUpdate, usePwa } from "../lib/pwa";
import { useHomeView } from "../lib/home-view";
import { say } from "../lib/say";
import { signIn } from "../lib/sign-in";
import { useFiles } from "../lib/use-files";
import { useKept } from "../lib/use-kept";
import { useOpenApp } from "../lib/use-open-app";
import { useStorePlace } from "../lib/store-role";
import { PRODUCT_NAME } from "../name";
import { activeAppId } from "../pages/AppView";
import { AppIcon } from "./AppIcon";
import { Avatar } from "./Avatar";
import { Button, IconButton } from "./Button";
import { AltoMenu } from "./HeaderMenus";
import { usePages } from "./HeaderNav";
import { ConfirmDialog } from "./HomeSheets";
import { AppFileItems } from "./AppFileItems";
import { Menu, MenuItem, MenuLabel, MenuSeparator, MenuSub } from "./Menu";
import { useHelp } from "./Help";
import { Icon, IconSwap } from "./Icon";
import { FileGlyph } from "./Glyph";
import { useAddMenu } from "./NewApp";
import { UnderPanel } from "./Panels";
import { flatBar } from "./looks";

/** Its width at first, and the least and the most a drag of its edge makes it: Agentbase's, in px, as the shell's rem is 14. */
const WIDTH = 288;
const LIMITS = [192, 448] as const;
/** The most Recents has: Search has them all. */
const RECENTS = 20;

/**
 * Alto's sidebar, in a panel under the header at the window's start: whether it is open and how wide, kept for this
 * device. On a `phone` it is the header's menu instead (NavMenu), over the page under the header, and going
 * anywhere puts it away, as does what acts on the page under it: Tips, a pick in View. ⌘B or Ctrl+B opens and closes
 * it. `away`: not there at all, and what is kept stays.
 */
export function useNavSidebar(phone: boolean, away = false) {
  const { key } = useLocation();
  const [kept, set] = useKept("alto:nav-sidebar", true);
  const [width, setWidth] = useKept("alto:nav-width", WIDTH);
  const [up, setUp] = useState(false);
  const view = useHomeView();
  useEffect(() => setUp(false), [key, phone, view]);
  const toggle = () => (away ? undefined : phone ? setUp((was) => !was) : set((was) => !was));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key?.toLowerCase() !== "b" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.defaultPrevented) return;
      if (document.querySelector("dialog:modal")) return;
      e.preventDefault();
      if (!e.repeat) toggle();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });
  const open = !phone && !away && kept;
  return { phone, open, width, setWidth, sheet: phone && up, setSheet: setUp, toggle };
}

/**
 * The sidebar's toggle, at the start of the tabs' row, before Home: tinted while its panel is open, as a button that is on. On a phone it is the
 * header's menu button, first in that row, as Base's NavBar has one while it is collapsed: three lines, which a cross takes
 * the place of while the menu is open.
 */
export function NavToggle({ nav: { phone, open, sheet, toggle } }: { nav: ReturnType<typeof useNavSidebar> }) {
  if (phone)
    return (
      <IconButton className="nav-toggle" label={sheet ? "Close menu" : "Open menu"} aria-expanded={sheet} aria-controls="nav-menu" onClick={toggle}>
        <IconSwap name={sheet ? "cancel-01" : "menu-01"} />
      </IconButton>
    );
  const label = `${open ? "Hide" : "Show"} sidebar`;
  return <IconButton className="nav-toggle" label={label} tip={label} shortcut="mod+b" icon={open ? "sidebar-left" : "layout-align-left"} aria-pressed={open} onClick={toggle} />;
}

// The kit's sidebar (alto-ui/kit/sidebar.css) in the shell: its type, its hairline, and the shell's own icons and faces at the kit's sizes. A section's button that has its blue dot (a filter is set) shows without the pointer, so the dot is seen.
const navLook = "nav-sidebar flex-1 min-h-0 text-ui leading-ui [--icon:16px] [&_.sidebar-end:has([data-badge=on])]:opacity-100! [&_.sidebar-foot]:[--line:var(--border)] [&_.icon-tile]:rounded-xs [&_.sidebar-account>.avatar]:w-5 [&_.sidebar-account>.avatar]:h-5 [&_.sidebar-account>.avatar]:border-none [&_.sidebar-account>.avatar]:bg-foreground [&_.sidebar-account>.avatar]:text-background [&_.sidebar-account>.avatar]:text-[length:9px]";

/**
 * The sidebar, in a panel under the header at the window's start (Panels.tsx UnderPanel), which has its toggle; on a
 * phone, the header's menu.
 */
export function NavPanel({ nav, onHome }: { nav: ReturnType<typeof useNavSidebar>; onHome: boolean }) {
  const { open, width, setWidth, sheet, setSheet } = nav;
  return (
    <>
      {open && (
        <UnderPanel label="Sidebar" width={width} limits={LIMITS} onWidth={setWidth}>
          <div className={`${navLook} pt-2`}>
            <Places onHome={onHome} />
          </div>
        </UnderPanel>
      )}
      {sheet && <NavMenu onClose={() => setSheet(false)} />}
    </>
  );
}

// A row of the menu, as Base's NavBar has one in its sheet (.os-navbar-sheetlink): 56px over a hairline, 18px words, quiet until it is where the person is or the pointer is on it.
const menuLink =
  "flex items-center justify-between gap-2 w-full min-h-14 py-0 px-1 border-0 border-b border-b-border rounded-none bg-transparent text-ink-secondary text-[length:18px] leading-6 [font-family:inherit] font-normal text-start no-underline outline-none [transition:color_150ms_ease-out] [&:is(:hover,:focus-visible,[aria-current=page],[aria-expanded=true])]:text-ink";

/**
 * A phone's menu, which the header's first button opens: Base's NavBar as it is while collapsed (base-omega-six.vercel.app/NavBar,
 * .os-navbar-sheet). It fills the window under the header, coming in from 6px over its place: the shell's
 * pages, each a row over a hairline; Pinned and Recents, each a row that folds its own open under it (MenuFold); Trash;
 * and at its foot Create, and signed out Sign in under it, each as wide as the window. A pick puts it away, and so does Escape.
 */
function NavMenu({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const add = useAddMenu();
  const signedOut = useAccounts().cloud.status === "signed-out";
  const pages = usePages();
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
  const to = (href: string) => ({
    href,
    onClick: (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      onClose();
      navigate(href);
    },
  });
  return (
    // A dialog, as what is drawn over the page is known by that (pages/Agents.tsx OVER).
    <div id="nav-menu" role="dialog" aria-label="Menu" className="nav-menu absolute inset-x-0 top-[var(--header-h)] bottom-0 z-40 flex flex-col bg-background motion-safe:[animation:nav-menu-in_250ms_var(--kit-ease)_both]">
      <nav className="flex-1 min-h-0 overflow-auto pt-2 pr-[max(16px,var(--safe-right))] pb-4 pl-[max(16px,var(--safe-left))]" aria-label="Main menu">
        {pages.map((p) => (
          <a key={p.href} className={menuLink} aria-current={p.selected ? "page" : undefined} {...to(p.href)}>
            <span className="flex items-center gap-2">
              {p.name}
              {p.badge && <span className="sidebar-badge">{p.badge}</span>}
            </span>
          </a>
        ))}
        {/* What a fold has is the kit's sidebar rows (sidebar.css), at the size Base's menu has what is under a row: 40px, 16px words, 10px corners; a row that is a button is plain here as in the sidebar, whose own rule for that this isn't in. A pick of one puts the menu away; a button that opens a menu isn't one. */}
        <div
          className={`${navLook} text-[length:16px]! leading-[22px]! [&_.sidebar-item>:is(a,button)]:h-10! [&_.sidebar-item>:is(a,button)]:rounded-[10px]! [&_.sidebar-item>:is(a,button)]:pl-4! [&_.sidebar-item>button]:border-0 [&_.sidebar-item>button]:bg-transparent [&_.sidebar-item>button]:[font:inherit] [&_.sidebar-item>.sidebar-end]:top-1.5! [&_.sidebar-end]:opacity-100!`}
          onClick={(e) => (e.target as Element).closest(".sidebar-item > :is(a, button)") && onClose()}
        >
          <Recents Section={MenuFold} />
        </div>
        <a className={menuLink} aria-current={pathname === "/trash" ? "page" : undefined} {...to("/trash")}>
          Trash
        </a>
      </nav>
      <div className="flex-none flex flex-col gap-2 pt-4 pr-[max(16px,var(--safe-right))] pb-[calc(16px_+_var(--safe-bottom))] pl-[max(16px,var(--safe-left))]">
        <Button className={wide} onClick={() => (onClose(), add.start())}>
          Create
        </Button>
        {signedOut && (
          <Button outlined className={wide} onClick={() => signIn()}>
            Sign in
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

/**
 * What is in the panel, laid out as Agentbase's: the person's own things. Create; under it Recents, the files the person had open last, the newest first; then Trash; and at its foot the
 * person, over Alto's menu. The shell's pages are not here: a new tab's page is where one goes places
 * (start/NewTabPane.tsx), and each thing has one place.
 */
function Places({ onHome }: { onHome: boolean }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const add = useAddMenu();
  // A link, so it opens in a new browser tab as one does.
  const to = (href: string) => ({
    href,
    onClick: (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      navigate(href);
    },
  });
  return (
    <Sidebar
      label={PRODUCT_NAME}
      nav={
        // The New app dialog, as the header's Create opens it.
        <SidebarItem media={<Icon name="add-01" />} onClick={add.start}>
          Create
        </SidebarItem>
      }
      last={
        <SidebarItem media={<Icon name="delete-02" />} selected={pathname === "/trash"} {...to("/trash")}>
          Trash
        </SidebarItem>
      }
      foot={
        // The person, and beside them Update, while a new version waits, and on a Mac Alto for Mac, except in it.
        <div className="flex items-center gap-1 [&>.sidebar-account]:flex-1 [&>.sidebar-account]:min-w-0">
          <Person onHome={onHome} />
          <Update />
          <GetMac />
        </div>
      }
    >
      <Recents />
    </Sidebar>
  );
}

/** A button as wide as the menu and 44px high: its foot's Create and Sign in. */
const wide = "w-full h-11! text-body! font-medium!";

const failed = (e: unknown) => say(e instanceof Error ? e.message : String(e), true);

/** The person: the first signed-in account's face and name, or a guest's. A press opens Alto's menu over it, as wide as it, with Help as rows beside it. */
function Person({ onHome }: { onHome: boolean }) {
  const { accounts, cloud } = useAccounts();
  const first = accounts[0];
  const unread = isUnread(cloud);
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // The tips are Home's.
  const help = useHelp({ tips: onHome });
  const who = first?.label ?? (unread ? "Account" : "Guest");
  return (
    <>
      <SidebarAccount
        ref={button}
        name={who}
        detail={first ? undefined : unread ? "Can't check sign-in" : "Not signed in"}
        media={<Avatar label={who} image={first?.image} text={who.slice(0, 2)} />}
        aria-label={first ? `${PRODUCT_NAME} menu: ${who}` : `${PRODUCT_NAME} menu: ${unread ? "can't check your sign-in" : "not signed in"}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      />
      {open && <AltoMenu anchor={button.current} side="top" align="start" onHome={onHome} onClose={() => setOpen(false)} help={help.actions} />}
      {help.video}
    </>
  );
}

/** Update available, while a new version of Alto waits: a press loads it. As quiet as the buttons beside it, but in blue. */
function Update() {
  const { updateReady } = usePwa();
  if (!updateReady) return null;
  return (
    <div className={`${flatBar} [&&]:[--bar-icon:var(--kit-tint-ink)] [&&_button:hover]:[--bar-icon:var(--kit-tint-ink)]`}>
      <IconButton icon="refresh" label="Update available" tip={`Update available: reload ${PRODUCT_NAME}`} onClick={applyUpdate} />
    </div>
  );
}

/** Alto for Mac's page (lib/mac-app.ts), on a Mac, once a build is out; not in the app itself. */
function GetMac() {
  const navigate = useNavigate();
  const mac = useMacApp();
  if (!mac || !onMac() || altoDesktop()) return null;
  return (
    <div className={flatBar}>
      <IconButton icon="download-01" label="Get Alto for Mac" tip="Get Alto for Mac" onClick={() => void navigate(MAC_PAGE)} />
    </div>
  );
}

/** A row's More, at its end under the pointer: a menu of what can be done with the thing. */
function More({ name, children }: { name: string; children: ReactNode }) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton ref={button} size="sm" icon="more-horizontal" label={`More for ${name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} />
      {open && (
        <Menu label={name} anchor={button.current} align="start" onClose={() => setOpen(false)}>
          {children}
        </Menu>
      )}
    </>
  );
}

const AppInfo = lazy(() => import("./AppInfo").then((m) => ({ default: m.AppInfo })));

/** A pinned app's key among the pins (lib/pinned.ts), beside the files' own keys. */
const appPin = (id: string) => `app:${id}`;

/**
 * When a file last changed, which is its place in Recents: opening one doesn't move it. As its host says (a file on a
 * host), and no earlier than when it first came to this device, so a file opened here for the first time starts at
 * the top. A file on this device alone has no time of its last change: it stays where it came in.
 */
const changed = (f: HomeFile) => Math.max(f.updated ?? 0, f.liveFile?.createdAt ?? f.at ?? 0);

/** One of Recents: a file opened here, an app opened here, a draft, or a conversation with the assistant that has a name. */
type Recent = {
  /** Its place: when it last changed. */
  at: number;
  /** When it was last used (opened, or changed), which is whether it is in Recents at all. */
  used: number;
  name: string;
} & ({ kind: "file"; file: HomeFile } | { kind: "app"; app: AppSummary } | { kind: "draft"; draft: DevAppSummary } | { kind: "chat"; chat: Chat });

/** How Recents shows, kept on this device, after Agentbase's Filter and sort: which kinds (any number of them; none is every kind), how far back, its groups and its order. */
type RecentsView = { kinds: Recent["kind"][]; since: "any" | "day" | "week" | "month"; group: "none" | "date" | "kind"; sort: "recent" | "name" };
const KINDS: { value: Recent["kind"]; label: string }[] = [
  { value: "file", label: "Files" },
  { value: "app", label: "Apps" },
  { value: "draft", label: "Drafts" },
  ...(CHAT_ENTRY ? [] : [{ value: "chat" as const, label: "Chats" }]),
];
const DAY = 24 * 60 * 60 * 1000;
const SINCE: { value: RecentsView["since"]; label: string; days: number }[] = [
  { value: "any", label: "Any time", days: Infinity },
  { value: "day", label: "Today", days: 1 },
  { value: "week", label: "Past week", days: 7 },
  { value: "month", label: "Past month", days: 30 },
];
const GROUPS: { value: RecentsView["group"]; label: string }[] = [
  { value: "none", label: "None" },
  { value: "date", label: "Date" },
  { value: "kind", label: "Kind" },
];
const SORTS: { value: RecentsView["sort"]; label: string }[] = [
  { value: "recent", label: "Last changed" },
  { value: "name", label: "Name" },
];
const label = <T extends string>(of: { value: T; label: string }[], value: T) => of.find((o) => o.value === value)!.label;
/** How many calendar days before `now` a time is: 0 for today. Rounded, as a day the clocks change on is an hour longer or shorter. */
const daysAgo = (at: number, now: number) => Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / DAY);
/** The day a thing was last touched, as a group's name. */
const dayOf = (at: number, now: number) => {
  const days = daysAgo(at, now);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? "Previous 7 days" : days < 30 ? "Previous 30 days" : "Older";
};

/**
 * Recents: what the person had open or worked on last, whatever it is: files, apps, the apps being made (drafts) and
 * the conversations with the assistant, the last changed first. Opening one doesn't move it: only a change to it does. Each by its picture, as Browse draws them (Glyph.tsx): a file is
 * the icon of its kind, a draft its app's icon; a chat has none. Under the pointer the section has Filter
 * and sort, and each row More. `Section`: what its two sections are drawn as, the sidebar's or a fold of the phone's menu.
 */
function Recents({ Section = SidebarSection }: { Section?: (props: { label: string; end?: ReactNode; children: ReactNode }) => ReactNode }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { goFromHere, launch } = useOpenApp(failed);
  const tree = useFiles();
  // The apps being made, and the conversations with the assistant that have a name: read again as the person moves about.
  const [drafts, setDrafts] = useState<DevAppSummary[]>([]);
  useEffect(() => {
    const read = () => void listDevApps().then(setDrafts, () => {});
    read();
    return onDevAppsChanged(read);
  }, []);
  // One put on Home is that app there, not a draft.
  const [installed, setInstalled] = useState<Set<string>>();
  // The apps here, and when each was opened as an app (lib/opened-apps.ts): one opened is in Recents.
  // Not one being removed, which is off Home and Library already.
  const [listed, setApps] = useState<AppSummary[]>([]);
  const { removing } = useRemovals();
  const apps = useMemo(() => listed.filter((a) => !removing.has(a.id)), [listed, removing]);
  const opened = useOpenedApps();
  // The apps the rows above are: the assistant's and the store's.
  const assistant = useAssistant()?.did;
  const store = useStorePlace().did;
  useEffect(() => {
    const read = () =>
      void listApps().then(
        (apps) => (setApps(apps), setInstalled(new Set(apps.map((a) => a.id)))),
        () => setInstalled(new Set()),
      );
    read();
    return onAppsChanged(read);
  }, []);
  const [chats, setChats] = useState<Chat[]>([]);
  // Chat keeps its conversations itself.
  const readChats = () => void (CHAT_ENTRY ? undefined : listChats().then(setChats, () => {}));
  useEffect(readChats, [pathname]);
  const [view, setView] = useKept<RecentsView>("alto:recents", { kinds: [], since: "any", group: "none", sort: "recent" });
  const filtered = view.kinds.length > 0 || view.since !== "any";
  const [filter, setFilter] = useState<HTMLElement | null>(null);
  const [deleting, setDeleting] = useState<DevAppSummary>();
  const tab = activeAppId(pathname);
  // The files the person pinned (lib/pinned.ts), the newest pin first: over Recents, only while there are some, and
  // not in Recents too.
  const pins = usePinned();
  const files = useMemo(() => (tree && !(tree instanceof Error) ? tree.files : []), [tree]);
  // Which of them are an app itself, not a file of it (live-files.ts), or its home file as its host says.
  const isApp = useMemo(() => {
    const here = files.flatMap((f) => f.liveFile ?? []);
    const apps = new Set(files.filter((f) => f.home || (f.liveFile && isAppItself(f.app, f.liveFile, here))));
    return (f: HomeFile) => apps.has(f);
  }, [files]);
  const shown = useMemo(() => {
    const now = Date.now();
    // When each app that keeps no files first ran here and last did, by what this device has of it (`isApp`).
    // A home file on a host says only the last: its tab, come back to, is the app used, but it alone puts no app in Recents.
    const ran = new Map<string, { first: number; last: number }>();
    for (const f of files) {
      if (!f.at || !isApp(f)) continue;
      const was = ran.get(f.app.id);
      ran.set(f.app.id, { first: Math.min(was?.first ?? Infinity, f.liveWorker ? Infinity : (f.liveFile?.createdAt ?? f.at)), last: Math.max(was?.last ?? 0, f.at) });
    }
    const all: Recent[] = [
      ...files.flatMap((file): Recent[] => (file.at && !isApp(file) && !pins.includes(file.key) ? [{ kind: "file", at: changed(file), used: Math.max(file.at, changed(file)), name: file.title, file }] : [])),
      // An app opened as one (from Home, the dock, Search): its start page, or its home file, which isn't a row above.
      // And an app that keeps no files: it is the app, not a file of it. An app has nothing to change, so it stays
      // where it came in: by when it was first opened here. Not an app that opens its last-used file: that is a row above.
      ...apps.flatMap((app): Recent[] => {
        const at = Math.min(opened[app.id]?.first ?? Infinity, ran.get(app.id)?.first ?? Infinity);
        const its = files.filter((f) => f.app.id === app.id && f.at);
        if (app.bundleId === store || app.bundleId === assistant) return [];
        const opensFile = !app.extension && its.length > 0 && !its.some(isApp);
        return at < Infinity && !opensFile && !pins.includes(appPin(app.id)) ? [{ kind: "app", at, used: Math.max(opened[app.id]?.last ?? 0, ran.get(app.id)?.last ?? 0), name: app.name, app }] : [];
      }),
      ...drafts.flatMap((draft): Recent[] => (installed && !promotedApp(draft, installed) ? [{ kind: "draft", at: draft.updatedAt, used: draft.updatedAt, name: draft.name, draft }] : [])),
      ...chats.flatMap((chat): Recent[] => (chat.title ? [{ kind: "chat", at: chat.at, used: chat.at, name: chat.title, chat }] : [])),
    ];
    const since = SINCE.find((s) => s.value === view.since)!.days;
    // Which are in it: the ones used last, so one opened today is here whenever it last changed. Then their order,
    // by their last change: opening one doesn't move it.
    return all
      .filter((r) => (!view.kinds.length || view.kinds.includes(r.kind)) && daysAgo(r.used, now) < since)
      .sort((a, b) => b.used - a.used)
      .slice(0, RECENTS)
      .sort((a, b) => (view.sort === "name" ? a.name.localeCompare(b.name) : b.at - a.at));
  }, [files, isApp, drafts, installed, chats, view, pins, apps, opened, store, assistant]);
  const groups = useMemo(() => {
    if (view.group === "none") return undefined;
    const now = Date.now();
    const by = new Map<string, Recent[]>();
    for (const r of shown) {
      const name = view.group === "date" ? dayOf(r.at, now) : label(KINDS, r.kind);
      by.set(name, [...(by.get(name) ?? []), r]);
    }
    // Days from the newest; kinds in their own order.
    const order = view.group === "date" ? ["Today", "Yesterday", "Previous 7 days", "Previous 30 days", "Older"] : KINDS.map((k) => k.label);
    return order.flatMap((name) => (by.has(name) ? [{ name, rows: by.get(name)! }] : []));
  }, [shown, view.group]);

  // A link, so it opens in a new browser tab as one does.
  const to = (href: string) => ({
    href,
    onClick: (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      navigate(href);
    },
  });
  const openFile = (file: HomeFile) => void openHomeFile(file).then(goFromHere(), failed);
  // What a file's menu does to it, as its card on a start page does (start/StartPane.tsx): Rename for who may (their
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
      <MenuSeparator />
      <MenuItem icon="delete-02" danger onClick={() => setTrashing(file)}>
        Delete
      </MenuItem>
    </>
  );
  /** An app's row: a file-based app's start page, where its files are, whatever of its is open; any other app as Home opens it. */
  const openOf = (app: AppSummary) => (app.extension ? goFromHere()(startId(app.id)) : void launch(app.id));
  // An app's menu, as Home's has it for one: Pin, App info, and Download and Fork for an app with a build to save.
  const add = useAddMenu();
  /** The app App info is open for, looked up as it is now: what is changed there shows there. */
  const [infoOf, setInfo] = useState<string>();
  const info = apps.find((a) => a.id === infoOf);
  const appRow = (app: AppSummary) => {
    const pin = appPin(app.id);
    return (
      <SidebarItem
        key={app.id}
        media={<AppIcon name={app.name} icon={app.icon} appKey={app.key} />}
        // Its start page, or the home file it opens on.
        selected={!!tab && (tab === startId(app.id) || appTabs.has(`${app.id} ${tab}`))}
        onClick={() => openOf(app)}
        end={
          <More name={app.name}>
            <MenuItem icon="arrow-up-right-01" onClick={() => openOf(app)}>
              Open
            </MenuItem>
            <MenuItem icon="pin" onClick={() => setPinned(pin, !pins.includes(pin))}>
              {pins.includes(pin) ? "Unpin" : "Pin"}
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon="information-circle" onClick={() => setInfo(app.id)}>
              App info
            </MenuItem>
            <AppFileItems app={app} onDownload={() => void downloadApp(app.id).catch(failed)} onFork={() => void add.fork(app).catch(failed)} />
          </More>
        }
      >
        {app.name}
      </SidebarItem>
    );
  };
  /** The tabs that are an app itself, by the app's id. */
  const appTabs = new Set(files.flatMap((f) => (isApp(f) && f.liveFile ? [`${f.app.id} ${f.liveFile.id}`] : [])));
  const pinned = [...pins].reverse().flatMap((key): ({ app: AppSummary } | { file: HomeFile })[] => {
    const app = apps.find((a) => appPin(a.id) === key);
    const file = files.find((f) => f.key === key);
    return app ? [{ app }] : file ? [{ file }] : [];
  });
  const row = (r: Recent) =>
    r.kind === "file" ? (
      <SidebarItem
        key={r.file.key}
        media={<FileGlyph app={r.file.app} size={16} />}
        selected={!!tab && r.file.liveFile?.id === tab}
        onClick={() => openFile(r.file)}
        end={
          <More name={r.name}>
            <MenuItem icon="arrow-up-right-01" onClick={() => openFile(r.file)}>
              Open
            </MenuItem>
            <MenuItem icon="library" onClick={() => navigate(`/library/at/${encodeURIComponent(r.file.host)}${r.file.folder ? `/${encodeURIComponent(r.file.folder)}` : ""}`)}>
              Show in Library
            </MenuItem>
            <MenuItem icon="pin" onClick={() => setPinned(r.file.key, true)}>
              Pin
            </MenuItem>
            {fileActs(r.file)}
          </More>
        }
      >
        {r.name}
      </SidebarItem>
    ) : r.kind === "app" ? (
      appRow(r.app)
    ) : r.kind === "draft" ? (
      <SidebarItem
        key={r.draft.id}
        media={<AppIcon name={r.draft.name} icon={r.draft.icon} appKey={r.draft.id} />}
        selected={pathname === `/dev/${r.draft.id}`}
        {...to(`/dev/${r.draft.id}`)}
        end={
          <More name={r.name}>
            <MenuItem icon="arrow-up-right-01" onClick={() => navigate(`/dev/${r.draft.id}`)}>
              Open
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon="delete-02" danger onClick={() => setDeleting(r.draft)}>
              Delete
            </MenuItem>
          </More>
        }
      >
        {r.name}
      </SidebarItem>
    ) : (
      <SidebarItem
        key={r.chat.id}
        selected={pathname === `/chat/${r.chat.id}`}
        {...to(`/chat/${r.chat.id}`)}
        end={
          <More name={r.name}>
            <MenuItem icon="arrow-up-right-01" onClick={() => navigate(`/chat/${r.chat.id}`)}>
              Open
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              icon="delete-02"
              danger
              onClick={() =>
                void deleteChat(r.chat.id).then(() => {
                  readChats();
                  // The one on screen is gone: a new one in its place.
                  if (window.location.pathname === `/chat/${r.chat.id}`) navigate("/chat");
                }, failed)
              }
            >
              Delete
            </MenuItem>
          </More>
        }
      >
        {r.name}
      </SidebarItem>
    );
  const choices = <T extends string>(of: { value: T; label: string }[], value: T, pick: (value: T) => void) =>
    of.map((o) => (
      <MenuItem key={o.value} checked={o.value === value} onClick={() => pick(o.value)}>
        {o.label}
      </MenuItem>
    ));
  return (
    <>
      {renaming && <RenameDialog name={renaming.title} onClose={() => setRenaming(undefined)} onRename={(name) => void changeFile(renaming, "rename", { name }).catch(failed)} />}
      {trashing && (
        <ConfirmDialog
          {...deleteAsk([trashing])}
          busy="Deleting…"
          onClose={() => setTrashing(undefined)}
          onConfirm={() =>
            changeFile(trashing, "delete", deleteGuards(trashing))
              .catch(failed)
              .then(() => setTrashing(undefined))
          }
        />
      )}
      {info && (
        <LazyPart>
          <AppInfo
            app={info}
            onClose={() => setInfo(undefined)}
            onOpen={() => (setInfo(undefined), openOf(info))}
            onFork={forkRefusal(info) ? undefined : () => (setInfo(undefined), void add.fork(info).catch(failed))}
            files={{
              tree,
              onOpen: (f) => (setInfo(undefined), openFile(f)),
              onNew: () => {
                setInfo(undefined);
                const open = goFromHere();
                void getApp(info.id).then((app) => app && newOf(app)).then((id) => open(id ?? undefined), failed);
              },
            }}
          />
        </LazyPart>
      )}
      {pinned.length > 0 && (
        <Section label="Pinned">
          {pinned.map((p) => {
            if ("app" in p) return appRow(p.app);
            const { file } = p;
            return (
            <SidebarItem
              key={file.key}
              media={<FileGlyph app={file.app} size={16} />}
              selected={!!tab && file.liveFile?.id === tab}
              onClick={() => openFile(file)}
              end={
                <More name={file.title}>
                  <MenuItem icon="arrow-up-right-01" onClick={() => openFile(file)}>
                    Open
                  </MenuItem>
                  <MenuItem icon="pin" onClick={() => setPinned(file.key, false)}>
                    Unpin
                  </MenuItem>
                  {fileActs(file)}
                </More>
              }
            >
              {file.title}
            </SidebarItem>
            );
          })}
        </Section>
      )}
      <Section label="Recents" end={<IconButton size="sm" icon="filter-horizontal" label={filtered ? "Filter and sort: a filter is set" : "Filter and sort"} tip="Filter and sort" data-badge={filtered ? "on" : "off"} aria-haspopup="menu" aria-expanded={!!filter} onClick={(e) => setFilter(filter ? null : e.currentTarget)} />}>
        {/* Only the files opened on this device, all in the first answer: the person may have others. */}
        {tree && !(tree instanceof Error) && shown.length === 0 && <p className="m-0 py-1.5 px-2.5 text-kit-ink-2">{filtered ? "Nothing matches." : "What you open shows up here."}</p>}
        {groups
          ? groups.map((g) => (
              <SidebarGroup key={g.name} label={g.name}>
                {g.rows.map(row)}
              </SidebarGroup>
            ))
          : shown.map(row)}
      </Section>
      {filter && (
        <Menu label="Filter and sort" anchor={filter} align="start" width={224} onClose={() => setFilter(null)}>
          <MenuLabel>Filter</MenuLabel>
          {/* Any number of kinds: none picked is every kind, which is how it starts. */}
          <MenuSub label="Kind" value={view.kinds.length === 0 ? "Any" : view.kinds.length === 1 ? label(KINDS, view.kinds[0]!) : `${view.kinds.length} kinds`}>
            {KINDS.map((k) => (
              <MenuItem key={k.value} checked={view.kinds.includes(k.value)} keepOpen onClick={() => setView({ ...view, kinds: view.kinds.includes(k.value) ? view.kinds.filter((v) => v !== k.value) : [...view.kinds, k.value] })}>
                {k.label}
              </MenuItem>
            ))}
          </MenuSub>
          <MenuSub label="Last used" value={label(SINCE, view.since)}>
            {choices(SINCE, view.since, (since) => setView({ ...view, since }))}
          </MenuSub>
          <MenuSeparator />
          <MenuLabel>Sort</MenuLabel>
          <MenuSub label="Group by" value={label(GROUPS, view.group)}>
            {choices(GROUPS, view.group, (group) => setView({ ...view, group }))}
          </MenuSub>
          <MenuSub label="Sort by" value={label(SORTS, view.sort)}>
            {choices(SORTS, view.sort, (sort) => setView({ ...view, sort }))}
          </MenuSub>
          <MenuSeparator />
          <MenuItem icon="cancel-01" disabled={!filtered} onClick={() => setView({ ...view, kinds: [], since: "any" })}>
            Clear filters
          </MenuItem>
        </Menu>
      )}
      {deleting && (
        <ConfirmDialog
          key={deleting.id}
          title={`Delete ${deleting.name}?`}
          text="This permanently deletes the draft and all its files."
          action="Delete"
          onClose={() => setDeleting(undefined)}
          onConfirm={() => {
            const gone = deleting.id;
            setDeleting(undefined);
            void import("../lib/dev-apps").then((m) => m.removeDevApp(gone)).then(() => window.location.pathname === `/dev/${gone}` && navigate("/chat"), failed);
          }}
        />
      )}
    </>
  );
}
