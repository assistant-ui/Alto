import { lazy, useEffect, useRef, useState } from "react";
import { LazyPart } from "../components/error-boundary";
import { useNavigate, useParams } from "react-router";
import { Button } from "../components/button";
import { useAppFilePicker } from "../apps/install/drop-to-install";
import { GooeyPlus, type GooeyAction } from "../shell/header/gooey-plus";
import { AppFileItems } from "../components/app-file-items";
import { Menu, MenuItem, MenuSeparator } from "../components/menu";
import { Panels } from "../components/panels";
import { getApp, listApps, onAppsChanged } from "../apps/records/store";
import type { AppSummary, InstalledApp } from "../apps/records/model";
import { loadCatalog, loadUnpublished, useStoreAccess, useUnpublishedAccess, type CatalogApp } from "../apps/catalog/catalog";
import { say } from "../shell/panels/say";
import { setTabInfo } from "../shell/tabs/tabs";
import { createDevApp, forkToDraft, zipToDraft } from "../developer/dev-apps";
import { newFile } from "../files/create";
import type { LiveFile } from "../files/livefile/records";
import { appBytes } from "../apps/bundles/bytes";
import { openQuickOpen } from "../shell/shell-actions";
import { useFiles } from "../files/listing/use-files";
import { openBrowse } from "../files/browser/open-browse";
import { useOpenApp } from "../files/opening/use-open-app";
import { AGENTS_DOCS } from "../name";
import { devLook } from "../components/looks";
import { AppBar, AppCode, AppPreview, DevBar, DevCode, DevLogsHead, DevLogsPanel, DevPreview, useDevApp, useDraftMenu, useLogs } from "../developer/workspace/dev-workspace";
import { downloadApp } from "../apps/install/bundle-file";
import { openHomeFile } from "../files/opening/open-file";

/** A menu under the button that opened it: Add's or an installed app's. */
type DevMenu = { anchor: HTMLElement } & ({ kind: "add" } | { kind: "home"; id: string });

const AppInfo = lazy(() => import("../apps/info/app-info").then((m) => ({ default: m.AppInfo })));
const CreateAppDialog = lazy(() => import("../apps/create-app-dialog"));
const AppFileDialog = lazy(() => import("../components/app-file-dialog"));

/**
 * An app being made, in panels. /dev/<id> is one app open to work on, running,
 * with its code in the right panel and its logs in the bottom one: a draft, or an installed app to look at, itself running
 * beside the files of its build, read-only. An app's menu and its dialogs are here. There is no sidebar of its own: Alto's
 * has Chat, and the drafts in its Recents; the drafts are in Browse too, and the repository's apps on
 * /dev/run. One Chat makes opens beside its conversation instead. A gooey plus beside the assistant has Add and Quick open.
 */
