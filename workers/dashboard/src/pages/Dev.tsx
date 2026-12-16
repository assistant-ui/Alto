import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ago } from "appos-ui/ago";
import { AppIcon } from "../components/AppIcon";
import { AppsEmpty } from "../components/AppsEmpty";
import { Button, IconButton } from "../components/Button";
import { useAppFilePicker } from "../components/DropToInstall";
import { ConfirmDialog, TrashSheet } from "../components/HomeSheets";
import { Icon } from "../components/Icon";
import { Menu, MenuItem, MenuSeparator } from "../components/Menu";
import { Panels, usePanels } from "../components/Panels";
import { listApps, onAppsChanged } from "../lib/apps";
import { loadCatalog, openStoreApp, useStoreAccess } from "../lib/catalog";
import { createDevApp, removeDevApp } from "../lib/dev-apps";
import { listDevApps, onDevAppsChanged, promotedApp, type DevAppSummary } from "../lib/dev-store";
import { listAllLiveWorkers, openApp, purgeFile, restoreFile, trashFiles, type TrashFile } from "../lib/files";
import { FILES_APP_DID } from "../lib/files-app";
import { openWhenReady } from "../lib/opening";
import { promoteDevApp } from "../lib/tools";
import { AGENTS_DOCS, EXAMPLES_APP } from "../name";
import { DevAsk } from "./DevAsk";
import { DevBar, DevCode, DevLogs, DevLogsHead, DevPreview, Tool, useDevApp, useLogs } from "./DevWorkspace";

/** A menu under the button that opened it: Add's, or an app's. `side`: opened from the sidebar, not the page. */
type DevMenu = { anchor: HTMLElement; side: boolean } & ({ kind: "add" } | { kind: "app"; id: string });

const CreateAppDialog = lazy(() => import("../components/CreateAppDialog"));

/**
 * Developer, in panels (components/Panels.tsx): the dev apps in the left one, and in the main one either all of them
 * (/dev) or the code of the one open to work on (/dev/<id>, DevWorkspace.tsx), which runs in the right panel and logs
 * in the bottom one. Add, an app's menu and its dialogs are here, so the sidebar, the list and the open app share them.
 * The sidebar also goes to Home's places: its apps, the Files app, the App Store and Trash.
 */
