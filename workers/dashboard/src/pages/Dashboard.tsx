import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { useAppFilePicker } from "../components/DropToInstall";
import { openRemoteApp } from "../lib/remote-apps";
import { Invited } from "../components/Invited";
import { useNavigate, useSearchParams } from "react-router";
import {
  AddAppSheet,
  AppGrid,
  AppsSkeleton,
  ConfirmDialog,
  Trash,
  useLongPress,
  type AppsItem,
} from "../components/HomeSheets";
import { Menu, MenuItem, MenuSeparator } from "../components/Menu";
import { SkeletonReveal } from "../components/SkeletonReveal";
import { useHomeDrag, type HomeLayout } from "../components/useHomeDrag";
import { useMarquee } from "../components/useMarquee";
import { IconButton } from "../components/Button";
import { Tooltip } from "../components/Tooltip";
import { openApp } from "../lib/files";
import { openTab } from "../lib/tabs";
import { downloadApp, getApp, getHomeLayout, listApps, removeHomeDraw, onAppsChanged, setHomeLayout, type AppSummary, type SavedHome } from "../lib/apps";
import { filesForkConfirm, forkApp, forkConfirm, forkFiles, forkRefusal, ownedFiles } from "../lib/fork";
import { catalogEntry, loadCatalog, useStoreAccess, type CatalogApp } from "../lib/catalog";
import { DRAW_ENTRY } from "../lib/public-apps";
import { storeFilesApp, useOpenApp } from "../lib/use-open-app";
import { FILES_APP_DID } from "../lib/files-app";
import { AGENTS_DOCS } from "../name";
import { useAccount, type CloudTrashed } from "../lib/cloud";
import { onHostsChanged } from "../lib/live-workers/saved-hosts";
import type { LiveWorkerEntry, HostFile } from "../lib/live-workers/hosts";
import type { TrashEntry } from "../lib/backend";
import {
  homeFiles,
  listAllLiveWorkers,
  newFile,
  findOpen,
  openHomeFile,
  trashFiles,
  type HostName,
} from "../lib/files";
import { hiddenLiveWorkers, listLiveFiles, onLiveFilesChanged, removeAppConfirm, type LiveFile } from "../lib/live-files";
import { removeAppTimed } from "../lib/remove-app";
import { openSettings } from "../lib/sandbox";
import { BUILTIN_APPS, STORE_ID } from "../lib/tab-ids";
import { hover, press, unhover, unpress } from "../lib/opening";
import { releaseLabel } from "../lib/swbn/release";

/** A menu at a point: Add's, from the ground; an app's, from its icon. */
type HomeMenu = { kind: "add"; x: number; y: number } | { kind: "draw"; x: number; y: number } | { kind: "app"; appId: string; x: number; y: number };

type Sheet =
  | { kind: "info"; appId: string }
  | { kind: "url" | "create" }
  | { kind: "trash" }
  | { kind: "confirm"; title: string; text: string; action: string; busy?: string; run: () => Promise<void> };

const sheetKeys = new WeakMap<object, number>();
let sheetCount = 0;
const sheetKey = (s: object) => sheetKeys.get(s) ?? (sheetKeys.set(s, ++sheetCount), sheetCount);

const AppInfo = lazy(() => import("../components/AppInfo").then((m) => ({ default: m.AppInfo })));
const CreateAppDialog = lazy(() => import("../components/CreateAppDialog"));

/** The most the dock holds: its own icons and two more. On a phone its icons shrink to fit (styles.css .dock). */
const DOCK_MAX = 8;
/** The shell's own icons, which start in the dock, in this order: the Files app and the shell's pages that aren't apps. */
const DOCKED = [STORE_ID, "files", "developer", "agents", "settings", "trash"];
/**
 * Draw, which a Home with no apps starts with: its folder here is public (workers/dashboard/store.ts), so it is for
 * everyone, not only the App Store's members. Its entry is the catalog's (lib/public-apps.ts). The first click adds it.
 */
