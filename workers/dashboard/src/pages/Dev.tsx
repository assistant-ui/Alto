import { lazy, useEffect, useRef, useState } from "react";
import { LazyPart } from "../components/ErrorBoundary";
import { useNavigate, useParams } from "react-router";
import { AssistantRuntimeProvider, useAuiState } from "@assistant-ui/react";
import { Button } from "../components/Button";
import { useAppFilePicker } from "../components/DropToInstall";
import { GooeyPlus, type GooeyAction } from "../components/GooeyPlus";
import { ConfirmDialog } from "../components/HomeSheets";
import { Menu, MenuItem, MenuSeparator } from "../components/Menu";
import { Panels, usePanels } from "../components/Panels";
import { downloadApp, getApp, listApps, onAppsChanged, type AppSummary, type InstalledApp } from "../lib/apps";
import { loadCatalog, loadUnpublished, useStoreAccess, type CatalogApp } from "../lib/catalog";
import { createDevApp, forkToDraft, removeDevApp, zipToDraft } from "../lib/dev-apps";
import { listDevApps, onDevAppsChanged, promotedApp, type DevAppSummary } from "../lib/dev-store";
import { newFile, openHomeFile } from "../lib/files";
import type { LiveFile } from "../lib/live-files";
import { appBytes } from "../lib/hosted";
import { openQuickOpen } from "../lib/sandbox";
import { useFiles } from "../lib/use-files";
import { useOpenApp } from "../lib/use-open-app";
import type { DevApp } from "../lib/dev-store";
import { isStarter } from "../lib/starter";
import { PageSkeleton, SkeletonReveal } from "../components/SkeletonReveal";
import { promoteDevApp } from "../lib/tools";
import { useKept } from "../lib/use-kept";
import { AGENTS_DOCS } from "../name";
import { DevAsk, useChatAddress, useDevAssistant } from "./DevAsk";
import { DevChat } from "./DevChat";
import { AppBar, AppCode, AppPreview, DevBar, DevCode, DevLogs, DevLogsHead, DevPreview, Tool, useDevApp, useLogs } from "./DevWorkspace";

/** A menu under the button that opened it: Add's, the Chat page's Add tab's, a dev app's, an installed app's or a store app's. `side`: opened from the sidebar, not the page. */
type DevMenu = { anchor: HTMLElement; side: boolean } & ({ kind: "add" } | { kind: "tabs" } | { kind: "app"; id: string } | { kind: "home"; id: string });

const AppInfo = lazy(() => import("../components/AppInfo").then((m) => ({ default: m.AppInfo })));
const CreateAppDialog = lazy(() => import("../components/CreateAppDialog"));
const AppFileDialog = lazy(() => import("../components/AppFileDialog"));

/**
 * Chat, and the app being made, in panels (components/Panels.tsx). /chat is a conversation with the assistant as a
 * page (DevChat.tsx), and /chat/<thread> one already begun, with the app it is about running in the right panel,
 * where Add tab puts a Code toggle in the panel's header to see its code instead. /dev/<id> is one app open to work on,
 * running (DevWorkspace.tsx), with its code in the right panel and its logs in the bottom one: a draft, or an installed
 * app to look at, itself running beside the files of its build, read-only. An app's menu and its dialogs are here.
 * There is no sidebar of its own: Alto's has Chat, and the conversations and drafts in its Recents (NavSidebar.tsx);
 * the drafts, the assistant's skills and the repository's apps are in Library (Library.tsx). A gooey plus beside the
 * assistant has Add and Quick open.
 */
