import { lazy, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CloudError } from "../../platform/cloud/request";
import { Link, useNavigate } from "react-router";
import { AppName, FileName, extOf } from "../../components/file-name";
import { AppIcon } from "../../components/app-icon";
import { Button, IconButton, ghostButton } from "../../components/button";
import { Tooltip } from "../../components/tooltip";
import { AccountButton } from "../../shell/header/header-menus";
import { NavOpen } from "../../shell/sidebar/nav-sidebar";
import { PanelCard, TellPanePanels, usePagePanels, type PanelId, type PanelItem } from "../../shell/panels/page-panels";
import { Wallpaper } from "../../shell/home/wallpaper";
import { Menu, MenuItem, MenuLabel, MenuSeparator, MenuSub } from "../../components/menu";
import { HostIcon } from "../../components/glyph";
import { Icon } from "../../components/icon";
import { Loads, Skeleton, SkeletonReveal } from "../../components/skeleton-reveal";
import { FileWidgets, WIDGET_SLOT, type FileWidget, type WidgetState } from "../../files/browser/file-widgets";
import { ago } from "alto-ui/ago";
import { Strip } from "alto-ui/kit/strip";
import { escapes } from "alto-ui/keys";
import { nameMatch } from "alto-ui/find";
import { named } from "alto-ui/named";
import { chooses, choosesAll, useMarquee } from "alto-ui/marquee";
import { asQueued, isDevBuild, type InstalledApp } from "../records/model";
import { getApp, onAppsChanged } from "../records/store";
import { loadOwnFiles, ownFolders, startLists, type Own, type OwnFiles } from "../../files/app-scope";
import { canRename, changeFile } from "../../files/change-file";
import { useAccount } from "../../account/session";
import { useKept } from "../../platform/storage/use-kept";
import { openApp } from "../../files/opening/open-app";
import { removeListed } from "../../files/library";
import { tabAt } from "../../shell/tabs/navigation/addresses";
import { deleteAsk, deleteGuards } from "../../files/trash/delete-question";
import { ConfirmDialog } from "../../components/home-sheets";
import { SelectBar, selectAct, selectCount, selectLine } from "../../shell/home/select-bar";
import { useOnHome } from "../home-item";
import { PinButton } from "../../components/pin-button";
import { appPin, setPinned, usePinned } from "../../shell/sidebar/pinned";
import { noteAppOpened } from "../records/opened-apps";
import { onLiveFilesChanged, type LiveFile } from "../../files/livefile/records";
import { onHostsChanged } from "../../runtime/live-workers/saved-hosts";
import { accountNeeded, newHosts, pickFiles, saveFile } from "../../files/picker/picker";
import { signIn } from "../../account/sign-in/sign-in";
import { askHostsAgain } from "../../runtime/live-workers/hosts";
import { CLOUD } from "../../../../../packages/protocol/src/live-workers";
import { useAppFrame } from "../../runtime/sandbox/use-app-frame";
import { theirs } from "../../runtime/sandbox/frame-focus";
import { ready } from "../../shell/tabs/opening";
import { NewFilePanel } from "./new-file-panel";
import { appManifest, servesMcp } from "../bundles/manifest";
import { AppCover, CardPage, CardSkeleton, TemplateCards, cardButton, cardGrid, cardItem, cardMeta, cardName, cardTile } from "./cards";
import { takesUpdates } from "../updates/feed";
import { useFiles } from "../../files/listing/use-files";
import { LazyPart } from "../../components/error-boundary";
import { useAddMenu } from "../new-app";
import { closeTab, setTabInfo } from "../../shell/tabs/tabs";
import { startAppId } from "../../shell/tabs/tab-ids";
import { become } from "./become";
import { alone, errorLine, floatBar, appMessage, appPane, appLoading, appStage, appFrame, barFocus, marqueeBand } from "../../components/looks";
import { downloadApp } from "../install/bundle-file";
import { DEVICE, hostLabel } from "../../files/location";
import { AppBy } from "../catalog/verified";
import { savedName } from "../../files/listing/entries";
import { liveFileForLiveWorker, openHomeFile } from "../../files/opening/open-file";
import { keepsFilesOnHosts, makeFile, newPlace } from "../../files/create";
import { filesUnread } from "../../files/listing/unread";
import { startsAsDraft } from "../../files/drafts/drafts";
import { cleanAppPath } from "../../shell/tabs/navigation/location";

const RenameDialog = lazy(() => import("../../components/rename-dialog").then((m) => ({ default: m.RenameDialog })));
const AppInfoPanel = lazy(() => import("../info/app-info").then((m) => ({ default: m.AppInfoPanel })));
const AppUpdatesPanel = lazy(() => import("../info/app-info").then((m) => ({ default: m.AppUpdatesPanel })));
const AppPermissionsPanel = lazy(() => import("../info/app-info").then((m) => ({ default: m.AppPermissionsPanel })));
const AppToolsPanel = lazy(() => import("../info/app-info").then((m) => ({ default: m.AppToolsPanel })));

/**
 * An app's own start page (alto.startPage): the app itself, run without a file. It lists its files and asks the
 * shell to open or make one, which opens in a tab of its own; this one stays, the app's home.
 */
function OwnStart({ id, app }: { id: string; app: InstalledApp }) {
  const { frame, loaded, problem } = useAppFrame(app);
  const settled = loaded || !!problem;
  useEffect(() => {
    if (settled) return ready(id);
  }, [id, settled]);
  return (
    <div className={appStage}>
      {problem && (
        <div className={`${appLoading} ${errorLine}`} role="alert">
          {problem}
        </div>
      )}
      <iframe ref={frame} referrerPolicy="no-referrer" className={`${appFrame}${loaded && !problem ? " loaded [&.loaded]:visible" : ""}`} title={app.name} />
    </div>
  );
}

