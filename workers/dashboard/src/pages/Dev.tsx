import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { AssistantRuntimeProvider, ThreadListItemPrimitive, ThreadListPrimitive, useAuiState } from "@assistant-ui/react";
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
import { downloadApp, getApp, listApps, onAppsChanged, type AppSummary, type InstalledApp } from "../lib/apps";
import { loadCatalog, loadUnpublished, storeApp, storeBuild, useStoreAccess, type CatalogApp } from "../lib/catalog";
import { createDevApp, forkToDraft, removeDevApp, zipToDraft } from "../lib/dev-apps";
import { listDevApps, onDevAppsChanged, promotedApp, type DevAppSummary } from "../lib/dev-store";
import { DEVICE, folderNames, hostLabel, loadFileTree, newFile, openHomeFile, type HomeFile, type HostFolder } from "../lib/files";
import { appBytes } from "../lib/hosted";
import { CLOUD } from "../lib/live-workers/model";
import { openQuickOpen } from "../lib/sandbox";
import { useOpenApp, type StoreItem } from "../lib/use-open-app";
import { promoteDevApp } from "../lib/tools";
import { useKept } from "../lib/use-kept";
import { AGENTS_DOCS, EXAMPLES_APP } from "../name";
import { DevAsk, threadSlug, useChatAddress, useDevAssistant } from "./DevAsk";
import { DevChat } from "./DevChat";
import { AppBar, AppCode, AppPreview, DevBar, DevCode, DevLogs, DevLogsHead, DevPreview, Tool, useDevApp, useLogs } from "./DevWorkspace";

/** A menu under the button that opened it: Add's, the Chat page's Add tab's, a dev app's, an installed app's or a store app's. `side`: opened from the sidebar, not the page. */
type DevMenu = { anchor: HTMLElement; side: boolean } & ({ kind: "add" } | { kind: "tabs" } | { kind: "app"; id: string } | { kind: "home"; id: string } | { kind: "store"; app: CatalogApp });

const AppInfo = lazy(() => import("../components/AppInfo").then((m) => ({ default: m.AppInfo })));
const CreateAppDialog = lazy(() => import("../components/CreateAppDialog"));
const AppFileDialog = lazy(() => import("../components/AppFileDialog"));

/**
 * Developer, in panels (components/Panels.tsx): the dev apps in the left one, and in the main one either all of them
 * (/dev) or the one open to work on, running (/dev/<id>, DevWorkspace.tsx), with its code in the right panel and its
 * logs in the bottom one. Add, an app's menu and its dialogs are here, so the sidebar, the list and the open app share them.
 * /dev/chat is a conversation with the assistant as a page (DevChat.tsx), and /dev/chat/<thread> one already begun,
 * with the app it is about running in the right panel, where Add tab puts a Code toggle in the panel's header to see
 * its code instead: the sidebar's Chat starts one, and its Chats lists them all.
 * /dev/store is the App Store, /dev/apps the apps the person has and /dev/files every file, laid out as /dev is. An
 * installed app opens as a dev app does (/dev/<its id>), to look at: itself running, beside the files of its build,
 * read-only. The sidebar also goes to Trash. While it is put away, a
 * gooey plus beside the assistant has its first rows and Quick open.
 */
