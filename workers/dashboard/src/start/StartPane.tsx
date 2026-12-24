import { lazy, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, useNavigate } from "react-router";
import { AppIcon } from "../components/AppIcon";
import { Button, IconButton, ghostButton } from "../components/Button";
import { Menu, MenuItem, MenuSeparator, MenuSub } from "../components/Menu";
import { HostIcon } from "../components/Glyph";
import { Icon } from "../components/Icon";
import { Skeleton, SkeletonWait } from "../components/SkeletonReveal";
import { FileWidgets, WIDGET_SLOT, type FileWidget, type WidgetState } from "../components/FileWidgets";
import { ago } from "alto-ui/ago";
import { asQueued, downloadApp, getApp, isDevBuild, onAppsChanged, type InstalledApp } from "../lib/apps";
import { loadOwnFiles, ownFolders, startLists, type Own, type OwnFiles } from "../lib/app-files";
import { canRename, changeFile } from "../lib/change-file";
import { filesUnread, useAccount } from "../lib/cloud";
import { DEVICE, hostInSentence, keepsFilesOnHosts, liveFileForLiveWorker, newOf, newPlace, openApp, openHomeFile, openMakesFile } from "../lib/files";
import { deleteAsk, deleteGuards } from "../lib/delete-question";
import { ConfirmDialog } from "../components/HomeSheets";
import { RenameDialog } from "../components/RenameDialog";
import { SelectBar, selectAct, selectCount, selectLine } from "../components/SelectBar";
import { PinButton } from "../components/PinButton";
import { setPinned, usePinned } from "../lib/pinned";
import { noteAppOpened } from "../lib/opened-apps";
import { onLiveFilesChanged } from "../lib/live-files";
import { onHostsChanged } from "../lib/live-workers/saved-hosts";
import { accountNeeded, pickFiles, saveFile } from "../lib/picker";
import { signIn } from "../lib/sign-in";
import { askHostsAgain } from "../lib/live-workers/hosts";
import { CLOUD } from "../lib/live-workers/model";
import { launch, markOpenStart } from "../lib/sandbox";
import { frameAllowFor, grantsOf } from "../lib/permissions";
import { appManifest } from "../lib/hosted";
import { ready } from "../lib/opening";
import { publisherLabel } from "../lib/publisher";
import { forkRefusal } from "../lib/fork";
import { useFiles } from "../lib/use-files";
import { LazyPart } from "../components/ErrorBoundary";
import { useAddMenu } from "../components/NewApp";
import { closeTab, replaceTab, setTabInfo } from "../lib/tabs";
import { renameScreen } from "../lib/windows";
import { tabAt } from "../lib/file-addresses";
import { startAppId } from "../lib/tab-ids";
import type { LiveFile } from "../lib/live-files";
import { errorLine, appMessage, appPane, appLoading, appStage, appFrame } from "../components/looks";

const AppInfo = lazy(() => import("../components/AppInfo").then((m) => ({ default: m.AppInfo })));

/**
 * An app's own start page (alto.startPage): the app itself, run without a file. It lists its files and asks the
 * shell to open or make one, which opens in a tab of its own; this one stays, the app's home.
 */
