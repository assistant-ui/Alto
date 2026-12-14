import { newPlacement } from "../lib/origins";
import { installFiles } from "../components/DropToInstall";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { InstalledApp } from "../lib/apps";
import { sha256Hex } from "../lib/swbn/digest";
import {
  bundleDevApp,
  createDevApp,
  createFile,
  deleteFile,
  getDevApp,
  listDevApps,
  onDevAppsChanged,
  removeDevApp,
  writeFile,
  type DevApp,
  type DevAppSummary,
} from "../lib/dev-apps";
import { clearLogs, getLogs, onLogs, pushLog, type LogEntry } from "../lib/logs";
import { isIos } from "../lib/pwa";
import { launch } from "../lib/sandbox";
import { promoteDevApp } from "../lib/tools";
import { PanelBottom, PanelLeft, PanelRight, Plus, Upload, X } from "lucide-react";

/**
 * The Dev page's panels: dev apps at the left, the running preview at the right, logs at the bottom, the editor in
 * the middle. Each has a 40px header and a toggle;
 * ⌘B, ⌘I and ⌘J show and hide them. Drag a divider to resize; dragging past a panel's smallest size snaps it shut.
 * On a phone the left and right panels are sheets that slide over the page. A hidden panel stays mounted (the
 * preview keeps running), it is only folded shut.
 */
type Side = "left" | "right" | "bottom";
/** Each panel's size in px: where it starts, its smallest, its largest (bottom's largest is 70% of the page). */
const PANELS = {
  left: { name: "dev apps", key: "b", Icon: PanelLeft, size: [272, 192, 448] },
  right: { name: "preview", key: "i", Icon: PanelRight, size: [420, 256, 760] },
  bottom: { name: "logs", key: "j", Icon: PanelBottom, size: [220, 120, 640] },
} as const;
/** How far past its smallest size a drag goes before the panel snaps shut. */
const SNAP = 48;
type PanelsState = {
  open: Record<Side, boolean>;
  toggle: (side: Side) => void;
  /** True on a phone, where left and right are sheets. */
  sheets: boolean;
};

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => typeof matchMedia !== "undefined" && matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const on = () => setMatches(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [query]);
  return matches;
}

function PanelToggle({ side, panels, close }: { side: Side; panels: PanelsState; close?: boolean }) {
  const { name, key, Icon } = PANELS[side];
  const open = panels.open[side];
  const label = `${open ? "Hide" : "Show"} ${name}`;
  const Glyph = close ? X : Icon;
  return (
    <button
      type="button"
      className="ghost dev-toggle"
      aria-label={label}
      aria-pressed={open}
      title={`${label} (⌘${key.toUpperCase()})`}
      onClick={() => panels.toggle(side)}
    >
      <Glyph size={16} strokeWidth={1.5} aria-hidden />
    </button>
  );
}

/** The file list beside the editor: resizable like a panel, but it has no toggle and never snaps shut. */
const FILES = { name: "files", size: [180, 120, 420] } as const;

