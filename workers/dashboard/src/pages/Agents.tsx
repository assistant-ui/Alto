// The Agents tab (/agents, /agents/<id>): the person's agent sessions (workers/cloud/agent-session.ts). A session is one
// MCP server they connect their own agent to (Claude Code, Codex, harness-launcher…); the files they open in it are the
// agent's tools and events. Nothing runs an agent here.
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button } from "../components/Button";
import { ownCloudTree, useAccount, signIn } from "../lib/cloud";
import type { HostFile } from "../lib/live-workers/hosts";
import {
  aliasFrom,
  closeInSession,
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
  const [opening, setOpening] = useState(false);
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
            <li key={f.alias} className="agents-row">
              <span className="agents-row-name">
                <code>{f.alias}</code> {f.name}
              </span>
              <span className="agents-row-meta" title={f.app}>
                {ROLE[f.role]} · {f.tools.length} tools · {f.events.length} events · {f.app}
              </span>
              {!ended && (
                <button className="ghost" onClick={() => act(() => closeInSession(id, f.alias))}>
                  Close
                </button>
              )}
            </li>
          ))}
        </ul>
        {!ended && (opening ? <OpenFile onCancel={() => setOpening(false)} onOpen={(file) => act(async () => (setOpening(false), openInSession(id, file)))} taken={s.files.map((f) => f.alias)} /> : (
          <Button icon="add-01" className="secondary" onClick={() => setOpening(true)}>
            Open a file…
          </Button>
        ))}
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
