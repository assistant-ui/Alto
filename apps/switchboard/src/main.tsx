// Switchboard's page: the file's connections, the address agents use, and the log of every call, live from the file's
// Statewire host (backend/src/host.ts) over cloudTransport. No key is typed here: connecting opens appOS's own dialog
// (appos.connections.add), where the person signs in at the server or gives its key, and the file gets only the
// connection's id. Drawn with appos-ui, as nomOS and the Board are: quiet, no spinners, nothing moves.
import "./styles.css";
import { appos, CloudError, type LiveWorker } from "@assistant-ui/appos";
import { cloudTransport } from "@assistant-ui/appos/statewire";
import { Button, cn, confirm, Input, SEGMENT, SEGMENT_ON, SEGMENTS, Switch } from "appos-ui";
import { Offline, useCanWrite, Waiting } from "appos-ui/live";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire, type Statewire } from "statewire";
import type { Commands, ShownConnection, ShownLogEntry, ShownTool, State } from "../backend/src/host";

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));
const kicker = "mb-1.5 text-meta font-medium text-muted-foreground";
/** The file's commands as the page sends them: each answers a promise. */
type Sent = Statewire.CommandsProxy<Commands>;
type Run = (work: () => Promise<unknown>) => Promise<void>;

/** appOS's dialog for a connection to `url`, for this file: the new connection's id, or undefined when the person cancelled. */
async function connect(worker: LiveWorker, url: string, label: string): Promise<string | undefined> {
  try {
    return (await appos.connections.add({ url, label, liveWorker: worker.id })).id;
  } catch (e) {
    if (e instanceof CloudError && e.code === "denied") return undefined;
    throw e;
  }
}

/** Removes a connection in appOS that the file doesn't use (one it replaced or removed, or one it refused to take). The file is already right without it, so a failure shows nothing. */
const forget = (id: string | undefined) => (id ? appos.connections.remove(id).then(() => {}, () => {}) : Promise.resolve());

function Switchboard({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection } = useStatewire<State | undefined, Commands>({ transport });
  const [problem, setProblem] = useState<string>();
  // Only the owner adds, connects, removes and switches tools (the file refuses anyone else), and owner is never a
  // role someone is moved into while the page is open.
  const owner = worker.roles.includes("owner");
  /** Refresh is the owner's and editors'. */
  const canWrite = useCanWrite(worker);

  async function run(work: () => Promise<{ error?: string } | unknown>) {
    try {
      const r = await work();
      setProblem(r && typeof r === "object" && "error" in r && typeof r.error === "string" ? r.error : undefined);
    } catch (e) {
      setProblem(errorText(e));
    }
  }

  if (!state) return <Waiting connection={connection} worker={worker} loading="Loading the connections…" failed="The connections didn't load." />;
  return (
    <>
      <Offline connection={connection} unsaved={owner} className="pt-3" />
      <Endpoint worker={worker} />
      {problem && <p className="pb-2 text-meta text-destructive">{problem}</p>}
      <section aria-label="Connections" className="pt-4">
        <h2 className={kicker}>Connections</h2>
        {state.connections.map((c) => <ConnectionRow key={c.slug} c={c} worker={worker} owner={owner} canWrite={canWrite} run={run} commands={commands} />)}
        {!state.connections.length && <p className="py-3 text-muted-foreground">{owner ? "No connections yet. Add an MCP server below." : "No connections yet."}</p>}
        {owner && <AddConnection worker={worker} run={run} commands={commands} />}
      </section>
      <section aria-label="Log" className="pt-6">
        <h2 className={kicker}>Log</h2>
        {state.log.map((e) => <LogRow key={e.id} e={e} />)}
        {!state.log.length && <p className="py-3 text-muted-foreground">Calls your agents make show here.</p>}
      </section>
      <footer className="pt-6 pb-8 text-meta text-muted-foreground">
        <p>appOS keeps each connection's key or sign-in and sends it only to that server. Switchboard never sees them, but it keeps the address, with any key in it.</p>
      </footer>
    </>
  );
}