/** The divider beside a panel: drag it, or focus it and use the arrow keys. */
function PanelHandle({
  side,
  files,
  size,
  onSize,
  onClose,
}: {
  side: Side;
  /** The divider between the file list and the editor, which sizes the list (it grows like the left panel). */
  files?: boolean;
  size: number;
  onSize: (px: number, dragging: boolean) => void;
  onClose?: () => void;
}) {
  const [, min, max] = (files ? FILES : PANELS[side]).size;
  const limit = () => (side === "bottom" ? Math.min(max, Math.round(innerHeight * 0.7)) : Math.min(max, innerWidth - 360));
  const clamp = (px: number) => Math.max(min, Math.min(limit(), px));
  return (
    <div
      className="dev-handle"
      data-side={side}
      role="separator"
      tabIndex={0}
      aria-label={`Resize ${(files ? FILES : PANELS[side]).name}`}
      aria-orientation={side === "bottom" ? "horizontal" : "vertical"}
      aria-valuenow={size}
      aria-valuemin={min}
      aria-valuemax={max}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        const start = side === "bottom" ? e.clientY : e.clientX;
        // Left grows to the right; right and bottom grow the other way.
        const dir = side === "left" ? 1 : -1;
        const move = (m: PointerEvent) => {
          const px = size + dir * ((side === "bottom" ? m.clientY : m.clientX) - start);
          if (onClose && px < min - SNAP) {
            done();
            onClose();
          } else onSize(clamp(px), true);
        };
        const done = () => {
          el.removeEventListener("pointermove", move);
          el.removeEventListener("pointerup", done);
          el.removeEventListener("pointercancel", done);
          onSize(-1, false);
        };
        el.addEventListener("pointermove", move);
        el.addEventListener("pointerup", done);
        el.addEventListener("pointercancel", done);
      }}
      onKeyDown={(e) => {
        const grow = side === "left" ? "ArrowRight" : side === "right" ? "ArrowLeft" : "ArrowUp";
        const shrink = side === "left" ? "ArrowLeft" : side === "right" ? "ArrowRight" : "ArrowDown";
        if (e.key !== grow && e.key !== shrink) return;
        e.preventDefault();
        onSize(clamp(size + (e.key === grow ? 16 : -16)), false);
      }}
    />
  );
}

/**
 * iOS greys out files whose type it doesn't know when `accept` lists custom
 * extensions, so there the picker takes any file and installFromFile checks
 * the extension.
 */
const IOS = isIos();

/** Picks a .swbn or .wbn and installs it like a drop (for phones, mainly). */
function UploadApp() {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="dev-upload">
      <button type="button" className="dev-button" onClick={() => input.current?.click()}>
        <Upload size={15} strokeWidth={1.5} aria-hidden />
        Upload app file
      </button>
      <input
        ref={input}
        type="file"
        accept={IOS ? "" : ".swbn,.wbn"}
        aria-label="App file to install"
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          installFiles(files);
        }}
      />
    </div>
  );
}

/** The "Build with agents" docs page, on the appOS examples site. */
const AGENTS_DOCS = "https://appos-examples.assistant-ui.workers.dev/#/agents";