function OwnStart({ id, app }: { id: string; app: InstalledApp }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const build = app.bundleHash ?? app.hash;
  useEffect(() => {
    const iframe = frame.current;
    if (!iframe) return;
    setLoaded(false);
    setProblem(null);
    let cancelled = false;
    let stop: (() => void) | undefined;
    void grantsOf(app.bundleId).then((grants) => {
      if (cancelled) return;
      iframe.allow = frameAllowFor(app.permissions, grants, app.apis);
      stop = launch(iframe, app, { onError: setProblem, onAppLoaded: () => setLoaded(true), onHide: () => setLoaded(false) });
    });
    return () => {
      cancelled = true;
      stop?.();
    };
    // The build it runs: an update starts it over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.id, build]);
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

/** The files get a filter past this many. */
const FILTER_FROM = 10;

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * A file-based app's start page: what the app opens on from Home or Apps
 * when none of its files is open. The shell draws it, so apps need nothing: the app, Open… (the shell's
 * dialog, which has New in it) or, where new files go to this device, New, and every file of the app on every host and here as a grid of cards: its home file,
 * the ones opened on this device (newest first) and the rest by name. Picking or making one turns this
 * tab into the file, in its place. Under the pointer a card has a box to select it and More: Share, Rename, Move to
 * folder and Delete (which asks first), as the Files app does them; selected cards are moved or deleted together, from the bar that shows
 * then. `onPick`: the page is shown outside a tab (Developer's preview), which gets the
 * file picked instead. An app that draws its own start page (alto.startPage) runs here instead, without a file, unless it
 * has nowhere for one signed out.
 */
export function StartPane({ id, active, side, onPick }: { id: string; active: boolean; side?: boolean; onPick?: (file: string) => void }) {
  const appId = startAppId(id);
  const [app, setApp] = useState<InstalledApp | null | undefined>(undefined);
  const [own, setOwn] = useState<Own[] | undefined>(undefined);
  const [listError, setListError] = useState<string | null>(null);
  /** The hosts still being asked, once the others' files show. */
  const [waiting, setWaiting] = useState<string[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** It didn't go straight to a new file (below), or that came to nothing: the page is what there is to see. */
  const [stays, setStays] = useState(false);
  const [where, setWhere] = useState<string | undefined>(undefined);
  const [filter, setFilter] = useState("");
  const [relist, setRelist] = useState(0);
  /** The selected files, by address. */
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  /** The More that is open: a file's, or (no file) the selection's Move. */
  const [menu, setMenu] = useState<{ anchor: HTMLElement; file?: Own } | null>(null);
  /** The file Rename's dialog is for (components/RenameDialog.tsx). */
  const [renaming, setRenaming] = useState<Own | null>(null);
  const [folders, setFolders] = useState<{ id: string; path: string }[]>([]);
  /** The files Delete was pressed on: the question it asks first is up. */
  const [deleting, setDeleting] = useState<Own[] | null>(null);
  /** The pinned files (lib/pinned.ts): each stands in the sidebar's Pinned. */
  const pins = usePinned();
  /** The app's own menu, beside Open…: what Home's menu has for the app (App info, Download, Fork…). */
  const [appMenu, setAppMenu] = useState<HTMLElement | null>(null);
  const [info, setInfo] = useState(false);
  const infoFiles = useFiles(info);
  const add = useAddMenu();
  const account = useAccount();
  const navigate = useNavigate();
  const pane = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const read = () => void getApp(appId).then((a) => setApp(a ? asQueued(a) : null));
    read();
    return onAppsChanged(read);
  }, [appId]);

  useEffect(() => {
    if (!app || onPick) return;
    setTabInfo(id, {
      name: app.name,
      icon: app.icon,
      appKey: app.key,
      dev: isDevBuild(app),
      title: `${app.name}\nPick a file, or make one`,
    });
  }, [id, app]);

  // A late Store icon changes the record, but the same build still lists the same files.
  const build = app?.bundleHash ?? app;
  const user = account.status === "signed-in" ? account.user.id : account.status;
  useEffect(() => {
    if (!app) return;
    let run = 0;
    const load = () => {
      const mine = ++run;
      // The files on the hosts that answered open while another is asked, and when it doesn't answer; the page says so.
      const show = ({ own: files, missing, loading }: OwnFiles) => {
        if (mine !== run) return;
        // What an earlier list had from a host still being asked stays meanwhile.
        setOwn((now) => [...files, ...(now ?? []).filter((o) => loading.includes(o.file.host))]);
        setWaiting(loading);
        setListError(missing.length ? filesUnread(missing).message : null);
      };
      const place = newPlace(app).then((at) => (mine === run && setWhere(at), at));
      void Promise.all([loadOwnFiles(app, show), place]).then(
        ([all]) => {
          if (mine !== run) return;
          show(all);
          // One that is gone (deleted, or renamed: its address changed) is no longer selected.
          setPicked((now) => new Set(all.own.flatMap((o) => (now.has(o.entry.address) ? [o.entry.address] : []))));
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

  const description = useMemo(() => (app ? appManifest(app).description : undefined), [app]);
  /** Who the app is by, as its tab says it, to start a line: "By alto-os.com ✓". */
  const by = useMemo(() => (app ? publisherLabel(app).text.replace(/^by /, "By ") : undefined), [app]);
  // The home file, then the ones opened here, newest first, then the rest by name.
  const all = useMemo(() => {
    const { recent, all: named } = startLists(own ?? []);
    const opened = (o: Own) => o.entry.openedAt ?? 0;
    return [...new Set([...named.filter((o) => o.file.home), ...recent, ...[...named].sort((a, b) => opened(b) - opened(a))])];
  }, [own]);
  const q = filter.trim().toLowerCase();
  const shown = all.length > FILTER_FROM && q ? all.filter((o) => [o.entry.name, o.entry.folder].some((s) => s.toLowerCase().includes(q))) : all;

  // On its start page, the app is open: it is in the sidebar's Recents (lib/opened-apps.ts), however the page was come to.
  const here = app?.id;
  useEffect(() => {
    if (active && here && !onPick) noteAppOpened(here);
  }, [active, here, onPick]);

  // Each card shows its file itself, small and read-only, as a widget on Home does (components/FileWidgets.tsx): only
  // the cards in view or near it, so a long list runs a few frames, not one a file. And only while the page is shown:
  // a start tab is never put to sleep as an app's is (lib/tabs.ts), so its frames would run for as long as it is open.
  const [near, setNear] = useState<ReadonlySet<string>>(new Set());
  const [previews, setPreviews] = useState<Record<string, WidgetState | undefined>>({});
  const onPreview = useCallback((key: string, state: WidgetState | undefined) => setPreviews((was) => (was[key] === state ? was : { ...was, [key]: state })), []);
  const addresses = shown.map((o) => o.entry.address).join("\n");
  useEffect(() => {
    const root = pane.current;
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

  // Shown: the home file has focus, else the first file, so Enter opens it.
  const focused = useRef(false);
  const autoOpened = useRef(false);
  useEffect(() => {
    if (!active || !own || focused.current || busy) return;
    if (pane.current?.contains(document.activeElement) || document.querySelector("dialog[open]")) return;
    focused.current = true;
    (pane.current?.querySelector<HTMLElement>(".start-card[data-home]") ?? pane.current?.querySelector<HTMLElement>(".start-card[data-file]"))?.focus({ preventScroll: true });
  }, [active, own, busy]);

  // Signed out, an app that keeps its files on hosts alone has nowhere for one: the page says so, with Sign in, which comes
  // back here.
  const needsAccount = !!app && where === DEVICE && account.status === "signed-out" && keepsFilesOnHosts(app);

  // Opened with no files yet, on any host, an app whose files start as drafts (drafts.ts) goes straight to a new one.
  // Only for the first list this page gets: deleting the last file here leaves the page as it is.
  useEffect(() => {
    if (!active || onPick || !app || !own || waiting.length || busy || autoOpened.current) return;
    if (needsAccount) return setStays(true);
    autoOpened.current = true;
    // One that isn't file-based is here only for want of an account (files.ts newFile): with one, it opens as Home opens it.
    if (!app.extension) return run(async () => (await openApp(app.id)) ?? null);
    // `listError`: a host didn't answer, and may have some.
    if (!own.length && !listError && openMakesFile(app) && (where === CLOUD || where === DEVICE)) run(() => newOf(app));
    else setStays(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, onPick, app, own, waiting, busy, needsAccount]);

  const settled = (!app?.startPage || needsAccount) && (stays || !!own?.length || !!listError || app === null);
  useEffect(() => {
    if (settled) return ready(id);
  }, [id, settled]);

  /** This tab becomes the file, where it is: its tab, the side window, the URL. */
  const become = (file: string) => {
    // Signed out meanwhile: this page is what there is.
    if (file === id) return setBusy(false), setStays(true);
    if (onPick) {
      setBusy(false);
      return onPick(file);
    }
    markOpenStart();
    renameScreen(id, file);
    replaceTab(id, file);
    if (tabAt(window.location.pathname)?.id === id) navigate(`/apps/${file}`, { replace: true });
  };

  const run = (open: () => Promise<string | null>) => {
    setBusy(true);
    setFailed(null);
    open().then(
      (file) => (file ? become(file) : (setBusy(false), setStays(true))),
      (e) => {
        setStays(true);
        setFailed(why(e));
        setBusy(false);
      },
    );
  };

  /** Rename, move, delete or share, as the Files app does them to a file (src/lib/files-app.ts); then the files are listed again. */
  const change = (o: Own, op: "rename" | "move" | "delete" | "share", more: Record<string, unknown> = {}) => changeFile(o.file, op, more);
  const act = (jobs: Promise<unknown>) => {
    setFailed(null);
    void jobs.catch((e: unknown) => setFailed(why(e))).then(() => setRelist((n) => n + 1));
  };
  const chosen = all.filter((o) => picked.has(o.entry.address));
  /** The selected files, one after another; the first that fails says why. */
  const each = (job: (o: Own) => Promise<unknown>) => act(chosen.reduce((done, o) => done.then(() => job(o)), Promise.resolve<unknown>(undefined)));
  const newOne = (a: InstalledApp) => run(() => newOf(a));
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
   * as the page's title. Under the pointer, and while it is selected or its menu is open, it has a box to select it
   * and More.
   */
  const card = (a: InstalledApp, o: Own) => {
    const address = o.entry.address;
    const selected = picked.has(address);
    const preview = previews[address];
    const can = !o.file.install && !!(o.file.liveFile || o.file.liveWorker);
    return (
      // A card: a tile with the file as a page on it, over the file's name and where it is. Under the pointer, and
      // while it is selected or its menu is open, it has a box to select it and More in the tile's top corners.
      <li key={address} className="start-item relative grid gap-0.5 text-center [&:is(:hover,_:focus-within,_[data-selected],_[data-menu])_:is(.start-pick,_.start-more,_.start-pin)]:opacity-100" data-selected={selected ? "" : undefined} data-menu={menu?.file === o ? "" : undefined}>
        <button type="button" className="start-card w-full h-auto block p-0 [border:none] rounded-xl [background:none] text-foreground [font-family:inherit] text-[length:inherit] [font-weight:inherit] [font-style:inherit] leading-[inherit] text-center [outline:none] cursor-pointer [button&:disabled]:opacity-60 disabled:cursor-default" data-file="" data-home={o.file.home ? "" : undefined} disabled={busy} aria-label={`Open ${o.entry.name}`} onClick={() => run(() => openHomeFile(o.file))}>
          {/* The tile: a soft ground the page stands on, which runs off its bottom edge. Its tone deepens under the
             pointer and for the focused card, the one Enter opens. */}
          <span className="start-sheet relative aspect-[7/5] mb-2 pt-[11%] px-[19%] pb-0 flex overflow-hidden rounded-[22px] bg-muted [transition:background-color_150ms_ease-out] [.start-item:is(:hover,_:focus-within,_[data-menu])_&]:bg-hover [&.start-sheet]:[.start-item[data-selected]_&]:bg-accent-soft outline outline-border [.start-item[data-selected]_&]:outline-2 [.start-item[data-selected]_&]:outline-foreground" {...{ [WIDGET_SLOT]: address }}>
            {can && preview !== "failed" ? (
              // Until the file shows over it; its shimmer would go on in a page nobody sees.
              active && !preview && <span className="absolute inset-0 grid [&>.skeleton]:h-full"><Skeleton width="100%" radius={0} /></span>
            ) : (
              <>
              {/* The page: the file's name as its title, and its app's icon small under it. */}
              <span className="start-page [--icon:16px] flex-1 min-w-0 flex flex-col items-start gap-2 pt-3 px-3 pb-0 rounded-[var(--radius-md)_var(--radius-md)_0_0] bg-background text-left [transition:translate_250ms_cubic-bezier(0.22,1,0.36,1)] [button.start-card:hover:not(:disabled)_&]:[translate:0_-2px] [&_.icon-tile]:flex-none [&_.icon-tile]:rounded-[24%] motion-reduce:[transition:none]!">
                <span className="start-page-title max-w-full [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden wrap-anywhere text-[length:15px] leading-[19px] font-book tracking-[-0.01em]">{o.entry.name}</span>
                <AppIcon name={a.name} icon={a.icon} appKey={a.key} />
              </span>
              </>
            )}
            {o.file.draft ? (
              <span className="start-home absolute z-1 top-2 left-2 py-px px-1.5 rounded-full bg-background text-[length:11px] text-muted-foreground">Draft</span>
            ) : (
              o.file.home && <span className="start-home absolute z-1 top-2 left-2 py-px px-1.5 rounded-full bg-background text-[length:11px] text-muted-foreground">Home</span>
            )}
          </span>
        </button>
        <label className="start-pick absolute z-1 top-2 opacity-0 [transition:opacity_150ms_ease-out] [.start-grid[data-picking]_&]:opacity-100 left-2 w-5 h-5 grid place-items-center border border-border rounded-full bg-background text-transparent cursor-pointer [&_input]:absolute [&_input]:inset-0 [&_input]:m-0 [&_input]:opacity-0 [&_input]:cursor-pointer [.start-item[data-selected]_&]:border-foreground [.start-item[data-selected]_&]:bg-foreground [.start-item[data-selected]_&]:text-background [&.start-pick]:no-hover:opacity-100" title={selected ? "Deselect" : "Select"}>
          <input
            type="checkbox"
            aria-label={`Select ${o.entry.name}`}
            checked={selected}
            onChange={(e) => setPicked((now) => new Set(e.target.checked ? [...now, address] : [...now].filter((x) => x !== address)))}
          />
          <Icon name="tick-02" size={12} />
        </label>
        {/* Pin, beside More, and shown only with it: a pinned card at rest has nothing on it, as the others. */}
        <PinButton className="start-pin absolute z-1 top-2 right-10 opacity-0 focus-visible:opacity-100 [transition:opacity_150ms_ease-out] no-hover:opacity-100" pinned={pins.includes(o.file.key)} name={o.entry.name} onChange={(on) => setPinned(o.file.key, on)} />
        <IconButton
          className="start-more [button&]:absolute [button&]:z-1 top-2 [button&]:opacity-0 [button&]:[transition:opacity_150ms_ease-out] right-2 [button&]:bg-background no-hover:[button&]:opacity-100"
          size="sm"
          icon="more-horizontal"
          label={`More for ${o.entry.name}`}
          tip="More"
          aria-haspopup="menu"
          aria-expanded={menu?.file === o}
          onClick={(e) => setMenu(menu?.file === o ? null : { anchor: e.currentTarget, file: o })}
        />
        <span className="start-card-name block py-0 px-1 overflow-hidden text-ellipsis whitespace-nowrap text-ui leading-[20px]">{o.entry.name}</span>
        {/* Where it is, as a small picture (the cloud, this device, another host: its name is the picture's label),
           then its folder and when it was opened here. */}
        <span className="start-card-meta flex items-center justify-center gap-1 min-w-0 py-0 px-1 text-caption text-muted-foreground [&_svg]:flex-none">
          {!o.file.draft && (
            <span className="flex-none grid" role="img" aria-label={o.entry.host} title={o.entry.host}>
              <HostIcon host={o.file.host} size={14} />
            </span>
          )}
          <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
            {[o.file.draft && "Draft", !o.file.draft && o.entry.folder, o.entry.shared && "Shared", o.entry.openedAt !== undefined && ago(o.entry.openedAt)].filter(Boolean).join(" · ")}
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

  return (
    // The page outside a tab (Developer's preview): it fills the stage.
    <div ref={pane} className={`${onPick ? "start-inline flex-1 min-h-0 bg-background" : appPane} start-pane overflow-y-auto [overscroll-behavior:contain] ${active ? " active [&:is(.home-tab,_.app-tab)]:bg-selected [.app-host.active_&.app-pane]:visible" : ""}${side ? " side" : ""}`} data-app-id={id} inert={!active} onKeyDown={onKeyDown}>
      {app === null ? (
        <div className={appMessage}>
          <p>This app is no longer here.</p>
          <Link className={ghostButton} to="/" onClick={() => closeTab(id)}>
            Close tab
          </Link>
        </div>
      ) : app?.startPage && !needsAccount ? (
        <OwnStart id={id} app={app} />
      ) : (
        app && (
          <div className="start @container relative w-full max-w-220 my-0 mx-auto pt-8 px-4 pb-[calc(32px_+_var(--safe-bottom))]" aria-label={app.name} role="region">
            {/* The app as a store page heads one: its icon on a bordered tile, its name over one muted line (who it is
               by, then what it is), and the page's button at the right end, level with them. */}
            <header className="start-head [--icon:40px] flex items-center gap-4 @max-[481px]:flex-wrap">
              <span className="start-icon flex-none grid place-items-center size-16 rounded-[18px] border border-border bg-background [&_.icon-tile.monogram]:text-[length:18px]">
                <AppIcon name={app.name} icon={app.icon} appKey={app.key} />
              </span>
              <div className="start-title flex-1 min-w-0 [&_h1]:m-0 [&_h1]:text-[length:22px] [&_h1]:leading-[28px] [&_h1]:font-book [&_h1]:tracking-[-0.01em] @max-[481px]:basis-[calc(100%_-_80px)]">
                <h1>{app.name}</h1>
                <p className="start-desc mt-0.5 mx-0 mb-0 text-muted-foreground text-ui leading-[1.45] line-clamp-1 @max-[481px]:line-clamp-2" title={description}>
                  {[by, description].filter(Boolean).join(" · ")}
                </p>
              </div>
              {/* On a phone or in a narrow side window, on a line of its own below the title. */}
              <div className="start-actions flex flex-none items-center gap-2 @max-[481px]:basis-full @max-[481px]:flex-row-reverse @max-[481px]:justify-end">
                {/* The app's own menu, before the button, as a store page has it. */}
                <IconButton icon="more-horizontal" label={`More for ${app.name}`} tip="More" aria-haspopup="menu" aria-expanded={!!appMenu} onClick={(e) => setAppMenu(appMenu ? null : e.currentTarget)} />
                {/* One button: Open…, whose dialog has New in it. That dialog has hosts' files alone, so where new files go
                   to this device (signed out, or an app with no files on hosts) it is New. Its place is kept till that is known. */}
                <Button className={where ? undefined : "invisible"} disabled={busy} onClick={() => (needsAccount ? signIn(`/apps/${id}`) : where === DEVICE ? newOne(app) : openOne(app))}>
                  {needsAccount ? "Sign in" : where === DEVICE ? "New" : "Open…"}
                </Button>
              </div>
            </header>
            {appMenu && (
              <Menu label={app.name} anchor={appMenu} align="end" onClose={() => setAppMenu(null)}>
                <MenuItem icon="information-circle" onClick={() => setInfo(true)}>
                  App info
                </MenuItem>
                {/* An app from a website has no file to save or fork. */}
                {!app.remote && (
                  <>
                    <MenuSeparator />
                    <MenuItem icon="download-01" onClick={() => void downloadApp(app.id).catch((e: unknown) => setFailed(why(e)))}>
                      Download
                    </MenuItem>
                    {!forkRefusal(app) && (
                      <MenuItem icon="git-fork" onClick={() => void add.fork(app).catch((e: unknown) => setFailed(why(e)))}>
                        Fork…
                      </MenuItem>
                    )}
                  </>
                )}
              </Menu>
            )}
            {info && (
              <LazyPart>
                <AppInfo
                  app={app}
                  onClose={() => setInfo(false)}
                  onOpen={() => setInfo(false)}
                  onFork={forkRefusal(app) ? undefined : () => (setInfo(false), void add.fork(app).catch((e: unknown) => setFailed(why(e))))}
                  files={{ tree: infoFiles, onOpen: (f) => (setInfo(false), run(() => openHomeFile(f))), onNew: () => (setInfo(false), newOne(app)) }}
                />
              </LazyPart>
            )}
            {failed && (
              <p className={`${errorLine} [.popover.tab-tools_&]:m-1 [.popover.tab-tools_&]:rounded-sm [.popover.tab-tools_&]:text-danger [.popover.tab-tools_&]:bg-danger-soft start-error text-ui [&_p]:my-2 [&_p]:mx-0`} role="alert">
                {failed}
              </p>
            )}
            {listError && (
              <div className="start-error text-ui [&_p]:my-2 [&_p]:mx-0" role="alert">
                <p className={`${errorLine} [.popover.tab-tools_&]:m-1 [.popover.tab-tools_&]:rounded-sm [.popover.tab-tools_&]:text-danger [.popover.tab-tools_&]:bg-danger-soft`}>{own?.length ? "Some files aren't here: " : "Couldn't list the files: "}
                  {listError}</p>
                <button type="button" className={ghostButton} onClick={() => (askHostsAgain(), setRelist((n) => n + 1))}>
                  Try again
                </button>
              </div>
            )}
            {own && waiting.length > 0 && (
              <p className="start-waiting mt-6 mx-0 mb-0 text-ui text-muted-foreground" role="status">
                Loading files on {new Intl.ListFormat("en").format(waiting.map(hostInSentence))}…
              </p>
            )}
            {!own ? (
              !listError && (
              // The files' cards, on their way.
              <SkeletonWait label="Loading files" className="start-section mt-6 [&_h2]:m-0 [&_h2]:text-caption [&_h2]:font-book [&_h2]:text-muted-foreground [&>h2]:mb-1.5">
                {/* The files, as cards side by side: as many as fit, two across on a phone. */}
                <ul className="start-grid list-none m-0 p-0 grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-[24px_16px] start-skeleton [&>li]:grid [&>li]:justify-items-center [&>li]:gap-2 [&>li>.skeleton:first-child]:h-auto [&>li>.skeleton:first-child]:aspect-[7/5]">
                  {[88, 64, 104, 72].map((w) => (
                    <li key={w}>
                      <Skeleton width="100%" radius="var(--radius-xl)" />
                      <Skeleton width={w} />
                      <Skeleton width={w * 0.7} />
                    </li>
                  ))}
                </ul>
              </SkeletonWait>
              )
            ) : (
              <section className="start-section mt-6 [&_h2]:m-0 [&_h2]:text-caption [&_h2]:font-book [&_h2]:text-muted-foreground [&>h2]:mb-1.5" aria-labelledby={`${id}-all`}>
                <div className="start-section-head mb-1.5 flex items-center justify-between gap-3 min-h-7">
                  <h2 id={`${id}-all`}>Files</h2>
                  {all.length > FILTER_FROM && <input type="search" className="start-filter w-[min(220px,50%)] h-7 text-ui" placeholder="Filter…" aria-label="Filter files" value={filter} onChange={(e) => setFilter(e.target.value)} />}
                </div>
                <ul className="start-grid list-none m-0 p-0 grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-[24px_16px]" aria-label="Files" data-picking={picked.size ? "" : undefined}>
                  {shown.map((o) => card(app, o))}
                </ul>
                <FileWidgets widgets={widgets} paused={false} onState={onPreview} />
                {(needsAccount || (shown.length === 0 && !waiting.length)) && <p className="start-empty mt-4 mx-0 mb-0 text-muted-foreground text-ui">{needsAccount ? accountNeeded(app) : all.length ? "Nothing matches." : "No files yet."}</p>}
                {chosen.length > 0 && (
                  // The selection's bar, as Home's is (components/SelectBar.tsx): over the picked cards, how many, a
                  // hairline, and what happens to them together.
                  <SelectBar ids={chosen.map((o) => o.entry.address)} find={(address) => pane.current?.querySelector(`[${WIDGET_SLOT}="${CSS.escape(address)}"]`) ?? null}>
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
                {renaming && <RenameDialog name={renaming.entry.name} onClose={() => setRenaming(null)} onRename={(name) => act(change(renaming, "rename", { name }))} />}
                {menu?.file && (
                  <Menu label={menu.file.entry.name} anchor={menu.anchor} align="end" onClose={() => setMenu(null)}>
                    {menu.file.file.draft && menu.file.file.liveWorker && (
                      <MenuItem
                        icon="folder-01"
                        onClick={() => {
                          const target = menu.file!;
                          act(saveFile(app, target.file.liveWorker!, { name: target.entry.name !== "Untitled" ? target.entry.name : app.name }));
                        }}
                      >
                        Save to Drive…
                      </MenuItem>
                    )}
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
                      deleting
                        .reduce((done, o) => done.then(() => change(o, "delete", deleteGuards(o.file))), Promise.resolve<unknown>(undefined))
                        .catch((e: unknown) => setFailed(why(e)))
                        .then(() => {
                          setDeleting(null);
                          setRelist((n) => n + 1);
                        })
                    }
                  />
                )}
                {menu && !menu.file && (
                  <Menu label="Move to folder" anchor={menu.anchor} onClose={() => setMenu(null)}>
                    {places((folder) => each((o) => change(o, "move", { folder })))}
                  </Menu>
                )}
              </section>
            )}
          </div>
        )
      )}
    </div>
  );
}
