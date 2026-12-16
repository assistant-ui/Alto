import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { AppIcon } from "../components/AppIcon";
import { Button, IconButton } from "../components/Button";
import { ConfirmDialog } from "../components/HomeSheets";
import { Icon, type IconName } from "../components/Icon";
import { Menu, MenuItem, MenuSeparator } from "../components/Menu";
import { NARROW, Split, usePanels } from "../components/Panels";
import type { InstalledApp } from "../lib/apps";
import { bundleDevApp, createFile, deleteFile, getDevApp, renameFile, updateDevApp, writeFile } from "../lib/dev-apps";
import { devIcon, onDevAppsChanged, type DevApp } from "../lib/dev-store";
import { clearLogs, getLogs, onLogs, pushLog, type LogEntry } from "../lib/logs";
import { newPlacement } from "../lib/origins";
import { launch } from "../lib/sandbox";
import { sha256Hex } from "../lib/swbn/digest";

// One dev app, open (/dev/<id>), as the parts Dev.tsx puts in its panels: its name and what's done with it in the main
// header (DevBar), the app running in the main panel (DevPreview), its files beside the one being edited in the right
// panel (DevCode) and what it logs in the bottom one (DevLogs).

/** A 28px tool in a bar: an icon, its name as a tooltip. */
export function Tool({ icon, label, ...props }: { icon: IconName; label: string } & ComponentProps<"button">) {
  return (
    <IconButton label={label} data-tip={label} {...props} className={`dev-tool ${props.className ?? ""}`.trim()}>
      <Icon name={icon} />
    </IconButton>
  );
}

/** The dev app at /dev/<id>, kept up to date: undefined while it loads (and at /dev), null when there is none. */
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

/** The main header: the app, where it stands (a draft, or on the home screen), Reload for its preview, and More. */
export function DevBar({ app, promoted, status, onReload, onMenu, menuOpen }: {
  app: DevApp;
  promoted: boolean;
  status: string | null;
  onReload: () => void;
  onMenu: (anchor: HTMLElement) => void;
  menuOpen: boolean;
}) {
  return (
    <>
      <AppIcon name={app.name} icon={devIcon(app.files)} appKey={app.id} />
      <Name key={app.id} app={app} />
      <span className="dev-badge" data-promoted={promoted ? "" : undefined}>{promoted ? "On home screen" : "Draft"}</span>
      <span className="dev-status" role="status">
        {status}
      </span>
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
      <button type="button" className="dev-name" title="Rename" onClick={() => setEditing(true)}>
        {app.name}
      </button>
    );
  }
  return (
    <form
      className="dev-name-form"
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
          if (e.key === "Escape" && !e.nativeEvent.isComposing) setEditing(false);
        }}
      />
    </form>
  );
}

// --- Code: the file tree beside the open files.

// A file's glyph and colour by its kind, coloured as the examples app's source tree is (@pierre/trees' palette; the
// colours are --file-* in styles.css).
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
  const [name, color] = KINDS[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? ["file-01", "gray"];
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

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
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
    <li className="dev-file" style={inset(depth)}>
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
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") commit(false);
          else if (e.key === "Escape") cancel();
        }}
      />
    </li>
  );
}

/** Narrower than this, the Code panel shows its files or the one open, not both. */
const TIGHT = 480;
/** The file tree's width when it opens, its smallest and its largest. */
const FILES = ["220px", "140px", "50%"] as const;

