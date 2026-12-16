import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ago } from "appos-ui/ago";
import { AppIcon } from "../components/AppIcon";
import { AppsEmpty } from "../components/AppsEmpty";
import { Button, IconButton } from "../components/Button";
import { useAppFilePicker } from "../components/DropToInstall";
import { GooeyPlus, type GooeyAction } from "../components/GooeyPlus";
import { ConfirmDialog, Trash } from "../components/HomeSheets";
import { Icon } from "../components/Icon";
import { Menu, MenuItem, MenuSeparator, MenuSub } from "../components/Menu";
import { Panels, usePanels } from "../components/Panels";
import { Tabs } from "../components/Tabs";
import { downloadApp, getApp, listApps, onAppsChanged, type AppSummary } from "../lib/apps";
import { loadCatalog, storeApp, useStoreAccess, type CatalogApp } from "../lib/catalog";
import { createDevApp, removeDevApp } from "../lib/dev-apps";
import { listDevApps, onDevAppsChanged, promotedApp, type DevAppSummary } from "../lib/dev-store";
import { DEVICE, folderNames, hostLabel, loadFileTree, newFile, openHomeFile, type HomeFile, type HostFolder } from "../lib/files";
import { filesForkConfirm, forkApp, forkConfirm, forkFiles, ownedFiles } from "../lib/fork";
import { CLOUD } from "../lib/live-workers/model";
import { openQuickOpen } from "../lib/sandbox";
import { useOpenApp, type StoreItem } from "../lib/use-open-app";
import { promoteDevApp } from "../lib/tools";
import { AGENTS_DOCS, EXAMPLES_APP } from "../name";
import { DevAsk } from "./DevAsk";
import { DevBar, DevCode, DevLogs, DevLogsHead, DevPreview, Tool, useDevApp, useLogs } from "./DevWorkspace";

/** A menu under the button that opened it: Add's, or an app's. `side`: opened from the sidebar, not the page. */
type DevMenu = { anchor: HTMLElement; side: boolean } & ({ kind: "add" } | { kind: "app"; id: string } | { kind: "store"; app: CatalogApp });

const AppInfo = lazy(() => import("../components/AppInfo").then((m) => ({ default: m.AppInfo })));
const CreateAppDialog = lazy(() => import("../components/CreateAppDialog"));

/**
 * Developer, in panels (components/Panels.tsx): the dev apps in the left one, and in the main one either all of them
 * (/dev) or the one open to work on, running (/dev/<id>, DevWorkspace.tsx), with its code in the right panel and its
 * logs in the bottom one. Add, an app's menu and its dialogs are here, so the sidebar, the list and the open app share them.
 * /dev/store is the App Store and /dev/files every file, laid out as /dev is. The sidebar also goes to Home's apps and
 * Trash. While it is put away, a
 * gooey plus beside the assistant has its first rows and Quick open.
 */