export function Dev() {
  const { id: param, thread } = useParams();
  // /chat names no app: at /dev/<id> a dev app's id starts "dev-", and any other id is an installed app's.
  // /dev/store, /dev/apps and /dev/files were pages once: what they listed is under Chat's plus.
  const inChat = param === undefined;
  const gone = param === "store" || param === "apps" || param === "files";
  const id = inChat || gone ? undefined : param;
  const homeId = id && !id.startsWith("dev-") ? id : undefined;
  const navigate = useNavigate();
  useEffect(() => {
    if (gone) navigate("/chat", { replace: true });
  }, [gone]);
  const [apps, setApps] = useState<DevAppSummary[] | null>(null);
  const [installed, setInstalled] = useState<Set<string>>(new Set());
  /** The apps here, with what each is a copy of (a store app's DID). */
  const [homeApps, setHomeApps] = useState<AppSummary[]>([]);
  /** App info, open on an app here (its id), with the files. */
  const [info, setInfo] = useState<string | null>(null);
  const infoFiles = useFiles(info !== null);
  /** A question a store app's menu asks before it acts. */
  const store = useStoreAccess();
  /** The repository's apps the store doesn't list yet: for members, as the store is. */
  const [unpublished, setUnpublished] = useState<CatalogApp[]>([]);
  /** The store's apps, for their logos and Chat's Store: undefined while they load, an Error when they couldn't. */
  const [catalog, setCatalog] = useState<CatalogApp[] | Error>();
  /** Counts Chat's Store's Try again: each loads the catalog again. */
  const [catalogTry, setCatalogTry] = useState(0);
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
  const [chatCode, setChatCode] = useKept("alto:dev-chat-code", false);
  const [codeShown, setCodeShown] = useState(false);
  const showCode = chatCode && codeShown;
  // The dev app on screen: the one the address names, or on the Chat page the one its thread is about.
  const [app, setApp] = useDevApp(inChat ? assistant.appId : homeId ? undefined : id);
  assistant.open.current = app ? { id: app.id, name: app.name } : undefined;
  /** The installed app that's open, whole: undefined while it loads, null when there is none. */
  const [homeApp, setHomeApp] = useState<{ id: string; app: InstalledApp | null }>();
  const home = homeApp?.id === homeId ? homeApp?.app : undefined;
  /** The file the open installed app's preview runs on, picked on its start page: none, and a file-based app shows that page. */
  const [pickedFile, setHomeFile] = useState<{ app: string; file: LiveFile }>();
  const homeFile = pickedFile && pickedFile.app === homeId ? pickedFile.file : undefined;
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
    if (store) void loadUnpublished().then((list) => !stale && setUnpublished(list), () => {});
    else setUnpublished([]);
    return () => {
      stale = true;
    };
  }, [store]);

  useEffect(() => {
    let stale = false;
    setCatalog(undefined);
    if (store) void loadCatalog().then((list) => !stale && setCatalog(list), (e: unknown) => !stale && setCatalog(e instanceof Error ? e : new Error(String(e))));
    return () => {
      stale = true;
    };
  }, [store, catalogTry]);

  // An app here shows its logo as the store has it now, not the one inside the build it runs,
  // which may be an older drawing. An app the store doesn't have keeps its own.
  const logos = new Map([...(Array.isArray(catalog) ? catalog : []), ...unpublished].flatMap((c) => (c.icon ? [[c.id, c.icon] as const] : [])));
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

  const makeNew = async (appId: string) => {
    const app = await getApp(appId);
    if (!app) throw new Error("The app is no longer here.");
    return newFile(app);
  };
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
  /** The same for an app here: the build it runs becomes the draft. */
  const homeFork = (a: AppSummary) =>
    forkInto(a.name, async () => {
      const whole = await getApp(a.id);
      if (!whole) throw new Error("The app is no longer here.");
      return [await appBytes(whole), { did: a.bundleId, name: a.name, version: a.version, build: a.build }];
    });
  const infoApp = info && homeApps.find((a) => a.id === info);

  const toggleMenu = (anchor: HTMLElement, what: { kind: "add" } | { kind: "tabs" } | { kind: "app"; id: string } | { kind: "home"; id: string }) =>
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
      <div className="dev relative flex-1 min-w-0 min-h-0 flex text-ui leading-ui [&_:where(.dev-side-row,_.dev-side-fold,_.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:h-auto [&_:where(.dev-side-row,_.dev-side-fold,_.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:p-0 [&_:where(.dev-side-row,_.dev-side-fold,_.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[border:none] [&_:where(.dev-side-row,_.dev-side-fold,_.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[background:none] [&_:where(.dev-side-row,_.dev-side-fold,_.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:text-inherit [&_:where(.dev-side-row,_.dev-side-fold,_.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[font-family:inherit] [&_:where(.dev-side-row,_.dev-side-fold,_.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:text-[length:inherit] [&_:where(.dev-side-row,_.dev-side-fold,_.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[font-weight:inherit] [&_:where(.dev-side-row,_.dev-side-fold,_.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[font-style:inherit] [&_:where(.dev-side-row,_.dev-side-fold,_.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:leading-[inherit] [&_:where(.dev-side-row,_.dev-side-fold,_.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:text-left [&_:is(.dev-side-item,_.dev-card,_.dev-file)>.icon-button]:absolute [&_:is(.dev-side-item,_.dev-card,_.dev-file)>.icon-button]:top-1/2 [&_:is(.dev-side-item,_.dev-card,_.dev-file)>.icon-button]:right-[3px] [&_:is(.dev-side-item,_.dev-card,_.dev-file)>.icon-button]:[transform:translateY(-50%)] [&_:is(.dev-side-item,_.dev-card,_.dev-file)>.icon-button]:opacity-0 [&_:is(.dev-side-item,_.dev-card,_.dev-file):is(:hover,_:focus-within)>.icon-button]:opacity-100 [&&_:is(.dev-side-item,_.dev-card,_.dev-file)>.icon-button[aria-expanded='true']]:opacity-100 no-hover:[&_:is(.dev-side-item,_.dev-card,_.dev-file)>.icon-button]:opacity-100 [&_.panel-header-title>.icon-tile]:[--icon:20px] [&_.panel-header-title>.icon-tile]:my-0 [&_.panel-header-title>.icon-tile]:mx-1 [&_.panel-header-title>.icon-tile]:rounded-sm [.about-code>&]:h-full [.about-code>&>*]:flex-1 [.about-code>&>*]:min-w-0">
        <Panels
          names={{ left: "apps", right: inChat ? "preview" : "code", bottom: "logs" }}
          // The code opens wide enough for its files beside the one open, and can be drawn out past the preview.
          sizes={{ right: ["520px", "280px", "75%"] }}
          defaultOpen={{ right: true }}
          keep="alto:dev-panels"
          right={
            inChat ? (
              app ? (
                // The preview stays running behind the code.
                <>
                  <ChatPreview key={app.id} app={app} restart={restart} hidden={showCode} />
                  {showCode && <DevCode key={app.id} app={app} flush={flush} onApp={setApp} />}
                </>
              ) : undefined
            ) : working ? (
              <>{home ? <AppCode key={home.id} app={home} /> : app && <DevCode key={app.id} app={app} flush={flush} onApp={setApp} />}</>
            ) : undefined
          }
          bottom={working ? <DevLogs key={id} logs={logs} /> : undefined}
          headers={{
            main: home ? (
              <AppBar
                app={{ ...home, icon: logos.get(home.bundleId) ?? home.icon }}
                status={status}
                onFiles={homeFile ? () => setHomeFile(undefined) : undefined}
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
            <DevChat
              appId={app?.id}
              apps={apps}
              onApp={assistant.setApp}
              installed={shownApps}
              onInstalled={(app) => navigate(`/dev/${app}`)}
              onFile={(f) => void openHomeFile(f).then(go, fail)}
              store={store ? { items: Array.isArray(catalog) ? storeList(catalog, homeApps, "").items : catalog, retry: () => setCatalogTry((n) => n + 1) } : undefined}
              opening={opening}
              status={status}
              model={assistant.model}
              gateway={assistant.gateway}
              onModel={assistant.setModel}
            />
          ) : id === undefined ? null : home ? (
            <AppPreview key={home.id} app={home} restart={restart} file={homeFile} onFile={(file) => setHomeFile(file && { app: home.id, file })} />
          ) : (homeId ? home : app) === null ? (
            <div className="dev-missing flex-1 flex flex-col items-center justify-center gap-1 p-4 text-center text-muted-foreground [&_h2]:m-0 [&_h2]:text-heading [&_h2]:font-book [&_h2]:text-foreground [&_p]:m-0 [&_.button]:mt-3">
              <h2>This app isn&apos;t here</h2>
              <p>It may have been deleted, or the link may be wrong.</p>
              <Button className="secondary" onClick={() => navigate("/chat")}>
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
            <MenuItem icon="information-circle" onClick={() => setInfo(menuHome.id)}>App info</MenuItem>
            <MenuItem icon="download-01" onClick={() => void downloadApp(menuHome.id).catch((e: Error) => setStatus(`Could not save ${menuHome.name}: ${e.message}`))}>Download</MenuItem>
            {!menuHome.remote && <MenuItem icon="git-fork" onClick={() => homeFork(menuHome)}>Fork to Drafts</MenuItem>}
          </Menu>
        )}
        {infoApp && (
          <LazyPart>
            <AppInfo
              app={infoApp}
              onClose={() => setInfo(null)}
              onOpen={() => {
                setInfo(null);
                void launch(infoApp.id);
              }}
              files={{
                tree: infoFiles,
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
          </LazyPart>
        )}
        {creating && (
          <LazyPart>
            <CreateAppDialog onClose={() => setCreating(false)} onSubmit={async (name, made) => navigate(`/dev/${(await createDevApp(name, "html", made)).id}`)} />
          </LazyPart>
        )}
        {zipping && (
          <LazyPart>
            <AppFileDialog
              kind="zip"
              onClose={() => setZipping(false)}
              onFile={(file) => void zipToDraft(file).then((draft) => navigate(`/dev/${draft.id}`), (e: Error) => setStatus(`Could not add ${file.name}: ${e.message}`))}
            />
          </LazyPart>
        )}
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
                () => gone === id && navigate("/chat"),
                (e: Error) => setStatus(e.message),
              );
            }}
          />
        )}
      </div>
    </AssistantRuntimeProvider>
  );
}

