import { byName } from "alto-ui/files";
import { nameMatch } from "alto-ui/find";
import { waited } from "../platform/browser/stale-chunks";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { commitFirst, composing, escapes, shortcutKey } from "alto-ui/keys";
import { fromTable } from "alto-ui/from-table";
import { useFoot } from "alto-ui/use-foot";
import { AppIcon } from "../components/app-icon";
import { Button, IconButton } from "../components/button";
import { errorText } from "../components/error-boundary";
import { ConfirmDialog } from "../components/home-sheets";
import { Icon, type IconName } from "../components/icon";
import { Menu, MenuItem, MenuSeparator } from "../components/menu";
import { NARROW, Split, usePanels } from "../components/panels";
import { listApps, onAppsChanged } from "../apps/records/store";
import type { InstalledApp } from "../apps/records/model";
import { buildFiles, bundleDevApp, createFile, deleteFile, getDevApp, removeDevApp, renameFile, updateDevApp, writeFile } from "../developer/dev-apps";
import { codeKey, deleteDraftText, devIcon, onDevAppsChanged, promotedApp, type DevApp } from "../developer/dev-store";
import { whenWritten } from "../apps/drafts/draft-writes";
import { appBytes } from "../apps/bundles/bytes";
import { clearLogs, getLogs, markRunning, onLogs, pushLog, type LogEntry } from "../runtime/sandbox/logs";
import { changerNames, makerName } from "../apps/drafts/draft-changers";
import { newPlacement } from "../runtime/sandbox/origins";
import { frameAllowFor, grantsOf } from "../runtime/permissions/permissions";
import { launch } from "../runtime/sandbox/sandbox";
import { say } from "../shell/panels/say";
import { getLiveFile, type LiveFile } from "../files/livefile/records";
import { startId } from "../shell/tabs/tab-ids";
import { StartPane } from "../apps/start/start-pane";
import { sha256Hex } from "../../../../packages/app-bundle/src/swbn/digest";
import { promoteDevApp } from "../agents/tools/tools";
import { useKept } from "../platform/storage/use-kept";
import { useOpenApp } from "../files/opening/use-open-app";
import { devCount, errorLine, panelTitle, appLoading, appStage, appFrame } from "../components/looks";

const devEmpty = "dev-empty flex-1 flex flex-col items-center justify-center gap-1 p-4 text-center text-muted-foreground [&_b]:font-book [&_b]:text-foreground [&_.button]:mt-3";

const devFilesNone = "dev-files-none py-1 px-2 text-muted-foreground";

const devFileOpen = "dev-file-open [.dev_&]:flex-1 [.dev_&]:min-w-0 [.dev_&]:h-7 [.dev_&]:flex [.dev_&]:items-center [.dev_&]:gap-1.5 [.dev_&]:py-0 [.dev_&]:px-2 [.dev_&]:rounded-sm [.dev_&]:text-ink [.dev_&]:no-underline [&>span:last-child]:min-w-0 [&>span:last-child]:overflow-hidden [&>span:last-child]:text-ellipsis [&>span:last-child]:whitespace-nowrap [&>svg]:flex-none [&>svg]:text-ink-secondary hover:bg-hover [&.dev-file-open]:[&[aria-current]]:bg-fill-selected [&&.dev-file-open]:[&[aria-current]]:text-ink focus-visible:[outline:2px_solid_var(--ring)] focus-visible:-outline-offset-2 [.dev-file:is(:hover,_:focus-within)_&:not(:only-child)]:pr-8";

const devFile = "dev-file relative flex [&_input:focus-visible]:[outline:none] [&_input:focus-visible]:border-focus-line [&_input]:flex-1 [&_input]:h-7 [&_input]:my-px [&_input]:mx-0 [&_input]:py-0 [&_input]:px-1.5 [&_input]:text-ui [.dev_&_input[aria-invalid]]:border-danger";

const devStatus = "dev-status flex-1 min-w-0 py-0 px-1 text-caption text-right text-muted-foreground overflow-hidden text-ellipsis whitespace-nowrap";

const devBadge = "dev-badge flex-none inline-flex items-center h-5 py-0 px-2 rounded-full bg-accent-soft text-caption leading-caption font-book text-accent-ink whitespace-nowrap data-promoted:bg-selected data-promoted:text-ink-secondary @max-[321px]:hidden";

// One dev app, open (/dev/<id>), as the parts dev.tsx puts in its panels: its name and what's done with it in the main
// header (DevBar), the app running in the main panel (DevPreview), its files beside the one being edited in the right
// panel (DevCode) and what it logs in the bottom one (DevLogs). An installed app opens the same way, to look at: its
// header (AppBar), the app itself running (AppPreview) and the files of the build it runs, read-only (AppCode).

/** A 28px tool in a bar: an icon, its name as a tooltip. */
export function Tool({ icon, label, ...props }: { icon: IconName; label: string } & ComponentProps<"button">) {
  return (
    <IconButton label={label} tip={label} {...props} className={`dev-tool [.dev_&]:w-7 [.dev_&]:h-7 [.dev_&[aria-pressed='true']]:bg-accent [.dev_&[aria-pressed='true']]:text-foreground ${props.className ?? ""}`.trim()}>
      <Icon name={icon} />
    </IconButton>
  );
}

/** The dev app at /dev/<id>, kept up to date: undefined while it loads (and with no id), null when there is none. */
export function useDevApp(id: string | undefined): [DevApp | null | undefined, (app: DevApp) => void] {
  const [loaded, setLoaded] = useState<{ id: string; app: DevApp | null }>();
  useEffect(() => {
    if (!id) return;
    let stale = false;
    const load = () => getDevApp(id).then((app) => !stale && setLoaded({ id, app: app ?? null }));
    void load();
    const off = onDevAppsChanged((c) => {
      if (c.id === id) void load();
    });
    return () => {
      stale = true;
      off();
    };
  }, [id]);
  return [loaded && loaded.id === id ? loaded.app : undefined, (app) => setLoaded({ id: app.id, app })];
}

export function useLogs(appId: string | undefined): LogEntry[] {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  useEffect(() => {
    setLogs(appId ? getLogs(appId) : []);
    return onLogs((id) => {
      if (id === appId) setLogs(getLogs(id));
    });
  }, [appId]);
  return logs;
}

/**
 * What More has for a draft, in its header here and beside Chat (draft-beside.tsx): put it on Home, or update it there, and
 * delete it. `element` draws the menu while it is open, with `more` in it, and the question before a delete. `onStatus` hears
 * what came of it, `onGone` that the draft is deleted. `promoted`: its app on Home.
 */