export function Dev() {
  const { id: param } = useParams();
  // /dev/store and /dev/files name a page, not an app: a dev app's id starts "dev-".
  const inStore = param === "store";
  const inFiles = param === "files";
  const id = inStore || inFiles ? undefined : param;
  const navigate = useNavigate();
  const [apps, setApps] = useState<DevAppSummary[] | null>(null);
  const [installed, setInstalled] = useState<Set<string>>(new Set());
  /** The apps here, with what each is a copy of (a store app's DID). */
  const [homeApps, setHomeApps] = useState<AppSummary[]>([]);
  /** App info, open on an app here, with its files. */
  const [info, setInfo] = useState<{ id: string; files: HomeFile[] } | null>(null);
  /** A question a store app's menu asks before it acts. */
  const [asking, setAsking] = useState<{ title: string; text: string; action: string; run: () => Promise<void> } | null>(null);
  const store = useStoreAccess();
  const [trash, setTrash] = useState(false);
  const [menu, setMenu] = useState<DevMenu | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<DevAppSummary | null>(null);
  const [promoting, setPromoting] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const fail = (e: unknown) => setStatus(e instanceof Error ? e.message : String(e));
  const { go, goFromHere, opening, storeList } = useOpenApp(fail);
  /** Saves the open app's unsaved text now (set by its editor). */
  const flush = useRef<() => Promise<void>>(async () => {});
  const appFile = useAppFilePicker();
  const [app, setApp] = useDevApp(id);
  const logs = useLogs(id);
  /** Counts Reloads: each starts the preview over. */
  const [restart, setRestart] = useState(0);
  // An app is open, or on its way: its panels are there. Not for an address that names no app.
  const working = id !== undefined && app !== null;

  useEffect(() => {
    const refresh = () => listDevApps().then(setApps, (e: Error) => setStatus(e.message));
    void refresh();
    return onDevAppsChanged((c) => {
      if (c.kind !== "file") void refresh();
    });
  }, []);

  useEffect(() => {
    let stale = false;
    const load = () =>
      void listApps().then((list) => {
        if (stale) return;
        setInstalled(new Set(list.map((a) => a.id)));
        setHomeApps(list);
      }, () => {});
    load();
    const off = onAppsChanged(load);
    return () => {
      stale = true;
      off();
    };
  }, []);

  // What one app said doesn't follow the person to the next.
  useEffect(() => setStatus(null), [param]);

  async function promote(appId: string) {
    setPromoting(appId);
    setStatus("Adding to the home screen…");
    try {
      // The home screen gets what's in the editor, not the last autosave.
      if (appId === id) await flush.current();
      const r = await promoteDevApp(appId);
      setStatus(r.updated ? "Updated on the home screen" : "Added to the home screen");
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setPromoting(null);
    }
  }

  /**
   * A store app's menu acts on the copy here, as Home's menu does; one that isn't here yet is added first, as opening
   * it would. `then` gets the copy.
   */
  function onCopy(c: CatalogApp, doing: string, then: (app: AppSummary) => Promise<unknown> | void) {
    const copy = homeApps.find((a) => a.bundleId === c.id);
    if (!copy) setStatus(`Adding ${c.name}…`);
    void (copy ? Promise.resolve(copy) : storeApp(c))
      .then(async (app) => {
        await then(app);
        setStatus((s) => (s === `Adding ${c.name}…` ? null : s));
      })
      .catch((e: unknown) => setStatus(`Could not ${doing} ${c.name}: ${e instanceof Error ? e.message : String(e)}`));
  }
  const makeNew = async (appId: string) => {
    const app = await getApp(appId);
    if (!app) throw new Error("The app is no longer here.");
    return newFile(app);
  };
  const storeNew = (c: CatalogApp) => {
    const open = goFromHere();
    onCopy(c, "make a file in", (app) => makeNew(app.id).then(open));
  };
  const storeInfo = (c: CatalogApp) =>
    onCopy(c, "show", async (app) => {
      const { files } = await loadFileTree();
      setInfo({ id: app.id, files: files.filter((f) => f.app.id === app.id) });
    });
  const storeDownload = (c: CatalogApp) => onCopy(c, "save", (app) => downloadApp(app.id));
  /** Fork, as Home has it: one confirm, the fork, then a question about the original's files the person owns. */
  const storeFork = (c: CatalogApp) =>
    setAsking({
      ...forkConfirm(c),
      run: () =>
        new Promise<void>((done) =>
          onCopy(c, "fork", async (app) => {
            const fork = await forkApp(app.id);
            setStatus(`Forked as ${fork.name}`);
            const original = await getApp(app.id);
            const files = original ? await ownedFiles(original) : [];
            if (files.length) setAsking({ ...filesForkConfirm(files.length, fork), run: () => forkFiles(app.id, files, fork.id) });
            done();
          }),
        ),
    });
  const infoApp = info && homeApps.find((a) => a.id === info.id);

  const toggleMenu = (anchor: HTMLElement, what: { kind: "add" } | { kind: "app"; id: string } | { kind: "store"; app: CatalogApp }) =>
    setMenu((current) => (current?.anchor === anchor ? null : { ...what, anchor, side: anchor.closest(".dev-side") !== null }));
  const addMenu = (anchor: HTMLElement) => toggleMenu(anchor, { kind: "add" });
  const appMenu = (appId: string, anchor: HTMLElement) => toggleMenu(anchor, { kind: "app", id: appId });
  const menuApp = menu?.kind === "app" ? apps?.find((a) => a.id === menu.id) : undefined;
  const menuPromoted = menuApp && promotedApp(menuApp, installed);

  return (
    <div className="dev">
      <Panels
        names={{ left: "apps", right: "code", bottom: "logs" }}
        // The code opens wide enough for its files beside the one open, and can be drawn out past the preview.
        sizes={{ left: ["288px", "192px", "400px"], right: ["520px", "280px", "75%"] }}
        defaultOpen={{ right: true }}
        left={
          <DevSide
            apps={apps}
            id={id}
            addAnchor={menu?.kind === "add" && menu.side ? menu.anchor : undefined}
            onAdd={addMenu}
            menuOpen={menu?.kind === "app" && menu.side ? menu.id : undefined}
            onMenu={appMenu}
            store={store}
            at={inStore ? "store" : inFiles ? "files" : undefined}
            onTrash={() => setTrash(true)}
          />
        }
        right={working ? <>{app && <DevCode key={app.id} app={app} flush={flush} onApp={setApp} />}</> : undefined}
        bottom={working ? <DevLogs key={id} logs={logs} /> : undefined}
        headers={{
          left: <DevSideTitle />,
          main: app && (
            <DevBar
              app={app}
              promoted={Boolean(promotedApp(app, installed))}
              status={status}
              onReload={() => setRestart((n) => n + 1)}
              onMenu={(anchor) => appMenu(app.id, anchor)}
              menuOpen={menu?.kind === "app" && !menu.side && menu.id === app.id}
            />
          ),
          right: "Code",
          bottom: id && <DevLogsHead appId={id} count={logs.length} />,
        }}
      >
        {inStore ? (
          <DevStore
            list={(catalog, query) => storeList(catalog, homeApps, query)}
            opening={opening}
            status={status}
            onMenu={(app, anchor) => toggleMenu(anchor, { kind: "store", app })}
            menuOpen={menu?.kind === "store" ? menu.app.id : undefined}
          />
        ) : inFiles ? (
          <DevFiles status={status} onOpen={(f) => void openHomeFile(f).then(go, fail)} />
        ) : id === undefined ? (
          <DevHome
            apps={apps}
            installed={installed}
            status={status}
            onAdd={addMenu}
            addAnchor={menu?.kind === "add" && !menu.side ? menu.anchor : undefined}
            onMenu={appMenu}
            menuOpen={menu?.kind === "app" && !menu.side ? menu.id : undefined}
          />
        ) : app === null ? (
          <div className="dev-missing">
            <h2>This app isn&apos;t here</h2>
            <p>It may have been deleted, or the link may be wrong.</p>
            <Button className="secondary" onClick={() => navigate("/dev")}>
              All apps
            </Button>
          </div>
        ) : (
          app && <DevPreview key={app.id} app={app} restart={restart} />
        )}
        <DevGoo onOpen={() => setMenu(null)} onAdd={addMenu} />
      </Panels>
      <DevAsk app={app ? { id: app.id, name: app.name } : undefined} />

      {appFile.input}
      {menu?.kind === "add" && (
        <Menu label="Add" anchor={menu.anchor} align={menu.side ? "start" : "end"} onClose={() => setMenu(null)}>
          <MenuItem icon="pencil-edit-02" onClick={() => setCreating(true)}>Create…</MenuItem>
          <MenuItem icon="file-01" onClick={appFile.pick}>App file…</MenuItem>
          <MenuSeparator />
          <MenuItem icon="git-branch" onClick={() => window.open(AGENTS_DOCS, "_blank", "noopener,noreferrer")}>Build with agents</MenuItem>
        </Menu>
      )}
      {menu?.kind === "app" && menuApp && (
        <Menu label={menuApp.name} anchor={menu.anchor} align="end" onClose={() => setMenu(null)}>
          <MenuItem icon="add-01" disabled={promoting === menuApp.id} onClick={() => void promote(menuApp.id)}>
            {menuPromoted ? "Update home screen app" : "Add to home screen"}
          </MenuItem>
          {menuPromoted && (
            <MenuItem icon="arrow-up-right-01" onClick={() => navigate(`/apps/${menuPromoted}`)}>Open installed</MenuItem>
          )}
          <MenuSeparator />
          <MenuItem icon="delete-02" danger onClick={() => setDeleting(menuApp)}>Delete</MenuItem>
        </Menu>
      )}
      {menu?.kind === "store" && (
        <Menu label={menu.app.name} anchor={menu.anchor} align="end" onClose={() => setMenu(null)}>
          <MenuItem icon="add-01" onClick={() => storeNew(menu.app)}>New</MenuItem>
          <MenuItem icon="information-circle" onClick={() => storeInfo(menu.app)}>App info</MenuItem>
          <MenuItem icon="download-01" onClick={() => storeDownload(menu.app)}>Download</MenuItem>
          <MenuItem icon="git-fork" onClick={() => storeFork(menu.app)}>Fork…</MenuItem>
        </Menu>
      )}
      {infoApp && (
        <Suspense fallback={null}>
          <AppInfo
            app={infoApp}
            onClose={() => setInfo(null)}
            files={{
              files: info.files,
              onOpen: (f) => {
                setInfo(null);
                void openHomeFile(f).then(go, fail);
              },
              onNew: () => {
                setInfo(null);
                const open = goFromHere();
                void makeNew(infoApp.id).then(open, fail);
              },
            }}
          />
        </Suspense>
      )}
      {asking && (
        <ConfirmDialog
          // Each question is its own dialog: a closing one's late close event never closes the next.
          key={asking.title}
          title={asking.title}
          text={asking.text}
          action={asking.action}
          onClose={() => setAsking((a) => (a === asking ? null : a))}
          onConfirm={() => {
            const { run } = asking;
            setAsking(null);
            void run().catch(fail);
          }}
        />
      )}
      {creating && (
        <Suspense>
          <CreateAppDialog onClose={() => setCreating(false)} onSubmit={async (name, made) => navigate(`/dev/${(await createDevApp(name, "html", made)).id}`)} />
        </Suspense>
      )}
      {trash && <Trash onClose={() => setTrash(false)} onError={fail} />}
      {deleting && (
        <ConfirmDialog
          key={deleting.id}
          title={`Delete ${deleting.name}?`}
          text="This permanently deletes the draft and all its files."
          action="Delete"
          onClose={() => setDeleting(null)}
          onConfirm={() => {
            const gone = deleting.id;
            setDeleting(null);
            void removeDevApp(gone).then(
              () => gone === id && navigate("/dev"),
              (e: Error) => setStatus(e.message),
            );
          }}
        />
      )}
    </div>
  );
}