export function Dev() {
  const { id: param } = useParams();
  // A dev app's id starts "dev-", and any other id is an installed app's. /dev/store, /dev/apps and /dev/files were pages once.
  const gone = param === "store" || param === "apps" || param === "files";
  const id = gone ? undefined : param;
  const homeId = id && !id.startsWith("dev-") ? id : undefined;
  const navigate = useNavigate();
  useEffect(() => {
    if (gone) navigate("/chat", { replace: true });
  }, [gone]);
  /** The apps here, with what each is a copy of (a store app's DID). */
  const [homeApps, setHomeApps] = useState<AppSummary[]>([]);
  /** App info, open on an app here (its id), with the files. */
  const [info, setInfo] = useState<string | null>(null);
  const infoFiles = useFiles(info !== null);
  /** A question a store app's menu asks before it acts. */
  const store = useStoreAccess();
  const member = useUnpublishedAccess();
  /** The repository's apps the store doesn't list yet: for members. */
  const [unpublished, setUnpublished] = useState<CatalogApp[]>([]);
  /** The store's apps, for their logos. */
  const [catalog, setCatalog] = useState<CatalogApp[]>([]);
  const [menu, setMenu] = useState<DevMenu | null>(null);
  const [creating, setCreating] = useState(false);
  /** Add's "Zip file…", open. */
  const [zipping, setZipping] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const fail = (e: unknown) => setStatus(e instanceof Error ? e.message : String(e));
  const { go, goFromHere, launch } = useOpenApp(fail);
  /** Saves the open app's unsaved text now (set by its editor). */
  const flush = useRef<() => Promise<void>>(async () => {});
  const appFile = useAppFilePicker();
  /** The dev app the address names. */
  const [app, setApp] = useDevApp(homeId ? undefined : id);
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
    let stale = false;
    const load = () =>
      void listApps().then((list) => {
        if (stale) return;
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
    if (member) void loadUnpublished().then((list) => !stale && setUnpublished(list), () => {});
    else setUnpublished([]);
    return () => {
      stale = true;
    };
  }, [member]);

  useEffect(() => {
    let stale = false;
    if (store) void loadCatalog().then((list) => !stale && setCatalog(list), () => {});
    else setCatalog([]);
    return () => {
      stale = true;
    };
  }, [store]);

  // An app here shows its logo as the store has it now, not the one inside the build it runs,
  // which may be an older drawing. An app the store doesn't have keeps its own.
  const logos = new Map([...catalog, ...unpublished].flatMap((c) => (c.icon ? [[c.id, c.icon] as const] : [])));

  // What one app said doesn't follow the person to the next.
  useEffect(() => setStatus(null), [param]);

  const draftMenu = useDraftMenu({ app: app ?? undefined, flush, onStatus: setStatus, onGone: () => navigate("/chat") });

  const makeNew = async (appId: string) => {
    const app = await getApp(appId);
    if (!app) throw new Error("The app is no longer here.");
    return newFile(app);
  };
  /** How a draft being made ends, from the press on: it opens, or the bar says what went wrong. With another page or app open by then, a toast says either. */
  const ending = () => {
    const at = window.location.pathname;
    return (text: string, draft?: { id: string }) => {
      if (window.location.pathname !== at) say(text, !draft);
      else if (draft) navigate(`/dev/${draft.id}`);
      else setStatus(text);
    };
  };
  const homeFork = async (app: AppSummary) => {
    const end = ending();
    setStatus(`Forking ${app.name}…`);
    try {
      const whole = await getApp(app.id);
      if (!whole) throw new Error("The app is no longer here.");
      const draft = await forkToDraft(await appBytes(whole), { did: app.bundleId, name: app.name, version: app.version, build: app.build });
      end(`Forked ${app.name} into App drafts`, draft);
    } catch (e) {
      end(`Could not fork ${app.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const zipDraft = async (file: File) => {
    const end = ending();
    try {
      const draft = await zipToDraft(file);
      end(`Added ${draft.name} to App drafts`, draft);
    } catch (e) {
      end(`Could not add ${file.name}: ${(e as Error).message}`);
    }
  };
  const infoApp = info && homeApps.find((a) => a.id === info);

  const toggleMenu = (anchor: HTMLElement, what: { kind: "add" } | { kind: "home"; id: string }) =>
    setMenu((current) => (current?.anchor === anchor ? null : { ...what, anchor }));
  const addMenu = (anchor: HTMLElement) => toggleMenu(anchor, { kind: "add" });
  const homeMenu = (appId: string, anchor: HTMLElement) => toggleMenu(anchor, { kind: "home", id: appId });
  const menuHome = menu?.kind === "home" ? homeApps.find((a) => a.id === menu.id) : undefined;
  // What is in front, for the assistant beside it.
  const by = JSON.stringify([app?.madeBy, app?.letIn]);
  useEffect(() => {
    if (app) setTabInfo(app.id, { name: app.name, appKey: app.id, title: app.name, app: { did: app.signingKey, name: app.name }, draft: { id: app.id, madeBy: app.madeBy, letIn: app.letIn } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app?.id, app?.name, by]);

  const devBar = app && (
    <DevBar
      app={app}
      promoted={Boolean(draftMenu.promoted)}
      status={status}
      onReload={() => setRestart((n) => n + 1)}
      onMenu={draftMenu.toggle}
      menuOpen={draftMenu.isOpen}
    />
  );

  return (
      <div className={`${devLook} fills relative flex-1 min-w-0 min-h-0 flex`}>
        <Panels
          names={{ right: "code", bottom: "logs" }}
          // The code opens wide enough for its files beside the one open, and can be drawn out past the preview.
          sizes={{ right: ["520px", "280px", "75%"] }}
          keep="alto:dev-panels"
          right={
            working ? (
              <>{home ? <AppCode key={home.id} app={home} /> : app && <DevCode key={app.id} app={app} flush={flush} onApp={setApp} />}</>
            ) : undefined
          }
          bottom={working ? <DevLogsPanel key={id} logs={logs} /> : undefined}
          headers={{
            main: home ? (
              <AppBar
                app={{ ...home, icon: logos.get(home.bundleId) ?? home.icon }}
                status={status}
                onFiles={homeFile ? () => setHomeFile(undefined) : undefined}
                onReload={() => setRestart((n) => n + 1)}
                onMenu={(anchor) => homeMenu(home.id, anchor)}
                menuOpen={menu?.kind === "home" && menu.id === home.id}
              />
            ) : devBar,
            right: "Code",
            bottom: id && <DevLogsHead appId={id} count={logs.length} />,
          }}
        >
          {id === undefined ? null : home ? (
            <AppPreview key={home.id} app={home} restart={restart} file={homeFile} onFile={(file) => setHomeFile(file && { app: home.id, file })} />
          ) : (homeId ? home : app) === null ? (
            <div className="dev-missing flex-1 flex flex-col items-center justify-center gap-1 p-4 text-center text-muted-foreground [&_h2]:m-0 [&_h2]:text-heading [&_h2]:font-book [&_h2]:text-foreground [&_p]:m-0 [&_.button]:mt-3">
              <h2>This app isn&apos;t here</h2>
              <p>It may have been deleted, or the link may be wrong.</p>
              <Button className="secondary" onClick={() => void openBrowse("/?drafts").then(goFromHere(), fail)}>
                All drafts
              </Button>
            </div>
          ) : (
            app && <DevPreview key={app.id} app={app} restart={restart} />
          )}
          <DevGoo onOpen={() => setMenu(null)} onAdd={addMenu} />
        </Panels>

        {appFile.input}
        {menu?.kind === "add" && (
          <Menu label="Add" anchor={menu.anchor} align="end" onClose={() => setMenu(null)}>
            <MenuItem icon="pencil-edit-02" onClick={() => setCreating(true)}>Create…</MenuItem>
            <MenuItem icon="file-01" onClick={appFile.pick}>App file…</MenuItem>
            <MenuItem icon="folder-01" onClick={() => setZipping(true)}>Zip file…</MenuItem>
            <MenuSeparator />
            <MenuItem icon="git-branch" onClick={() => window.open(AGENTS_DOCS, "_blank", "noopener,noreferrer")}>Build with agents</MenuItem>
          </Menu>
        )}
        {draftMenu.element()}
        {menu?.kind === "home" && menuHome && (
          <Menu label={menuHome.name} anchor={menu.anchor} align="end" onClose={() => setMenu(null)}>
            <MenuItem icon="arrow-up-right-01" onClick={() => void launch(menuHome.id)}>Open</MenuItem>
            <MenuItem icon="information-circle" onClick={() => setInfo(menuHome.id)}>App info</MenuItem>
            <AppFileItems app={menuHome} fork="Fork to App drafts" onDownload={() => void downloadApp(menuHome.id).catch((e: Error) => setStatus(`Could not save ${menuHome.name}: ${e.message}`))} onFork={() => void homeFork(menuHome)} />
          </Menu>
        )}
        {infoApp && (
          <LazyPart name="app-info" title="App info" onFail={() => setInfo(null)}>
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
          <LazyPart name="new-app" title="The dialog" onFail={() => setCreating(false)}>
            <CreateAppDialog onClose={() => setCreating(false)} onSubmit={async (name, made) => navigate(`/dev/${(await createDevApp(name, "html", made)).id}`)} />
          </LazyPart>
        )}
        {zipping && (
          <LazyPart name="app-file" title="The dialog" onFail={() => setZipping(false)}>
            <AppFileDialog
              kind="zip"
              onClose={() => setZipping(false)}
              onFile={(file) => void zipDraft(file)}
            />
          </LazyPart>
        )}
      </div>
  );
}

/** Add and Quick open as a gooey plus beside the assistant. */
function DevGoo({ onOpen, onAdd }: { onOpen: () => void; onAdd: (anchor: HTMLElement) => void }) {
  const actions: GooeyAction[] = [
    { icon: "add-01", label: "Add", onClick: (plus) => plus && onAdd(plus) },
    { icon: "search-01", label: "Search", onClick: openQuickOpen },
  ];
  return /* In the app's panel, beside the assistant's eyes or icon while its panel is closed. */ <GooeyPlus className="dev-goo [&.dev-goo]:absolute right-16 bottom-[calc(30px_+_var(--safe-bottom))] z-30" label="Developer menu" actions={actions} onOpen={onOpen} />;
}
