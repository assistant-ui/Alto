// Agents (/agents, /agents/<id>; the avatar menu's Agents): the person's agent sessions (workers/cloud/agent-session.ts). A session is one
// MCP server they connect their own agent to (Claude Code, Codex, harness-launcher…); the files they open in it are the
// agent's tools and events. Nothing runs an agent here.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { AppIcon } from "../components/AppIcon";
import { Button, IconButton } from "../components/Button";
import { Icon } from "../components/Icon";
import { Menu, MenuItem } from "../components/Menu";
import { listApps, onAppsChanged, type AppSummary } from "../lib/apps";
import { ownCloudTree, useAccount } from "../lib/cloud";
import { signIn } from "../lib/sign-in";
import type { HostFile } from "../lib/live-workers/hosts";
import { addWithKey, addWithSignIn, loadCloudConnections, probeConnection } from "../lib/connections-account";
import {
  SESSION_APP,
  aliasFrom,
  closeInSession,
  openConnection,
  renameSession,
  sessionLog,
  mergeCalls,
  LOG_PAGE,
  setAgentsOpen,
  setSwitches,
  type SessionCall,
  type SessionFile,
  disconnectAgent,
  endSession,
  getSession,
  listSessions,
  openInSession,
  startSession,
  type AgentSessionView,
} from "../lib/agent-sessions";

const when = (t: number) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const ROLE: Record<string, string> = { owner: "Can edit", editor: "Can edit", viewer: "Can view" };

export function Agents() {
  const { id } = useParams();
  const account = useAccount();
  if (account.status === "loading") return <div className="home agents" />;
  if (account.status !== "signed-in") {
    return (
      <div className="home agents">
        <AgentsHead />
        <p className="home-empty">
          Sign in to start an agent session. <button className="ghost" onClick={() => signIn()}>Sign in</button>
        </p>
      </div>
    );
  }
  return <div className="home agents">{id ? <SessionPage id={id} /> : <SessionList />}</div>;
}

function AgentsHead({ children }: { children?: ReactNode }) {
  return (
    <header className="agents-head">
      <nav className="agents-crumbs" aria-label="Where you are">
        <Link to="/">Home</Link>
        <span aria-hidden>/</span>
        <Link to="/agents">Agents</Link>
      </nav>
      {children}
    </header>
  );
}

