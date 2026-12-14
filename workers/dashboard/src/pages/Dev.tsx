import { newPlacement } from "../lib/origins";
import { installFiles } from "../components/DropToInstall";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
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
      <button type="button" onClick={() => input.current?.click()}>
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
    <div className="dev">
      <aside className="dev-side">
        <UploadApp />
        <form className="dev-new" onSubmit={create}>
          <input
            aria-label="New dev app name"
            placeholder="New app name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button disabled={!name.trim()}>Create</button>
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
      </aside>
      {id ? (
        <DevWorkspace key={id} id={id} />
      ) : (
        <div className="dev-empty muted">Pick a dev app, or create one.</div>
      )}
    </div>
  );
}

function DevWorkspace({ id }: { id: string }) {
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

  if (app === null) return <div className="dev-empty muted">Dev app not found.</div>;
  if (!app) return <div className="dev-empty" />;

  return (
    <section className="dev-work" aria-label={app.name}>
      <div className="app-bar">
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
        <div className="dev-run">
          <DevPreview app={app} />
          <LogPanel appId={id} />
        </div>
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
function DevPreview({ app }: { app: DevApp }) {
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
      <div className="dev-editor-bar">
        <span className="muted">Preview</span>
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

function LogPanel({ appId }: { appId: string }) {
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
      <div className="dev-editor-bar">
        <span className="muted">Logs</span>
        <span className="spacer" />
        <button className="ghost" onClick={() => clearLogs(appId)}>
          Clear
        </button>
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