export function DevCode({ app, flush, onApp }: { app: DevApp; flush: { current: () => Promise<void> }; onApp: (app: DevApp) => void }) {
  const id = app.id;
  const paths = useMemo(() => Object.keys(app.files).sort(), [app.files]);
  const [open, setOpen] = useState<string[]>([]);
  const [picked, setPicked] = useState<string>();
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
  const [folded, setFolded] = useState(tight);
  const [was, setWas] = useState(tight);
  if (was !== tight) {
    setWas(tight);
    setFolded(tight);
  }
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [shut, setShut] = useState<Set<string>>(() => new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [menu, setMenu] = useState<{ path: string; anchor: HTMLElement } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  /** Drops the editor's unsaved text (set by the Editor): a file being deleted isn't written back. */
  const discard = useRef(() => {});

  // Nothing is picked at first, and a pick can name a file that's since gone: then it's the page the app starts on.
  const showing = picked && picked in app.files ? picked : "/index.html" in app.files ? "/index.html" : paths[0];
  const live = open.filter((p) => p in app.files);
  const tabs = !showing || live.includes(showing) ? live : [showing, ...live];
  const wanted = query.trim().toLowerCase();
  const listed = wanted ? paths.filter((p) => shown(p).toLowerCase().includes(wanted)) : paths;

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
        <li key={`folder:${child.path}`} className="dev-file">
          <button type="button" className="dev-file-open" aria-expanded={isOpen} style={inset(depth)} onClick={() => toggle(child.path)}>
            <span className="dev-file-chevron">
              <Icon name="arrow-right-01" size={14} />
            </span>
            <Icon name={isOpen ? "folder-open" : "folder-01"} />
            <span>{child.name}</span>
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
        <li key={`file:${path}`} className="dev-file">
          <button type="button" className="dev-file-open" aria-current={path === showing ? "true" : undefined} style={inset(depth)} onClick={() => openFile(path)}>
            <FileIcon path={path} />
            <span>{nameOf(path)}</span>
          </button>
          <IconButton
            size="sm"
            icon="more-horizontal"
            label={`More for ${shown(path)}`}
            aria-haspopup="menu"
            aria-expanded={menu?.path === path}
            onClick={(e) => setMenu((m) => (m?.path === path ? null : { path, anchor: e.currentTarget }))}
          />
        </li>
      ),
    ),
  ];

  const files = (
    <div className="dev-tree">
      <div className="dev-tree-head">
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
              if (e.key !== "Escape") return;
              setQuery("");
              setSearching(false);
            }}
          />
        ) : (
          <span className="dev-tree-title">
            <b>{app.name}</b> {paths.length}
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
        <Tool icon="sidebar-left" label="Hide files" onClick={() => setFolded(true)} />
      </div>
      <ul className="dev-files" aria-label="Files">
        {rows(treeOf(listed), 0)}
        {wanted && listed.length === 0 && <li className="dev-files-none">No files match.</li>}
        {adding ? (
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
          <li className="dev-file">
            <button type="button" className="dev-file-open dev-file-new" style={inset(0)} onClick={() => setAdding(true)}>
              <Icon name="add-01" />
              <span>New file</span>
            </button>
          </li>
        )}
      </ul>
    </div>
  );

  return (
    <div ref={root} className={`dev-code${tight ? " tight" : ""}${folded ? " folded" : ""}`}>
      <Split id="dev-code" size={FILES} open={!folded} onOpenChange={(open) => setFolded(!open)} side={files}>
        <div className="dev-editor">
          <div className="dev-file-tabs" role="tablist" aria-label="Open files">
            {folded && <Tool icon="sidebar-left" label="Show files" onClick={() => setFolded(false)} />}
            {tabs.map((path) => (
              <div key={path} className="dev-file-tab" data-active={path === showing ? "" : undefined}>
                <button type="button" role="tab" aria-selected={path === showing} title={shown(path)} onClick={() => openFile(path)}>
                  <FileIcon path={path} size={14} />
                  <span>{nameOf(path)}</span>
                </button>
                <button type="button" className="dev-file-tab-close" aria-label={`Close ${nameOf(path)}`} onClick={() => closeFile(path)}>
                  <Icon name="cancel-01" size={12} />
                </button>
              </div>
            ))}
          </div>
          {showing ? (
            <Editor key={showing} appId={id} path={showing} content={app.files[showing]} flush={flush} discard={discard} />
          ) : (
            <div className="dev-empty">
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

function Editor({ appId, path, content, flush, discard }: {
  appId: string;
  path: string;
  content: string;
  flush: { current: () => Promise<void> };
  discard: { current: () => void };
}) {
  const [draft, setDraft] = useState(content);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  // The text the timer will save: saved at once if the editor goes first (another file, another app, leaving /dev).
  const pending = useRef<string | undefined>(undefined);
  const latest = useRef(draft);
  latest.current = draft;
  // The file's colours (appos-ui/highlight), once its grammar is in; plain until then, and for a kind it has none for.
  const [paint, setPaint] = useState<(text: string) => string>();
  useEffect(() => {
    let stale = false;
    void import("appos-ui/highlight")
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
    <div className="dev-edit">
      <div className="dev-edit-rows">
        <div className="dev-gutter" aria-hidden>
          {lines}
        </div>
        <div className="dev-edit-text">
          {painted === undefined ? (
            <pre aria-hidden>{`${draft}\n`}</pre>
          ) : (
            // highlight.js's HTML, which escapes the text it colours.
            <pre aria-hidden dangerouslySetInnerHTML={{ __html: `${painted}\n` }} />
          )}
          <textarea
            aria-label={`Edit ${shown(path)}`}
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
              if ((e.metaKey || e.ctrlKey) && e.key === "s") {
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

/** Runs the dev app; rebuilds its bundle and reloads on every change. */
export function DevPreview({ app, restart }: { app: DevApp; restart: number }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const lastPath = useRef<string | undefined>(undefined);
  const firstRun = useRef(true);
  // Reload starts the app over at its first page.
  const restarted = useRef(restart);

  useEffect(() => {
    const iframe = frame.current;
    if (!iframe) return;
    if (restarted.current !== restart) {
      restarted.current = restart;
      lastPath.current = undefined;
    }
    let dispose: (() => void) | undefined;
    let cancelled = false;
    // Coalesce bursts of writes (an agent writing several files).
    const t = setTimeout(async () => {
      let bytes: Uint8Array;
      let key: string;
      let did: string;
      try {
        ({ bundle: bytes, key, did } = await bundleDevApp(app));
      } catch (e) {
        setProblem(e instanceof Error ? e.message : String(e));
        return;
      }
      setProblem(null);
      const bundle = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const hash = await sha256Hex(bundle);
      if (cancelled) return;
      if (!firstRun.current) {
        pushLog(app.id, { level: "system", text: "Reloaded", time: Date.now() });
      }
      firstRun.current = false;
      const run: InstalledApp = {
        id: app.id,
        key,
        bundleId: did,
        name: app.name,
        size: bundle.byteLength,
        addedAt: app.createdAt,
        bundle,
        hash,
      };
      // Placed up front: a preview isn't stored, so bootTarget couldn't keep a placement it made.
      Object.assign(run, await newPlacement(run));
      if (cancelled) return;
      dispose = launch(
        iframe,
        run,
        {
          onError: setProblem,
          onAppLoaded: () => setLoaded(true),
          onHide: () => {},
          onLocation: (p) => {
            lastPath.current = p;
          },
        },
        { startPath: lastPath.current, persist: false },
      );
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(t);
      dispose?.();
    };
    // Files change only with updatedAt; renames and promotes don't reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.id, app.updatedAt, restart]);

  return (
    <div className="app-stage">
      {problem && (
        <div className="app-loading error" role="alert">
          {problem}
        </div>
      )}
      <iframe
        ref={frame}
        // The app's page never learns this page's address from its referrer (AUI-856).
        referrerPolicy="no-referrer"
        className={`app-frame${loaded && !problem ? " loaded" : ""}`}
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
      <span className="panel-title">Logs</span>
      {count > 0 && <span className="dev-count">{count}</span>}
      <Tool className="dev-logs-clear" icon="clean" label="Clear" disabled={count === 0} onClick={() => clearLogs(appId)} />
    </>
  );
}

/**
 * What the app has written to its console, oldest first. It follows the newest line while it's scrolled to the foot,
 * and its panel opens itself on a new error.
 */
export function DevLogs({ logs }: { logs: LogEntry[] }) {
  const { isOpen, toggle } = usePanels();
  const list = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  useEffect(() => {
    const el = list.current;
    if (el && (following.current || logs.length === 0)) el.scrollTop = el.scrollHeight;
  }, [logs]);

  // Errors already there when the app was opened aren't news.
  const seenError = useRef<number | undefined>(undefined);
  useEffect(() => {
    const newest = logs.reduce((seq, l) => (l.level === "error" ? l.seq : seq), 0);
    if (seenError.current !== undefined && newest > seenError.current && !isOpen("bottom")) toggle("bottom");
    seenError.current = newest;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logs]);

  return (
    <div
      ref={list}
      className="dev-logs"
      role="log"
      aria-live="off"
      onScroll={(e) => {
        const el = e.currentTarget;
        following.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 2;
      }}
    >
      {logs.length > 0 ? (
        <ol>
          {logs.map((l) => (
            <li key={l.seq} className={`log-${l.level}`}>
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
