// The Agents tab (/agents, /agents/<id>): the person's agent sessions (workers/cloud/agent-session.ts). A session is one
// MCP server they connect their own agent to (Claude Code, Codex, harness-launcher…); the files they open in it are the
// agent's tools and events. Nothing runs an agent here.
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button } from "../components/Button";
import { ownCloudTree, useAccount, signIn } from "../lib/cloud";
import type { HostFile } from "../lib/live-workers/hosts";
import { addWithKey, addWithSignIn, loadCloudConnections, probeConnection } from "../lib/connections-account";
import {
  SESSION_APP,
  aliasFrom,
  closeInSession,
  dismissAsk,
  openConnection,
  sessionLog,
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
  const [opening, setOpening] = useState<"file" | "connection" | { name: string; url: string; ask: string } | false>(false);
  const [log, setLog] = useState<SessionCall[]>();
  const navigate = useNavigate();
  useEffect(() => {
    let dead = false;
    const load = () => getSession(id).then((v) => !dead && setS(v), (e: Error) => !dead && setError(e.message));
    void load();
    const t = setInterval(load, 10_000);
    return () => ((dead = true), clearInterval(t));
  }, [id]);
  const act = async (f: () => Promise<AgentSessionView | void>) => {
    setError(undefined);
    try {
      const v = await f();
      if (v) setS(v);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (!s) return <AgentsHead>{error ? <p className="agents-error" role="alert">{error}</p> : null}</AgentsHead>;
  const ended = s.ended !== undefined;
  return (
    <>
      <AgentsHead>
        <h1>{s.name}</h1>
        <p className="agents-hint">{ended ? `Ended ${when(s.ended!)}. Start a new session to connect again.` : `Started ${when(s.at)}.`}</p>
      </AgentsHead>
      {error && <p className="agents-error" role="alert">{error}</p>}
      {!ended && (
        <section className="agents-section-box" aria-labelledby="connect">
          <h2 id="connect" className="agents-section">Connect</h2>
          <p className="agents-hint">Connect any agent that speaks MCP to this URL. It signs in through appOS, and you allow it once.</p>
          <CopyLine label="URL" text={s.url} />
          <CopyLine label="Claude Code" text={s.lines.claude} />
          <CopyLine label="Codex" text={s.lines.codex} />
          <CopyLine label="harness-launcher" text={s.lines.launcher} block />
          <CopyLine label="Headless or SSH" text={s.lines.headless} />
        </section>
      )}
      <section className="agents-section-box" aria-labelledby="files">
        <h2 id="files" className="agents-section">Files</h2>
        {s.files.length === 0 && <p className="agents-hint">{ended ? "None." : "No files open. The agent sees only what you open here."}</p>}
        <ul className="agents-list">
          {s.files.map((f) => (
            <OpenRow key={f.alias} f={f} ended={ended} onClose={() => act(() => closeInSession(id, f.alias))} onSwitch={(sw) => act(() => setSwitches(id, f.alias, sw))} />
          ))}
        </ul>
        {!ended && s.asks.length > 0 && (
          <ul className="agents-list" aria-label="Asks">
            {s.asks.map((a) => (
              <li key={a.id} className="agents-row agents-ask">
                <span className="agents-row-name">
                  {a.by} asks to connect {hostOf(a.url)}
                </span>
                <span className="agents-row-meta">{a.name} · {a.url}</span>
                <button className="ghost" onClick={() => setOpening({ name: a.name, url: a.url, ask: a.id })}>
                  Connect…
                </button>
                <button className="ghost" onClick={() => act(() => dismissAsk(id, a.id))}>
                  Dismiss
                </button>
              </li>
            ))}
          </ul>
        )}
        {!ended &&
          (opening === "file" ? (
            <OpenFile onCancel={() => setOpening(false)} onOpen={(file) => act(async () => (setOpening(false), openInSession(id, file)))} taken={s.files.map((f) => f.alias)} />
          ) : opening ? (
            <OpenConnection
              asked={typeof opening === "object" ? opening : undefined}
              onCancel={() => setOpening(false)}
              onOpen={(connection, alias) => act(async () => (setOpening(false), openConnection(id, connection, alias)))}
            />
          ) : (
            <div className="agents-actions">
              <Button icon="add-01" className="secondary" onClick={() => setOpening("file")}>
                Open a file…
              </Button>
              <Button icon="add-01" className="secondary" onClick={() => setOpening("connection")}>
                Open a connection…
              </Button>
            </div>
          ))}
      </section>
      <section className="agents-section-box" aria-labelledby="log">
        <h2 id="log" className="agents-section">Log</h2>
        <p className="agents-hint">Every call an agent made through this session. Only you see it: the arguments can hold private text.</p>
        {log === undefined ? (
          <Button className="secondary" onClick={() => void sessionLog(id).then(setLog, (e: Error) => setError(e.message))}>
            Show the log
          </Button>
        ) : log.length === 0 ? (
          <p className="agents-hint">No calls yet.</p>
        ) : (
          <ul className="agents-list agents-log">
            {log.map((c) => (
              <li key={c.id} className="agents-row">
                <span className={c.ok ? "agents-dot on" : "agents-dot agents-dot-bad"} aria-label={c.ok ? "OK" : "Failed"} />
                <span className="agents-row-name">
                  <code>
                    {c.file}.{c.tool}
                  </code>
                </span>
                <span className="agents-row-meta">
                  {when(c.at)} · {c.by.name} · {c.ms} ms
                </span>
                <pre className="agents-log-detail">{c.detail}</pre>
              </li>
            ))}
          </ul>
        )}
      </section>
      {!ended && (
        <section className="agents-section-box" aria-labelledby="agents">
          <h2 id="agents" className="agents-section">Agents</h2>
          {s.agents.length === 0 && <p className="agents-hint">None connected yet.</p>}
          <ul className="agents-list">
            {s.agents.map((a) => (
              <li key={a.id} className="agents-row">
                <span className={a.connected ? "agents-dot on" : "agents-dot"} aria-label={a.connected ? "Connected" : "Not connected"} />
                <span className="agents-row-name">{a.name}</span>
                <span className="agents-row-meta">
                  {a.device ? `${a.device} · ` : ""}
                  {a.connected ? "Connected" : a.used ? `Last seen ${when(a.used)}` : `Allowed ${when(a.at)}`}
                </span>
                <button className="ghost" onClick={() => act(() => disconnectAgent(id, a.id))}>
                  Disconnect
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!ended && (
        <div className="agents-end">
          <Button
            className="danger"
            onClick={() => {
              if (confirm(`End "${s.name}"? Every agent is disconnected and every file closed. This can't be undone.`)) void act(async () => (await endSession(id), navigate("/agents")));
            }}
          >
            End session
          </Button>
        </div>
      )}
    </>
  );
}

function CopyLine({ label, text, block = false }: { label: string; text: string; block?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="agents-copy">
      <span className="agents-copy-label">{label}</span>
      {block ? <pre>{text}</pre> : <code>{text}</code>}
      <button
        className="ghost"
        onClick={() =>
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
        }
      >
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

/** An open file or connection: its role or server, its switches (read-only tools only, each tool on or off) and Close. */
function OpenRow({ f, ended, onClose, onSwitch }: { f: SessionFile; ended: boolean; onClose: () => void; onSwitch: (sw: { readOnly?: boolean; off?: string[] }) => void }) {
  const [tools, setTools] = useState(false);
  const on = f.tools.filter((t) => !f.off.includes(t) && (!f.readOnly || f.readOnlyTools.includes(t))).length;
  return (
    <li className="agents-row agents-open-row">
      <span className="agents-row-name">
        <code>{f.alias}</code> {f.name}
      </span>
      <span className="agents-row-meta" title={f.kind ? f.url : f.app}>
        {f.kind ? `Connection · ${hostOf(f.url ?? "")}` : ROLE[f.role]} · {on} of {f.tools.length} tools · {f.events.length} events{f.kind ? "" : ` · ${f.app}`}
      </span>
      {!ended && (
        <>
          <button className="ghost" aria-expanded={tools} onClick={() => setTools(!tools)}>
            Tools
          </button>
          <button className="ghost" onClick={onClose}>
            Close
          </button>
        </>
      )}
      {tools && !ended && (
        <div className="agents-tools">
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
                {writes ? " (writes)" : ""}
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
function OpenConnection({ asked, onOpen, onCancel }: { asked?: { name: string; url: string }; onOpen: (connection: string, alias?: string) => void; onCancel: () => void }) {
  const [mine, setMine] = useState<{ id: string; label: string; url: string }[]>();
  const [pick, setPick] = useState("");
  const [alias, setAlias] = useState(asked ? aliasFrom(asked.name) : "");
  const [adding, setAdding] = useState(!!asked);
  const [url, setUrl] = useState(asked?.url ?? "");
  const [label, setLabel] = useState(asked?.name ?? "");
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