/** A button with words in the page's toolbar: as tall as its icon buttons, and lit as they are. */
const barWord = "h-7 flex items-center gap-1.5 py-0 pr-2 border-0 rounded-full bg-transparent text-kit-ink text-ui leading-ui font-normal whitespace-nowrap outline-none [transition:background-color_80ms_ease-out] [&:is(:hover,:focus-visible,[aria-expanded='true'],[aria-pressed='true']):not(:disabled)]:bg-(color:--bar-hover) disabled:opacity-60 [&>svg]:flex-none [&>svg]:text-(color:--bar-icon)";

/** Remove in that toolbar, an icon button in the design system's destructive colours (the kit's .send.is-stop): dark red on the lightest red. */
const barRemove = "[&&]:bg-kit-danger-soft [--bar-icon:var(--kit-danger-ink)] [--bar-hover:color-mix(in_srgb,var(--kit-danger-soft),var(--danger-solid)_6%)] [--bar-press:color-mix(in_srgb,var(--kit-danger-soft),var(--danger-solid)_12%)] [&&]:focus-visible:bg-(color:--bar-hover)";

/** The person's files of the app, by their extension where that is a plural: "Your pages", "Your slides", but no "Your canvas". */
const filesCalled = ({ extension }: InstalledApp) => (extension && /[^aisu]s$/.test(extension) ? `Your ${extension}` : "Your files");

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * A file-based app's start page: what the app opens on from Home or Apps
 * when none of its files is open. The shell draws it, so apps need nothing. It is over Home's wallpaper, as a new tab's page
 * is, and has a bar over it: at its start the app, which opens a panel beside the page with Info, Updates, Tools and Permissions
 * as tabs, and at its end Pin, Download, Fork, Hide from Home, Remove, and New, which has a panel too.
 * Under it are two tabs, the files and the templates (an app without any has the one), with Search and Filter at the end of their row.
 * The files are every one of the app on every host and here, as a grid of cards: its home file,
 * the ones opened on this device (newest first) and the rest by name. Picking or making one turns this
 * tab into the file, in its place. Under the pointer a card has Pin and More: Select, Share, Rename, Move to
 * folder and Delete (which asks first), as the Files app does them. A drag over the ground selects the cards it crosses, as on
 * Home; selected cards are moved or deleted together, from the bar that shows
 * then. `onPick`: the page is shown outside a tab (Developer's preview), which gets the
 * file picked instead. An app that draws its own start page (alto.startPage) runs here instead, without a file, unless it
 * has nowhere for one signed out. `drawn`: it is only a picture of the page, of no tab, whose cards
 * have their files' names in place of the files, which would each run.
 */
export function StartPane({ id, active, side, drawn, onPick }: { id: string; active: boolean; side?: boolean; drawn?: boolean; onPick?: (file: string) => void }) {
  const appId = startAppId(id);
  const [app, setApp] = useState<InstalledApp | null | undefined>(undefined);
  const [own, setOwn] = useState<Own[] | undefined>(undefined);
  const [listError, setListError] = useState<string | null>(null);
  /** The hosts still being asked, once the others' files show. */
  const [waiting, setWaiting] = useState<string[]>([]);
  /** Whose files every host has listed since the page opened: from then on a list that is read again has nothing to wait for. */
  const [listed, setListed] = useState<string>();
  /** How many files there were the last time all were listed: as many cards stand for them on their way. */
  const [count, setCount] = useKept<number>(`alto:start-count ${appId}`, 0);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** It didn't go on to the app's own file (below), or that came to nothing: the page is what there is to see. */
  const [stays, setStays] = useState(false);
  const [where, setWhere] = useState<string | undefined>(undefined);
  const [search, setSearch] = useState("");
  /** Whether the files or the templates are in front, as it was left. */
  const [tab, setTab] = useKept<"files" | "templates">(`alto:start-tab ${appId}`, "files");
  /** What Filter leaves of the files: undefined for everything, else one of `kinds`. */
  const [only, setOnly] = useState<string>();
  /** Filter's menu is open, at its button. */
  const [filterAt, setFilterAt] = useState<HTMLElement | null>(null);
  const [relist, setRelist] = useState(0);
  /** The selected files, by address. */
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  /** The More that is open: a file's, or (no file) the selection's Move. */
  const [menu, setMenu] = useState<{ anchor: HTMLElement; file?: Own } | null>(null);
  /** The file Rename's dialog is for. */
  const [renaming, setRenaming] = useState<Own | null>(null);
  const [folders, setFolders] = useState<{ id: string; path: string }[]>([]);
  /** The files Delete was pressed on: the question it asks first is up. */
  const [deleting, setDeleting] = useState<Own[] | null>(null);
  /** The pinned files: each stands in the sidebar's Pinned. */
  const pins = usePinned();
  const add = useAddMenu();
  const account = useAccount();
  const navigate = useNavigate();
  const pane = useRef<HTMLDivElement>(null);
  /** What scrolls: the page, under the bar. */
  const scroller = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const panels = usePagePanels(onPick ? "preview" : "start", pane);
  /** The app's own panel: the tab it has in front, or had last. */
  const aboutOpen = !!panels.open && panels.open !== "new";
  const aboutTab = useRef<PanelId>("info");
  if (aboutOpen) aboutTab.current = panels.open!;
  const infoFiles = useFiles(panels.has("info") || panels.has("tools"));
  const navOpen = useContext(NavOpen);
  // Signed out, an app that keeps its files on hosts alone has nowhere for one: the page says so, with Sign in, which comes
  // back here.
  const needsAccount = !!app && where === DEVICE && account.status === "signed-out" && keepsFilesOnHosts(app);
  // An app that draws its own page fills the pane, under the header, as an open file does.
  const framed = !!app?.startPage && !needsAccount;
  const tell = useContext(TellPanePanels);
  const sheet = panels.phone && !!panels.open && !framed;
  useLayoutEffect(() => {
    if (active && !side) tell({ taken: framed ? 0 : panels.taken, sheet, frame: framed });
  }, [tell, active, side, framed, panels.taken, sheet]);
  /** Search is open, in the tabs' row. */
  const [finding, setFinding] = useState(false);
  const find = (on: boolean) => {
    setFinding(on);
    if (!on) setSearch("");
  };

  useEffect(() => {
    const read = () => void getApp(appId).then((a) => setApp(a ? asQueued(a) : null));
    read();
    return onAppsChanged(read);
  }, [appId]);

  useEffect(() => {
    if (!app || onPick || drawn) return;
    setTabInfo(id, {
      name: app.name,
      icon: app.icon,
      appKey: app.key,
      dev: isDevBuild(app),
      app: { did: app.bundleId, name: app.name },
      title: `${app.name}\nPick a file, or make one`,
    });
  }, [id, app]);

  // A late Store icon changes the record, but the same build still lists the same files.
  const build = app?.bundleHash ?? app;
  const user = account.status === "signed-in" ? account.user.id : account.status;
  /** Several files are being moved or deleted: each change overtakes the reading of the list, and the files are listed again after the last. */
  const changing = useRef(false);
  useEffect(() => {
    if (!app) return;
    let run = 0;
    const load = () => {
      const mine = ++run;
      // The files on the hosts that answered open while another is asked, and when it doesn't answer; the page says so.
      const show = ({ own: files, missing, loading }: OwnFiles) => {
        if (mine !== run || (changing.current && missing.length)) return;
        // What an earlier list had from a host still being asked stays meanwhile.
        setOwn((now) => [...files, ...(now ?? []).filter((o) => loading.includes(o.file.host))]);
        setWaiting(loading);
        if (!loading.length) {
          setListed(missing.length ? undefined : user);
          if (!missing.length) setCount(files.length);
        }
        setListError(missing.length ? filesUnread(missing).message : null);
      };
      const place = newPlace(app).then((at) => (mine === run && setWhere(at), at));
      void Promise.all([loadOwnFiles(app, show), place]).then(
        ([all]) => {
          if (mine !== run) return;
          show(all);
          void ownFolders().then((list) => mine === run && setFolders(list), () => {});
        },
        (e) => mine === run && setListError(why(e)),
      );
    };
    load();
    const offFiles = onLiveFilesChanged(load);
    const offHosts = onHostsChanged(load);
    return () => {
      run++;
      offFiles();
      offHosts();
    };
  }, [app?.id, app?.bundleUrl, build, user, relist]);

  const pin = app ? appPin(app.id) : "";
  /** What a new file can start from, from its build. Outside a tab there is no address to open one at. */
  const templates = useMemo(() => (app && !onPick ? appManifest(app).templates : undefined), [app, onPick]);
  /** Whether it has tools for agents, from its build. */
  const serves = useMemo(() => !!app && servesMcp(app), [app]);
  const onHome = useOnHome();
  const home = app ? onHome(app) : null;
  /** Remove, as Home has it: its question first, then the app goes and its page with it. */
  const [removing, setRemoving] = useState<{ title: string; text: string; action: string; answer: (yes: boolean) => void } | null>(null);
  const remove = async () => {
    let yes = false;
    const ask = (question: { title: string; text: string; action: string }) => new Promise<boolean>((answer) => setRemoving({ ...question, answer })).then((said) => (yes = said));
    await removeListed(pin, ask).catch((e: unknown) => yes && setFailed(why(e)));
    if (!yes || onPick) return;
    closeTab(id);
    if (tabAt(window.location.pathname)?.id === id) navigate("/", { replace: true });
  };
  // The home file, then the ones opened here, newest first, then the rest by name.
  const all = useMemo(() => {
    const { recent, all: named } = startLists(own ?? []);
    const opened = (o: Own) => o.entry.openedAt ?? 0;
    return [...new Set([...named.filter((o) => o.file.home), ...recent, ...[...named].sort((a, b) => opened(b) - opened(a))])];
  }, [own]);
  /** What Filter can leave: the files in one place, of the ones there are. */
  const kinds = useMemo(() => {
    const saved = all.filter((o) => !o.file.draft);
    const hosts = [...new Set(saved.map((o) => o.file.host))];
    const inFolders = [...new Set(saved.flatMap((o) => o.entry.folder || []))].sort((a, b) => a.localeCompare(b));
    const drafts = saved.length < all.length;
    return {
      where: [
        ...(hosts.length + Number(drafts) > 1 ? hosts.map((h) => ({ id: `host ${h}`, label: hostLabel(h), has: (o: Own) => !o.file.draft && o.file.host === h })) : []),
        ...(drafts && hosts.length ? [{ id: "drafts", label: "Drafts", has: (o: Own) => !!o.file.draft }] : []),
        ...(all.some((o) => o.entry.shared) ? [{ id: "shared", label: "Shared", has: (o: Own) => !!o.entry.shared }] : []),
      ],
      folders: inFolders.map((f) => ({ id: `folder ${f}`, label: f, has: (o: Own) => !o.file.draft && (o.entry.folder === f || o.entry.folder.startsWith(`${f}/`)) })),
    };
  }, [all]);
  const spots = [...kinds.where, ...kinds.folders];
  // One that is gone since, as a folder may be, leaves everything.
  const spot = spots.find((k) => k.id === only);
  const inTemplates = tab === "templates" && !!templates?.length;
  // Search is of the tab in front. The templates have no places to filter by.
  const kind = inTemplates ? undefined : spot?.id;
  const q = search.trim();
  const narrowed = !!q || !!kind;
  const starts = templates?.filter((t) => nameMatch(t.name, q) !== undefined) ?? [];
  const shown = inTemplates ? [] : all.filter((o) => (!spot || spot.has(o)) && (!q || [o.entry.name, o.entry.folder].some((s) => nameMatch(s, q) !== undefined)));

  /** Files are on their way that weren't here yet: cards stand for them, after the ones there are. */
  const coming = own ? waiting.length > 0 && listed !== user && !needsAccount : !listError;
  const cardWidths = [88, 64, 104, 72, 96, 80, 56, 100, 68, 92, 76, 84];
  const comingCards = cardWidths.slice(0, count || 4);
  /** Beside the files that are here: as many as are still missing of last time's, whatever Search and Filter show of those here. */
  const moreComing = cardWidths.slice(0, Math.max(count - all.length, 1));

  // On its start page, the app is open: it is in the sidebar's Recents, however the page was come to.
  const here = app?.id;
  useEffect(() => {
    if (active && here && !onPick) noteAppOpened(here);
  }, [active, here, onPick]);

  // Each card shows its file itself, small and read-only, as a widget on Home does: only
  // the cards in view or near it, so a long list runs a few frames, not one a file. And only while the page is shown:
  // a start tab is never put to sleep as an app's is, so its frames would run for as long as it is open.
  const [near, setNear] = useState<ReadonlySet<string>>(new Set());
  const [previews, setPreviews] = useState<Record<string, WidgetState | undefined>>({});
  const onPreview = useCallback((key: string, state: WidgetState | undefined) => setPreviews((was) => (was[key] === state ? was : { ...was, [key]: state })), []);
  const addresses = shown.map((o) => o.entry.address).join("\n");
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const sees = new IntersectionObserver(
      (entries) =>
        setNear((was) => {
          const now = new Set(was);
          for (const e of entries) {
            const key = e.target.getAttribute(WIDGET_SLOT)!;
            if (e.isIntersecting) now.add(key);
            else now.delete(key);
          }
          return now;
        }),
      { root, rootMargin: "200px" },
    );
    for (const slot of root.querySelectorAll(`[${WIDGET_SLOT}]`)) sees.observe(slot);
    return () => sees.disconnect();
  }, [addresses]);
  const widgets: FileWidget[] = (active ? shown : []).flatMap((o) => {
    const { app: of, liveFile, liveWorker } = o.file;
    if (!near.has(o.entry.address) || o.file.install || !(liveFile || liveWorker)) return [];
    // One never opened here runs on a live file of the frame's own, kept nowhere: showing a file doesn't open it.
    const show = async () => ({ appId: of.id, liveFile: liveFile ?? ({ id: crypto.randomUUID(), app: of.id, did: of.bundleId, kind: "cloud", actor: liveWorker!, from: "file", createdAt: Date.now() } satisfies LiveFile) });
    return [{ key: o.entry.address, size: "small", show }];
  });

  // Shown: the home file has focus, else the first file, so Enter opens it. Once, and only from where the focus was as
  // the page came in front (the button pressed to come here, the sidebar's) or from nowhere: the files may come long
  // after the page, and whoever went elsewhere meanwhile, or is in a field or another page, keeps it.
  const focused = useRef(false);
  const cameWith = useRef<Element | null>(null);
  const autoOpened = useRef(false);
  useEffect(() => {
    if (active) cameWith.current = document.activeElement;
  }, [active]);
  useEffect(() => {
    if (!active || !own || coming || focused.current || busy) return;
    // A frame later: until then the cards are behind their skeleton, where nothing takes focus.
    const frame = requestAnimationFrame(() => {
      focused.current = true;
      const at = document.activeElement;
      if ((at && at !== document.body && at !== cameWith.current) || theirs() || document.querySelector("dialog[open]")) return;
      (pane.current?.querySelector<HTMLElement>(".start-card[data-home]") ?? pane.current?.querySelector<HTMLElement>(".start-card[data-file]"))?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [active, own, coming, busy]);

  // The page is what there is to see, also with no files yet: only New makes one.
  useEffect(() => {
    if (!active || onPick || !app || !own || waiting.length || busy || autoOpened.current) return;
    if (needsAccount) return setStays(true);
    autoOpened.current = true;
    // One that isn't file-based is here only for want of an account (newFile): with one, it opens as Home opens it.
    if (!app.extension) return run(async () => (await openApp(app.id)) ?? null, true);
    setStays(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, onPick, app, own, waiting, busy, needsAccount]);

  const settled = (!app?.startPage || needsAccount) && (stays || !!own?.length || !!listError || app === null);
  useEffect(() => {
    if (settled && !drawn) return ready(id);
  }, [id, settled, drawn]);

  /** This tab becomes the file, where it is. `skip`: the page went to it by itself. `path`: at that page of the app. */
  const show = (file: string, skip?: boolean, path?: string) => {
    // Signed out meanwhile: this page is what there is.
    if (file === id) return setBusy(false), setStays(true);
    if (onPick) {
      setBusy(false);
      return onPick(file);
    }
    become(id, { id: file, path }, navigate, skip);
    // Its pane is there a moment longer (LINGER_MS), and is this page again when Back comes in that time.
    setBusy(false);
    panels.slide(false);
  };

  /** Why nothing opened stands over the page. `taken` hears it in its place when all it takes is another name. */
  const run = (open: () => Promise<string | null>, skip?: boolean, path?: string, taken?: (why: string) => void) => {
    setBusy(true);
    setFailed(null);
    open().then(
      (file) => (file ? show(file, skip, path) : (setBusy(false), setStays(true))),
      (e) => {
        setStays(true);
        (taken && e instanceof CloudError && e.code === "name-taken" ? taken : setFailed)(why(e));
        setBusy(false);
      },
    );
  };

  /** Rename, move, delete or share, as the Files app does them to a file; then the files are listed again. */
  const change = (o: Own, op: "rename" | "move" | "delete" | "share", more: Record<string, unknown> = {}) => changeFile(o.file, op, more);
  const act = (jobs: Promise<unknown>) => {
    setFailed(null);
    void jobs.catch((e: unknown) => setFailed(why(e))).then(() => setRelist((n) => n + 1));
  };
  // Only what is there to see: nothing is moved or deleted with the others that Search or Filter has put out of sight.
  const chosen = shown.filter((o) => picked.has(o.entry.address));
  /** Takes one in, or lets it go. */
  const choose = (address: string) => setPicked((now) => new Set(now.has(address) ? [...now].filter((x) => x !== address) : [...now, address]));
  // As on Home: a mouse drag from the ground selects the cards it crosses, and a click there lets them go.
  const marquee = useMarquee([...picked], (ids) => setPicked(new Set(ids)), () => pane.current!.querySelectorAll<HTMLElement>(".start-item"));
  // Escape lets go of them, and ⌘A selects every one: never from a field, a dialog or a menu.
  const selectable = useRef<string[]>([]);
  selectable.current = shown.map((o) => o.entry.address);
  // One that goes out of sight (searched or filtered away, deleted, renamed) is let go, and isn't selected if it comes back.
  useEffect(() => setPicked((now) => (now.size ? new Set(selectable.current.filter((address) => now.has(address))) : now)), [addresses]);
  useEffect(() => {
    if (!active) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector("dialog[open], [role=menu]") || (e.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]")) return;
      // Beside another tab, only with the focus in it.
      if (side && !pane.current?.contains(document.activeElement)) return;
      if (e.key === "Escape") setPicked((now) => (now.size ? new Set() : now));
      else if (choosesAll(e) && selectable.current.length) {
        e.preventDefault();
        setPicked(new Set(selectable.current));
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active, side]);
  /** These files, one after another, the rest though one fails. The first failure says why, with the names of all that failed: they alone stay selected. */
  const each = async (files: Own[], job: (o: Own) => Promise<unknown>) => {
    const undone: Own[] = [];
    let first: unknown;
    changing.current = true;
    for (const o of files) await job(o).catch((e: unknown) => (undone.push(o), (first ??= e)));
    changing.current = false;
    if (!undone.length) return;
    if (files.length === 1) throw first;
    // Unless something else was selected meanwhile.
    setPicked((now) => (now === picked ? new Set(undone.map((o) => o.entry.address)) : now));
    throw new Error(`Failed for: ${named(undone.map((o) => o.entry.name))}. ${why(first)}`);
  };
  const openOne = (a: InstalledApp) =>
    run(async () => {
      const picked = await pickFiles(a, { multiple: a.multiple === true });
      if (!picked) return null;
      return picked.workspace ?? liveFileForLiveWorker(a, picked.ids[0]);
    });

  // The arrows move through the cards.
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    const cards = [...(pane.current?.querySelectorAll<HTMLElement>(".start-card") ?? [])];
    const at = cards.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    cards[Math.min(Math.max(at + step, 0), cards.length - 1)]?.focus();
  };

  /**
   * A file as a card: a tile that shows the file itself, small (its frame is laid over the tile, `widgets`), over its
   * name, where it is and when it was opened here. A file that can't be shown has a page on its tile, with its name
   * as the page's title. Under the pointer, and while its menu is open, it has Pin and More. A press
   * with Shift or ⌘ selects it.
   */
  const card = (a: InstalledApp, o: Own) => {
    const address = o.entry.address;
    const selected = picked.has(address);
    const preview = previews[address];
    const can = !o.file.install && !!(o.file.liveFile || o.file.liveWorker);
    return (
      // A card: a tile with the file as a page on it, over the file's name and where it is. Under the pointer, and
      // while its menu is open, it has Pin and More in the tile's top corner.
      <li key={address} data-id={address} className={cardItem} data-selected={selected ? "" : undefined} data-menu={menu?.file === o ? "" : undefined}>
        <button type="button" className={cardButton} data-file="" data-home={o.file.home ? "" : undefined} disabled={busy} aria-label={`Open ${o.entry.name}`} aria-pressed={selected || undefined} onClick={(e) => (chooses(e) ? choose(address) : run(() => openHomeFile(o.file)))}>
          <span className={cardTile} {...{ [WIDGET_SLOT]: address }}>
            {can && !drawn && preview !== "failed" && preview !== "still" ? (
              // Until the file shows over it; its shimmer would go on in a page nobody sees.
              active && !preview && <span className="absolute inset-0 grid [&>.skeleton]:h-full"><Skeleton width="100%" radius={0} /></span>
            ) : (
              <CardPage app={a}>
                <FileName name={o.entry.name} ext={extOf(o.file)} />
              </CardPage>
            )}
            {o.file.draft ? (
              <span className="start-home absolute z-1 top-2 left-2 py-px px-1.5 rounded-full bg-background text-[length:11px] text-muted-foreground">Draft</span>
            ) : (
              o.file.home && <span className="start-home absolute z-1 top-2 left-2 py-px px-1.5 rounded-full bg-background text-[length:11px] text-muted-foreground">Home</span>
            )}
          </span>
        </button>
        {/* Pin, beside More, and shown only with it: a pinned card at rest has nothing on it, as the others. */}
        <PinButton className="start-pin absolute z-1 top-2 right-10 opacity-0 focus-visible:opacity-100 [transition:opacity_150ms_ease-out] no-hover:opacity-100" pinned={pins.includes(o.file.key)} name={o.entry.name} onChange={(on) => setPinned(o.file.key, on)} />
        <IconButton
          className={`start-more [button&]:absolute [button&]:z-1 top-2 [button&]:opacity-0 [button&]:[transition:opacity_150ms_ease-out] right-2 [button&]:bg-background no-hover:[button&]:opacity-100 ${barFocus}`}
          size="sm"
          icon="more-horizontal"
          label={`More for ${o.entry.name}`}
          tip="More"
          aria-haspopup="menu"
          aria-expanded={menu?.file === o}
          onClick={(e) => setMenu(menu?.file === o ? null : { anchor: e.currentTarget, file: o })}
        />
        <span className={cardName}><FileName name={o.entry.name} ext={extOf(o.file)} /></span>
        {/* Where it is, as a small picture (the cloud, this device, another host: its name is the picture's label, and in
           words too for another host, as all of those have one picture), then its folder and when it was opened here. */}
        <span className={cardMeta}>
          {!o.file.draft && (
            <span className="flex-none grid" role="img" aria-label={o.entry.host} title={o.entry.host}>
              <HostIcon host={o.file.host} size={14} />
            </span>
          )}
          <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
            {[o.file.draft && "Draft", !o.file.draft && o.file.host !== CLOUD && o.file.host !== DEVICE && o.entry.host, !o.file.draft && o.entry.folder, o.entry.shared && "Shared", o.entry.openedAt !== undefined && ago(o.entry.openedAt)].filter(Boolean).join(" · ")}
          </span>
        </span>
      </li>
    );
  };
  /** Where Move to folder can put a file: the top, and each of the person's folders. */
  const places = (pick: (folder: string) => void, at?: string) => (
    <>
      <MenuItem disabled={at === ""} onClick={() => pick("")}>
        Top of your files
      </MenuItem>
      {folders.map((f) => (
        <MenuItem key={f.id} disabled={at === f.path} onClick={() => pick(f.id)}>
          {f.path}
        </MenuItem>
      ))}
    </>
  );

  const filterItem = (k: { id: string; label: string }) => (
    <MenuItem key={k.id} checked={k.id === kind} onClick={() => setOnly(k.id)}>
      {k.label}
    </MenuItem>
  );

  /** The app's own, and New. */
  const appPanels: PanelItem[] = !app
    ? []
    : [
        { id: "info", label: "Info", tab: true, body: <LazyPart name="app-info" title="App info" onFail={panels.close}><AppInfoPanel app={app} tree={infoFiles} onOpen={(f) => run(() => openHomeFile(f))} /></LazyPart> },
        ...(takesUpdates(app) ? [{ id: "updates", label: "Updates", tab: true, body: <LazyPart name="app-updates" title="Updates" onFail={panels.close}><AppUpdatesPanel app={app} /></LazyPart> } as const] : []),
        ...(serves ? [{ id: "tools", label: "Tools", tab: true, body: <LazyPart name="app-tools" title="Tools" onFail={panels.close}><AppToolsPanel app={app} tree={infoFiles} /></LazyPart> } as const] : []),
        { id: "permissions", label: "Permissions", tab: true, body: <LazyPart name="app-permissions" title="Permissions" onFail={panels.close}><AppPermissionsPanel app={app} /></LazyPart> },
        ...(where && !needsAccount
          ? [
              {
                id: "new",
                label: "New file",
                body: <NewFilePanel app={app} hosts={where === DEVICE ? [DEVICE] : [where, ...newHosts().filter((h) => h !== where && (h !== CLOUD || account.status === "signed-in"))]} folders={folders} busy={busy} onMake={(at, taken) => run(() => makeFile(app, at, { exact: true }), false, undefined, taken)} onOpen={where === DEVICE ? undefined : () => openOne(app)} onClose={panels.close} />,
              } as const,
            ]
          : []),
      ];

  return (
    // Over the shell's wallpaper and up under the header, as a new tab's page (.page-pane);
    // beside another tab over one of its own. Outside a tab (Developer's preview) it fills the stage.
    <div ref={pane} className={`${onPick ? "start-inline relative flex-1 min-h-0 bg-background [--header-h:0px] [--nav-room:0px]" : `${appPane}${framed ? "" : " page-pane [&:not(.side)]:bg-transparent"}`} start-pane ${active ? " active [.app-host.active_&.app-pane]:visible" : ""}${side ? " side" : ""}`} data-app-id={id} inert={!active} onKeyDown={onKeyDown}>
      {side && !framed && <Wallpaper still={!active} />}
      {app === null ? (
        <div className={appMessage}>
          <p>This app is no longer here.</p>
          <Link className={ghostButton} to="/" onClick={() => closeTab(id)}>
            Close tab
          </Link>
        </div>
      ) : app && framed ? (
        <OwnStart id={id} app={app} />
      ) : (
        app && (
          <>
          {/* Its bar, in Canvas' and Pages' two groups (the kit's .bar). Beside an open panel it moves over with the page. */}
          <div
            ref={bar}
            className="@container absolute z-1 top-[calc(var(--header-h)_+_7px)] left-[calc(8px_+_var(--nav-room))] h-8 flex items-center justify-between gap-1.5 pointer-events-none [&>*]:pointer-events-auto motion-safe:[transition:left_300ms_var(--kit-ease),right_300ms_var(--kit-ease)] [.shell:has(.panel-edge[data-sizing=drag])_&]:[transition:none]"
            style={{ right: panels.taken + 8 }}
          >
            {/* The app, which opens its panel at the tab last looked at. */}
            <div className="float-bar relative z-1 flex-initial min-w-0 h-8 flex items-center px-0.5 rounded-full bg-(color:--bar-surface) [box-shadow:var(--bar-shadow)]">
              <Tooltip
                side="bottom"
                trigger={
                  <button
                    ref={(el) => void Object.assign(panels.buttons.current, { info: el, updates: el, tools: el, permissions: el })}
                    type="button"
                    className={`${barWord} min-w-0 pl-1.5 pr-2.5 @max-[440px]:pl-1 @max-[440px]:pr-1 [--icon:18px]`}
                    aria-label={`About ${app.name}`}
                    aria-pressed={aboutOpen}
                    onClick={(e) => panels.press(aboutTab.current, e.detail)}
                  >
                    <AppIcon name={app.name} icon={app.icon} appKey={app.key} />
                    <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap @max-[440px]:hidden"><AppName name={app.name} did={app.bundleId} /></span>
                  </button>
                }
              >
                About {app.name}
              </Tooltip>
            </div>
            <div className="relative z-1 flex-none flex items-center gap-1.5 @max-[440px]:gap-1">
              <div className={floatBar}>
                <PinButton className={barFocus} pinned={pins.includes(pin)} name={app.name} onChange={(on) => setPinned(pin, on)} />
              </div>
              {/* An app from a website has no file to save or fork. */}
              {!app.remote && (
                <div role="group" aria-label={`${app.name} itself`} className={floatBar}>
                  <IconButton icon="download-01" label={`Download ${app.name}`} tip="Download" className={barFocus} onClick={() => void downloadApp(app.id)} />
                  <IconButton icon="git-fork" label={`Fork ${app.name}`} tip="Fork" className={barFocus} onClick={() => void add.fork(app).catch((e: unknown) => setFailed(why(e)))} />
                </div>
              )}
              <div role="group" aria-label={`Hide or remove ${app.name}`} className={floatBar}>
                {home !== null && (
                  // Its place is kept till Home is read.
                  <IconButton icon={home?.icon ?? "view-off"} label={home?.label ?? "Hide from Home"} tip={home?.label} className={`${barFocus} ${home ? "" : "invisible"}`} onClick={() => home?.change()} />
                )}
                <IconButton icon="delete-02" label={`Remove ${app.name}`} tip="Remove" className={`${barFocus} ${barRemove}`} onClick={() => void remove()} />
              </div>
              <div className={floatBar}>
                {/* Its place is kept till it is known where new files go. */}
                <Tooltip
                  side="bottom"
                  trigger={
                    <button
                      ref={(el) => void (panels.buttons.current.new = el)}
                      type="button"
                      className={`${barWord} pl-2 @max-[440px]:px-1.5 ${where ? "" : "invisible"}`}
                      aria-label={needsAccount ? undefined : "New file"}
                      aria-pressed={needsAccount ? undefined : panels.open === "new"}
                      onClick={(e) => (needsAccount ? signIn(`/apps/${id}`) : panels.press("new", e.detail))}
                    >
                      <Icon name={needsAccount ? "user" : "add-01"} />
                      <span className="@max-[440px]:hidden">{needsAccount ? "Sign in" : "New"}</span>
                    </button>
                  }
                >
                  {needsAccount ? "Sign in" : "New file"}
                </Tooltip>
              </div>
            </div>
          </div>
          {filterAt && (
            <Menu label="Filter" anchor={filterAt} align="end" width={200} onClose={() => setFilterAt(null)}>
              <MenuItem checked={!kind} onClick={() => setOnly(undefined)}>
                Everything
              </MenuItem>
              {kinds.where.length > 0 && <MenuSeparator />}
              {kinds.where.map(filterItem)}
              {kinds.folders.length > 0 && (
                <>
                  <MenuSeparator />
                  <MenuLabel>Folders</MenuLabel>
                  {kinds.folders.map(filterItem)}
                </>
              )}
            </Menu>
          )}
          {removing && (
            <ConfirmDialog
              title={removing.title}
              text={removing.text}
              action={removing.action}
              onClose={() => (removing.answer(false), setRemoving(null))}
              onConfirm={() => (removing.answer(true), setRemoving(null))}
            />
          )}
          {marquee.rect && <div className={marqueeBand} style={marquee.rect} aria-hidden />}
          <div
            ref={scroller}
            onPointerDown={(e) => {
              // The ground: not a card or another control, nor its scrollbar, nor a menu or a dialog the page has up.
              const at = e.target as Element;
              if (!e.currentTarget.contains(at) || at.closest("button, a, input, dialog, [role=menu], .select-bar") || e.clientX >= e.currentTarget.getBoundingClientRect().left + e.currentTarget.clientWidth) return;
              marquee.onPointerDown(e);
            }}
            className="absolute inset-0 overflow-y-auto [overscroll-behavior:contain] pt-[var(--header-h)] motion-safe:[transition:right_300ms_var(--kit-ease)] [.shell:has(.panel-edge[data-sizing=drag])_&]:[transition:none]" style={{ right: panels.taken }}>
          <div className="start @container relative w-full max-w-220 my-0 mx-auto pt-14 px-4 pb-[calc(var(--corner-room)_+_var(--safe-bottom))]" aria-label={app.name} role="region">
            {failed && (
              <p className={`${errorLine} start-error text-ui [&_p]:my-2 [&_p]:mx-0`} role="alert">
                {failed}
              </p>
            )}
            {listError && (
              <div className="start-error text-ui [&_p]:my-2 [&_p]:mx-0" role="alert">
                <p className={errorLine}>{own?.length ? "Some files aren't here: " : "Couldn't list the files: "}
                  {listError}</p>
                <button type="button" className={ghostButton} onClick={() => (askHostsAgain(), setRelist((n) => n + 1))}>
                  Try again
                </button>
              </div>
            )}
            {/* The list is read again: what it had stays meanwhile. */}
            {!coming && waiting.length > 0 && <Loads />}
            {/* As the tabs of the app's panel, their tint clear, for a wallpaper under it. On a phone the open search takes their room. */}
            <div className="mt-4 h-8 flex items-center justify-end gap-2">
              <div className={`flex-1 min-w-0 [--kit-hover:color-mix(in_srgb,var(--kit-ink)_8%,transparent)] ${finding ? "@max-[440px]:hidden" : ""}`}>
                <Strip
                  named
                  label={app.name}
                  tabs={[{ id: "files", fixed: true, body: <span>{filesCalled(app)}</span> }, ...(templates?.length ? [{ id: "templates", fixed: true, body: <span>Templates</span> }] : [])]}
                  value={inTemplates ? "templates" : "files"}
                  onChange={(to) => setTab(to === "templates" ? to : "files")}
                />
              </div>
              <div role="group" aria-label="Search and filter" className={floatBar}>
                {/* The search opens here, and closing it shows everything again. */}
                {finding && (
                  <input
                    autoFocus
                    type="text"
                    className="start-filter w-36 max-desk:w-24 h-7 min-w-0 m-0 py-0 px-2 border-0 rounded-full bg-transparent text-kit-ink text-ui outline-none [box-shadow:none] placeholder:text-kit-ink-2"
                    placeholder="Search"
                    aria-label={inTemplates ? "Search templates" : "Search files"}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (!escapes(e)) return;
                      e.preventDefault();
                      find(false);
                    }}
                  />
                )}
                <IconButton icon={finding ? "cancel-01" : "search-01"} label={finding ? "Close search" : "Search"} tip={finding ? "Close" : "Search"} className={barFocus} onClick={() => find(!finding)} />
                <IconButton icon="filter-horizontal" label={kind ? "Filter, on" : "Filter"} tip="Filter" disabled={inTemplates || !spots.length} data-badge={kind ? "on" : "off"} aria-haspopup="menu" aria-expanded={!!filterAt} className={barFocus} onClick={(e) => setFilterAt(filterAt ? null : e.currentTarget)} />
              </div>
            </div>
            <div role="tabpanel" aria-label={inTemplates ? "Templates" : "Files"}>
            {inTemplates ? (
              starts.length ? (
                <TemplateCards
                  app={app}
                  templates={starts}
                  live={active && !drawn}
                  disabled={busy || !where}
                  onStart={(t) =>
                    needsAccount
                      ? signIn(`/apps/${id}`)
                      : // A draft has no name till it is saved; any other file is called what it started from.
                        run(() => makeFile(app, { host: where!, folder: "", name: where === CLOUD && startsAsDraft(app) ? "" : t.name }), false, cleanAppPath(t.path))
                  }
                />
              ) : (
                <div className={alone}>
                  <p>Nothing matches.</p>
                </div>
              )
            ) : (
              <section className="start-section mt-6">
                {coming && <span role="status" aria-label="Loading files" />}
                <SkeletonReveal
                  loading={coming && !shown.length}
                  skeleton={
                    <ul className={cardGrid}>
                      {comingCards.map((w) => (
                        <li key={w}>
                          <CardSkeleton width={w} />
                        </li>
                      ))}
                    </ul>
                  }
                >
                  <ul className={cardGrid} aria-label="Files">
                    {shown.map((o) => card(app, o))}
                    {coming &&
                      shown.length > 0 &&
                      moreComing.map((w) => (
                        <li key={w} aria-hidden>
                          <SkeletonReveal loading skeleton={<CardSkeleton width={w} />}>
                            {null}
                          </SkeletonReveal>
                        </li>
                      ))}
                  </ul>
                </SkeletonReveal>
                <FileWidgets widgets={widgets} paused={false} onState={onPreview} />
                {own && (needsAccount || (shown.length === 0 && !coming)) && (
                  <div className={alone}>
                    <p>{needsAccount ? accountNeeded(app) : narrowed ? "Nothing matches." : "No files yet."}</p>
                    {!all.length && !narrowed && <Button onClick={() => (needsAccount ? signIn(`/apps/${id}`) : panels.show("new"))}>{needsAccount ? "Sign in" : "New"}</Button>}
                  </div>
                )}
                {chosen.length > 0 && !marquee.rect && (
                  // The selection's bar, as Home's is: over the picked cards, how many, a
                  // hairline, and what happens to them together.
                  <SelectBar under={() => bar.current} ids={chosen.map((o) => o.entry.address)} find={(address) => pane.current?.querySelector(`[${WIDGET_SLOT}="${CSS.escape(address)}"]`) ?? null}>
                    <span className={selectCount} role="status">
                      {chosen.length} selected
                    </span>
                    <span className={selectLine} />
                    <button type="button" className={selectAct} aria-label="Move" aria-haspopup="menu" onClick={(e) => setMenu(menu && !menu.file ? null : { anchor: e.currentTarget })}>
                      <Icon name="folder-01" />
                      <span>Move</span>
                    </button>
                    <IconButton label="Delete" tip="Delete" icon="delete-02" className="danger" onClick={() => setDeleting(chosen)} />
                    <span className={selectLine} />
                    <IconButton label="Deselect" tip="Deselect" icon="cancel-01" onClick={() => setPicked(new Set())} />
                  </SelectBar>
                )}
                {renaming && (
                  <LazyPart name="rename" title="The dialog" onFail={() => setRenaming(null)}>
                    <RenameDialog name={renaming.entry.name} onClose={() => setRenaming(null)} onRename={(name) => (setFailed(null), change(renaming, "rename", { name }).finally(() => setRelist((n) => n + 1)))} />
                  </LazyPart>
                )}
                {menu?.file && (
                  <Menu label={menu.file.entry.name} anchor={menu.anchor} align="end" onClose={() => setMenu(null)}>
                    {menu.file.file.draft && menu.file.file.liveWorker && (
                      <MenuItem
                        icon="folder-01"
                        onClick={() => {
                          const target = menu.file!;
                          act(saveFile(app, target.file.liveWorker!, { name: target.entry.name !== "Untitled" ? savedName(target.file) : app.name }));
                        }}
                      >
                        Save to Drive…
                      </MenuItem>
                    )}
                    <MenuItem icon={picked.has(menu.file.entry.address) ? "cancel-01" : "cursor-02"} onClick={() => choose(menu.file!.entry.address)}>
                      {picked.has(menu.file.entry.address) ? "Deselect" : "Select"}
                    </MenuItem>
                    <MenuItem icon="share-03" onClick={() => act(change(menu.file!, "share"))}>
                      Share
                    </MenuItem>
                    {canRename(menu.file.file) && (
                      <MenuItem icon="pencil-edit-02" onClick={() => setRenaming(menu.file!)}>
                        Rename
                      </MenuItem>
                    )}
                    <MenuSub icon="folder-01" label="Move to folder">
                      {places((folder) => act(change(menu.file!, "move", { folder })), menu.file.file.draft ? undefined : menu.file.entry.folder)}
                    </MenuSub>
                    <MenuSeparator />
                    <MenuItem icon="delete-02" danger onClick={() => setDeleting([menu.file!])}>
                      Delete
                    </MenuItem>
                  </Menu>
                )}
                {deleting && (
                  <ConfirmDialog
                    {...deleteAsk(deleting.map((o) => o.file))}
                    busy="Deleting…"
                    onClose={() => setDeleting(null)}
                    onConfirm={() =>
                      each(deleting, (o) => change(o, "delete", deleteGuards(o.file)))
                        .catch((e: unknown) => setFailed(why(e)))
                        .then(() => {
                          setDeleting((now) => (now === deleting ? null : now));
                          setRelist((n) => n + 1);
                        })
                    }
                  />
                )}
                {menu && !menu.file && (
                  <Menu label="Move to folder" anchor={menu.anchor} onClose={() => setMenu(null)}>
                    {places((folder) => act(each(chosen, (o) => change(o, "move", { folder }))))}
                  </Menu>
                )}
              </section>
            )}
            </div>
          </div>
          </div>
          {!onPick && (
            <AccountButton className="absolute z-1 left-4 bottom-[calc(14px_+_var(--safe-bottom))]" away={navOpen} onHome={false} />
          )}
          <PanelCard
            panels={panels}
            about={{ cover: <AppCover app={app}><span className="absolute inset-0 grid place-items-center [--icon:72px]"><AppIcon name={app.name} icon={app.icon} appKey={app.key} /></span></AppCover>, name: <AppName name={app.name} did={app.bundleId} />, about: <AppBy app={app} /> }}
            items={appPanels}
          />
          </>
        )
      )}
    </div>
  );
}