/** The left panel's header: the way back to every app, and Quick open. On a phone the panel is a sheet, which a pick puts away. */
function DevSideTitle() {
  const { closeSheet } = usePanels();
  return (
    <>
      <Link to="/dev" className="dev-side-title" onClick={closeSheet}>
        Developer
      </Link>
      <Tool
        icon="search-01"
        label="Search"
        className="dev-side-search"
        onClick={() => {
          closeSheet();
          openQuickOpen();
        }}
      />
    </>
  );
}

/** Add, Quick open, Home and Files as a gooey plus beside the assistant, while the sidebar is put away. */
function DevGoo({ onOpen, onAdd }: {
  onOpen: () => void;
  onAdd: (anchor: HTMLElement) => void;
}) {
  const { isOpen } = usePanels();
  const navigate = useNavigate();
  if (isOpen("left")) return null;
  const actions: GooeyAction[] = [
    { icon: "add-01", label: "Add", onClick: onAdd },
    { icon: "search-01", label: "Search", onClick: openQuickOpen },
    { icon: "grid-view", label: "Apps", onClick: () => navigate("/") },
    { icon: "folder-01", label: "Files", onClick: () => navigate("/dev/files") },
  ];
  return <GooeyPlus className="dev-goo" label="Developer menu" actions={actions} onOpen={onOpen} />;
}