const draw = () => catalogEntry(DRAW_ENTRY);

/**
 * Where Home's icons (`keys`) go: as last saved, each in the grid or the dock. One never placed goes to the end of the
 * grid, or to the dock if it is one of the shell's own (DOCKED) and the dock has room. The saved layout also places the
 * icons hidden for now (the App Store offline, Agents signed out): each comes back where it was (withHidden).
 */
function placed(keys: string[], saved: SavedHome): HomeLayout {
  const here = new Set(keys);
  const known = new Set([...saved.order, ...(saved.dock ?? [])]);
  const dock = (saved.dock ?? []).filter((k) => here.has(k)).slice(0, DOCK_MAX);
  for (const k of DOCKED) if (here.has(k) && !known.has(k) && dock.length < DOCK_MAX) dock.push(k);
  const rest = keys.filter((k) => !dock.includes(k));
  const rank = new Map(saved.order.map((k, i) => [k, i]));
  // A stable sort: icons never placed keep the order they came in, after the placed ones.
  return { grid: rest.sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity)), dock };
}

/**
 * The layout a drag saves: `next`, the icons on screen, with each saved one not on screen now (hidden for now) back in
 * its list after the saved icon before it, so only the dragged icon moves. One `keep` says is gone isn't kept. The
 * dock holds DOCK_MAX at most, as placed() shows it: a hidden dock icon past that goes to the grid's start.
 */
function withHidden(next: HomeLayout, saved: SavedHome, keep: (key: string) => boolean): { order: string[]; dock: string[] } {
  const shown = new Set([...next.grid, ...next.dock]);
  const over: string[] = [];
  const merge = (now: string[], before: string[], max = Infinity) => {
    const out = [...now];
    before.forEach((k, i) => {
      if (shown.has(k) || out.includes(k) || !keep(k)) return;
      if (out.length >= max) return void over.push(k);
      const prev = before.slice(0, i).reverse().find((p) => out.includes(p));
      out.splice(prev === undefined ? 0 : out.indexOf(prev) + 1, 0, k);
    });
    return out;
  };
  const dock = merge(next.dock, saved.dock ?? [], DOCK_MAX);
  return { order: [...over, ...merge(next.grid, saved.order.filter((k) => !over.includes(k)))], dock };
}

/**
 * Home, as a phone's home screen: the person's apps, an icon and a name each, and nothing over them, with a dock at
 * the bottom (Search, quick open, is in the header). The dock starts with the shell's own icons: the Files app, and the
 * shell's pages that aren't apps: the App Store for its members (src/store), Developer (where drafts are until they
 * are added here), Agents (agent sessions, signed in), Settings and Trash. A drag moves any icon among the others, into
 * the dock or out of it, and the layout is kept (lib/apps.ts setHomeLayout). A right-click or a long press on the
 * ground opens Add's menu; on an app, the app's.
 */