/** The address agents use: this file's address plus /mcp. */
function Endpoint({ worker }: { worker: LiveWorker }) {
  const [address, setAddress] = useState<string>();
  useEffect(() => {
    void worker
      .info()
      .then(({ address }) => address && setAddress(`${address}/mcp`))
      .catch(() => {});
  }, [worker]);
  const command = address && `claude mcp add --transport http switchboard ${address}`;
  return (
    <section aria-label="Endpoint" className="border-b py-4">
      <h2 className={kicker}>Your agents' address</h2>
      {address ? (
        <>
          <p className="font-mono text-meta [overflow-wrap:anywhere]">{address}</p>
          <p className="mt-2 text-meta text-muted-foreground">
            Claude Code: <code className="font-mono [overflow-wrap:anywhere]">{command}</code>{" "}
            <Button variant="ghost" size="sm" onClick={() => void navigator.clipboard?.writeText(command!)}>
              Copy
            </Button>
          </p>
          <p className="mt-1 text-meta text-muted-foreground">
            Then run <code className="font-mono">/mcp</code> to sign in. No browser on that machine? <code className="font-mono">claude mcp login switchboard --no-browser</code>
          </p>
        </>
      ) : (
        <p className="text-meta text-muted-foreground">This file's address (Share, then copy its address) plus /mcp.</p>
      )}
    </section>
  );
}

function ConnectionRow({ c, worker, owner, canWrite, run, commands }: { c: ShownConnection; worker: LiveWorker; owner: boolean; canWrite: boolean; run: Run; commands: Sent }) {
  const [open, setOpen] = useState(false);
  const off = c.tools.filter((t) => !t.on).length;
  const status = c.status === "ok" ? `${c.tools.length} tool${c.tools.length === 1 ? "" : "s"}${off ? `, ${off} off` : ""}` : (c.error ?? "Not reached yet");
  const reconnect = async () => {
    // Only the owner's page has the address, as only the owner changes a connection.
    if (!c.url) throw new Error("Only the file's owner changes connections.");
    const id = await connect(worker, c.url, c.name);
    if (!id) return;
    const r = await commands.change({ slug: c.slug, connection: id }).catch((e) => forget(id).then(() => Promise.reject(e)));
    await forget(r.replaced);
    return r;
  };
  const remove = async () => {
    if (!(await confirm({ title: `Remove ${c.name}?`, text: "Its sign-in or key goes too, and agents lose its tools.", action: "Remove" }))) return;
    const r = await commands.remove({ slug: c.slug });
    await forget(r.connection);
    return r;
  };
  return (
    <article className="border-b py-2.5">
      <div className="flex items-baseline gap-2">
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className="font-medium">{c.name}</span> <span className="font-mono text-meta text-muted-foreground">{c.slug}.*</span>
          <span className={`ml-2 text-meta ${c.status === "ok" ? "whitespace-nowrap text-muted-foreground" : "text-destructive"}`}>{status}</span>
        </button>
        {canWrite && (
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => void run(() => commands.refresh({ slug: c.slug }))}>
            Refresh
          </Button>
        )}
        {owner && (
          <>
            <Button variant="ghost" size="sm" className={c.connection ? "text-muted-foreground" : undefined} onClick={() => void run(reconnect)}>
              {c.connection ? "Reconnect" : "Connect"}
            </Button>
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => void run(remove)}>
              Remove
            </Button>
          </>
        )}
      </div>
      {open && (
        <div className="mt-2 ml-1 text-meta text-muted-foreground">
          <p className="font-mono [overflow-wrap:anywhere]">{c.url ?? c.host}</p>
          {c.tools.length > 0 && <Tools c={c} owner={owner} run={run} commands={commands} />}
        </div>
      )}
    </article>
  );
}

const LIMITS = [
  [null, "All tools"],
  ["read-only", "Read-only tools"],
] as const;