export function Dev() {
  const { id: param, thread } = useParams();
  // /dev/chat, /dev/store, /dev/apps and /dev/files name a page, not an app: a dev app's id starts "dev-", and any
  // other id is an installed app's.
  const inChat = param === "chat";
  const inStore = param === "store";
  const inApps = param === "apps";
  const inFiles = param === "files";
  const id = inChat || inStore || inApps || inFiles ? undefined : param;
  const homeId = id && !id.startsWith("dev-") ? id : undefined;
  const navigate = useNavigate();
  const [apps, setApps] = useState<DevAppSummary[] | null>(null);
  const [installed, setInstalled] = useState<Set<string>>(new Set());
  /** The apps here, with what each is a copy of (a store app's DID). */
  const [homeApps, setHomeApps] = useState<AppSummary[]>([]);
  /** App info, open on an app here, with its files. */
  const [info, setInfo] = useState<{ id: string; files: HomeFile[] } | null>(null);
  /** A question a store app's menu asks before it acts. */
  const store = useStoreAccess();
  /** The repository's apps the store doesn't list yet: for members, as the store is. */
  const [unpublished, setUnpublished] = useState<CatalogApp[]>([]);
  /** The store's apps, for their logos. */
  const [catalog, setCatalog] = useState<CatalogApp[]>([]);
  const [trash, setTrash] = useState(false);
  const [menu, setMenu] = useState<DevMenu | null>(null);
  const [creating, setCreating] = useState(false);
  /** Add's "Zip file…", open. */
  const [zipping, setZipping] = useState(false);
  const [deleting, setDeleting] = useState<DevAppSummary | null>(null);
  const [promoting, setPromoting] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const fail = (e: unknown) => setStatus(e instanceof Error ? e.message : String(e));
  const { go, goFromHere, launch, opening, storeList } = useOpenApp(fail);
  /** Saves the open app's unsaved text now (set by its editor). */
  const flush = useRef<() => Promise<void>>(async () => {});
  const appFile = useAppFilePicker();
  const assistant = useDevAssistant(inChat);
  useChatAddress(assistant.runtime, inChat, inChat ? thread : undefined);
  /** The Chat page's right panel has a Code toggle in its header (kept on this device), and whether it is pressed. */
  const [chatCode, setChatCode] = useKept("appos:dev-chat-code", false);
  const [codeShown, setCodeShown] = useState(false);
  const showCode = chatCode && codeShown;
  // The dev app on screen: the one the address names, or on the Chat page the one its thread is about.
  const [app, setApp] = useDevApp(inChat ? assistant.appId : homeId ? undefined : id);
  assistant.open.current = app ? { id: app.id, name: app.name } : undefined;
  /** The installed app that's open, whole: undefined while it loads, null when there is none. */
  const [homeApp, setHomeApp] = useState<{ id: string; app: InstalledApp | null }>();
  const home = homeApp?.id === homeId ? homeApp?.app : undefined;
  const logs = useLogs(id);
  /** Counts Reloads: each starts the preview over. */
  const [restart, setRestart] = useState(0);
  // An app is open, or on its way: its panels are there. Not for an address that names no app.
  const working = id !== undefined && (homeId ? home : app) !== null;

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

  useEffect(() => {
    if (!homeId) return;
    let stale = false;
    const load = () => void getApp(homeId).then((found) => !stale && setHomeApp({ id: homeId, app: found ?? null }), () => {});
    load();
    // An update is another build: its preview and its code follow it.
    const off = onAppsChanged(load);
    return () => {
      stale = true;
      off();
    };
  }, [homeId]);

  useEffect(() => {
    let stale = false;
    if (store) {
      void loadUnpublished().then((list) => !stale && setUnpublished(list), () => {});
      void loadCatalog().then((list) => !stale && setCatalog(list), () => {});
    } else {
      setUnpublished([]);
      setCatalog([]);
    }
    return () => {
      stale = true;
    };
  }, [store]);

  // An app here shows its logo as the store has it now, as /dev/store does, not the one inside the build it runs,
  // which may be an older drawing. An app the store doesn't have keeps its own.
  const logos = new Map([...catalog, ...unpublished].flatMap((c) => (c.icon ? [[c.id, c.icon] as const] : [])));
  const shownApps = homeApps.map((a) => ({ ...a, icon: logos.get(a.bundleId) ?? a.icon }));

  // What one app said doesn't follow the person to the next.
  useEffect(() => setStatus(null), [param]);

  async function promote(appId: string) {
    setPromoting(appId);
    setStatus("Adding to the home screen…");
    try {
      // The home screen gets what's in the editor, not the last autosave.
      if (appId === app?.id) await flush.current();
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
  /**
   * Fork, in Developer: the app's newest build becomes a draft (forkToDraft), opened to edit unless the person went
   * elsewhere meanwhile. Nothing is added to Home, and the store's app stays as it is.
   */
  const forkInto = (name: string, build: () => Promise<Parameters<typeof forkToDraft>>) => {
    const at = window.location.href;
    setStatus(`Forking ${name}…`);
    void build()
      .then((from) => forkToDraft(...from))
      .then(
        (draft) => (window.location.href === at ? navigate(`/dev/${draft.id}`) : setStatus(`Forked ${name} into Drafts`)),
        (e: unknown) => setStatus(`Could not fork ${name}: ${e instanceof Error ? e.message : String(e)}`),
      );
  };
  const storeFork = (c: CatalogApp) =>
    forkInto(c.name, async () => {
      const { bytes, version, build } = await storeBuild(c);
      return [bytes, { did: c.id, name: c.name, version, build }];
    });
  /** The same for an app here: the build it runs becomes the draft. */
  const homeFork = (a: AppSummary) =>
    forkInto(a.name, async () => {
      const whole = await getApp(a.id);
      if (!whole) throw new Error("The app is no longer here.");
      return [await appBytes(whole), { did: a.bundleId, name: a.name, version: a.version, build: a.build }];
    });
  const homeInfo = (a: AppSummary) =>
    void loadFileTree().then(({ files }) => setInfo({ id: a.id, files: files.filter((f) => f.app.id === a.id) }), fail);
  const infoApp = info && homeApps.find((a) => a.id === info.id);

  const toggleMenu = (anchor: HTMLElement, what: { kind: "add" } | { kind: "tabs" } | { kind: "app"; id: string } | { kind: "home"; id: string } | { kind: "store"; app: CatalogApp }) =>
    setMenu((current) => (current?.anchor === anchor ? null : { ...what, anchor, side: anchor.closest(".dev-side") !== null }));
  const addMenu = (anchor: HTMLElement) => toggleMenu(anchor, { kind: "add" });
  const appMenu = (appId: string, anchor: HTMLElement) => toggleMenu(anchor, { kind: "app", id: appId });
  const homeMenu = (appId: string, anchor: HTMLElement) => toggleMenu(anchor, { kind: "home", id: appId });
  const menuApp = menu?.kind === "app" ? apps?.find((a) => a.id === menu.id) : undefined;
  const menuHome = menu?.kind === "home" ? homeApps.find((a) => a.id === menu.id) : undefined;
  const menuPromoted = menuApp && promotedApp(menuApp, installed);

  const devBar = app && (
    <DevBar
      app={app}
      promoted={Boolean(promotedApp(app, installed))}
      status={status}
      onReload={() => setRestart((n) => n + 1)}
      onMenu={(anchor) => appMenu(app.id, anchor)}
      menuOpen={menu?.kind === "app" && !menu.side && menu.id === app.id}
    />
  );

  return (
    // Around every page of Developer: assistant-ui keeps the thread inside its provider, and the conversation outlasts a page.
    <AssistantRuntimeProvider runtime={assistant.runtime}>
      <div className="dev">
        <Panels
          names={{ left: "apps", right: inChat ? "preview" : "code", bottom: "logs" }}
          // The code opens wide enough for its files beside the one open, and can be drawn out past the preview.
          sizes={{ left: ["288px", "192px", "400px"], right: ["520px", "280px", "75%"] }}
          defaultOpen={{ right: true }}
          keep="appos:dev-panels"
          left={
            <DevSide
              apps={apps}
              id={id}
              addAnchor={menu?.kind === "add" && menu.side ? menu.anchor : undefined}
              onAdd={addMenu}
              menuOpen={menu?.kind === "app" && menu.side ? menu.id : undefined}
              onMenu={appMenu}
              installed={shownApps}
              homeMenuOpen={menu?.kind === "home" && menu.side ? menu.id : undefined}
              onHomeMenu={homeMenu}
              store={store}
              at={inChat ? "chat" : inStore ? "store" : inApps ? "apps" : inFiles ? "files" : undefined}
              onTrash={() => setTrash(true)}
            />
          }
          right={
            inChat ? (
              app ? (
                // The preview stays running behind the code.
                <>
                  <div className="chat-side-view" hidden={showCode}>
                    <DevPreview key={app.id} app={app} restart={restart} />
                  </div>
                  {showCode && <DevCode key={app.id} app={app} flush={flush} onApp={setApp} />}
                </>
              ) : undefined
            ) : working ? (
              <>{home ? <AppCode key={home.id} app={home} /> : app && <DevCode key={app.id} app={app} flush={flush} onApp={setApp} />}</>
            ) : undefined
          }
          bottom={working ? <DevLogs key={id} logs={logs} /> : undefined}
          headers={{
            left: <DevSideTitle />,
            main: home ? (
              <AppBar
                app={{ ...home, icon: logos.get(home.bundleId) ?? home.icon }}
                status={status}
                onReload={() => setRestart((n) => n + 1)}
                onMenu={(anchor) => homeMenu(home.id, anchor)}
                menuOpen={menu?.kind === "home" && !menu.side && menu.id === home.id}
              />
            ) : inChat ? undefined : devBar,
            // On the Chat page the app is in the right panel, under its own bar.
            right: inChat ? (
              devBar && (
                <>
                  {devBar}
                  {/* The design system's icon Toggle: pressed, the panel shows the code. */}
                  {chatCode && <Tool icon="source-code" label="Code" aria-pressed={showCode} onClick={() => setCodeShown(!showCode)} />}
                  <Tool icon="add-01" label="Add tab" aria-haspopup="menu" aria-expanded={menu?.kind === "tabs"} onClick={(e) => toggleMenu(e.currentTarget, { kind: "tabs" })} />
                </>
              )
            ) : (
              "Code"
            ),
            bottom: id && <DevLogsHead appId={id} count={logs.length} />,
          }}
        >
          {inChat ? (
            <DevChat appId={app?.id} />
          ) : inStore ? (
            <DevStore
              list={(catalog, query) => storeList(catalog, homeApps, query)}
              opening={opening}
              status={status}
              onMenu={(app, anchor) => toggleMenu(anchor, { kind: "store", app })}
              menuOpen={menu?.kind === "store" ? menu.app.id : undefined}
            />
          ) : inApps ? (
            <DevApps
              apps={shownApps}
              status={status}
              store={store}
              onMenu={homeMenu}
              menuOpen={menu?.kind === "home" && !menu.side ? menu.id : undefined}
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
              // One with no build uploaded, and no copy here, has nothing to open.
              unpublished={(query) =>
                storeList(unpublished, homeApps, query).items.map((s) => (s.added || s.app.latest ? s : { ...s, description: `No build yet · ${s.description}`, open: undefined }))
              }
              opening={opening}
              onStoreMenu={(app, anchor) => toggleMenu(anchor, { kind: "store", app })}
              storeMenuOpen={menu?.kind === "store" ? menu.app.id : undefined}
            />
          ) : home ? (
            <AppPreview key={home.id} app={home} restart={restart} />
          ) : (homeId ? home : app) === null ? (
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
          {/* The Chat page's composer has that corner. */}
          {!inChat && <DevGoo onOpen={() => setMenu(null)} onAdd={addMenu} />}
        </Panels>
        {/* On the Chat page the conversation is the page. */}
        {!inChat && <DevAsk app={app ? { id: app.id, name: app.name } : undefined} onNew={assistant.startNew} />}

        {appFile.input}
        {menu?.kind === "add" && (
          <Menu label="Add" anchor={menu.anchor} align={menu.side ? "start" : "end"} onClose={() => setMenu(null)}>
            <MenuItem icon="pencil-edit-02" onClick={() => setCreating(true)}>Create…</MenuItem>
            <MenuItem icon="file-01" onClick={appFile.pick}>App file…</MenuItem>
            <MenuItem icon="folder-01" onClick={() => setZipping(true)}>Zip file…</MenuItem>
            <MenuSeparator />
            <MenuItem icon="git-branch" onClick={() => window.open(AGENTS_DOCS, "_blank", "noopener,noreferrer")}>Build with agents</MenuItem>
          </Menu>
        )}
        {menu?.kind === "tabs" && (
          <Menu label="Add tab" anchor={menu.anchor} align="end" onClose={() => setMenu(null)}>
            <MenuItem
              icon="source-code"
              checked={chatCode}
              onClick={() => {
                setChatCode(!chatCode);
                setCodeShown(!chatCode);
              }}
            >
              Code
            </MenuItem>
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
        {menu?.kind === "home" && menuHome && (
          <Menu label={menuHome.name} anchor={menu.anchor} align="end" onClose={() => setMenu(null)}>
            <MenuItem icon="arrow-up-right-01" onClick={() => void launch(menuHome.id)}>Open</MenuItem>
            <MenuItem icon="information-circle" onClick={() => homeInfo(menuHome)}>App info</MenuItem>
            <MenuItem icon="download-01" onClick={() => void downloadApp(menuHome.id).catch((e: Error) => setStatus(`Could not save ${menuHome.name}: ${e.message}`))}>Download</MenuItem>
            {!menuHome.remote && <MenuItem icon="git-fork" onClick={() => homeFork(menuHome)}>Fork to Drafts</MenuItem>}
          </Menu>
        )}
        {menu?.kind === "store" && (
          <Menu label={menu.app.name} anchor={menu.anchor} align="end" onClose={() => setMenu(null)}>
            {!homeApps.some((a) => a.bundleId === menu.app.id) && (
              <MenuItem icon="grid-view" onClick={() => onCopy(menu.app, "add", () => setStatus(`Added ${menu.app.name} to your apps`))}>Add to Apps</MenuItem>
            )}
            <MenuItem icon="add-01" onClick={() => storeNew(menu.app)}>New</MenuItem>
            <MenuItem icon="information-circle" onClick={() => storeInfo(menu.app)}>App info</MenuItem>
            <MenuItem icon="download-01" onClick={() => storeDownload(menu.app)}>Download</MenuItem>
            <MenuItem icon="git-fork" onClick={() => storeFork(menu.app)}>Fork to Drafts</MenuItem>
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
        {creating && (
          <Suspense>
            <CreateAppDialog onClose={() => setCreating(false)} onSubmit={async (name, made) => navigate(`/dev/${(await createDevApp(name, "html", made)).id}`)} />
          </Suspense>
        )}
        {zipping && (
          <Suspense>
            <AppFileDialog
              kind="zip"
              onClose={() => setZipping(false)}
              onFile={(file) => void zipToDraft(file).then((draft) => navigate(`/dev/${draft.id}`), (e: Error) => setStatus(`Could not add ${file.name}: ${e.message}`))}
            />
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
    </AssistantRuntimeProvider>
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

/** Add, Quick open, Apps and Files as a gooey plus beside the assistant, while the sidebar is put away. */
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
    { icon: "grid-view", label: "Apps", onClick: () => navigate("/dev/apps") },
    { icon: "folder-01", label: "Files", onClick: () => navigate("/dev/files") },
  ];
  return <GooeyPlus className="dev-goo" label="Developer menu" actions={actions} onOpen={onOpen} />;
}

/** A conversation with the assistant in the sidebar's Chats: its first question, which opens it on the Chat page (its address picks the thread), and Delete. */
function DevSideChat({ at }: { at: boolean }) {
  const { closeSheet } = usePanels();
  const id = useAuiState((s) => s.threadListItem.id);
  const title = useAuiState((s) => s.threadListItem.title) || "New chat";
  const current = useAuiState((s) => s.threadListItem.id === s.threads.mainThreadId);
  return (
    <ThreadListItemPrimitive.Root className="dev-side-item">
      <Link to={`/dev/chat/${threadSlug(id)}`} className="dev-side-row" aria-current={at && current ? "page" : undefined} onClick={closeSheet}>
        <span>{title}</span>
      </Link>
      <ThreadListItemPrimitive.Delete asChild>
        <IconButton size="sm" icon="delete-02" label={`Delete chat: ${title}`} />
      </ThreadListItemPrimitive.Delete>
    </ThreadListItemPrimitive.Root>
  );
}

/**
 * The left panel: Chat, Add and Developer's pages, over the conversations with the assistant (Chats), the apps the
 * person has (Installed) and the dev apps (Drafts), each of which folds away, over Resources and Trash.
 */
function DevSide({ apps, id, addAnchor, onAdd, menuOpen, onMenu, installed, homeMenuOpen, onHomeMenu, store, at, onTrash }: {
  apps: DevAppSummary[] | null;
  /** The app that's open. */
  id: string | undefined;
  /** The Add here that has its menu open: the row, or the one beside Drafts. */
  addAnchor: HTMLElement | undefined;
  onAdd: (anchor: HTMLElement) => void;
  /** The app whose menu is open from its row. */
  menuOpen: string | undefined;
  onMenu: (id: string, anchor: HTMLElement) => void;
  /** The apps the person has, as Home lists them. */
  installed: AppSummary[];
  /** The installed app whose menu is open from its row. */
  homeMenuOpen: string | undefined;
  onHomeMenu: (id: string, anchor: HTMLElement) => void;
  /** Whether the person has the App Store. */
  store: boolean;
  /** The page that's open, when it is one of these. */
  at: "chat" | "store" | "apps" | "files" | undefined;
  onTrash: () => void;
}) {
  const { closeSheet } = usePanels();
  const [drafts, setDrafts] = useKept("appos:dev-side-drafts", true);
  const [installs, setInstalls] = useKept("appos:dev-side-installed", true);
  const [chats, setChats] = useKept("appos:dev-side-chats", true);
  const anyChats = useAuiState((s) => s.threads.threadIds.length > 0);
  // The thread on screen is one not asked anything yet: Chat's own, not one of Chats.
  const fresh = useAuiState((s) => !s.threads.threadIds.includes(s.threads.mainThreadId));
  const addRow = useRef<HTMLButtonElement>(null);
  /** On a phone the panel is a sheet, which a pick puts away. */
  const pick = (go: () => void) => () => {
    closeSheet();
    go();
  };
  return (
    <div className="dev-side">
      <div className="dev-side-nav">
        <Link to="/dev/chat" className="dev-side-row" aria-current={at === "chat" && fresh ? "page" : undefined} onClick={closeSheet}>
          <Icon name="message-01" />
          Chat
        </Link>
        <button ref={addRow} type="button" className="dev-side-row" aria-haspopup="menu" aria-expanded={addAnchor !== undefined && addAnchor === addRow.current} onClick={(e) => onAdd(e.currentTarget)}>
          <Icon name="add-01" />
          Add
        </button>
        <Link to="/dev/apps" className="dev-side-row" aria-current={at === "apps" ? "page" : undefined} onClick={closeSheet}>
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
      <nav className="dev-side-list" aria-label="Chats and apps">
        {anyChats && (
          <div className="dev-side-head">
            <button type="button" className="dev-side-fold" aria-expanded={chats} onClick={() => setChats(!chats)}>
              Chats
              <Icon name="arrow-right-01" size={14} />
            </button>
          </div>
        )}
        {chats && <ThreadListPrimitive.Items>{() => <DevSideChat at={at === "chat"} />}</ThreadListPrimitive.Items>}
        {installed.length > 0 && (
          <div className="dev-side-head">
            <button type="button" className="dev-side-fold" aria-expanded={installs} onClick={() => setInstalls(!installs)}>
              Installed
              <Icon name="arrow-right-01" size={14} />
            </button>
          </div>
        )}
        {installs && installed.map((a) => (
          <div key={a.id} className="dev-side-item">
            <Link to={`/dev/${a.id}`} className="dev-side-row" aria-current={a.id === id ? "page" : undefined} onClick={closeSheet}>
              <AppIcon name={a.name} icon={a.icon} appKey={a.key} />
              <span>{a.name}</span>
            </Link>
            <IconButton
              size="sm"
              icon="more-horizontal"
              label={`More for ${a.name}`}
              aria-haspopup="menu"
              aria-expanded={homeMenuOpen === a.id}
              onClick={(e) => onHomeMenu(a.id, e.currentTarget)}
            />
          </div>
        ))}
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
function DevHead({ title, count, lede, search, query, onQuery, sides, on = NO_SIDES, onSides, view, onView, children }: {
  title: string;
  /** How many the page lists, small beside the title. */
  count?: number;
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
        <h2>
          {title}
          {count !== undefined && <span className="dev-count">{count}</span>}
        </h2>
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
          tip={sides ? "Filter" : "View"}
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
        <DevHead title="Store" count={shown?.length} lede="Apps published for appOS. Open one to add it to yours." search="Search the store" query={query} onQuery={setQuery} sides={["Added", "Not added"]} on={on} onSides={setOn} view={view} onView={setView} />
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
            <h3>
              {shelf.label}
              <span className="dev-count">{shelf.items.length}</span>
            </h3>
            <StoreCards items={shelf.items} view={view} opening={opening} onMenu={onMenu} menuOpen={menuOpen} />
          </section>
        ))}
        {shown?.length === 0 && <p className="dev-home-none">{listed!.items.length ? "No apps match." : listed!.empty}</p>}
      </div>
    </div>
  );
}

/** A store app's card. Without `open` there is nothing of it to open: it only shows. */
type StoreCard = Omit<StoreItem, "open"> & { open?: () => void };

/** Store apps as cards: one opens its copy here, and is added first when there is none. */
function StoreCards({ items, view, opening, onMenu, menuOpen }: {
  items: StoreCard[];
  view: View;
  /** The store apps being added now. */
  opening: string[];
  onMenu: (app: CatalogApp, anchor: HTMLElement) => void;
  /** The store app whose menu is open. */
  menuOpen: string | undefined;
}) {
  return (
    <ul className="dev-cards" data-view={view}>
      {items.map(({ app: c, added, description, open }) => (
        <li key={c.id} className="dev-card">
          <button type="button" className="dev-card-open" disabled={!open || opening.includes(c.id)} onClick={open}>
            <AppIcon name={c.name} icon={c.icon} appKey={c.id} />
            <span className="dev-card-text">
              <span className="dev-card-title">{c.name}</span>
              <span className="dev-card-desc">
                {opening.includes(c.id) ? "Opening…" : `${added ? "Added · " : ""}${description ?? ""}`}
              </span>
            </span>
          </button>
          {open && (
            <IconButton
              size="sm"
              icon="more-horizontal"
              label={`More for ${c.name}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen === c.id}
              onClick={(e) => onMenu(c, e.currentTarget)}
            />
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * /dev/apps: the apps the person has, as cards, as /dev/store has the store's, with a search over them. One opens in
 * Developer (/dev/<its id>): itself running, beside its code. Add goes to the store, where an app is added to these.
 */
function DevApps({ apps, status, store, onMenu, menuOpen }: {
  apps: AppSummary[];
  status: string | null;
  /** Whether the person has the App Store. */
  store: boolean;
  onMenu: (id: string, anchor: HTMLElement) => void;
  /** The app whose menu is open from its card. */
  menuOpen: string | undefined;
}) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [view, setView] = useView();
  const wanted = query.trim().toLowerCase();
  // The newest first, as /dev has its drafts.
  const shown = apps.filter((a) => a.name.toLowerCase().includes(wanted)).sort((a, b) => b.addedAt - a.addedAt);

  return (
    <div className="dev-home">
      <div className="dev-home-column">
        <DevHead title="Apps" count={shown.length} lede="The apps you have. Open one to see it run beside its code." search="Search apps" query={query} onQuery={setQuery} view={view} onView={setView}>
          {store && (
            <Button icon="add-01" className="dev-add" onClick={() => navigate("/dev/store")}>
              Add
            </Button>
          )}
        </DevHead>
        {status && <p className="dev-home-status" role="status">{status}</p>}
        {shown.length > 0 && (
          <section className="dev-group" aria-label="Installed">
            <ul className="dev-cards" data-view={view}>
              {shown.map((a) => (
                <li key={a.id} className="dev-card">
                  <button type="button" className="dev-card-open" onClick={() => navigate(`/dev/${a.id}`)}>
                    <AppIcon name={a.name} icon={a.icon} appKey={a.key} />
                    <span className="dev-card-text">
                      <span className="dev-card-title">{a.name}</span>
                      <span className="dev-card-desc">{a.description || `Added ${ago(a.addedAt)}`}</span>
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
        {apps.length === 0 ? (
          <AppsEmpty title="No apps yet">{store ? "Add one from the store, or put a draft on the home screen." : "Put a draft on the home screen, or open an app file."}</AppsEmpty>
        ) : (
          shown.length === 0 && <p className="dev-home-none">No apps match.</p>
        )}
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

/**
 * /dev: every dev app as a card, under its title, with a search over them and Add beside it. Under them, for members,
 * the repository's apps the store doesn't list yet, as /dev/store has the store's.
 */
function DevHome({ apps, installed, status, onAdd, addAnchor, onMenu, menuOpen, unpublished, opening, onStoreMenu, storeMenuOpen }: {
  apps: DevAppSummary[] | null;
  installed: Set<string>;
  status: string | null;
  onAdd: (anchor: HTMLElement) => void;
  /** The Add button here that has its menu open. */
  addAnchor: HTMLElement | undefined;
  onMenu: (id: string, anchor: HTMLElement) => void;
  /** The app whose menu is open from its card. */
  menuOpen: string | undefined;
  /** The unpublished apps matching a search, as the store lists its own. */
  unpublished: (query: string) => StoreCard[];
  /** The unpublished apps being added now. */
  opening: string[];
  onStoreMenu: (app: CatalogApp, anchor: HTMLElement) => void;
  /** The unpublished app whose menu is open. */
  storeMenuOpen: string | undefined;
}) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [on, setOn] = useState<Sides>(new Set());
  const [view, setView] = useView();
  const wanted = query.trim().toLowerCase();
  const repo = unpublished(query).filter((s) => passes(on, s.added));
  // The newest work first.
  const shown = apps?.filter((a) => a.name.toLowerCase().includes(wanted) && passes(on, Boolean(promotedApp(a, installed)))).sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <div className="dev-home">
      <div className="dev-home-column">
        <DevHead title="Developer" lede="Make apps and run them, each in its own sandbox." search="Search apps" query={query} onQuery={setQuery} sides={["On the home screen", "Not on the home screen"]} on={on} onSides={setOn} view={view} onView={setView}>
          <Button icon="add-01" className="dev-add" aria-haspopup="menu" aria-expanded={addAnchor !== undefined} onClick={(e) => onAdd(e.currentTarget)}>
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
          <AppsEmpty title="No apps yet">Create one, drop an app file here, or have an agent build one.</AppsEmpty>
        ) : (
          shown?.length === 0 && repo.length === 0 && <p className="dev-home-none">No apps match.</p>
        )}
        {repo.length > 0 && (
          <section className="dev-group" aria-label="Unpublished">
            <h3>Unpublished</h3>
            <StoreCards items={repo} view={view} opening={opening} onMenu={onStoreMenu} menuOpen={storeMenuOpen} />
          </section>
        )}
      </div>
    </div>
  );
}