export function Dashboard() {
  const [apps, setApps] = useState<Map<string, AppSummary> | null>(null);
  /** Home's layout as last saved, and, while an icon is dragged, as the drag has it. */
  const [saved, setSaved] = useState<SavedHome>({ order: [] });
  const [dragged, setDragged] = useState<HomeLayout | null>(null);
  /** The store's catalog, for the dock's Files while none is here. */
  const [catalog, setCatalog] = useState<CatalogApp[]>();
  const [liveFiles, setLiveFiles] = useState<LiveFile[]>([]);
  const [liveWorkers, setLiveWorkers] = useState<Map<string, LiveWorkerEntry[]>>(new Map());
  const [trash, setTrash] = useState<Map<string, TrashEntry[]>>(new Map());
  const [trashElsewhere, setTrashElsewhere] = useState<CloudTrashed[]>([]);
  const [others, setOthers] = useState<HostFile[]>([]);
  const [named, setNamed] = useState<Map<string, HostName>>(new Map());
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [relist, setRelist] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<HomeMenu | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const appFile = useAppFilePicker();
  const navigate = useNavigate();
  const closeMenu = useCallback(() => setMenu(null), []);
  /** What a drag over the ground touched: icons' keys. */
  const [picked, setPicked] = useState<string[]>([]);
  const marquee = useMarquee(setPicked);
  const anyPicked = picked.length > 0;
  useEffect(() => {
    if (!anyPicked) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector("dialog[open], [role=menu]") && setPicked([]);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [anyPicked]);
  // The App Store: only for its members (workers/dashboard/store.ts).
  const store = useStoreAccess();
  // The store was Home's Store tab (/?tab=store) from Dec 14 to Dec 16, 2026: a link to it opens the store. This can go Jan 16, 2027.
  const [params] = useSearchParams();
  const wantsStore = store && params.get("tab") === "store";
  useEffect(() => {
    if (wantsStore) navigate(`/apps/${STORE_ID}`, { replace: true });
  }, [wantsStore]);
  const account = useAccount().status;

  // This device's apps and files.
  useEffect(() => {
    let stale = false;
    const refresh = () =>
      void Promise.all([listApps(), listLiveFiles(), hiddenLiveWorkers(), getHomeLayout()]).then(
        ([list, all, hide, home]) => {
          if (stale) return;
          setSaved(home);
          setApps(new Map(list.map((a) => [a.id, a])));
          setLiveFiles(all);
          setHidden(hide);
        },
        (e: Error) => setError(e.message),
      );
    refresh();
    const offApps = onAppsChanged(refresh);
    const offLiveFiles = onLiveFilesChanged(refresh);
    return () => {
      stale = true;
      offApps();
      offLiveFiles();
    };
  }, []);

  const needsLiveWorkersNow = sheet?.kind === "info" || sheet?.kind === "trash";
  const [idleReady, setIdleReady] = useState(needsLiveWorkersNow);
  useEffect(() => {
    if (idleReady) return;
    if (needsLiveWorkersNow) {
      setIdleReady(true);
      return;
    }
    if (!apps) return;
    const ric = (
      window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      }
    ).requestIdleCallback;
    let idleId: number | undefined;
    const timer = window.setTimeout(() => {
      if (ric) idleId = ric(() => setIdleReady(true), { timeout: 1000 });
      else setIdleReady(true);
    }, 250);
    return () => {
      window.clearTimeout(timer);
      if (idleId !== undefined) {
        (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(idleId);
      }
    };
  }, [idleReady, needsLiveWorkersNow, apps]);

  const liveWorkersActive = idleReady || needsLiveWorkersNow;

  // Every host's LiveWorkers: after the local Apps grid paints (or immediately when Trash or App info shows),
  // and again when apps, hosts or the sign-in change.
  useEffect(() => {
    if (!liveWorkersActive) return;
    let run = 0;
    const refresh = () => {
      const mine = ++run;
      void listAllLiveWorkers().then((m) => {
        if (mine !== run) return;
        setLiveWorkers(m.actors);
        setTrash(m.trash);
        setTrashElsewhere(m.trashElsewhere);
        setOthers(m.others);
        setNamed(m.named);
      }, () => {});
    };
    refresh();
    const offApps = onAppsChanged(refresh);
    const offHosts = onHostsChanged(refresh);
    return () => {
      run++;
      offApps();
      offHosts();
    };
  }, [account, relist, liveWorkersActive]);

  const trashed = useMemo(() => trashFiles([...(apps?.values() ?? [])], trash, trashElsewhere), [apps, trash, trashElsewhere]);
  const files = useMemo(
    () => homeFiles([...(apps?.values() ?? [])], liveFiles, liveWorkers, new Set([...hidden, ...trashed.map((t) => t.key)]), others, named),
    [apps, liveFiles, liveWorkers, hidden, trashed, others, named],
  );

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const { go, goFromHere, launch, openFromStore } = useOpenApp(fail);

  async function makeNew(appId: string) {
    // Made either way; opened only when the person is still where they asked.
    const open = goFromHere();
    const app = await getApp(appId);
    if (app) open(await newFile(app));
  }

  async function confirmRemoveApp(app: AppSummary) {
    const { local, ...ask } = await removeAppConfirm(app);
    // Removing erases the app's origin in a hidden sandbox frame first, which can take many seconds: the dialog stays
    // up meanwhile, saying so, and closes once the app is gone.
    setSheet({ kind: "confirm", ...ask, busy: "Removing…", run: () => removeAppTimed(app.id, local, "an app from Home") });
  }

  /** Remove for the picked apps: one question for them all. */
  async function confirmRemoveApps(list: AppSummary[]) {
    if (list.length === 1) return confirmRemoveApp(list[0]!);
    setSheet({
      kind: "confirm",
      title: `Remove ${list.length} apps?`,
      text: "Their data on this device is deleted, with any files of theirs here. Files on your hosts stay there.",
      action: "Remove",
      busy: "Removing…",
      run: async () => {
        for (const app of list) await removeAppTimed(app.id, (await removeAppConfirm(app)).local, "an app from Home");
      },
    });
  }

  /** Open for the picked apps: a tab each, and the last one shown. */
  async function openApps(ids: string[]) {
    const open = goFromHere();
    let last: string | undefined;
    for (const id of ids) openTab((last = await openApp(id)));
    if (last) open(last);
  }

  /** Fork: the app first, then its owner is asked about the original's files they own. */
  async function runFork(app: AppSummary) {
    const fork = await forkApp(app.id);
    const original = await getApp(app.id);
    const files = original ? await ownedFiles(original) : [];
    if (!files.length) return;
    setSheet({
      kind: "confirm",
      ...filesForkConfirm(files.length, fork),
      run: async () => {
        await forkFiles(app.id, files, fork.id);
        setRelist((n) => n + 1);
      },
    });
  }

  const appItem = (a: AppSummary): AppsItem => ({
    key: a.id,
    name: a.name,
    icon: a.icon,
    appKey: a.key,
    update: a.updates?.available && releaseLabel(a.updates.available),
    open: () => void launch(a.id),
    press: () => press(a.id, () => findOpen(a.id)),
    unpress: () => unpress(a.id),
    hover: () => hover(a.id, () => findOpen(a.id)),
    unhover: () => unhover(a.id),
    menu: (x, y) => setMenu({ kind: "app", appId: a.id, x, y }),
  });

  // The Files app is one of the shell's own icons, not one of the apps: the one here, or for the App Store's members
  // the store's, which the first click adds.
  const filesApp = [...(apps?.values() ?? [])].find((a) => a.bundleId === FILES_APP_DID);
  const noFiles = Boolean(apps) && !filesApp;
  // The store's catalog, for the dock's Files while none is here.
  useEffect(() => {
    if (!store || !noFiles) return;
    let stale = false;
    void loadCatalog().then((list) => !stale && setCatalog(list), () => {});
    return () => {
      stale = true;
    };
  }, [store, noFiles]);
  const storeFiles = storeFilesApp(catalog ?? []);

  // Every icon on Home by its key: an app's id, or one of the shell's own (DOCKED).
  const shown = [...(apps?.values() ?? [])].filter((a) => a !== filesApp);
  const icons = new Map<string, AppsItem>(shown.map((a) => [a.id, appItem(a)]));
  // A Home with no apps of its own starts with Draw.
  const first = apps && !shown.length && !saved.noDraw ? draw() : undefined;
  if (first) {
    icons.set("draw", { key: "draw", name: first.name, icon: first.icon, appKey: first.id, open: () => openFromStore(first), menu: (x, y) => setMenu({ kind: "draw", x, y }) });
  }
  // The Files app: the one here, or for the App Store's members the store's, which the first click adds.
  if (filesApp) icons.set("files", { ...appItem(filesApp), key: "files" });
  else if (store && storeFiles) icons.set("files", { key: "files", name: storeFiles.name, icon: storeFiles.icon, appKey: storeFiles.id, open: () => openFromStore(storeFiles) });
  if (store) icons.set(STORE_ID, { key: STORE_ID, ...BUILTIN_APPS.store, open: () => navigate(`/apps/${STORE_ID}`) });
  icons.set("developer", { key: "developer", name: "Developer", icon: "/icons/developer.svg", appKey: "developer", open: () => navigate("/dev") });
  // Agent sessions (src/pages/Agents.tsx) are the cloud's: only signed in, as in the avatar's menu.
  if (account === "signed-in") icons.set("agents", { key: "agents", name: "Agents", icon: "/icons/agents.svg", appKey: "agents", open: () => navigate("/agents") });
  icons.set("settings", { key: "settings", name: "Settings", icon: "/icons/settings.svg", appKey: "settings", open: () => openSettings() });
  icons.set("trash", { key: "trash", name: "Trash", icon: "/icons/trash.svg", appKey: "trash", open: () => setSheet({ kind: "trash" }) });
  const layout = dragged ?? placed([...icons.keys()], saved);
  // The apps picked by a drag over the ground (useMarquee), which a bar over the dock acts on. Apps only: the shell's
  // own icons, Files among them, can't be removed.
  const selected = picked.filter((id) => apps?.has(id) && icons.has(id));
  const iconsAt = (keys: string[]) => keys.flatMap((k) => (icons.has(k) ? [{ ...icons.get(k)!, selected: selected.includes(k) }] : []));

  // A drag moves an icon; a touch held still on an app opens its menu.
  const drag = useHomeDrag({
    layout,
    dockMax: DOCK_MAX,
    onLift: (key, x, y) => icons.get(key)?.menu?.(x, y),
    onDragStart: () => {
      setMenu(null);
      // A drag isn't an open: what the press warmed up is let go.
      for (const a of apps?.values() ?? []) {
        unhover(a.id);
        unpress(a.id);
      }
    },
    onMove: setDragged,
    onDrop: (next, changed) => {
      setDragged(null);
      if (!changed) return;
      // The shell's own icons, and apps still here, keep their places while hidden.
      const home = withHidden(next, saved, (k) => DOCKED.includes(k) || !apps || apps.has(k));
      setSaved((was) => ({ ...was, ...home }));
      void setHomeLayout(home).catch(fail);
    },
  });

  const menuApp = menu?.kind === "app" ? apps?.get(menu.appId) : undefined;
  // The ground: Home but for what is on it. A right-click there, or a long press, opens Add's menu.
  const ground = useLongPress();
  const onGround = (e: { target: EventTarget }) => !(e.target as Element).closest("button, a, .dock, .home-invited, .select-bar");
  const held = ground.handlers((x, y) => setMenu({ kind: "add", x, y }));
  // From the keyboard, the menu key or Shift+F10 opens Add's menu too, wherever focus is on Home but on an icon with a
  // menu of its own (an app's, which takes the key's contextmenu first): under the focused element, or above the dock
  // when nothing is focused. Never from the header or a dialog over Home.
  useEffect(() => {
    if (sheet) return;
    // The key's contextmenu is sent here, to the focused element (or the page): browsers send none for it with nothing
    // focused, and none for Shift+F10 on a Mac. One the browser sends for the same press is let go.
    let sent: Event | undefined;
    let keyAt = -Infinity;
    /** Home itself, or nothing focused: not the header, Settings or any other dialog over Home, nor a text field. */
    const onHome = (at: Element) =>
      (at === document.body || !!at.closest(".home")) && !document.querySelector("dialog[open]") && !at.closest("[role=menu], [role=dialog], input, textarea, [contenteditable]");
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
      if (!onHome(document.activeElement && document.activeElement !== document.documentElement ? document.activeElement : document.body)) return;
      e.preventDefault();
      keyAt = performance.now();
      sent = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      (document.activeElement ?? document.body).dispatchEvent(sent);
    };
    const onMenu = (e: MouseEvent) => {
      if (e !== sent) {
        if (e.isTrusted && e.button === 0 && e.clientX === 0 && e.clientY === 0 && performance.now() - keyAt < 1000) e.preventDefault();
        return;
      }
      sent = undefined;
      if (e.defaultPrevented) return;
      const at = e.target instanceof Element && e.target !== document.documentElement ? e.target : document.body;
      if (!onHome(at)) return;
      e.preventDefault();
      const r = (at === document.body ? document.querySelector(".dock") ?? at : at).getBoundingClientRect();
      setMenu({ kind: "add", x: r.left, y: r.top });
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("contextmenu", onMenu);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("contextmenu", onMenu);
    };
  }, [sheet]);

  const infoApp = sheet?.kind === "info" ? apps?.get(sheet.appId) : undefined;

  return (
    <div
      className="home"
      onContextMenu={(e) => {
        if (!onGround(e)) return;
        e.preventDefault();
        setMenu({ kind: "add", x: e.clientX, y: e.clientY });
      }}
      onPointerDown={(e) => {
        if (!onGround(e)) return;
        held.onPointerDown(e);
        // A mouse drag from the ground picks the apps it crosses; a click there lets them go.
        marquee.onPointerDown(e);
      }}
      onPointerUp={held.onPointerUp}
      onPointerCancel={held.onPointerCancel}
      onPointerMove={held.onPointerMove}
    >
      {error && (
        <p className="error home-error" role="alert">
          {error}
        </p>
      )}
      <Invited account={account} onAccepted={() => setRelist((n) => n + 1)} />
      <SkeletonReveal loading={!apps && !error} skeleton={<AppsSkeleton view="grid" />}>
        {apps && <AppGrid items={iconsAt(layout.grid)} className="home-grid" drag={drag} listRef={drag.grid} />}
        {apps && !shown.length && saved.noDraw && <p className="home-empty">No apps yet. Drag an app file here, or make one in Developer.</p>}
      </SkeletonReveal>

      {marquee.rect && <div className="marquee" style={marquee.rect} />}
      <div className="dock-area">
        {/* The picked apps' actions, over the dock while any is picked. */}
        {selected.length > 0 && (
          <div className="select-bar" role="toolbar" aria-label="Selected apps">
            <span className="select-count" role="status">
              {selected.length} selected
            </span>
            <Tooltip trigger={<IconButton label="Open" icon="arrow-up-right-01" onClick={() => void openApps(selected).catch(fail)} />}>Open</Tooltip>
            <Tooltip
              trigger={
                <IconButton
                  label="Remove"
                  icon="delete-02"
                  className="danger"
                  onClick={() => void confirmRemoveApps(selected.flatMap((id) => apps?.get(id) ?? [])).catch(fail)}
                />
              }
            >
              Remove
            </Tooltip>
            <Tooltip trigger={<IconButton label="Clear selection" icon="cancel-01" onClick={() => setPicked([])} />}>Clear</Tooltip>
          </div>
        )}
        {/* Empty until the apps and the saved layout are read, so the dock never shows icons the person moved out. */}
        <AppGrid items={apps ? iconsAt(layout.dock) : []} className="dock" label="Dock" drag={drag} listRef={drag.dock} />
      </div>
      {appFile.input}

      {menu?.kind === "add" && (
        <Menu label="Add" x={menu.x} y={menu.y} onClose={closeMenu}>
          <MenuItem icon="add-01" onClick={() => setSheet({ kind: "create" })}>Create…</MenuItem>
          <MenuItem icon="git-branch" onClick={() => window.open(AGENTS_DOCS, "_blank", "noopener,noreferrer")}>Build with agents</MenuItem>
          <MenuSeparator />
          <MenuItem icon="file-01" onClick={appFile.pick}>App file…</MenuItem>
          <MenuItem icon="link-01" onClick={() => setSheet({ kind: "url" })}>Open by URL…</MenuItem>
        </Menu>
      )}
      {menu?.kind === "draw" && (
        <Menu label="Draw" x={menu.x} y={menu.y} onClose={closeMenu}>
          <MenuItem icon="delete-02" danger onClick={() => void removeHomeDraw().catch(fail)}>Remove</MenuItem>
        </Menu>
      )}
      {menuApp && (
        <Menu label={menuApp.name} x={menu!.x} y={menu!.y} onClose={closeMenu}>
          <MenuItem icon="add-01" onClick={() => void makeNew(menuApp.id).catch(fail)}>New</MenuItem>
          <MenuItem icon="information-circle" onClick={() => setSheet({ kind: "info", appId: menuApp.id })}>App info</MenuItem>
          {!menuApp.remote && (
            <MenuItem
              icon="download-01"
              onClick={() => void downloadApp(menuApp.id).catch((e: Error) => setError(`Could not save ${menuApp.name}: ${e.message}`))}
            >
              Download
            </MenuItem>
          )}
          {!forkRefusal(menuApp) && (
            <MenuItem icon="git-fork" onClick={() => setSheet({ kind: "confirm", ...forkConfirm(menuApp), run: () => runFork(menuApp) })}>
              Fork…
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuItem icon="delete-02" danger onClick={() => void confirmRemoveApp(menuApp).catch(fail)}>Remove</MenuItem>
        </Menu>
      )}
      {infoApp && (
        <Suspense fallback={null}>
          <AppInfo
            app={infoApp}
            onClose={() => setSheet(null)}
            files={{
              files: files.filter((f) => f.app.id === infoApp.id),
              onOpen: (f) => {
                setSheet(null);
                void openHomeFile(f).then(go, fail);
              },
              onNew: () => {
                setSheet(null);
                void makeNew(infoApp.id).catch(fail);
              },
            }}
          />
        </Suspense>
      )}
      {sheet?.kind === "create" && (
        <Suspense>
          {/* A new app is a draft: it opens in Developer, and is on Home once it is added from there. */}
          <CreateAppDialog
            onClose={() => setSheet(null)}
            onSubmit={async (name, made) => {
              const { createDevApp } = await import("../lib/dev-apps");
              navigate(`/dev/${(await createDevApp(name, "html", made)).id}`);
            }}
          />
        </Suspense>
      )}
      {sheet?.kind === "url" && <AddAppSheet onClose={() => setSheet(null)} onSubmit={async (url) => go((await openRemoteApp(url)).id)} />}
      {sheet?.kind === "trash" && (
        <Trash files={trashed} onClose={() => setSheet(null)} onChanged={() => setRelist((n) => n + 1)} onError={fail} />
      )}
      {sheet?.kind === "confirm" && (
        <ConfirmDialog
          // Each confirm is its own dialog: a closing one's late close event never closes the next.
          key={sheetKey(sheet)}
          title={sheet.title}
          text={sheet.text}
          action={sheet.action}
          onClose={() => {
            const mine = sheet;
            setSheet((s) => (s === mine ? null : s));
          }}
          busy={sheet.busy}
          // Up until it's done; a run that asks something next (Fork's files) has put its own sheet up by then.
          onConfirm={() => {
            const mine = sheet;
            const done = () => setSheet((s) => (s === mine ? null : s));
            return mine.run().then(done, (e: unknown) => {
              done();
              fail(e);
            });
          }}
        />
      )}
    </div>
  );
}