/** Which of a connection's tools agents get: its limit, then each tool. The owner changes them; the file refuses anyone else. */
function Tools({ c, owner, run, commands }: { c: ShownConnection; owner: boolean; run: Run; commands: Sent }) {
  const limit = c.limit ?? null;
  return (
    <>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span>Agents get</span>
        <div role="group" aria-label={`Which of ${c.name}'s tools agents get`} className={SEGMENTS}>
          {LIMITS.map(([value, label]) => (
            <button
              key={label}
              type="button"
              aria-pressed={limit === value}
              disabled={!owner}
              className={cn(SEGMENT, limit === value && SEGMENT_ON)}
              onClick={() => {
                if (limit !== value) void run(() => commands.setLimit({ slug: c.slug, limit: value }));
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {limit === "read-only" && <p className="mt-1">Only the tools its server marks read-only. The server decides that mark, and appOS doesn't check it.</p>}
      <ul className="mt-1">
        {c.tools.map((t) => (
          <ToolRow key={t.name} c={c} t={t} owner={owner} run={run} commands={commands} />
        ))}
      </ul>
    </>
  );
}

/** One tool: its name, what its server says of it, and a switch for whether agents get it. */
function ToolRow({ c, t, owner, run, commands }: { c: ShownConnection; t: ShownTool; owner: boolean; run: Run; commands: Sent }) {
  const said = [t.readOnly && "read-only", t.destructive && "destructive"].filter(Boolean).join(", ");
  // Kept off by the connection's read-only limit, not by its own switch.
  const held = !t.on && !t.off;
  const name = `${c.slug}.${t.name}`;
  return (
    <li className="flex items-start gap-3 py-1">
      <p className={cn("min-w-0 flex-1", !t.on && "opacity-60")}>
        <span className="font-mono text-foreground">{name}</span>
        {said && <span title="What the tool's server says of it. appOS doesn't check it."> ({said})</span>}
        {held && <span> Off: not marked read-only.</span>}
        {t.description && <span> {t.description}</span>}
      </p>
      <Switch
        className="mt-0.5"
        aria-label={`Agents get ${name}`}
        checked={t.on}
        disabled={held || !owner}
        onCheckedChange={(on) => void run(() => commands.setTool({ connection: c.slug, tool: t.name, on }))}
      />
    </li>
  );
}

function AddConnection({ worker, run, commands }: { worker: LiveWorker; run: Run; commands: Sent }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  /** What the fields hold now: an add that answers clears only the words it sent, never a next one typed meanwhile. */
  const now = useRef({ name, url });
  now.current = { name, url };
  function add(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || !url.trim()) return;
    void run(async () => {
      const id = await connect(worker, url.trim(), name.trim());
      if (!id) return;
      const r = await commands.add({ name, url, connection: id }).catch((e) => forget(id).then(() => Promise.reject(e)));
      if (now.current.name === name && now.current.url === url) {
        setName("");
        setUrl("");
      }
      return r;
    });
  }
  return (
    <form aria-label="Add a connection" className="grid gap-1 py-3 sm:grid-cols-[1fr_2fr]" onSubmit={add}>
      <Input aria-label="Name" placeholder="Name (Linear)" value={name} className="h-control" onChange={(e) => setName(e.target.value)} />
      <Input aria-label="MCP server address" placeholder="https://crm.example.com/mcp" value={url} className="h-control" onChange={(e) => setUrl(e.target.value)} />
      <Button type="submit" variant="secondary" disabled={!name.trim() || !url.trim()}>
        Add connection
      </Button>
    </form>
  );
}

function LogRow({ e }: { e: ShownLogEntry }) {
  const [open, setOpen] = useState(false);
  return (
    <article className="border-b py-1.5 text-meta">
      <button type="button" className="flex w-full items-baseline gap-2 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <time dateTime={new Date(e.at).toISOString()} className="shrink-0 text-muted-foreground">
          {new Date(e.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
        </time>
        <span className="min-w-0 flex-1 font-mono [overflow-wrap:anywhere]">
          {e.connection}.{e.name}
        </span>
        <span className="shrink-0 text-muted-foreground">{e.by}</span>
        <span className={`shrink-0 ${e.ok ? "text-muted-foreground" : "text-destructive"}`}>{e.ok ? `${e.ms} ms` : "failed"}</span>
      </button>
      {open && e.detail !== undefined && <pre className="mt-1 max-h-[40vh] overflow-auto rounded-surface bg-muted px-3 py-2 font-mono whitespace-pre-wrap [overflow-wrap:anywhere]">{e.detail}</pre>}
    </article>
  );
}

function Page({ worker, problem }: { worker?: LiveWorker; problem?: string }) {
  return (
    <div className="text-body">
      <header className="sticky top-0 z-10 flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title">Switchboard</h1>
      </header>
      <main className="mx-auto max-w-3xl px-gutter">{worker ? <Switchboard worker={worker} /> : <p className="py-6 text-center text-muted-foreground">{problem}</p>}</main>
    </div>
  );
}

/** The file appOS opened the app on, or the person's home file. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    const file = await appos.liveFile();
    id = file?.actor ?? (await appos.files.open({ kind: "Switchboard" }))?.ids[0];
  } catch (e) {
    return { problem: `Open Switchboard from appOS. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open a Switchboard file from appOS's Home." };
  try {
    return { worker: await appos.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