export function useDraftMenu({ app, flush = NO_FLUSH, onStatus, onGone }: { app: DevApp | undefined; flush?: { current: () => Promise<void> }; onStatus: (text: string) => void; onGone: () => void }) {
  const { launch } = useOpenApp((e) => onStatus(errorText(e)));
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [promoting, setPromoting] = useState(false);
  const [installed, setInstalled] = useState<Set<string>>(new Set());
  useEffect(() => {
    let stale = false;
    const load = () => void listApps().then((list) => !stale && setInstalled(new Set(list.map((a) => a.id))), () => {});
    load();
    const off = onAppsChanged(load);
    return () => {
      stale = true;
      off();
    };
  }, []);
  const promoted = app && promotedApp(app, installed);
  const promote = async () => {
    setPromoting(true);
    onStatus("Adding to the home screen…");
    try {
      // The home screen gets what's in the editor, not the last autosave.
      await flush.current();
      const r = await promoteDevApp(app!.id);
      onStatus(r.updated ? "Updated on the home screen" : "Added to the home screen");
    } catch (e) {
      onStatus(errorText(e));
    } finally {
      setPromoting(false);
    }
  };
  const element = (more?: ReactNode) => app && (
    <>
      {anchor && (
        <Menu label={app.name} anchor={anchor} align="end" onClose={() => setAnchor(null)}>
          <MenuItem icon="add-01" disabled={promoting} onClick={() => void promote()}>
            {promoted ? "Update home screen app" : "Add to home screen"}
          </MenuItem>
          {promoted && <MenuItem icon="arrow-up-right-01" onClick={() => void launch(promoted)}>Open installed</MenuItem>}
          {more}
          <MenuSeparator />
          <MenuItem icon="delete-02" danger onClick={() => setDeleting(true)}>Delete</MenuItem>
        </Menu>
      )}
      {deleting && (
        <ConfirmDialog
          title={`Delete ${app.name}?`}
          text={deleteDraftText(app)}
          action="Delete"
          onClose={() => setDeleting(false)}
          onConfirm={() => {
            setDeleting(false);
            void removeDevApp(app.id).then(onGone, (e: unknown) => onStatus(errorText(e)));
          }}
        />
      )}
    </>
  );
  return { promoted, isOpen: !!anchor, toggle: (at: HTMLElement) => setAnchor((now) => (now === at ? null : at)), element };
}

/** The main header: the app, where it stands (a draft, or on the home screen), Reload for its preview, and More. */
export function DevBar({ app, promoted, status, onReload, onMenu, menuOpen }: {
  app: DevApp;
  promoted: boolean;
  status: string | null;
  onReload: () => void;
  onMenu: (anchor: HTMLElement) => void;
  menuOpen: boolean;
}) {
  // Who made it, when an app did (alto.drafts).
  const [maker, setMaker] = useState<string>();
  useEffect(() => {
    let gone = false;
    setMaker(undefined);
    void makerName(app).then((name) => !gone && setMaker(name), () => {});
    return () => void (gone = true);
  }, [app.madeBy]);
  return (
    <>
      <AppIcon name={app.name} icon={devIcon(app.files)} appKey={app.id} />
      <Name key={app.id} app={app} />
      {/* Where the app stands, as the design system's Badge: a draft in its accent, as work under way; on the home
         screen neutral. It has no amber or green. */}
      <span className={devBadge} data-promoted={promoted ? "" : undefined}>{promoted ? "On home screen" : "Draft"}</span>
      {/* What the page last did (added to the home screen), else the app that made it, in the room left between the name and the tools. */}
      <span className={devStatus} role="status">
        {status ?? (maker && `Made by ${maker}`)}
      </span>
      <Tool icon="refresh" label="Reload" onClick={onReload} />
      <Tool icon="more-horizontal" label="More" aria-haspopup="menu" aria-expanded={menuOpen} onClick={(e) => onMenu(e.currentTarget)} />
    </>
  );
}

/**
 * The main header for an installed app: what it is, Reload for its preview, and More. Its name is its publisher's.
 * `onFiles`: the preview runs on a file, and All files goes back to the app's start page.
 */
export function AppBar({ app, status, onFiles, onReload, onMenu, menuOpen }: {
  app: Pick<InstalledApp, "name" | "icon" | "key">;
  status: string | null;
  onFiles?: () => void;
  onReload: () => void;
  onMenu: (anchor: HTMLElement) => void;
  menuOpen: boolean;
}) {
  return (
    <>
      <AppIcon name={app.name} icon={app.icon} appKey={app.key} />
      <span className="dev-name focus-visible:[outline:2px_solid_var(--ring)] focus-visible:-outline-offset-2 [.dev_&]:min-w-0 [.dev_&]:h-7 [.dev_&]:py-0 [.dev_&]:px-2 [.dev_&]:rounded-sm [.dev_&]:font-book [.dev_&]:overflow-hidden [.dev_&]:text-ellipsis [.dev_&]:whitespace-nowrap [.dev_&]:leading-[28px]" translate="no">{app.name}</span>
      <span className={devBadge} data-promoted="">Installed</span>
      <span className={devStatus} role="status">
        {status}
      </span>
      {onFiles && <Tool icon="grid-view" label="All files" onClick={onFiles} />}
      <Tool icon="refresh" label="Reload" onClick={onReload} />
      <Tool icon="more-horizontal" label="More" aria-haspopup="menu" aria-expanded={menuOpen} onClick={(e) => onMenu(e.currentTarget)} />
    </>
  );
}

/** The app's name. Click it to rename the app. */
function Name({ app }: { app: DevApp }) {
  const [editing, setEditing] = useState(false);
  if (!editing) {
    return (
      <button translate="no" type="button" className="dev-name focus-visible:[outline:2px_solid_var(--ring)] focus-visible:-outline-offset-2 [.dev_&]:min-w-0 [.dev_&]:h-7 [.dev_&]:py-0 [.dev_&]:px-2 [.dev_&]:rounded-sm [.dev_&]:font-book [.dev_&]:overflow-hidden [.dev_&]:text-ellipsis [.dev_&]:whitespace-nowrap [.dev_&:hover]:bg-accent" title="Rename" onClick={() => setEditing(true)}>
        {app.name}
      </button>
    );
  }
  return (
    <form
      className="dev-name-form [flex:0_1_240px] min-w-0 [&_input]:w-full [&_input]:h-7 [&_input]:py-0 [&_input]:px-2 [&_input]:rounded-sm [&_input]:font-book [&_input:focus-visible]:[outline:none] [&_input:focus-visible]:border-focus-line"
      onSubmit={(e) => {
        e.preventDefault();
        const next = new FormData(e.currentTarget).get("name")?.toString().trim();
        // An empty name isn't kept: the app goes on with the one it had.
        if (next && next !== app.name) void updateDevApp(app.id, { name: next });
        setEditing(false);
      }}
    >
      <input
        name="name"
        aria-label="App name"
        defaultValue={app.name}
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => e.currentTarget.form?.requestSubmit()}
        onKeyDown={(e) => {
          if (escapes(e)) setEditing(false);
        }}
      />
    </form>
  );
}