function SessionList() {
  const [sessions, setSessions] = useState<AgentSessionView[]>();
  const [error, setError] = useState<string>();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  useEffect(() => {
    let dead = false;
    const load = () => listSessions().then((s) => !dead && setSessions(s), (e: Error) => !dead && setError(e.message));
    void load();
    const t = setInterval(load, 15_000);
    return () => ((dead = true), clearInterval(t));
  }, []);
  const start = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const s = await startSession(name);
      navigate(`/agents/${s.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  const live = sessions?.filter((s) => s.ended === undefined) ?? [];
  const ended = sessions?.filter((s) => s.ended !== undefined) ?? [];
  return (
    <>
      <AgentsHead>
        <h1>Agents</h1>
        <p className="agents-hint">Start a session, connect your own agent to it, and open files in it for the agent: their tools and events.</p>
        <form className="agents-new" onSubmit={start}>
          <input aria-label="Session name" placeholder="Name (optional)" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          <Button icon="add-01" type="submit" disabled={busy}>
            New session
          </Button>
        </form>
      </AgentsHead>
      {error && <p className="agents-error" role="alert">{error}</p>}
      {sessions && !sessions.length && <p className="home-empty">No sessions yet.</p>}
      {live.length > 0 && <SessionRows sessions={live} />}
      {ended.length > 0 && (
        <>
          <h2 className="agents-section">Ended</h2>
          <SessionRows sessions={ended} />
        </>
      )}
    </>
  );
}

function SessionRows({ sessions }: { sessions: AgentSessionView[] }) {
  return (
    <ul className="agents-list">
      {sessions.map((s) => (
        <li key={s.id}>
          <Link to={`/agents/${s.id}`} className="agents-row">
            <span className="agents-row-name">{s.name}</span>
            <span className="agents-row-meta">
              {s.ended !== undefined ? `Ended ${when(s.ended)}` : `Started ${when(s.at)}`} · {s.files.length} {s.files.length === 1 ? "file" : "files"}
            </span>
            <span className="agents-dots" aria-label={`${s.agents.filter((a) => a.connected).length} of ${s.agents.length} agents connected`}>
              {s.agents.map((a) => (
                <span key={a.id} className={a.connected ? "agents-dot on" : "agents-dot"} title={a.name} />
              ))}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function SessionPage({ id }: { id: string }) {
  const [s, setS] = useState<AgentSessionView>();
  const [error, setError] = useState<string>();
  const [opening, setOpening] = useState<"file" | "connection" | false>(false);
  /** The log's rows shown, newest first: the first page, the calls since (each refresh) and older pages (Show older). */
  const [log, setLog] = useState<SessionCall[]>();
  const [logOpen, setLogOpen] = useState(false);
  const [olderEnd, setOlderEnd] = useState(false);
  /** The newest call shown, for the refresh's `after` (the interval's closure would see a stale log). */
  const newest = useRef<number | undefined>(undefined);
  const [renaming, setRenaming] = useState(false);
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const apps = useAppsByDid();
  /** Why opening a file or connection failed: shown under the list, next to what it is about. */
  const [fileError, setFileError] = useState<string>();
  const openWith = (f: () => Promise<AgentSessionView>) => {
    setOpening(false);
    setFileError(undefined);
    void f().then(setS, (e: Error) => setFileError(e.message));
  };
  const navigate = useNavigate();
  useEffect(() => {
    let dead = false;
    // The session (with its log's count) and, while the log is open, its rows refresh together.
    const load = () => {
      void getSession(id).then((v) => !dead && setS(v), (e: Error) => !dead && setError(e.message));
      if (logOpen) {
        const after = newest.current;
        void sessionLog(id, after === undefined ? {} : { after }).then((l) => {
          if (dead) return;
          setLog((shown) => {
            const next = mergeCalls(shown ?? [], l);
            newest.current = next[0]?.id ?? newest.current;
            return next;
          });
          if (after === undefined && l.length < LOG_PAGE) setOlderEnd(true);
        }, () => {});
      }
    };
    load();
    const t = setInterval(load, 10_000);
    return () => ((dead = true), clearInterval(t));
  }, [id, logOpen]);
  const act = async (f: () => Promise<AgentSessionView | void>) => {
    setError(undefined);
    try {
      const v = await f();
      if (v) setS(v);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const rows = log;
  const showOlder = () => {
    const oldest = log?.at(-1)?.id;
    if (oldest) void sessionLog(id, { before: oldest }).then((page) => (setLog((shown) => mergeCalls(shown ?? [], page)), page.length < LOG_PAGE && setOlderEnd(true)), (e: Error) => setError(e.message));
  };
  if (!s) return <AgentsHead>{error ? <p className="agents-error" role="alert">{error}</p> : null}</AgentsHead>;
  const ended = s.ended !== undefined;
  const connected = s.agents.filter((a) => a.connected).length;
  const status = ended
    ? `Ended ${when(s.ended!)}. Start a new session to connect again.`
    : `${connected === 0 ? "No agents connected" : `${connected} ${connected === 1 ? "agent" : "agents"} connected`} · started ${when(s.at)}`;
  const end = () => {
    if (confirm(`End "${s.name}"? Every agent is disconnected and every file closed. This can't be undone.`)) void act(async () => (await endSession(id), navigate("/agents")));
  };
  return (
    <>
      <AgentsHead>
        <div className="agents-title">
          {renaming ? (
            <form
              className="agents-rename"
              onSubmit={(e) => {
                e.preventDefault();
                const name = String(new FormData(e.currentTarget).get("name") ?? "").trim();
                setRenaming(false);
                if (name && name !== s.name) void act(() => renameSession(id, name));
              }}
            >
              <input name="name" aria-label="Session name" defaultValue={s.name} maxLength={80} autoFocus onBlur={(e) => e.currentTarget.form?.requestSubmit()} onKeyDown={(e) => e.key === "Escape" && setRenaming(false)} />
            </form>
          ) : (
            <h1>
              {ended ? (
                s.name
              ) : (
                <button className="agents-name" title="Rename" onClick={() => setRenaming(true)}>
                  {s.name}
                  <Icon name="pencil-edit-02" size={14} />
                </button>
              )}
            </h1>
          )}
          {!ended && (
            <>
              <IconButton ref={more} label="More" icon="more-horizontal" size="sm" className="agents-more" aria-expanded={menu} onClick={() => setMenu(!menu)} />
              {menu && (
                <Menu label={s.name} anchor={more.current} align="end" onClose={() => setMenu(false)}>
                  <MenuItem icon="pencil-edit-02" onClick={() => setRenaming(true)}>
                    Rename
                  </MenuItem>
                  <MenuItem icon="cancel-01" danger onClick={end}>
                    End session…
                  </MenuItem>
                </Menu>
              )}
            </>
          )}
        </div>
        <p className="agents-status">
          {!ended && <span className={connected ? "agents-dot on" : "agents-dot"} aria-hidden />}
          {status}
        </p>
      </AgentsHead>
      {error && <p className="agents-error" role="alert">{error}</p>}
      {!ended && (
        <section className="agents-block" aria-labelledby="connect">
          <h2 id="connect">Connect</h2>
          <CopyLine label="MCP URL" text={s.url} />
          <CopyLine label="For clients that read tools once" text={`${s.url}/static`} quiet />
        </section>
      )}
      <section className="agents-block" aria-labelledby="files">
        <div className="agents-block-head">
          <h2 id="files">Files and connections</h2>
          {!ended && (
            <div className="agents-block-actions">
              <button className="ghost" onClick={() => setOpening(opening === "file" ? false : "file")}>
                <Icon name="add-01" size={14} /> File
              </button>
              <button className="ghost" onClick={() => setOpening(opening === "connection" ? false : "connection")}>
                <Icon name="add-01" size={14} /> Connection
              </button>
            </div>
          )}
        </div>
        {!ended && opening === "file" && <OpenFile onCancel={() => setOpening(false)} onOpen={(file) => openWith(() => openInSession(id, file))} taken={s.files.map((f) => f.alias)} />}
        {!ended && opening === "connection" && <OpenConnection onCancel={() => setOpening(false)} onOpen={(connection, alias) => openWith(() => openConnection(id, connection, alias))} />}
        {s.files.length === 0 ? (
          <p className="agents-empty">{ended ? "None." : s.agentsOpen ? "Nothing open yet. Open a file here, or let an agent open one." : "Nothing open yet. The agent sees only what you open here."}</p>
        ) : (
          <ul className="agents-rows">
            {s.files.map((f) => (
              <OpenRow key={f.alias} f={f} app={apps.get(f.app)} ended={ended} onClose={() => act(() => closeInSession(id, f.alias))} onSwitch={(sw) => act(() => setSwitches(id, f.alias, sw))} />
            ))}
          </ul>
        )}
        {fileError && (
          <p className="agents-error" role="alert">
            {fileError}
          </p>
        )}
        {!ended && (
          <label className="agents-setting">
            <span>
              Agents can open files
              <span className="agents-setting-hint">Any of yours, read-only unless they ask for more, never beyond your own access.</span>
            </span>
            <input type="checkbox" role="switch" className="agents-switch" checked={s.agentsOpen} onChange={(e) => act(() => setAgentsOpen(id, e.target.checked))} />
          </label>
        )}
      </section>
      {!ended && (
        <section className="agents-block" aria-labelledby="agents">
          <h2 id="agents">Agents</h2>
          {s.agents.length === 0 ? (
            <p className="agents-empty">None connected yet. Add the MCP URL to your agent.</p>
          ) : (
            <ul className="agents-rows">
              {s.agents.map((a) => (
                <li key={a.id} className="agents-item">
                  <div className="agents-item-main">
                    <span className={a.connected ? "agents-dot on" : "agents-dot"} aria-label={a.connected ? "Connected" : "Not connected"} />
                    <span className="agents-item-name">{a.name}</span>
                    <span className="agents-item-meta">
                      {a.device ? `${a.device} · ` : ""}
                      {a.connected ? "Connected now" : a.used ? `Last seen ${when(a.used)}` : `Allowed ${when(a.at)}`}
                    </span>
                    <button className="ghost agents-item-action" onClick={() => act(() => disconnectAgent(id, a.id))}>
                      Disconnect
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <section className="agents-block" aria-labelledby="log">
        <button id="log" className="agents-disclosure" aria-expanded={logOpen} onClick={() => (setLogOpen(!logOpen), setLog(undefined), (newest.current = undefined), setOlderEnd(false))}>
          <Icon name={logOpen ? "arrow-down-01" : "arrow-right-01"} size={14} />
          <h2>Log</h2>
          {s.logCount !== undefined && <span className="agents-count">{s.logCount}</span>}
        </button>
        {logOpen && (
          <>
            <p className="agents-empty">Every call an agent made through this session. Only you see it: the arguments can hold private text.</p>
            {rows?.length ? (
              <ul className="agents-rows agents-log">
                {rows.map((c) => (
                  <li key={c.id} className="agents-item">
                    <div className="agents-item-main">
                      <span className={c.ok ? "agents-dot on" : "agents-dot agents-dot-bad"} aria-label={c.ok ? "OK" : "Failed"} />
                      <code className="agents-item-name">
                        {c.file}.{c.tool}
                      </code>
                      <span className="agents-item-meta">
                        {when(c.at)} · {c.by.name} · {c.ms} ms
                      </span>
                    </div>
                    <pre className="agents-log-detail">{c.detail}</pre>
                  </li>
                ))}
              </ul>
            ) : (
              log && <p className="agents-empty">No calls yet.</p>
            )}
            {rows && rows.length > 0 && !olderEnd && rows.length < s.logCount && (
              <button className="ghost" onClick={showOlder}>
                Show older
              </button>
            )}
          </>
        )}
      </section>
    </>
  );
}

/** The person's installed apps by DID: a file's icon and app name. */
function useAppsByDid(): Map<string, AppSummary> {
  const [apps, setApps] = useState<Map<string, AppSummary>>(new Map());
  useEffect(() => {
    const load = () => void listApps().then((list) => setApps(new Map(list.filter((a) => a.bundleId).map((a) => [a.bundleId!, a]))));
    load();
    return onAppsChanged(load);
  }, []);
  return apps;
}

/** A URL on one line: its middle gives way first, so its start and its end (the session's id) stay readable. */
function CopyLine({ label, text, quiet }: { label: string; text: string; quiet?: boolean }) {
  const [copied, setCopied] = useState(false);
  const tail = Math.min(18, Math.floor(text.length / 2));
  return (
    <div className={quiet ? "agents-copy quiet" : "agents-copy"}>
      <span className="agents-copy-label">{label}</span>
      <code className="agents-copy-url" title={text}>
        <span className="agents-copy-start">{text.slice(0, text.length - tail)}</span>
        <span className="agents-copy-end">{text.slice(text.length - tail)}</span>
      </code>
      <button
        className="ghost"
        aria-label={`Copy ${label}`}
        onClick={() =>
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
        }
      >
        <Icon name={copied ? "tick-02" : "copy-01"} size={14} />
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function OpenFile({ onOpen, onCancel, taken }: { onOpen: (f: { app: string; lw: string; name: string; alias: string; role?: string }) => void; onCancel: () => void; taken: string[] }) {
  const [files, setFiles] = useState<HostFile[]>();
  const [pick, setPick] = useState("");
  const [alias, setAlias] = useState("");
  const [role, setRole] = useState<"own" | "viewer">("own");
  useEffect(() => {
    void ownCloudTree().then((t) => setFiles(t.files));
  }, []);
  const chosen = files?.find((f) => f.id === pick);
  const name = chosen ? (chosen.title ?? chosen.name) : "";
  return (
    <form
      className="agents-open"
      onSubmit={(e) => {
        e.preventDefault();
        if (chosen) onOpen({ app: chosen.app.did, lw: chosen.id, name, alias: alias || aliasFrom(name), ...(role === "viewer" ? { role: "viewer" } : {}) });
      }}
    >
      <select aria-label="File" value={pick} onChange={(e) => setPick(e.target.value)} required>
        <option value="">{files ? "Choose a file" : "Loading your files…"}</option>
        {files?.map((f) => (
          <option key={f.id} value={f.id}>
            {(f.title ?? f.name) + (f.app.name ? ` (${f.app.name})` : "")}
          </option>
        ))}
      </select>
      <input aria-label="Alias" placeholder={name ? aliasFrom(name) : "alias"} value={alias} pattern="[a-z0-9][a-z0-9_\-]{0,31}" onChange={(e) => setAlias(e.target.value)} />
      <select aria-label="Role" value={chosen?.role === "viewer" ? "viewer" : role} disabled={chosen?.role === "viewer"} onChange={(e) => setRole(e.target.value === "viewer" ? "viewer" : "own")}>
        <option value="own">Can edit</option>
        <option value="viewer">Can view</option>
      </select>
      {alias && taken.includes(alias) && <span className="agents-error">Taken</span>}
      <Button type="submit" disabled={!chosen}>
        Open
      </Button>
      <button type="button" className="ghost" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}

const hostOf = (u: string) => {
  try {
    return new URL(u).hostname;
  } catch {
    return u;
  }
};

/** An open file or connection: its app, role, who opened it, its tools (switches behind the chevron) and Close. */
function OpenRow({ f, app, ended, onClose, onSwitch }: { f: SessionFile; app?: AppSummary; ended: boolean; onClose: () => void; onSwitch: (sw: { readOnly?: boolean; off?: string[] }) => void }) {
  const [tools, setTools] = useState(false);
  const on = f.tools.filter((t) => !f.off.includes(t) && (!f.readOnly || f.readOnlyTools.includes(t))).length;
  const name = f.kind ? f.name : (app?.name ?? f.name);
  return (
    <li className="agents-item">
      <div className="agents-item-main">
        <button className="agents-chevron" aria-expanded={tools} aria-label={`${f.name}'s tools`} disabled={ended} onClick={() => setTools(!tools)}>
          <Icon name={tools ? "arrow-down-01" : "arrow-right-01"} size={14} />
        </button>
        <span className="agents-item-icon">{f.kind ? <span className="icon-tile monogram agents-conn-icon">{[...f.name][0]?.toUpperCase() ?? "?"}</span> : <AppIcon name={name} icon={app?.icon} appKey={app?.key ?? f.app} />}</span>
        <span className="agents-item-name" title={f.kind ? f.url : `${f.alias} · ${f.app}`}>
          {f.name}
        </span>
        <span className="agents-chip">{f.kind ? "Connection" : ROLE[f.role]}</span>
        <span className="agents-item-meta">
          {f.kind ? hostOf(f.url ?? "") : `opened by ${f.by ?? "you"}`} · {on === f.tools.length ? `${on} tools` : `${on} of ${f.tools.length} tools`}
        </span>
        {!ended && (
          <button className="ghost agents-item-action" onClick={onClose}>
            Close
          </button>
        )}
      </div>
      {tools && !ended && (
        <div className="agents-tools">
          <p className="agents-empty">
            Agents call these as <code>{f.alias}.&lt;tool&gt;</code>
            {f.events.length ? `, and hear its ${f.events.length} ${f.events.length === 1 ? "event" : "events"}` : ""}.
          </p>
          <label>
            <input type="checkbox" checked={f.readOnly} onChange={(e) => onSwitch({ readOnly: e.target.checked })} /> Read-only tools only
          </label>
          {f.tools.map((t) => {
            const writes = !f.readOnlyTools.includes(t);
            return (
              <label key={t} className={f.readOnly && writes ? "agents-tool-hidden" : undefined}>
                <input
                  type="checkbox"
                  checked={!f.off.includes(t)}
                  disabled={f.readOnly && writes}
                  onChange={(e) => onSwitch({ off: e.target.checked ? f.off.filter((x) => x !== t) : [...f.off, t] })}
                />{" "}
                <code>{t}</code>
                {writes ? <span className="agents-tool-writes">writes</span> : null}
              </label>
            );
          })}
        </div>
      )}
    </li>
  );
}

/**
 * Open a connection: one of the person's connections for their agent sessions (Settings lists them), or a new one, added
 * here with the server's own sign-in or a key, in appOS: neither ever passes through an agent.
 */
function OpenConnection({ onOpen, onCancel }: { onOpen: (connection: string, alias?: string) => void; onCancel: () => void }) {
  const [mine, setMine] = useState<{ id: string; label: string; url: string }[]>();
  const [pick, setPick] = useState("");
  const [alias, setAlias] = useState("");
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");
  const [probe, setProbe] = useState<{ oauth: boolean; signIn?: string }>();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    void loadCloudConnections(true).then((c) => setMine((c?.custom ?? []).filter((x) => x.app === SESSION_APP).map((x) => ({ id: x.id, label: x.label, url: x.url }))));
  }, []);
  const target = () => ({ app: SESSION_APP, url: url.trim(), ...(label.trim() ? { label: label.trim() } : {}) });
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await f();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const added = (id: string) => onOpen(id, alias || aliasFrom(label || hostOf(url)));
  if (adding) {
    return (
      <form
        className="agents-open"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            if (!probe) return setProbe(await probeConnection(target()));
            if (!probe.oauth || key) added((await addWithKey(target(), key || undefined)).id);
          });
        }}
      >
        <input aria-label="Server URL" placeholder="https://mcp.example.com/mcp" value={url} required disabled={!!probe} onChange={(e) => setUrl(e.target.value)} />
        <input aria-label="Name" placeholder="Name" value={label} maxLength={60} disabled={!!probe} onChange={(e) => setLabel(e.target.value)} />
        <input aria-label="Alias" placeholder={aliasFrom(label || hostOf(url) || "alias")} value={alias} onChange={(e) => setAlias(e.target.value)} />
        {probe && !probe.oauth && <input aria-label="Key" type="password" placeholder="Key (optional)" value={key} onChange={(e) => setKey(e.target.value)} />}
        {probe?.oauth ? (
          <Button
            disabled={busy}
            onClick={() => {
              const popup = window.open("about:blank", "_blank", "popup,width=520,height=720");
              if (!popup) return setError("Your browser blocked the sign-in window.");
              void run(async () => added((await addWithSignIn(target(), popup, probe.signIn)).id));
            }}
          >
            Sign in at {probe.signIn ?? hostOf(url)}
          </Button>
        ) : (
          <Button type="submit" disabled={busy}>
            {probe ? "Connect" : "Next"}
          </Button>
        )}
        <button type="button" className="ghost" onClick={onCancel}>
          Cancel
        </button>
        {probe && <span className="agents-hint">Its {probe.oauth ? "sign-in" : "key"} stays in appOS: agents only call its tools through this session.</span>}
        {error && <span className="agents-error">{error}</span>}
      </form>
    );
  }
  return (
    <form
      className="agents-open"
      onSubmit={(e) => {
        e.preventDefault();
        const c = mine?.find((x) => x.id === pick);
        if (c) onOpen(c.id, alias || aliasFrom(c.label));
      }}
    >
      <select aria-label="Connection" value={pick} onChange={(e) => (e.target.value === "+" ? setAdding(true) : setPick(e.target.value))} required>
        <option value="">{mine ? "Choose a connection" : "Loading…"}</option>
        {mine?.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label} ({hostOf(c.url)})
          </option>
        ))}
        <option value="+">Add a connection…</option>
      </select>
      <input aria-label="Alias" placeholder="alias" value={alias} onChange={(e) => setAlias(e.target.value)} />
      <Button type="submit" disabled={!pick}>
        Open
      </Button>
      <button type="button" className="ghost" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}