/**
 * The Chat page's app, running: the design system's SkeletonReveal. While the assistant is writing an app that has
 * no page of its own yet (it is still the welcome page), a skeleton of a page pulses in its place; the app cross-fades
 * in once it has one, or the assistant stops.
 */
function ChatPreview({ app, restart, hidden }: { app: DevApp; restart: number; hidden: boolean }) {
  const running = useAuiState((s) => s.thread.isRunning);
  const loading = running && isStarter(app.files["/index.html"]);
  return (
    // The Chat page's right panel: the app's preview, which stays running while the header's Code toggle shows its
    // code.
    <div className="chat-side-view flex-1 min-h-0 flex flex-col [&[hidden]]:hidden [&>.reveal]:flex-1 [&>.reveal]:min-h-0 [&_.reveal-content]:flex [&_.reveal-content]:flex-col [&_.reveal-content]:min-h-0" hidden={hidden}>
      <SkeletonReveal
        loading={loading}
        skeleton={<PageSkeleton />}
      >
        <DevPreview app={app} restart={restart} />
      </SkeletonReveal>
    </div>
  );
}

/** Add and Quick open as a gooey plus beside the assistant, while the sidebar is put away. */
function DevGoo({ onOpen, onAdd }: {
  onOpen: () => void;
  onAdd: (anchor: HTMLElement) => void;
}) {
  const { isOpen } = usePanels();
  if (isOpen("left")) return null;
  const actions: GooeyAction[] = [
    { icon: "add-01", label: "Add", onClick: (plus) => plus && onAdd(plus) },
    { icon: "search-01", label: "Search", onClick: openQuickOpen },
  ];
  return /* Developer's: beside the assistant's critter (.ask-ai, 48px at 16px from the right), level with its middle, while the sidebar is put away. */ <GooeyPlus className="dev-goo [&.dev-goo]:fixed right-19 bottom-[calc(30px_+_var(--safe-bottom))] z-30" label="Developer menu" actions={actions} onOpen={onOpen} />;
}