export function Dev() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [apps, setApps] = useState<DevAppSummary[] | null>(null);
  const [installed, setInstalled] = useState<Set<string>>(new Set());
  /** The Files app here, if it is. */
  const [filesApp, setFilesApp] = useState<string>();
  const store = useStoreAccess();
  const [trash, setTrash] = useState(false);
  const [menu, setMenu] = useState<DevMenu | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<DevAppSummary | null>(null);
  const [promoting, setPromoting] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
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
        setFilesApp(list.find((a) => a.bundleId === FILES_APP_DID)?.id);
      }, () => {});
    load();
    const off = onAppsChanged(load);
    return () => {
      stale = true;
      off();
    };
  }, []);

  // What one app said doesn't follow the person to the next.
  useEffect(() => setStatus(null), [id]);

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

  /** The Files app, as Home's dock opens it: the one here, or for the App Store's members the store's, which this adds. */
  async function openFiles() {
    try {
      if (filesApp) {
        const file = await openApp(filesApp);
        return openWhenReady(file, () => navigate(`/apps/${file}`));
      }
      const listed = (await loadCatalog()).find((c) => c.id === FILES_APP_DID);
      if (listed) navigate(`/apps/${await openStoreApp(listed)}`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    }
  }

  const toggleMenu = (anchor: HTMLElement, what: { kind: "add" } | { kind: "app"; id: string }) =>
    setMenu((current) => (current?.anchor === anchor ? null : { ...what, anchor, side: anchor.closest(".dev-side") !== null }));
  const addMenu = (anchor: HTMLElement) => toggleMenu(anchor, { kind: "add" });
  const appMenu = (appId: string, anchor: HTMLElement) => toggleMenu(anchor, { kind: "app", id: appId });
  const menuApp = menu?.kind === "app" ? apps?.find((a) => a.id === menu.id) : undefined;
  const menuPromoted = menuApp && promotedApp(menuApp, installed);

  return (
    <div className="dev">
      <Panels
        names={{ left: "apps", right: "preview", bottom: "logs" }}
        // The preview opens at a phone's width, and can be drawn out past the code.
        sizes={{ right: ["390px", "240px", "70%"] }}
        defaultOpen={{ right: true }}
        left={
          <DevSide
            apps={apps}
            id={id}
            addOpen={menu?.kind === "add" && menu.side}
            onAdd={addMenu}
            menuOpen={menu?.kind === "app" && menu.side ? menu.id : undefined}
            onMenu={appMenu}
            onFiles={filesApp || store ? () => void openFiles() : undefined}
            store={store}
            onTrash={() => setTrash(true)}
          />
        }
        right={working ? <>{app && <DevPreview key={app.id} app={app} restart={restart} />}</> : undefined}
        bottom={working ? <DevLogs key={id} logs={logs} /> : undefined}
        headers={{
          left: <DevSideTitle />,
          main: app && (
            <DevBar
              app={app}
              promoted={Boolean(promotedApp(app, installed))}
              status={status}
              promoting={promoting === app.id}
              onPromote={() => void promote(app.id)}
              onMenu={(anchor) => appMenu(app.id, anchor)}
              menuOpen={menu?.kind === "app" && !menu.side && menu.id === app.id}
            />
          ),
          right: (
            <>
              <span className="panel-title">Preview</span>
              <Tool icon="refresh" label="Reload" onClick={() => setRestart((n) => n + 1)} />
            </>
          ),
          bottom: id && <DevLogsHead appId={id} count={logs.length} />,
        }}
      >
        {id === undefined ? (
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
          app && <DevCode key={app.id} app={app} flush={flush} onApp={setApp} />
        )}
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
      {creating && (
        <Suspense>
          <CreateAppDialog onClose={() => setCreating(false)} onSubmit={async (name, made) => navigate(`/dev/${(await createDevApp(name, "html", made)).id}`)} />
        </Suspense>
      )}
      {trash && <DevTrash onClose={() => setTrash(false)} onError={(e) => setStatus(e.message)} />}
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

/** The left panel's header: the way back to every app. On a phone the panel is a sheet, which a pick puts away. */
function DevSideTitle() {
  const { closeSheet } = usePanels();
  return (
    <Link to="/dev" className="dev-side-title" onClick={closeSheet}>
      Developer
    </Link>
  );
}

/** Trash, over Developer: Home's sheet, with the deleted files listed while it shows. */
function DevTrash({ onClose, onError }: { onClose: () => void; onError: (e: Error) => void }) {
  const [files, setFiles] = useState<TrashFile[]>([]);
  const [purging, setPurging] = useState<TrashFile | null>(null);
  const [relist, setRelist] = useState(0);
  useEffect(() => {
    let stale = false;
    void Promise.all([listApps(), listAllLiveWorkers()]).then(
      ([apps, m]) => !stale && setFiles(trashFiles(apps, m.trash, m.trashElsewhere)),
      () => {},
    );
    return () => {
      stale = true;
    };
  }, [relist]);
  const again = () => setRelist((n) => n + 1);

  return purging ? (
    <ConfirmDialog
      key={purging.key}
      title={`Delete ${purging.title} now?`}
      text="It's deleted for good, for everyone who had access. This can't be undone."
      action="Delete now"
      onClose={() => setPurging(null)}
      onConfirm={() => {
        setPurging(null);
        void purgeFile(purging).then(again, onError);
      }}
    />
  ) : (
    <TrashSheet files={files} onClose={onClose} onRestore={(t) => restoreFile(t).then(again)} onPurge={setPurging} />
  );
}

/** The left panel: Add and Home's places, over the dev apps, over Resources and Trash. */
function DevSide({ apps, id, addOpen, onAdd, menuOpen, onMenu, onFiles, store, onTrash }: {
  apps: DevAppSummary[] | null;
  /** The app that's open. */
  id: string | undefined;
  addOpen: boolean;
  onAdd: (anchor: HTMLElement) => void;
  /** The app whose menu is open from its row. */
  menuOpen: string | undefined;
  onMenu: (id: string, anchor: HTMLElement) => void;
  /** Opens the Files app, when there is one to open. */
  onFiles: (() => void) | undefined;
  /** Whether the person has the App Store. */
  store: boolean;
  onTrash: () => void;
}) {
  const { closeSheet } = usePanels();
  /** On a phone the panel is a sheet, which a pick puts away. */
  const pick = (go: () => void) => () => {
    closeSheet();
    go();
  };
  return (
    <div className="dev-side">
      <div className="dev-side-nav">
        <button type="button" className="dev-side-row" aria-haspopup="menu" aria-expanded={addOpen} onClick={(e) => onAdd(e.currentTarget)}>
          <Icon name="add-01" />
          Add
        </button>
        <Link to="/" className="dev-side-row">
          <Icon name="grid-view" />
          Apps
        </Link>
        {onFiles && (
          <button type="button" className="dev-side-row" onClick={pick(onFiles)}>
            <Icon name="folder-01" />
            Files
          </button>
        )}
        {store && (
          <Link to="/?tab=store" className="dev-side-row">
            <Icon name="store-01" />
            Store
          </Link>
        )}
      </div>
      <nav className="dev-side-list" aria-label="Dev apps">
        {apps && apps.length > 0 && <h3>Drafts</h3>}
        {apps?.map((a) => (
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
        {apps?.length === 0 && <p>No apps yet.</p>}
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

/** /dev: every dev app as a card, with a search over them and Add. */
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
  const searchInput = useRef<HTMLInputElement>(null);
  const emptyAdd = useRef<HTMLButtonElement>(null);
  const wanted = query.trim().toLowerCase();
  // The newest work first.
  const shown = apps?.filter((a) => a.name.toLowerCase().includes(wanted)).sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <div className="dev-home">
      <div className="dev-home-column">
        <div className="home-top">
          <h2 className="home-head">Developer</h2>
          <div className="home-tools">
            <label className="home-search">
              <Icon name="search-01" size={18} />
              <input
                ref={searchInput}
                type="text"
                placeholder="Search apps"
                aria-label="Search apps"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <IconButton
                size="sm"
                icon="cancel-01"
                className="home-search-clear"
                label="Clear search"
                data-shown={query ? "" : undefined}
                tabIndex={query ? 0 : -1}
                aria-hidden={!query}
                onClick={() => {
                  setQuery("");
                  searchInput.current?.focus();
                }}
              />
            </label>
            <Button icon="add-01" aria-haspopup="menu" aria-expanded={addAnchor !== undefined && addAnchor !== emptyAdd.current} onClick={(e) => onAdd(e.currentTarget)}>
              Add
            </Button>
          </div>
          <p className="dev-lede">Make apps and run them, each in its own sandbox.</p>
        </div>
        {status && <p className="dev-home-status" role="status">{status}</p>}

        {shown && shown.length > 0 && (
          <section className="dev-group" aria-label="Drafts">
            <h3>Drafts</h3>
            <ul className="dev-cards">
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
                <Button ref={emptyAdd} icon="add-01" aria-haspopup="menu" aria-expanded={addAnchor !== undefined && addAnchor === emptyAdd.current} onClick={(e) => onAdd(e.currentTarget)}>
                  Add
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
          shown?.length === 0 && <p className="dev-home-none">No apps match “{query.trim()}”.</p>
        )}
      </div>
    </div>
  );
}