// --- Code: the file tree beside the open files.

// A file's glyph and colour by its kind, coloured as the examples app's source tree is (@pierre/trees' palette; the
// colours are --file-*, set on the code panel).
const web: [IconName, string] = ["html-5", "orange"];
const script: [IconName, string] = ["java-script", "yellow"];
const typed: [IconName, string] = ["java-script", "blue"];
const react: [IconName, string] = ["java-script", "cyan"];
const data: [IconName, string] = ["source-code", "orange"];
const picture: [IconName, string] = ["image-01", "pink"];
const KINDS: Record<string, [IconName, string]> = {
  html: web, htm: web, css: ["css-3", "indigo"],
  js: script, mjs: script, cjs: script, ts: typed, mts: typed, jsx: react, tsx: react,
  json: data, webmanifest: data, map: data, xml: data, svg: data,
  md: ["file-01", "green"],
  png: picture, jpg: picture, jpeg: picture, gif: picture, webp: picture, avif: picture, ico: picture,
};

function FileIcon({ path, size }: { path: string; size?: number }) {
  const [name, color] = fromTable(KINDS, path.slice(path.lastIndexOf(".") + 1).toLowerCase()) ?? ["file-01", "gray"];
  return <Icon name={name} size={size} color={`var(--file-${color})`} />;
}

/** A stored path ("/a%20b/c.js") as it is shown and typed: "a b/c.js". */
function shown(path: string): string {
  try {
    return decodeURI(path.slice(1));
  } catch {
    return path.slice(1);
  }
}
const nameOf = (path: string) => shown(path).split("/").pop()!;

interface Folder {
  name: string;
  path: string;
  folders: Map<string, Folder>;
  files: string[];
}

function treeOf(paths: string[]): Folder {
  const root: Folder = { name: "", path: "", folders: new Map(), files: [] };
  for (const path of paths) {
    let folder = root;
    for (const part of shown(path).split("/").slice(0, -1)) {
      let next = folder.folders.get(part);
      if (!next) folder.folders.set(part, (next = { name: part, path: `${folder.path}/${part}`, folders: new Map(), files: [] }));
      folder = next;
    }
    folder.files.push(path);
  }
  return root;
}

const inset = (depth: number) => ({ paddingInlineStart: 8 + depth * 16 });