/** The Dev viewer: dev apps, their files, the running app and its logs. */
export function Dev() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [apps, setApps] = useState<DevAppSummary[] | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [wide, setWide] = useState<Record<Side, boolean>>({ left: true, right: true, bottom: true });
  const [size, setSize] = useState<Record<Side, number>>({
    left: PANELS.left.size[0],
    right: PANELS.right.size[0],
    bottom: PANELS.bottom.size[0],
  });
  const [dragging, setDragging] = useState(false);
  const [filesWidth, setFilesWidth] = useState<number>(FILES.size[0]);
  const resizeFiles = (px: number, drag: boolean) => {
    setDragging(drag);
    if (px >= 0) setFilesWidth(px);
  };
  // On a phone the left and right panels are sheets, and at most one is up. With no dev app open there is
  // nothing for a sheet to cover, so the dev apps are the page itself.
  const sheets = useMedia("(max-width: 767px)");
  const [sheet, setSheet] = useState<"left" | "right" | null>(null);
  const inline = sheets && !id;
  const open = useMemo<Record<Side, boolean>>(
    () => (sheets ? { left: inline || sheet === "left", right: sheet === "right", bottom: wide.bottom } : wide),
    [sheets, inline, sheet, wide],
  );
  const toggle = useCallback(
    (side: Side) => {
      if (sheets && side !== "bottom") setSheet((s) => (s === side ? null : side));
      else setWide((o) => ({ ...o, [side]: !o[side] }));
    },
    [sheets],
  );
  const panels = useMemo<PanelsState>(() => ({ open, toggle, sheets }), [open, toggle, sheets]);
  // Growing past a phone's width drops the sheets; opening a dev app on a phone puts the list away.
  useEffect(() => setSheet(null), [sheets, id]);
  const resize = (side: Side) => (px: number, drag: boolean) => {
    setDragging(drag);
    if (px >= 0) setSize((s) => ({ ...s, [side]: px }));
  };
  const close = (side: Side) => () => setWide((o) => ({ ...o, [side]: false }));

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const side = (Object.keys(PANELS) as Side[]).find((s) => PANELS[s].key === e.key?.toLowerCase());
      // Preview and logs belong to an open dev app.
      if (!side || (side !== "left" && !id)) return;
      e.preventDefault();
      toggle(side);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [id, toggle]);

  useEffect(() => {
    const refresh = () => listDevApps().then(setApps, (e: Error) => setError(e.message));
    void refresh();
    return onDevAppsChanged((c) => {
      if (c.kind !== "file") void refresh();
    });
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      const app = await createDevApp(name);
      setName("");
      navigate(`/dev/${app.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div
      className="dev"
      data-dragging={dragging || undefined}
      data-inline={inline || undefined}
      style={
        {
          "--dev-left": `${size.left}px`,
          "--dev-right": `${size.right}px`,
          "--dev-bottom": `${size.bottom}px`,
          "--dev-files": `${filesWidth}px`,
        } as CSSProperties
      }
    >
      {sheets && sheet && <div className="dev-scrim" onClick={() => setSheet(null)} />}
      <aside className="dev-panel dev-panel-left" data-open={open.left} inert={!open.left}>
        <div className="dev-side">
          <header className="dev-head">
            <span className="dev-head-title">Developer</span>
            <span className="spacer" />
            {!inline && <PanelToggle side="left" panels={panels} close={sheets} />}
          </header>
          <div className="dev-side-body">
            <UploadApp />
            <form className="dev-new" onSubmit={create}>
              <input
                aria-label="New dev app name"
                placeholder="New app name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <button className="dev-button" disabled={!name.trim()}>
                <Plus size={15} strokeWidth={1.5} aria-hidden />
                Create
              </button>
            </form>
            {error && <p className="error">{error}</p>}
            <nav className="dev-apps" aria-label="Dev apps">
              {apps?.map((a) => (
                <Link key={a.id} to={`/dev/${a.id}`} className={a.id === id ? "active" : undefined}>
                  {a.name}
                </Link>
              ))}
            </nav>
            {apps && apps.length === 0 && (
              <p className="muted dev-hint">
                No dev apps yet. Create one here, or ask an agent. How:{" "}
                <a href={AGENTS_DOCS} target="_blank" rel="noreferrer">
                  Build with agents
                </a>
              </p>
            )}
          </div>
        </div>
      </aside>
      {!sheets && open.left && <PanelHandle side="left" size={size.left} onSize={resize("left")} onClose={close("left")} />}
      {id ? (
        <DevWorkspace
          key={id}
          id={id}
          panels={panels}
          size={size}
          resize={resize}
          close={close}
          filesWidth={filesWidth}
          resizeFiles={resizeFiles}
        />
      ) : (
        <section className="dev-work">
          <div className="dev-center">
            <header className="dev-head">{!open.left && <PanelToggle side="left" panels={panels} />}</header>
            <div className="dev-empty muted">Pick a dev app, or create one.</div>
          </div>
        </section>
      )}
    </div>
  );
}

function DevWorkspace({
  id,
  panels,
  size,
  resize,
  close,
  filesWidth,
  resizeFiles,
}: {
  id: string;
  panels: PanelsState;
  size: Record<Side, number>;
  resize: (side: Side) => (px: number, drag: boolean) => void;
  close: (side: Side) => () => void;
  filesWidth: number;
  resizeFiles: (px: number, drag: boolean) => void;
}) {
  const navigate = useNavigate();
  const [app, setApp] = useState<DevApp | null | undefined>(undefined);
  const [selected, setSelected] = useState<string>("/index.html");
  const [status, setStatus] = useState<string | null>(null);
  const [newPath, setNewPath] = useState("");
  const [promoting, setPromoting] = useState(false);
  /** Saves the editor's unsaved text now (set by the Editor). */
  const flush = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    const load = () => getDevApp(id).then((a) => setApp(a ?? null));
    void load();
    return onDevAppsChanged((c) => {
      if (c.id === id) void load();
    });
  }, [id]);

  const paths = useMemo(() => (app ? Object.keys(app.files).sort() : []), [app]);
  useEffect(() => {
    if (app && !(selected in app.files) && paths.length) setSelected(paths[0]);
  }, [app, paths, selected]);

  async function promote() {
    setPromoting(true);
    setStatus("Promoting…");
    // The home screen gets what's in the editor, not the last autosave.
    const r = await flush
      .current()
      .then(() => promoteDevApp(id))
      .catch((e: Error) => {
        setStatus(e.message);
        return null;
      });
    setPromoting(false);
    if (r) setStatus(r.updated ? "Updated on the home screen" : "Added to the home screen");
  }

  async function addFile(e: FormEvent) {
    e.preventDefault();
    const p = newPath.trim();
    if (!p) return;
    try {
      // An existing file opens; it isn't emptied. Shown with the record that has it, so the selection holds.
      const { path, app } = await createFile(id, p);
      setApp(app);
      setSelected(path);
      setNewPath("");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  }

  const leftToggle = !panels.open.left && <PanelToggle side="left" panels={panels} />;
  if (!app)
    return (
      <section className="dev-work">
        <div className="dev-center">
          <header className="dev-head">{leftToggle}</header>
          <div className="dev-empty muted">{app === null && "Dev app not found."}</div>
        </div>
      </section>
    );

  return (
    <section className="dev-work" aria-label={app.name}>
      <div className="dev-center">
        <div className="app-bar dev-head">
          {leftToggle}
          <span className="app-name">{app.name}</span>
          <code className="muted">{id}</code>
          <span className="spacer" />
          {status && <span className="muted dev-status" role="status">{status}</span>}
          {app.promotedAppId && (
            <Link className="ghost" to={`/apps/${app.promotedAppId}`}>
              Open installed
            </Link>
          )}
          <button className="ghost" disabled={promoting} onClick={() => void promote()}>
            {app.promotedAppId ? "Update home screen app" : "Add to home screen"}
          </button>
          <button
            className="ghost danger"
            onClick={async () => {
              if (!confirm(`Delete the dev app ${app.name}? Its files are lost.`)) return;
              await removeDevApp(id);
              navigate("/dev");
            }}
          >
            Delete
          </button>
          {!panels.open.bottom && <PanelToggle side="bottom" panels={panels} />}
          {!panels.open.right && <PanelToggle side="right" panels={panels} />}
        </div>
        <div className="dev-panes">
          <div className="dev-files">
            <ul aria-label="Files">
              {paths.map((p) => (
                <li key={p}>
                  <button
                    className={`ghost${p === selected ? " active" : ""}`}
                    onClick={() => setSelected(p)}
                  >
                    {p.slice(1)}
                  </button>
                </li>
              ))}
            </ul>
            <form onSubmit={addFile}>
              <input
                aria-label="New file path"
                placeholder="new-file.js"
                value={newPath}
                onChange={(e) => setNewPath(e.target.value)}
              />
            </form>
          </div>
          <PanelHandle side="left" files size={filesWidth} onSize={resizeFiles} />
          <Editor
            key={`${id} ${selected}`}
            appId={id}
            path={selected}
            content={app.files[selected]}
            flush={flush}
            onDelete={async () => {
              await deleteFile(id, selected);
            }}
          />
        </div>
        {panels.open.bottom && (
          <PanelHandle side="bottom" size={size.bottom} onSize={resize("bottom")} onClose={close("bottom")} />
        )}
        <div className="dev-panel dev-panel-bottom" data-open={panels.open.bottom} inert={!panels.open.bottom}>
          <LogPanel appId={id} toggle={<PanelToggle side="bottom" panels={panels} close />} />
        </div>
      </div>
      {!panels.sheets && panels.open.right && (
        <PanelHandle side="right" size={size.right} onSize={resize("right")} onClose={close("right")} />
      )}
      <div className="dev-panel dev-panel-right" data-open={panels.open.right} inert={!panels.open.right}>
        <DevPreview app={app} toggle={<PanelToggle side="right" panels={panels} close={panels.sheets} />} />
      </div>
    </section>
  );
}

const AUTOSAVE_MS = 400;

function Editor({
  appId,
  path,
  content,
  flush,
  onDelete,
}: {
  appId: string;
  path: string;
  content: string | undefined;
  flush: { current: () => Promise<void> };
  onDelete: () => Promise<void>;
}) {
  const [draft, setDraft] = useState(content ?? "");
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  // The text the timer will save: saved at once if the editor goes first (another file, another app, leaving /dev).
  const pending = useRef<string | undefined>(undefined);
  const latest = useRef(draft);
  latest.current = draft;

  // Follow writes from elsewhere (an agent) unless there are unsaved edits.
  useEffect(() => {
    if (!dirty.current && content !== undefined) setDraft(content);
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
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (pending.current !== undefined) void writeFile(appId, path, pending.current);
    },
    [appId, path],
  );

  if (content === undefined) {
    return <div className="dev-editor muted dev-empty">No file selected.</div>;
  }
  return (
    <div className="dev-editor">
      <div className="dev-editor-bar">
        <code>{path}</code>
        <span className="spacer" />
        <button className="ghost danger" onClick={() => {
            // A deleted file isn't written back by the pending save.
            clearTimeout(timer.current);
            pending.current = undefined;
            void onDelete();
          }}>
          Delete file
        </button>
      </div>
      <textarea
        aria-label={`Edit ${path}`}
        spellCheck={false}
        value={draft}
        onChange={(e) => {
          const text = e.target.value;
          setDraft(text);
          dirty.current = true;
          clearTimeout(timer.current);
          pending.current = text;
          timer.current = window.setTimeout(() => void save(text), AUTOSAVE_MS);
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
            const text = el.value;
            setDraft(text);
            dirty.current = true;
            clearTimeout(timer.current);
            pending.current = text;
            timer.current = window.setTimeout(() => void save(text), AUTOSAVE_MS);
          }
        }}
      />
    </div>
  );
}

/** Runs the dev app; rebuilds its bundle and reloads on every change. */
function DevPreview({ app, toggle }: { app: DevApp; toggle: ReactNode }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [restart, setRestart] = useState(0);
  const lastPath = useRef<string | undefined>(undefined);
  const firstRun = useRef(true);

  useEffect(() => {
    const iframe = frame.current;
    if (!iframe) return;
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
    <div className="dev-preview">
      <div className="dev-head">
        <span className="dev-head-title">Preview</span>
        <span className="spacer" />
        <button
          className="ghost"
          onClick={() => {
            lastPath.current = undefined;
            setRestart((n) => n + 1);
          }}
        >
          Restart
        </button>
        {toggle}
      </div>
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
    </div>
  );
}

function LogPanel({ appId, toggle }: { appId: string; toggle: ReactNode }) {
  const [logs, setLogs] = useState<LogEntry[]>(() => getLogs(appId));
  const list = useRef<HTMLOListElement>(null);
  useEffect(
    () =>
      onLogs((id) => {
        if (id === appId) setLogs(getLogs(appId));
      }),
    [appId],
  );
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs]);
  return (
    <div className="dev-logs">
      <div className="dev-head">
        <span className="dev-head-title">Logs</span>
        <span className="spacer" />
        <button className="ghost" onClick={() => clearLogs(appId)}>
          Clear
        </button>
        {toggle}
      </div>
      <ol ref={list} aria-label="Logs">
        {logs.map((l) => (
          <li key={l.seq} className={`log-${l.level}`}>
            <time>{new Date(l.time).toLocaleTimeString()}</time> {l.text}
          </li>
        ))}
      </ol>
    </div>
  );
}