/** The left panel: Add and Home's places, over the dev apps (Drafts, which folds away), over Resources and Trash. */
function DevSide({ apps, id, addAnchor, onAdd, menuOpen, onMenu, store, at, onTrash }: {
  apps: DevAppSummary[] | null;
  /** The app that's open. */
  id: string | undefined;
  /** The Add here that has its menu open: the row, or the one beside Drafts. */
  addAnchor: HTMLElement | undefined;
  onAdd: (anchor: HTMLElement) => void;
  /** The app whose menu is open from its row. */
  menuOpen: string | undefined;
  onMenu: (id: string, anchor: HTMLElement) => void;
  /** Whether the person has the App Store. */
  store: boolean;
  /** The page that's open, when it is one of these. */
  at: "store" | "files" | undefined;
  onTrash: () => void;
}) {
  const { closeSheet } = usePanels();
  const [drafts, setDrafts] = useState(true);
  const addRow = useRef<HTMLButtonElement>(null);
  /** On a phone the panel is a sheet, which a pick puts away. */
  const pick = (go: () => void) => () => {
    closeSheet();
    go();
  };
  return (
    <div className="dev-side">
      <div className="dev-side-nav">
        <button ref={addRow} type="button" className="dev-side-row" aria-haspopup="menu" aria-expanded={addAnchor !== undefined && addAnchor === addRow.current} onClick={(e) => onAdd(e.currentTarget)}>
          <Icon name="add-01" />
          Add
        </button>
        <Link to="/" className="dev-side-row">
          <Icon name="grid-view" />
          Apps
        </Link>
        <Link to="/dev/files" className="dev-side-row" aria-current={at === "files" ? "page" : undefined} onClick={closeSheet}>
          <Icon name="folder-01" />
          Files
        </Link>
        {store && (
          <Link to="/dev/store" className="dev-side-row" aria-current={at === "store" ? "page" : undefined} onClick={closeSheet}>
            <Icon name="store-01" />
            Store
          </Link>
        )}
        {/* Agent sessions (Agents.tsx), which ask a person who is signed out to sign in. */}
        <Link to="/agents" className="dev-side-row">
          <Icon name="ai-magic" />
          Agents
        </Link>
      </div>
      <nav className="dev-side-list" aria-label="Dev apps">
        <div className="dev-side-head">
          <button type="button" className="dev-side-fold" aria-expanded={drafts} onClick={() => setDrafts(!drafts)}>
            Drafts
            <Icon name="arrow-right-01" size={14} />
          </button>
          <Tool
            icon="add-01"
            label="Add"
            aria-haspopup="menu"
            aria-expanded={addAnchor !== undefined && addAnchor !== addRow.current}
            onClick={(e) => onAdd(e.currentTarget)}
          />
        </div>
        {drafts && apps?.map((a) => (
          <div key={a.id} className="dev-side-item">
            <Link to={`/dev/${a.id}`} className="dev-side-row" aria-current={a.id === id ? "page" : undefined} onClick={closeSheet}>
              <AppIcon name={a.name} icon={a.icon} appKey={a.id} />
              <span>{a.name}</span>
            </Link>
            <IconButton
              size="sm"
              icon="more-horizontal"
              label={`More for ${a.name}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen === a.id}
              onClick={(e) => onMenu(a.id, e.currentTarget)}
            />
          </div>
        ))}
        {drafts && apps?.length === 0 && <p>No apps yet.</p>}
      </nav>
      <div className="dev-side-nav">
        <a className="dev-side-row" href={EXAMPLES_APP} target="_blank" rel="noopener noreferrer" onClick={closeSheet}>
          <Icon name="book-open-01" />
          Resources
        </a>
        <button type="button" className="dev-side-row" onClick={pick(onTrash)}>
          <Icon name="delete-02" />
          Trash
        </button>
      </div>
    </div>
  );
}

/** Developer's cards as a grid or as list rows: kept on this device, as Home keeps its own. */
type View = "grid" | "list";
const VIEW_KEY = "appos:dev-view";
function useView(): [View, (view: View) => void] {
  const [view, setView] = useState<View>(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid";
    } catch {
      return "grid";
    }
  });
  return [
    view,
    (next) => {
      setView(next);
      try {
        localStorage.setItem(VIEW_KEY, next);
      } catch {
        // Kept for this visit only.
      }
    },
  ];
}

/**
 * A page's two filters, as Home's Filter has its own: one way a thing can be, and the other. With one chosen only
 * those show; with both or neither, everything does.
 */
type Sides = ReadonlySet<boolean>;
const passes = (on: Sides, is: boolean) => on.size !== 1 || on.has(is);
const NO_SIDES: Sides = new Set();

/**
 * A page's top in Developer: its title over a line about it, with a search over what it lists, Filter (whose menu
 * also has the grid and list choice), and its own buttons beside them.
 */
function DevHead({ title, lede, search, query, onQuery, sides, on = NO_SIDES, onSides, view, onView, children }: {
  title: string;
  lede: string;
  /** What the search field is called. */
  search: string;
  query: string;
  onQuery: (query: string) => void;
  /** What Filter calls the things that are, and the things that aren't; without them its menu has the view alone. */
  sides?: readonly [is: string, not: string];
  on?: Sides;
  onSides?: (on: Sides) => void;
  view: View;
  onView: (view: View) => void;
  children?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<HTMLElement | null>(null);
  const chosen = sides ? [true, false].filter((side) => on.has(side)).map((side) => sides[side ? 0 : 1]) : [];
  const views = (
    <>
      <MenuItem icon="grid-view" checked={view === "grid"} onClick={() => onView("grid")}>Grid</MenuItem>
      <MenuItem icon="left-to-right-list-bullet" checked={view === "list"} onClick={() => onView("list")}>List</MenuItem>
    </>
  );
  return (
    <header className="dev-head">
      <div className="dev-head-text">
        <h2>{title}</h2>
        <p>{lede}</p>
      </div>
      <div className="dev-head-tools">
        <label className="home-search">
          <Icon name="search-01" />
          <input ref={input} type="text" placeholder={search} aria-label={search} value={query} onChange={(e) => onQuery(e.target.value)} />
          <IconButton
            size="sm"
            icon="cancel-01"
            className="home-search-clear"
            label="Clear search"
            data-shown={query ? "" : undefined}
            tabIndex={query ? 0 : -1}
            aria-hidden={!query}
            onClick={() => {
              onQuery("");
              input.current?.focus();
            }}
          />
        </label>
        <IconButton
          icon={sides ? "filter-horizontal" : view === "grid" ? "grid-view" : "left-to-right-list-bullet"}
          data-badge={on.size > 0 ? "on" : "off"}
          label={!sides ? "View" : chosen.length === 0 ? "Filter" : `Filter: ${chosen.join(", ")}`}
          data-tip={sides ? "Filter" : "View"}
          aria-haspopup="menu"
          aria-expanded={filter !== null}
          onClick={(e) => setFilter(filter ? null : e.currentTarget)}
        />
        {children}
      </div>
      {filter && (
        <Menu label={sides ? "Filter" : "View"} anchor={filter} align="end" onClose={() => setFilter(null)}>
          {sides && onSides && (
            <>
              {[true, false].map((side) => (
                <MenuItem
                  key={String(side)}
                  checked={on.has(side)}
                  keepOpen
                  onClick={() => onSides(new Set(on.has(side) ? [...on].filter((o) => o !== side) : [...on, side]))}
                >
                  {sides[side ? 0 : 1]}
                </MenuItem>
              ))}
              <MenuSeparator />
              <MenuItem disabled={on.size === 0} keepOpen onClick={() => onSides(new Set())}>Reset</MenuItem>
              <MenuSeparator />
            </>
          )}
          {/* Beside Filter's choices, View is a submenu; alone, the menu is View. */}
          {sides ? (
            <MenuSub label="View" icon={view === "grid" ? "grid-view" : "left-to-right-list-bullet"}>
              {views}
            </MenuSub>
          ) : (
            views
          )}
        </Menu>
      )}
    </header>
  );
}

/**
 * /dev/store: the App Store's apps as cards, as /dev has the drafts, with a search over them. Which apps, what each
 * says and what opening one does are Home's Store tab's (useOpenApp's storeList).
 */
/** The store's shelves, in order, as the explore page has them: an app's `category` in the catalog, and the shelf's name. An app with another category is on the last. */
const CATEGORIES: readonly (readonly [key: string, label: string])[] = [["create", "Create"], ["voice", "Voice"], ["accounts", "Personal"], ["agents", "Agents"], ["developer", "Developer"], ["system", "System"]];

function DevStore({ list, opening, status, onMenu, menuOpen }: {
  /** The store's apps matching a search, as Home lists them. */
  list: (catalog: readonly CatalogApp[], query: string) => { items: StoreItem[]; empty: string };
  /** The store apps being added now. */
  opening: string[];
  status: string | null;
  onMenu: (app: CatalogApp, anchor: HTMLElement) => void;
  /** The store app whose menu is open. */
  menuOpen: string | undefined;
}) {
  const [catalog, setCatalog] = useState<CatalogApp[] | Error>();
  const [reread, setReread] = useState(0);
  const [query, setQuery] = useState("");
  const [on, setOn] = useState<Sides>(new Set());
  const [view, setView] = useView();
  useEffect(() => {
    let stale = false;
    void loadCatalog().then(
      (list) => !stale && setCatalog(list),
      (e: Error) => !stale && setCatalog(e),
    );
    return () => {
      stale = true;
    };
  }, [reread]);
  const listed = Array.isArray(catalog) ? list(catalog, query) : undefined;
  const shown = listed?.items.filter((s) => passes(on, s.added));
  const known = new Set(CATEGORIES.map(([key]) => key));
  const shelves = [
    ...CATEGORIES.map(([key, label]) => ({ key, label, items: shown?.filter((s) => s.app.category === key) ?? [] })),
    { key: "other", label: "Other", items: shown?.filter((s) => !known.has(s.app.category ?? "")) ?? [] },
  ].filter((shelf) => shelf.items.length);

  return (
    <div className="dev-home">
      <div className="dev-home-column">
        <DevHead title="Store" lede="Apps published for appOS. Open one to add it to yours." search="Search the store" query={query} onQuery={setQuery} sides={["Added", "Not added"]} on={on} onSides={setOn} view={view} onView={setView} />
        {status && <p className="dev-home-status" role="status">{status}</p>}
        {catalog instanceof Error && (
          <p className="dev-home-none" role="alert">
            {catalog.message}{" "}
            <Button className="secondary" onClick={() => (setCatalog(undefined), setReread((n) => n + 1))}>
              Try again
            </Button>
          </p>
        )}
        {shelves.map((shelf) => (
          <section key={shelf.key} className="dev-group" aria-label={shelf.label}>
            <h3>{shelf.label}</h3>
            <ul className="dev-cards" data-view={view}>
              {shelf.items.map(({ app: c, added, description, open }) => (
                <li key={c.id} className="dev-card">
                  <button type="button" className="dev-card-open" disabled={opening.includes(c.id)} onClick={open}>
                    <AppIcon name={c.name} icon={c.icon} appKey={c.id} />
                    <span className="dev-card-text">
                      <span className="dev-card-title">{c.name}</span>
                      <span className="dev-card-desc">
                        {opening.includes(c.id) ? "Opening…" : `${added ? "Added · " : ""}${description ?? ""}`}
                      </span>
                    </span>
                  </button>
                  <IconButton
                    size="sm"
                    icon="more-horizontal"
                    label={`More for ${c.name}`}
                    aria-haspopup="menu"
                    aria-expanded={menuOpen === c.id}
                    onClick={(e) => onMenu(c, e.currentTarget)}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))}
        {shown?.length === 0 && <p className="dev-home-none">{listed!.items.length ? "No apps match." : listed!.empty}</p>}
      </div>
    </div>
  );
}

/**
 * /dev/files: the files as cards, as /dev has the drafts, a tab for all of them and one for each place they are kept (this
 * device, appOS cloud and any other host that has one, as the Files app has them), the last opened first, as Home lists them. A card has the file's app's icon, where the file is and when it was last opened; one opens as
 * Quick open opens it.
 */
function DevFiles({ status, onOpen }: { status: string | null; onOpen: (file: HomeFile) => void }) {
  const [tree, setTree] = useState<{ files: HomeFile[]; folders: HostFolder[] } | Error>();
  const [reread, setReread] = useState(0);
  const [query, setQuery] = useState("");
  /** The tab: a place files are kept, or all of them ("", which no host is called). */
  const [host, setHost] = useState("");
  const [view, setView] = useView();
  useEffect(() => {
    let stale = false;
    void loadFileTree().then(
      (t) => !stale && setTree(t),
      (e: unknown) => !stale && setTree(e instanceof Error ? e : new Error(String(e))),
    );
    return () => {
      stale = true;
    };
  }, [reread]);
  const loaded = tree && !(tree instanceof Error) ? tree : undefined;
  const wanted = query.trim().toLowerCase();
  const hosts = [...new Set([DEVICE, CLOUD, ...(loaded?.files.map((f) => f.host) ?? [])])];
  const here = loaded?.files.filter((f) => !host || f.host === host);
  const shown = here?.filter((f) => f.title.toLowerCase().includes(wanted));
  // Where a file is: its folders on its host, after the host where every host's files show, so two of one name are told apart.
  const place = (f: HomeFile) => [...(host ? [] : [hostLabel(f.host)]), ...folderNames(loaded?.folders ?? [], f.folder, f.host)].join(" › ");

  return (
    <div className="dev-home">
      <div className="dev-home-column">
        <DevHead title="Files" lede="Everything your apps have saved, on this device and your hosts." search="Search files" query={query} onQuery={setQuery} view={view} onView={setView} />
        {status && <p className="dev-home-status" role="status">{status}</p>}
        <Tabs className="dev-tabs" label="Where files are kept" items={[{ value: "", label: "All" }, ...hosts.map((h) => ({ value: h, label: hostLabel(h) }))]} value={host} onChange={setHost}>
          {tree instanceof Error && (
            <p className="dev-home-none" role="alert">
              Couldn&apos;t list your files: {tree.message}{" "}
              <Button className="secondary" onClick={() => (setTree(undefined), setReread((n) => n + 1))}>
                Try again
              </Button>
            </p>
          )}
          {shown && shown.length > 0 && (
            <section className="dev-group" aria-label="Files">
              <ul className="dev-cards" data-view={view}>
                {shown.map((f) => (
                  <li key={f.key} className="dev-card">
                    <button type="button" className="dev-card-open" onClick={() => onOpen(f)}>
                      <AppIcon name={f.app.name} icon={f.app.icon} appKey={f.app.key} />
                      <span className="dev-card-text">
                        <span className="dev-card-title">{f.title}</span>
                        <span className="dev-card-desc">
                          {[f.app.name, place(f)].filter(Boolean).join(" · ")}
                          {f.at ? ` · Opened ${ago(f.at)}` : ""}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {shown?.length === 0 && <p className="dev-home-none">{here?.length ? "No files match." : host ? "No files here yet." : "No files yet. Open an app to make one."}</p>}
        </Tabs>
      </div>
    </div>
  );
}

/** /dev: every dev app as a card, under its title, with a search over them and Add beside it. */
function DevHome({ apps, installed, status, onAdd, addAnchor, onMenu, menuOpen }: {
  apps: DevAppSummary[] | null;
  installed: Set<string>;
  status: string | null;
  onAdd: (anchor: HTMLElement) => void;
  /** The Add button here that has its menu open. */
  addAnchor: HTMLElement | undefined;
  onMenu: (id: string, anchor: HTMLElement) => void;
  /** The app whose menu is open from its card. */
  menuOpen: string | undefined;
}) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [on, setOn] = useState<Sides>(new Set());
  const [view, setView] = useView();
  const emptyAdd = useRef<HTMLButtonElement>(null);
  const wanted = query.trim().toLowerCase();
  // The newest work first.
  const shown = apps?.filter((a) => a.name.toLowerCase().includes(wanted) && passes(on, Boolean(promotedApp(a, installed)))).sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <div className="dev-home">
      <div className="dev-home-column">
        <DevHead title="Developer" lede="Make apps and run them, each in its own sandbox." search="Search apps" query={query} onQuery={setQuery} sides={["On the home screen", "Not on the home screen"]} on={on} onSides={setOn} view={view} onView={setView}>
          <Button icon="add-01" className="dev-add" aria-haspopup="menu" aria-expanded={addAnchor !== undefined && addAnchor !== emptyAdd.current} onClick={(e) => onAdd(e.currentTarget)}>
            Add
            <Icon name="arrow-down-01" size={12} />
          </Button>
        </DevHead>
        {status && <p className="dev-home-status" role="status">{status}</p>}

        {shown && shown.length > 0 && (
          <section className="dev-group" aria-label="Drafts">
            <h3>Drafts</h3>
            <ul className="dev-cards" data-view={view}>
              {shown.map((a) => (
                <li key={a.id} className="dev-card">
                  <button type="button" className="dev-card-open" onClick={() => navigate(`/dev/${a.id}`)}>
                    <AppIcon name={a.name} icon={a.icon} appKey={a.id} />
                    <span className="dev-card-text">
                      <span className="dev-card-title">{a.name}</span>
                      <span className="dev-card-desc">
                        {promotedApp(a, installed) ? "On the home screen · " : ""}Edited {ago(a.updatedAt)}
                      </span>
                    </span>
                  </button>
                  <IconButton
                    size="sm"
                    icon="more-horizontal"
                    label={`More for ${a.name}`}
                    aria-haspopup="menu"
                    aria-expanded={menuOpen === a.id}
                    onClick={(e) => onMenu(a.id, e.currentTarget)}
                  />
                </li>
              ))}
            </ul>
          </section>
        )}
        {apps?.length === 0 ? (
          <AppsEmpty
            title="No apps yet"
            actions={
              <>
                <Button ref={emptyAdd} icon="add-01" className="dev-add" aria-haspopup="menu" aria-expanded={addAnchor !== undefined && addAnchor === emptyAdd.current} onClick={(e) => onAdd(e.currentTarget)}>
                  Add
                  <Icon name="arrow-down-01" size={14} />
                </Button>
                <Button className="secondary" onClick={() => window.open(AGENTS_DOCS, "_blank", "noopener,noreferrer")}>
                  Build with agents
                </Button>
              </>
            }
          >
            Create one, drop an app file here, or have an agent build one.
          </AppsEmpty>
        ) : (
          shown?.length === 0 && <p className="dev-home-none">No apps match.</p>
        )}
      </div>
    </div>
  );
}