/** A path typed in place of a row: a rename, or a new file. */
function PathInput({ initial, depth, onCommit, onCancel }: {
  initial: string;
  depth: number;
  /** Rejects with why the path can't be taken. */
  onCommit: (value: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [invalid, setInvalid] = useState<string | null>(null);
  // Taken or let go once: the blur that comes as the input goes mustn't commit it a second time.
  const settled = useRef(false);
  const cancel = () => {
    if (settled.current) return;
    settled.current = true;
    onCancel();
  };
  const commit = (leaving: boolean) => {
    if (settled.current) return;
    const path = value.trim();
    if (!path || path === initial) return cancel();
    settled.current = true;
    onCommit(path).catch((e: Error) => {
      settled.current = false;
      // Focus has gone: nobody is there to fix the name.
      if (leaving) cancel();
      else setInvalid(e.message);
    });
  };
  return (
    <li className={devFile} style={inset(depth)}>
      <input
        autoFocus
        aria-label={initial ? `Rename ${initial}` : "New file"}
        aria-invalid={invalid ? true : undefined}
        title={invalid ?? undefined}
        placeholder="name.js"
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        value={value}
        onFocus={(e) => {
          // The name, not its ending or its folders.
          const from = e.target.value.lastIndexOf("/") + 1;
          const dot = e.target.value.lastIndexOf(".");
          e.target.setSelectionRange(from, dot > from ? dot : e.target.value.length);
        }}
        onChange={(e) => {
          setValue(e.target.value);
          setInvalid(null);
        }}
        onBlur={() => commit(true)}
        onKeyDown={(e) => {
          if (composing(e) || (e.key === "Enter" && commitFirst(e))) return;
          if (e.key === "Enter") commit(false);
          else if (escapes(e)) cancel();
        }}
      />
    </li>
  );
}

/** Narrower than this, the Code panel shows its files or the one open, not both. */
const TIGHT = 480;
const CODE_LEFT = { tabs: [] as string[], picked: null as string | null, shut: [] as string[] };
/** The file tree's width when it opens, its smallest and its largest. */
const FILES = ["220px", "140px", "50%"] as const;

/** `readOnly`: the files are there to read (an installed app's build), with nothing to make, rename, delete or type. */
export function DevCode({ app, flush, onApp, readOnly = false }: {
  app: Pick<DevApp, "id" | "name" | "files" | "assets">;
  flush: { current: () => Promise<void> };
  onApp: (app: DevApp) => void;
  readOnly?: boolean;
}) {
  const id = app.id;
  const paths = useMemo(() => Object.keys(app.files).sort(), [app.files]);
  /** The files that aren't text (a forked or installed build's fonts and images): kept as they are, not shown. */
  const kept = Object.keys(app.assets ?? {}).length;
  // How the app's code was left, kept on this device (codeKey): the tabs that are open, the one shown, the folders shut.
  const [left, setLeft] = useKept(codeKey(id), CODE_LEFT);
  const open = left.tabs;
  const picked = left.picked ?? undefined;
  const shut = useMemo(() => new Set(left.shut), [left.shut]);
  const setOpen = (next: string[] | ((tabs: string[]) => string[])) => setLeft((l) => ({ ...l, tabs: typeof next === "function" ? next(l.tabs) : next }));
  const setPicked = (path: string | undefined) => setLeft((l) => ({ ...l, picked: path ?? null }));
  const setShut = (edit: (current: Set<string>) => Set<string>) => setLeft((l) => ({ ...l, shut: [...edit(new Set(l.shut))] }));
  // Tight (a phone, or the panels beside it drawn wide): the files are behind the one open until they're asked for.
  const root = useRef<HTMLDivElement>(null);
  // A phone's is, before it's measured.
  const [tight, setTight] = useState(() => matchMedia(NARROW).matches);
  useLayoutEffect(() => {
    const el = root.current!;
    const measure = () => setTight(el.clientWidth < TIGHT);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  // Hidden by hand where there is room for them stays hidden, for every app.
  const [hidden, setHidden] = useKept("alto:dev-code-files-hidden", false);
  const [folded, fold] = useState(tight || hidden);
  const [was, setWas] = useState(tight);
  if (was !== tight) {
    setWas(tight);
    fold(tight || hidden);
  }
  const setFolded = (next: boolean) => {
    fold(next);
    if (!tight) setHidden(next);
  };
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [menu, setMenu] = useState<{ path: string; anchor: HTMLElement } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  /** Drops the editor's unsaved text (set by the Editor): a file being deleted isn't written back. */
  const discard = useRef(() => {});

  /** Every file of the app, as a .zip: the text as it is now (the editor's saved first), the others as built. */
  const downloadZip = async () => {
    await flush.current();
    const now = readOnly ? app : ((await getDevApp(id)) ?? app);
    const { zipSync, strToU8 } = await waited(import("fflate"));
    const entries = [...Object.entries(now.files).map(([path, text]) => [path, strToU8(text)] as const), ...Object.entries(now.assets ?? {})];
    const zip = zipSync(Object.fromEntries(entries.map(([path, bytes]) => [shown(path), bytes])));
    const url = URL.createObjectURL(new Blob([zip], { type: "application/zip" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${app.name.trim().replace(/[\\/:*?"<>|]+/g, "-") || "app"}.zip`;
    document.body.append(a);
    a.click();
    a.remove();
    // The app a draft becomes is signed with its key, which stays here (dev-apps.ts releaseKey).
    if (!readOnly) say("This saves the source. The app you share from this browser can only be updated here.");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  // Nothing is picked at first, and a pick can name a file that's since gone: then it's the page the app starts on.
  const showing = picked && picked in app.files ? picked : "/index.html" in app.files ? "/index.html" : paths[0];
  const live = open.filter((p) => p in app.files);
  const tabs = !showing || live.includes(showing) ? live : [showing, ...live];
  const wanted = query.trim();
  const listed = wanted ? paths.filter((p) => nameMatch(shown(p), wanted) !== undefined) : paths;

  const openFile = (path: string) => {
    setOpen((o) => (o.includes(path) ? o : [...o, path]));
    setPicked(path);
    if (tight) setFolded(true);
  };
  const closeFile = (path: string) => {
    const at = tabs.indexOf(path);
    const next = tabs.filter((p) => p !== path);
    setOpen(next);
    if (path === showing) setPicked(next[Math.min(at, next.length - 1)]);
  };
  // A file made or moved into a shut folder is shown: its folders open.
  const reveal = (path: string) =>
    setShut((current) => {
      const next = new Set(current);
      const parts = shown(path).split("/").slice(0, -1);
      parts.forEach((_, at) => next.delete(`/${parts.slice(0, at + 1).join("/")}`));
      return next;
    });
  const toggle = (path: string) =>
    setShut((current) => {
      const next = new Set(current);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  const rows = (folder: Folder, depth: number): ReactNode[] => [
    ...[...folder.folders.values()].sort((a, b) => byName(a.name, b.name)).flatMap((child) => {
      // A search shows what it found, whatever is shut.
      const isOpen = Boolean(wanted) || !shut.has(child.path);
      return [
        <li key={`folder:${child.path}`} className={devFile}>
          <button type="button" className={devFileOpen} aria-expanded={isOpen} style={inset(depth)} onClick={() => toggle(child.path)}>
            <span className="dev-file-chevron inline-flex my-0 -mx-[3px] text-muted-foreground [transition:transform_150ms_ease-in-out] [.dev-file-open[aria-expanded='true']_&]:[transform:rotate(90deg)]">
              <Icon name="arrow-right-01" size={14} />
            </span>
            <Icon name={isOpen ? "folder-open" : "folder-01"} />
            <span translate="no">{child.name}</span>
          </button>
        </li>,
        ...(isOpen ? rows(child, depth + 1) : []),
      ];
    }),
    ...[...folder.files].sort((a, b) => byName(nameOf(a), nameOf(b))).map((path) =>
      renaming === path ? (
        <PathInput
          key={`file:${path}`}
          depth={depth}
          initial={shown(path)}
          onCancel={() => setRenaming(null)}
          onCommit={async (value) => {
            // What's being typed goes with the file, not back to its old name.
            if (path === showing) await flush.current();
            const moved = await renameFile(id, path, value);
            setOpen((o) => o.map((p) => (p === path ? moved : p)));
            if (path === showing) setPicked(moved);
            reveal(moved);
            setRenaming(null);
          }}
        />
      ) : (
        <li key={`file:${path}`} className={devFile}>
          <button type="button" className={devFileOpen} aria-current={path === showing ? "true" : undefined} style={inset(depth)} onClick={() => openFile(path)}>
            <FileIcon path={path} />
            <span translate="no">{nameOf(path)}</span>
          </button>
          {!readOnly && (
            <IconButton
              size="sm"
              icon="more-horizontal"
              label={`More for ${shown(path)}`}
              aria-haspopup="menu"
              aria-expanded={menu?.path === path}
              onClick={(e) => setMenu((m) => (m?.path === path ? null : { path, anchor: e.currentTarget }))}
            />
          )}
        </li>
      ),
    ),
  ];

  const files = (
    <div className="dev-tree flex-1 min-w-0 min-h-0 flex flex-col">
      <div className="dev-tree-head flex-none h-10 flex items-center gap-1 py-0 pr-1.5 pl-3.5 [&_input]:flex-1 [&_input]:h-7 [&_input]:p-0 [&_input]:[border:none] [&_input]:[outline:none] [&_input]:[background:none] [&_input]:text-ui">
        {searching ? (
          <input
            autoFocus
            type="search"
            aria-label="Search files"
            placeholder="Search files"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onBlur={() => !query && setSearching(false)}
            onKeyDown={(e) => {
              // A search field empties itself at Esc, which may only end what is being composed.
              if (e.key === "Escape" && !escapes(e)) e.preventDefault();
              if (!escapes(e)) return;
              setQuery("");
              setSearching(false);
            }}
          />
        ) : (
          <span className="dev-tree-title flex-1 min-w-0 text-muted-foreground overflow-hidden text-ellipsis whitespace-nowrap [&_b]:font-book [&_b]:text-foreground">
            <b translate="no">{app.name}</b> {paths.length}
          </span>
        )}
        <Tool
          icon="search-01"
          label="Search files"
          aria-pressed={searching}
          onClick={() => {
            setSearching(!searching);
            setQuery("");
          }}
        />
        <Tool icon="download-01" label="Download zip" onClick={() => void downloadZip()} />
        <Tool icon="sidebar-left" label="Hide files" onClick={() => setFolded(true)} />
      </div>
      <ul className="dev-files flex-1 min-h-0 flex flex-col gap-0.5 m-0 p-1.5 list-none overflow-y-auto" aria-label="Files">
        {rows(treeOf(listed), 0)}
        {wanted && listed.length === 0 && <li className={devFilesNone}>No files match.</li>}
        {!wanted && kept > 0 && (
          <li className={devFilesNone}>
            {kept === 1 ? "1 more file isn't text (a font, an image)" : `${kept} more files aren't text (fonts, images)`}: kept as built.
          </li>
        )}
        {readOnly ? null : adding ? (
          <PathInput
            depth={0}
            initial=""
            onCancel={() => setAdding(false)}
            onCommit={async (value) => {
              // An existing file opens; it isn't emptied. Shown with the record that has it, so the pick holds.
              const made = await createFile(id, value);
              onApp(made.app);
              openFile(made.path);
              reveal(made.path);
              setAdding(false);
            }}
          />
        ) : (
          <li className={devFile}>
            <button type="button" className="dev-file-open [.dev_&]:flex-1 [.dev_&]:min-w-0 [.dev_&]:h-7 [.dev_&]:flex [.dev_&]:items-center [.dev_&]:gap-1.5 [.dev_&]:py-0 [.dev_&]:px-2 [.dev_&]:rounded-sm [.dev_&]:no-underline [&>span:last-child]:min-w-0 [&>span:last-child]:overflow-hidden [&>span:last-child]:text-ellipsis [&>span:last-child]:whitespace-nowrap [&>svg]:flex-none [&>svg]:text-ink-secondary hover:bg-hover [&.dev-file-open]:[&[aria-current]]:bg-fill-selected [&&[aria-current]]:text-ink focus-visible:[outline:2px_solid_var(--ring)] focus-visible:-outline-offset-2 [.dev-file:is(:hover,_:focus-within)_&:not(:only-child)]:pr-8 dev-file-new [&&.dev-file-new]:[.dev_&]:text-muted-foreground" style={inset(0)} onClick={() => setAdding(true)}>
              <Icon name="add-01" />
              <span>New file</span>
            </button>
          </li>
        )}
      </ul>
    </div>
  );

  return (
    // Code: the file tree in a panel of its own (panels.tsx Split) beside the open files, under a line from the
    // header.
    <div ref={root} className={`dev-code flex-1 min-w-0 min-h-0 flex border-t border-t-border [--file-blue:light-dark(#1a85d4,#69b1ff)] [--file-cyan:light-dark(#1ca1c7,#68cdf2)] [--file-gray:light-dark(#84848a,#adadb1)] [--file-green:light-dark(#199f43,#5ecc71)] [--file-indigo:light-dark(#693acf,#9d6afb)] [--file-orange:light-dark(#d47628,#ffa359)] [--file-pink:light-dark(#d32a61,#ff678d)] [--file-yellow:light-dark(#d5a910,#ffd452)] [.about-code_&]:border-t-0 ${tight ? " tight [&:not(.folded)_#dev-code-side]:[flex:1_1_0px]! [&:not(.folded)_:is(#dev-code-main,_.panel-handle)]:hidden!" : ""}${folded ? " folded" : ""}`}>
      <Split id="dev-code" size={FILES} open={!folded} onOpenChange={(open) => setFolded(!open)} side={files}>
        <div className="dev-editor flex-1 min-w-0 min-h-0 flex flex-col">
          <div className="dev-file-tabs flex-none h-10 flex items-center gap-1 py-0 px-2 overflow-x-auto [scrollbar-width:none]" role="tablist" aria-label="Open files">
            {folded && <Tool icon="sidebar-left" label="Show files" onClick={() => setFolded(false)} />}
            {tabs.map((path) => (
              <div key={path} className="dev-file-tab [&_button:focus-visible]:[outline:2px_solid_var(--ring)] [&_button:focus-visible]:-outline-offset-2 flex-none h-7 flex items-center py-0 pr-1 pl-2.5 rounded-sm text-ink-subtle hover:text-foreground [&.dev-file-tab]:data-active:text-foreground data-active:bg-selected [.dev_&_[role='tab']]:flex [.dev_&_[role='tab']]:items-center [.dev_&_[role='tab']]:gap-1.5 [.dev_&_[role='tab']]:not-italic [.dev_&_[role='tab']]:font-normal [.dev_&_[role='tab']]:text-caption [.dev_&_[role='tab']]:leading-[18px] [.dev_&_[role='tab']]:font-mono [&_[role='tab']_span]:max-w-50 [&_[role='tab']_span]:overflow-hidden [&_[role='tab']_span]:text-ellipsis [&_[role='tab']_span]:whitespace-nowrap" data-active={path === showing ? "" : undefined}>
                <button type="button" role="tab" aria-selected={path === showing} title={shown(path)} onClick={() => openFile(path)}>
                  <FileIcon path={path} size={14} />
                  <span translate="no">{nameOf(path)}</span>
                </button>
                <button type="button" className="dev-file-tab-close [.dev_&]:w-5 [.dev_&]:h-5 [.dev_&]:grid [.dev_&]:place-items-center [.dev_&]:ml-1 [.dev_&]:rounded-[50%] [.dev_&]:text-muted-foreground [.dev_&]:opacity-0 [.dev-file-tab:is(:hover,_:focus-within,_[data-active])_&]:opacity-100 [.dev_&:hover]:bg-accent [.dev_&:hover]:text-foreground no-hover:[.dev_&]:opacity-100" aria-label={`Close ${nameOf(path)}`} onClick={() => closeFile(path)}>
                  <Icon name="cancel-01" size={12} />
                </button>
              </div>
            ))}
          </div>
          {showing ? (
            <Editor key={showing} appId={id} path={showing} content={app.files[showing]} flush={flush} discard={discard} readOnly={readOnly} />
          ) : readOnly ? (
            <div className={devEmpty}>
              <b>No files to read</b>
            </div>
          ) : (
            <div className={devEmpty}>
              <b>No files yet</b>
              <span>An app starts from a page.</span>
              <Button className="secondary" onClick={() => void createFile(id, "index.html").then((made) => onApp(made.app))}>
                Add a page
              </Button>
            </div>
          )}
        </div>
      </Split>
      {menu && (
        <Menu label={shown(menu.path)} anchor={menu.anchor} align="end" onClose={() => setMenu(null)}>
          <MenuItem icon="pencil-edit-02" onClick={() => setRenaming(menu.path)}>Rename</MenuItem>
          <MenuSeparator />
          <MenuItem icon="delete-02" danger onClick={() => setDeleting(menu.path)}>Delete</MenuItem>
        </Menu>
      )}
      {deleting && (
        <ConfirmDialog
          key={deleting}
          title={`Delete ${nameOf(deleting)}?`}
          text="This permanently deletes the file."
          action="Delete"
          onClose={() => setDeleting(null)}
          onConfirm={() => {
            const path = deleting;
            setDeleting(null);
            if (path === showing) discard.current();
            void deleteFile(id, path);
          }}
        />
      )}
    </div>
  );
}

const AUTOSAVE_MS = 400;

function Editor({ appId, path, content, flush, discard, readOnly }: {
  appId: string;
  path: string;
  content: string;
  flush: { current: () => Promise<void> };
  discard: { current: () => void };
  /** The text is there to read and select: nothing is typed, so nothing is saved. */
  readOnly: boolean;
}) {
  const [draft, setDraft] = useState(content);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  // The text the timer will save: saved at once if the editor goes first (another file, another app, leaving /dev).
  const pending = useRef<string | undefined>(undefined);
  const latest = useRef(draft);
  latest.current = draft;
  // The file's colours (src/developer/highlight.ts), once its grammar is in; plain until then, and for a kind it has none for.
  const [paint, setPaint] = useState<(text: string) => string>();
  useEffect(() => {
    let stale = false;
    void import("../developer/highlight")
      .then((m) => m.highlighterFor(path))
      .then((fn) => !stale && setPaint(() => fn), () => {});
    return () => {
      stale = true;
    };
  }, [path]);
  const painted = useMemo(() => paint?.(draft), [paint, draft]);

  // Follow writes from elsewhere (an agent) unless there are unsaved edits.
  useEffect(() => {
    if (!dirty.current) setDraft(content);
  }, [content]);

  // The save under way, so a flush waits for it too.
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const save = useCallback(
    async (text: string) => {
      clearTimeout(timer.current);
      pending.current = undefined;
      const write = writeFile(appId, path, text);
      saving.current = write.catch(() => {});
      await write;
      // Typing during the write is still unsaved: don't let the store's echo of the older text replace it.
      if (latest.current === text) dirty.current = false;
    },
    [appId, path],
  );
  flush.current = async () => {
    if (pending.current !== undefined) await save(pending.current);
    else await saving.current;
  };
  discard.current = () => {
    clearTimeout(timer.current);
    pending.current = undefined;
  };
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (pending.current !== undefined) void writeFile(appId, path, pending.current);
    },
    [appId, path],
  );

  const edit = (text: string) => {
    setDraft(text);
    dirty.current = true;
    clearTimeout(timer.current);
    pending.current = text;
    timer.current = window.setTimeout(() => void save(text), AUTOSAVE_MS);
  };
  const lines = useMemo(() => Array.from({ length: draft.split("\n").length }, (_, i) => i + 1).join("\n"), [draft]);

  // The text in colour, with a see-through textarea laid exactly over it, both in one scroller: the textarea does the
  // typing, the selection and undo, and what shows is the coloured copy under it. A last line break has a line after
  // it in a textarea, and none in a <pre>, so the copy ends with one more.
  return (
    // The text beside its line numbers, in one scroller; lines don't wrap, so the two stay level. The text shows in
    // colour (Shiki's spans, each with its own colour: src/developer/highlight.ts) under a see-through textarea that does
    // the typing. The two share every measure, or the caret drifts from the text.
    <div className="dev-edit flex-1 min-h-0 overflow-auto [scrollbar-width:thin] not-italic font-normal text-caption leading-[18px] font-mono">
      <div className="dev-edit-rows flex w-max min-w-full min-h-full">
        {/* The numbers stay at the edge while a long line is scrolled along. */}
        <div className="dev-gutter sticky left-0 z-1 flex-none min-w-11 py-3 pr-3 pl-2 bg-background text-right whitespace-pre text-placeholder select-none" aria-hidden>
          {lines}
        </div>
        <div className="dev-edit-text relative flex-1 [&>pre]:m-0 [&>pre]:py-3 [&>pre]:pr-8 [&>pre]:pl-0 [&>pre]:[border:none] [&>pre]:rounded-none [&>pre]:[font-family:inherit] [&>pre]:text-[length:inherit] [&>pre]:[font-weight:inherit] [&>pre]:[font-style:inherit] [&>pre]:leading-[inherit] [&>pre]:tracking-[normal] [&>pre]:[font-variant-ligatures:none] [&>pre]:[tab-size:2] [&>pre]:whitespace-pre [&>textarea]:m-0 [&>textarea]:py-3 [&>textarea]:pr-8 [&>textarea]:pl-0 [&>textarea]:[border:none] [&>textarea]:rounded-none [&>textarea]:[font-family:inherit] [&>textarea]:text-[length:inherit] [&>textarea]:[font-weight:inherit] [&>textarea]:[font-style:inherit] [&>textarea]:leading-[inherit] [&>textarea]:tracking-[normal] [&>textarea]:[font-variant-ligatures:none] [&>textarea]:[tab-size:2] [&>textarea]:whitespace-pre [&>pre]:text-foreground [&>textarea]:absolute [&>textarea]:inset-0 [&>textarea]:w-full [&>textarea]:h-full [&>textarea]:[outline:none] [&>textarea]:resize-none [&>textarea]:overflow-hidden [&>textarea]:bg-transparent [&>textarea]:text-transparent [&>textarea]:caret-foreground [&>pre_span]:[font-weight:inherit]!">
          {painted === undefined ? (
            <pre translate="no" aria-hidden>{`${draft}\n`}</pre>
          ) : (
            // Shiki's HTML, which escapes the text it colours.
            <pre translate="no" aria-hidden dangerouslySetInnerHTML={{ __html: `${painted}\n` }} />
          )}
          <textarea
            aria-label={readOnly ? shown(path) : `Edit ${shown(path)}`}
            readOnly={readOnly}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            wrap="off"
            value={draft}
            onChange={(e) => edit(e.target.value)}
            // A key can scroll the field itself a few pixels; it's the scroller round both that scrolls.
            onScroll={(e) => {
              e.currentTarget.scrollTop = 0;
              e.currentTarget.scrollLeft = 0;
            }}
            onKeyDown={(e) => {
              if (readOnly) return;
              if ((e.metaKey || e.ctrlKey) && (e.shiftKey ? e.key : shortcutKey(e)) === "s") {
                e.preventDefault();
                void save(draft);
              }
              if (e.key === "Tab" && !e.shiftKey) {
                e.preventDefault();
                const el = e.currentTarget;
                el.setRangeText("  ", el.selectionStart, el.selectionEnd, "end");
                edit(el.value);
              }
            }}
          />
        </div>
      </div>
    </div>
  );
}

const NO_FLUSH = { current: async () => {} };

type FilesRead = { build: string | undefined; files: ReturnType<typeof buildFiles> };
/**
 * The files AppCode read of each app, by its id, while the build is the same: shown again, they aren't read again. The
 * last FILES_KEPT apps shown only, as appBytes keeps a few bundles (apps/bundles/bytes.ts): the one shown longest ago goes first.
 */
const filesRead = new Map<string, FilesRead>();
const FILES_KEPT = 8;
/** An app's files read before, now the last shown. */
function filesKept(id: string): FilesRead | undefined {
  const kept = filesRead.get(id);
  if (kept) {
    filesRead.delete(id);
    filesRead.set(id, kept);
  }
  return kept;
}
function keepFiles(id: string, read: FilesRead) {
  filesRead.delete(id);
  filesRead.set(id, read);
  while (filesRead.size > FILES_KEPT) filesRead.delete(filesRead.keys().next().value!);
}

/**
 * An installed app's code: the files of the build it runs (its stored bundle, or the one its host serves, checked as
 * appBytes checks it), to read. They are its publisher's and as built; Fork to Drafts makes a copy to edit. Developer
 * shows it, and App info's Sandbox, whose one skeleton stands for it until `onRead` says the files are
 * read (or couldn't be).
 */
export function AppCode({ app, onRead }: { app: InstalledApp; onRead?: () => void }) {
  const build = app.bundleHash ?? app.hash;
  const kept = filesKept(app.id);
  const [code, setCode] = useState<ReturnType<typeof buildFiles> | Error | undefined>(() => (kept && kept.build === build ? kept.files : undefined));
  useEffect(() => {
    const was = filesRead.get(app.id);
    // Read before, of this build (App info's Code side shown again): as it was, at once.
    if (was && was.build === build) {
      setCode(was.files);
      onRead?.();
      return;
    }
    let stale = false;
    setCode(undefined);
    void appBytes(app)
      .then((bytes) => buildFiles(new Uint8Array(bytes)))
      .then(
        (read) => {
          keepFiles(app.id, { build, files: read });
          if (!stale) setCode(read);
        },
        (e: unknown) => !stale && setCode(e instanceof Error ? e : new Error(String(e))),
      )
      .finally(() => !stale && onRead?.());
    return () => {
      stale = true;
    };
    // The build it runs: an update is another.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.id, build]);
  if (code instanceof Error) {
    return (
      <div className={devEmpty} role="alert">
        <b>Its files couldn&apos;t be read</b>
        <span>{code.message}</span>
      </div>
    );
  }
  return code ? <DevCode key={build} app={{ id: app.id, name: app.name, ...code }} flush={NO_FLUSH} onApp={() => {}} readOnly /> : null;
}

/**
 * Runs an installed app as Home does: itself, on its own origin with its own data, at the page it starts on. A
 * file-based app (alto.extension) shows its start page first, as it does from Home (src/apps/start): its files as a grid,
 * and the one picked or made there is what it runs on. `onFile` hears which, and `file` undefined is the start page again.
 */
export function AppPreview({ app, restart, file, onFile }: { app: InstalledApp; restart: number; file: LiveFile | undefined; onFile: (file: LiveFile | undefined) => void }) {
  if (app.extension && !file && !app.startPage) {
    return (
      <div className={appStage}>
        <StartPane id={startId(app.id)} active onPick={(id) => void getLiveFile(id).then(onFile)} />
      </div>
    );
  }
  return <AppFrame key={file?.id} app={app} restart={restart} file={file} onFile={onFile} />;
}

/** `onFile`: a file the app opens or makes, its own start page's pick among them, runs here too, not in a tab. */
function AppFrame({ app, restart, file, onFile }: { app: InstalledApp; restart: number; file: LiveFile | undefined; onFile: (file: LiveFile | undefined) => void }) {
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
    // The frame permissions Home gives it (AppView): its declared ones, and the grants it holds.
    void grantsOf(app.bundleId).then((grants) => {
      if (cancelled) return;
      iframe.allow = frameAllowFor(app.permissions, grants, app.apis);
      stop = launch(
        iframe,
        app,
        { onError: setProblem, onAppLoaded: () => setLoaded(true), onHide: () => setLoaded(false), onOpenFile: (id) => void getLiveFile(id).then(onFile) },
        { liveFile: file },
      );
    });
    return () => {
      cancelled = true;
      stop?.();
    };
    // The build it runs: an update starts it over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.id, build, restart]);
  return (
    <div className={appStage}>
      {problem && (
        <div className={`${appLoading} ${errorLine}`} role="alert">
          {problem}
        </div>
      )}
      <iframe
        ref={frame}
        // The app's page never learns this page's address from its referrer (AUI-856).
        referrerPolicy="no-referrer"
        className={`${appFrame}${loaded && !problem ? " loaded [&.loaded]:visible" : ""}`}
        title={`${app.name} preview`}
      />
    </div>
  );
}

/** The dev app as it is now, built and signed, for launch. Throws why it can't be built, such as with no index.html. */
async function runOf(app: DevApp): Promise<InstalledApp> {
  const { bundle: bytes, key, did } = await bundleDevApp(app);
  const bundle = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const run: InstalledApp = {
    id: app.id,
    key,
    bundleId: did,
    name: app.name,
    size: bundle.byteLength,
    addedAt: app.createdAt,
    bundle,
    hash: await sha256Hex(bundle),
    changedBy: await changerNames(app),
  };
  // Placed up front: a preview isn't stored, so bootTarget couldn't keep a placement it made.
  return Object.assign(run, await newPlacement(run));
}

/**
 * Runs the dev app; rebuilds its bundle and reloads on every change, one an app makes once that app is done
 * (draft-writes.ts): until then what ran before runs on. Each new `restart` starts it over at once, at `at`, or at its first
 * page without one. `onPath` hears each page it is on.
 */
export function DevPreview({ app, restart, at, onPath }: { app: DevApp; restart: number; at?: string; onPath?: (path: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const lastPath = useRef<string | undefined>(undefined);
  const restarted = useRef(restart);
  const heard = useRef(onPath);
  heard.current = onPath;
  const [waits, setWaits] = useState(false);
  /** Ends what runs now. */
  const end = useRef<() => void>(undefined);
  useEffect(() => () => end.current?.(), []);

  useEffect(() => {
    const iframe = frame.current;
    if (!iframe) return;
    const pressed = restarted.current !== restart;
    if (pressed) {
      restarted.current = restart;
      lastPath.current = at;
    }
    let cancelled = false;
    const gone = new AbortController();
    // Coalesce bursts of writes (an agent writing several files).
    const t = setTimeout(async () => {
      if (!pressed) {
        const said = setTimeout(() => setWaits(true), 300);
        await whenWritten(app.id, gone.signal);
        clearTimeout(said);
        if (cancelled) return;
      }
      setWaits(false);
      let run: InstalledApp | undefined;
      let failed = "";
      try {
        run = await runOf(app);
      } catch (e) {
        failed = e instanceof Error ? e.message : String(e);
      }
      // A newer save has a run of its own.
      if (cancelled) return;
      // However the build went, what ran before is over.
      end.current?.();
      setProblem(failed || null);
      if (!run) {
        iframe.contentWindow?.location.replace("about:blank");
        setLoaded(false);
        pushLog(app.id, { level: "error", text: failed, time: Date.now() });
        // It is open here, so its log is there to read.
        end.current = markRunning(app.id);
        return;
      }
      // What the log has so far is of an earlier run, wherever that was: this one starts below it.
      if (getLogs(app.id).length) pushLog(app.id, { level: "system", text: "Reloaded", time: Date.now() });
      end.current = launch(
        iframe,
        run,
        {
          onError: setProblem,
          onAppLoaded: () => setLoaded(true),
          onHide: () => {},
          onLocation: (p) => {
            lastPath.current = p;
            heard.current?.(p);
          },
        },
        { startPath: lastPath.current, persist: false },
      );
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(t);
      gone.abort();
    };
    // Files change only with updatedAt; renames and promotes don't reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.id, app.updatedAt, restart]);

  return (
    <div className={appStage}>
      {waits && !loaded && !problem && (
        <div className={appLoading} role="status">
          Being changed. It starts when that is done.
        </div>
      )}
      {problem && (
        <div className={`${appLoading} ${errorLine}`} role="alert">
          {problem}
        </div>
      )}
      <iframe
        ref={frame}
        // The app's page never learns this page's address from its referrer (AUI-856).
        referrerPolicy="no-referrer"
        className={`${appFrame}${loaded && !problem ? " loaded [&.loaded]:visible" : ""}`}
        title={`${app.name} preview`}
      />
    </div>
  );
}

const two = (n: number) => String(n).padStart(2, "0");
/** When a line was written, as a 24-hour clock has it: 14:03:09. */
const clock = (time: number) => {
  const d = new Date(time);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(two).join(":");
};

/** The bottom panel's header: how many lines the app has logged, and Clear. */
export function DevLogsHead({ appId, count }: { appId: string; count: number }) {
  return (
    <>
      <span className={panelTitle}>Logs</span>
      {count > 0 && <span className={devCount}>{count}</span>}
      <Tool className="dev-logs-clear [.dev_&]:ml-auto" icon="clean" label="Clear" disabled={count === 0} onClick={() => clearLogs(appId)} />
    </>
  );
}

/** The logs in the bottom panel, which opens itself on a new error. */
export function DevLogsPanel({ logs }: { logs: LogEntry[] }) {
  const { isOpen, toggle } = usePanels();
  // Errors already there when the app was opened aren't news.
  const seenError = useRef<number | undefined>(undefined);
  useEffect(() => {
    const newest = logs.reduce((seq, l) => (l.level === "error" ? l.seq : seq), 0);
    if (seenError.current !== undefined && newest > seenError.current && !isOpen("bottom")) toggle("bottom");
    seenError.current = newest;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logs]);
  return <DevLogs logs={logs} />;
}

/** What the app has written to its console, oldest first. It follows the newest line while it's scrolled to the foot. */
export function DevLogs({ logs }: { logs: LogEntry[] }) {
  const list = useRef<HTMLDivElement>(null);
  const foot = useFoot(list, 24);
  // Cleared: from there it goes along again.
  useEffect(() => {
    if (!logs.length) foot.toFoot();
  }, [logs]);

  return (
    <div
      ref={list}
      className="dev-logs flex-1 min-h-0 overflow-y-auto [&_ol]:m-0 [&_ol]:pt-0 [&_ol]:px-0 [&_ol]:pb-1.5 [&_ol]:list-none [&_ol]:not-italic [&_ol]:font-normal [&_ol]:text-caption [&_ol]:leading-[18px] [&_ol]:font-mono [&_li]:flex [&_li]:gap-3 [&_li]:py-px [&_li]:px-3 [&_time]:flex-none [&_time]:text-muted-foreground [&_time]:tabular-nums [&_time]:select-none [&_li_span]:min-w-0 [&_li_span]:whitespace-pre-wrap [&_li_span]:wrap-anywhere [&_p]:m-0 [&_p]:py-0.5 [&_p]:px-3 [&_p]:text-muted-foreground [&_:is(.log-debug,_.log-system)]:text-muted-foreground"
      role="log"
      aria-live="off"
      {...foot.handlers}
    >
      {logs.length > 0 ? (
        <ol>
          {logs.map((l) => (
            <li key={l.seq} className={l.level === "error" ? "log-error bg-[color-mix(in_srgb,var(--danger)_8%,transparent)] [.dev-logs_&]:text-danger" : l.level === "warn" ? "log-warn [.dev-logs_&]:text-[#b35900] [&&.log-warn]:dark:[.dev-logs_&]:text-[#f5a524]" : l.level === "debug" ? "log-debug" : l.level === "system" ? "log-system [.dev-logs_&_span]:italic" : undefined}>
              <time>{clock(l.time)}</time>
              <span>{l.text}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p>What the app writes to its console shows here.</p>
      )}
    </div>
  );
}
