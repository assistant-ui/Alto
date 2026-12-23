import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, useNavigate } from "react-router";
import { AppIcon } from "../components/AppIcon";
import { Button, IconButton, ghostButton } from "../components/Button";
import { Menu, MenuItem, MenuSeparator, MenuSub } from "../components/Menu";
import { Icon } from "../components/Icon";
import { Skeleton, SkeletonWait } from "../components/SkeletonReveal";
import { ago } from "alto-ui/ago";
import { asQueued, getApp, isDevBuild, onAppsChanged, type InstalledApp } from "../lib/apps";
import { loadOwnFiles, ownFolders, startLists, type Own, type OwnFiles } from "../lib/app-files";
import { filesChange } from "../lib/files-app";
import { filesUnread, useAccount } from "../lib/cloud";
import { DEVICE, hostInSentence, hostLabel, liveFileForLiveWorker, newOf, newPlace, openHomeFile, openMakesFile } from "../lib/files";
import { deleteAsk, deleteGuards } from "../lib/delete-question";
import { ConfirmDialog } from "../components/HomeSheets";
import { onLiveFilesChanged } from "../lib/live-files";
import { onHostsChanged } from "../lib/live-workers/saved-hosts";
import { classesOf, pickFiles, saveFile } from "../lib/picker";
import { askHostsAgain } from "../lib/live-workers/hosts";
import { CLOUD } from "../lib/live-workers/model";
import { eraseAppData, launch, markOpenStart, openHistory, openShare } from "../lib/sandbox";
import { frameAllowFor, grantsOf } from "../lib/permissions";
import { appManifest } from "../lib/hosted";
import { ready } from "../lib/opening";
import { closeTab, replaceTab, setTabInfo } from "../lib/tabs";
import { renameScreen } from "../lib/windows";
import { tabAt } from "../lib/file-addresses";
import { startAppId } from "../lib/tab-ids";
import { errorLine, appMessage, appPane, appLoading, appStage, appFrame } from "../components/looks";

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
 * when none of its files is open. The shell draws it, so apps need nothing: the app, New file and
 * Open… (the shell's dialogs), and every file of the app on every host and here as a grid of cards: New first, then
 * its home file, the ones opened on this device (newest first) and the rest by name. Picking or making one turns this
 * tab into the file, in its place. Under the pointer a card has a box to select it and More: Share, Rename, Move to
 * folder and Delete (which asks first), as the Files app does them; selected cards are moved or deleted together, from the bar that shows
 * then. `onPick`: the page is shown outside a tab (Developer's preview), which gets the
 * file picked instead. An app that draws its own start page (alto.startPage) runs here instead, without a file.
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
  /** The file being renamed, and the name typed so far. */
  const [renaming, setRenaming] = useState<{ address: string; name: string } | null>(null);
  const [folders, setFolders] = useState<{ id: string; path: string }[]>([]);
  /** The files Delete was pressed on: the question it asks first is up. */
  const [deleting, setDeleting] = useState<Own[] | null>(null);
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
  // The home file, then the ones opened here, newest first, then the rest by name.
  const all = useMemo(() => {
    const { recent, all: named } = startLists(own ?? []);
    const opened = (o: Own) => o.entry.openedAt ?? 0;
    return [...new Set([...named.filter((o) => o.file.home), ...recent, ...[...named].sort((a, b) => opened(b) - opened(a))])];
  }, [own]);
  const q = filter.trim().toLowerCase();
  const shown = all.length > FILTER_FROM && q ? all.filter((o) => [o.entry.name, o.entry.folder].some((s) => s.toLowerCase().includes(q))) : all;

  // Shown: the home file has focus, else the first file, so Enter opens it.
  const focused = useRef(false);
  const autoOpened = useRef(false);
  useEffect(() => {
    if (!active || !own || focused.current || busy) return;
    if (pane.current?.contains(document.activeElement) || document.querySelector("dialog[open]")) return;
    focused.current = true;
    (pane.current?.querySelector<HTMLElement>(".start-card[data-home]") ?? pane.current?.querySelector<HTMLElement>(".start-card[data-file]"))?.focus({ preventScroll: true });
  }, [active, own, busy]);

  // Opened with no files yet, on any host, an app whose files start as drafts (drafts.ts) goes straight to a new one.
  // Only for the first list this page gets: deleting the last file here leaves the page as it is.
  useEffect(() => {
    if (!active || onPick || !app || !own || waiting.length || busy || autoOpened.current) return;
    autoOpened.current = true;
    // `listError`: a host didn't answer, and may have some.
    if (!own.length && !listError && openMakesFile(app) && (where === CLOUD || where === DEVICE)) run(() => newOf(app));
    else setStays(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, onPick, app, own, waiting, busy]);

  const settled = !app?.startPage && (stays || !!own?.length || !!listError || app === null);
  useEffect(() => {
    if (settled) return ready(id);
  }, [id, settled]);

  /** This tab becomes the file, where it is: its tab, the side window, the URL. */
  const become = (file: string) => {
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
  const change = (o: Own, op: "rename" | "move" | "delete" | "share", more: Record<string, unknown> = {}) =>
    filesChange(
      o.file.app.bundleId,
      { op, key: o.file.key, from: o.entry.name, ...more },
      {
        erase: eraseAppData,
        share: openShare,
        history: openHistory,
        open: () => {},
        askFork: async () => false,
        // The page asked already, of every file selected, and says so (deleteGuards).
        askGone: async () => true,
      },
      true,
    );
  const act = (jobs: Promise<unknown>) => {
    setFailed(null);
    void jobs.catch((e: unknown) => setFailed(why(e))).then(() => setRelist((n) => n + 1));
  };
  const chosen = all.filter((o) => picked.has(o.entry.address));
  /** The selected files, one after another; the first that fails says why. */
  const each = (job: (o: Own) => Promise<unknown>) => act(chosen.reduce((done, o) => done.then(() => job(o)), Promise.resolve<unknown>(undefined)));
  const rename = () => {
    const o = all.find((x) => x.entry.address === renaming?.address);
    const name = renaming?.name.trim();
    setRenaming(null);
    if (o && name && name !== o.entry.name) act(change(o, "rename", { name }));
  };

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
   * A file as a card: a tile with a page on it, the file's name as the page's title, over its name, where it is and
   * when it was opened here. The page has the name alone: the shell never reads a file's data. Under the pointer, and
   * while it is selected or its menu is open, it has a box to select it and More.
   */
  const card = (a: InstalledApp, o: Own) => {
    const address = o.entry.address;
    const selected = picked.has(address);
    return (
      // A card: a tile with the file as a page on it, over the file's name and where it is. Under the pointer, and
      // while it is selected or its menu is open, it has a box to select it and More in the tile's top corners.
      <li key={address} className="start-item relative grid gap-0.5 text-center [&:is(:hover,_:focus-within,_[data-selected],_[data-menu])_:is(.start-pick,_.start-more)]:opacity-100" data-selected={selected ? "" : undefined} data-menu={menu?.file === o ? "" : undefined}>
        <button type="button" className="start-card w-full h-auto block p-0 [border:none] rounded-xl [background:none] text-foreground [font-family:inherit] text-[length:inherit] [font-weight:inherit] [font-style:inherit] leading-[inherit] text-center [outline:none] cursor-pointer [button&:disabled]:opacity-60 disabled:cursor-default" data-file="" data-home={o.file.home ? "" : undefined} disabled={busy} aria-label={`Open ${o.entry.name}`} onClick={() => run(() => openHomeFile(o.file))}>
          {/* The tile: a soft ground the page stands on, which runs off its bottom edge. Its tone deepens under the
             pointer and for the focused card, the one Enter opens. */}
          <span className="start-sheet relative aspect-[7/5] mb-2 pt-[11%] px-[19%] pb-0 flex overflow-hidden rounded-xl bg-muted [transition:background-color_150ms_ease-out] [.start-item:is(:hover,_:focus-within,_[data-menu])_&]:bg-hover [&.start-sheet]:[.start-item[data-selected]_&]:bg-accent-soft">
            {/* The page: the file's name as its title, and its app's icon small under it. */}
            <span className="start-page [--icon:16px] flex-1 min-w-0 flex flex-col items-start gap-2 pt-3 px-3 pb-0 rounded-[var(--radius-md)_var(--radius-md)_0_0] bg-background text-left [transition:translate_250ms_cubic-bezier(0.22,1,0.36,1)] [button.start-card:hover:not(:disabled)_&]:[translate:0_-2px] [&_.icon-tile]:flex-none [&_.icon-tile]:rounded-[24%] motion-reduce:[transition:none]!">
              <span className="start-page-title max-w-full [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden wrap-anywhere text-[length:15px] leading-[19px] font-book tracking-[-0.01em]">{o.entry.name}</span>
              <AppIcon name={a.name} icon={a.icon} appKey={a.key} />
            </span>
            {o.file.draft ? (
              <span className="start-home absolute top-2 left-2 py-px px-1.5 rounded-full bg-background text-[length:11px] text-muted-foreground">Draft</span>
            ) : (
              o.file.home && <span className="start-home absolute top-2 left-2 py-px px-1.5 rounded-full bg-background text-[length:11px] text-muted-foreground">Home</span>
            )}
          </span>
        </button>
        <label className="start-pick absolute top-2 opacity-0 [transition:opacity_150ms_ease-out] [.start-grid[data-picking]_&]:opacity-100 left-2 w-5 h-5 grid place-items-center border border-muted-foreground rounded-full bg-background text-transparent cursor-pointer [&_input]:absolute [&_input]:inset-0 [&_input]:m-0 [&_input]:opacity-0 [&_input]:cursor-pointer [.start-item[data-selected]_&]:border-foreground [.start-item[data-selected]_&]:bg-foreground [.start-item[data-selected]_&]:text-background [&.start-pick]:no-hover:opacity-100" title={selected ? "Deselect" : "Select"}>
          <input
            type="checkbox"
            aria-label={`Select ${o.entry.name}`}
            checked={selected}
            onChange={(e) => setPicked((now) => new Set(e.target.checked ? [...now, address] : [...now].filter((x) => x !== address)))}
          />
          <Icon name="tick-02" size={12} />
        </label>
        <IconButton
          className="start-more [button&]:absolute top-2 [button&]:opacity-0 [button&]:[transition:opacity_150ms_ease-out] right-2 [button&]:bg-background no-hover:[button&]:opacity-100"
          size="sm"
          icon="more-horizontal"
          label={`More for ${o.entry.name}`}
          tip="More"
          aria-haspopup="menu"
          aria-expanded={menu?.file === o}
          onClick={(e) => setMenu(menu?.file === o ? null : { anchor: e.currentTarget, file: o })}
        />
        {renaming?.address === address ? (
          // Rename: the name, typed in place, on a sunken pill.
          <input
            className="start-rename min-w-0 h-5 py-0 px-2 [border:none] [outline:none] rounded-full bg-muted text-foreground [font-family:inherit] [font-weight:inherit] [font-style:inherit] leading-[inherit] text-ui text-center"
            aria-label="Name"
            autoFocus
            maxLength={120}
            value={renaming.name}
            onChange={(e) => setRenaming({ address, name: e.target.value })}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={rename}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") setRenaming(null);
            }}
          />
        ) : (
          <span className="start-card-name block py-0 px-1 overflow-hidden text-ellipsis whitespace-nowrap text-ui leading-[20px]">{o.entry.name}</span>
        )}
        <span className="start-card-meta block py-0 px-1 overflow-hidden text-ellipsis whitespace-nowrap text-caption text-muted-foreground">
          {[o.file.draft ? "Draft" : o.entry.host, !o.file.draft && o.entry.folder, o.entry.shared && "Shared", o.entry.openedAt !== undefined && ago(o.entry.openedAt)].filter(Boolean).join(" · ")}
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
      ) : app?.startPage ? (
        <OwnStart id={id} app={app} />
      ) : (
        app && (
          <div className="start @container w-full max-w-220 my-0 mx-auto pt-8 px-4 pb-[calc(32px_+_var(--safe-bottom))]" aria-label={app.name} role="region">
            <header className="start-head [--icon:48px] flex items-center gap-3.5 [&_.icon-tile]:flex-none [&_.icon-tile]:rounded-[24%] [&_.icon-tile.monogram]:text-[length:22px] @max-[481px]:flex-wrap">
              <AppIcon name={app.name} icon={app.icon} appKey={app.key} />
              <div className="start-title flex-1 min-w-0 [&_h1]:mt-0.5 [&_h1]:mx-0 [&_h1]:mb-0 [&_h1]:text-[length:22px] [&_h1]:font-book [&_h1]:tracking-[-0.01em] @max-[481px]:basis-[calc(100%_-_var(--icon)_-_14px)]">
                <h1>{app.name}</h1>
                {description && <p className="start-desc mt-1 mx-0 mb-0 text-muted-foreground text-ui leading-[1.45]">{description}</p>}
              </div>
              {/* At the header's right end, as Home's tools are; on a phone or in a narrow side window, on a line of
                 their own below the title. */}
              <div className="start-actions flex flex-none gap-2 @max-[481px]:basis-full">
                {!!own?.length && !app.remote && classesOf(app).length > 0 && (
                  <Button className="secondary" disabled={busy} onClick={() => openOne(app)}>
                    Open…
                  </Button>
                )}
                <Button icon="add-01" disabled={busy} onClick={() => newOne(app)}>
                  New file
                </Button>
              </div>
            </header>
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
                  <li>
                    <button type="button" className="start-card w-full h-auto block p-0 [border:none] rounded-xl [background:none] [&.start-card]:[button&]:text-foreground [font-family:inherit] [&.start-card]:[button&]:text-[length:inherit] [&.start-card]:[button&]:[font-weight:inherit] [font-style:inherit] leading-[inherit] text-center [outline:none] cursor-pointer disabled:opacity-60 disabled:cursor-default" disabled={busy} onClick={() => newOne(app)}>
                      <span className="start-sheet relative aspect-[7/5] mb-2 pt-[11%] px-[19%] pb-0 flex overflow-hidden rounded-xl bg-muted [transition:background-color_150ms_ease-out] [.start-item:is(:hover,_:focus-within,_[data-menu])_&]:bg-hover [&.start-sheet]:[.start-item[data-selected]_&]:bg-accent-soft">
                        {/* New: an empty page with a plus. */}
                        <span className="start-page [--icon:16px] flex-1 min-w-0 flex flex-col gap-2 pt-3 px-3 pb-0 rounded-[var(--radius-md)_var(--radius-md)_0_0] bg-background text-left [transition:translate_250ms_cubic-bezier(0.22,1,0.36,1)] [button.start-card:hover:not(:disabled)_&]:[translate:0_-2px] [&_.icon-tile]:flex-none [&_.icon-tile]:rounded-[24%] motion-reduce:[transition:none]! start-new items-center justify-center pb-3 text-muted-foreground">
                          <Icon name="add-01" size={20} />
                        </span>
                      </span>
                      <span className="start-card-name block py-0 px-1 overflow-hidden text-ellipsis whitespace-nowrap text-ui leading-[20px]">New file</span>
                      <span className="start-card-meta block py-0 px-1 overflow-hidden text-ellipsis whitespace-nowrap text-caption text-muted-foreground">{where === DEVICE ? "On this device" : `In ${hostLabel(where ?? DEVICE)}`}</span>
                    </button>
                  </li>
                  {shown.map((o) => card(app, o))}
                </ul>
                {all.length > 0 && shown.length === 0 && !waiting.length && <p className="start-empty mt-4 mx-0 mb-0 text-muted-foreground text-ui">Nothing matches.</p>}
                {chosen.length > 0 && (
                  // The selection's bar: how many, and what happens to them together. It floats over the foot of the
                  // page.
                  <div className="start-bar sticky bottom-4 w-fit mt-6 mx-auto mb-0 flex items-center gap-1 py-1.5 pr-2 pl-4 border border-border rounded-full bg-background text-ui" role="toolbar" aria-label="Selected files">
                    <span className="start-bar-count mr-2 text-muted-foreground whitespace-nowrap">{chosen.length} selected</span>
                    <Button ghost icon="folder-01" aria-haspopup="menu" onClick={(e) => setMenu(menu && !menu.file ? null : { anchor: e.currentTarget })}>
                      Move
                    </Button>
                    <Button ghost icon="delete-02" onClick={() => setDeleting(chosen)}>
                      Delete
                    </Button>
                    <Button ghost onClick={() => setPicked(new Set())}>
                      Clear
                    </Button>
                  </div>
                )}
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
                    <MenuItem icon="pencil-edit-02" onClick={() => setRenaming({ address: menu.file!.entry.address, name: menu.file!.entry.name })}>
                      Rename
                    </MenuItem>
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
