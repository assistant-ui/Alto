// Switchboard's page: the file's connections, the address agents use, and the log of every call, live from the file's
// Statewire host (backend/src/host.ts) over cloudTransport. Keys are typed here and never shown again: the state says
// only whether one is set. Drawn with appos-ui, as nomOS and the Board are: quiet, no spinners, nothing moves.
import "./styles.css";
import { appos, CloudError, type LiveWorker } from "@assistant-ui/appos";
import { cloudTransport } from "appos-statewire/client";
import { Button, Input } from "appos-ui";
import { useEffect, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire, type Statewire } from "statewire";
import type { Commands, ShownConnection, State } from "../backend/src/host";
import type { LogEntry } from "../backend/src/store";

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));
const kicker = "mb-1.5 text-meta font-medium text-muted-foreground";
/** The file's commands as the page sends them: each answers a promise. */
type Sent = Statewire.CommandsProxy<Commands>;

function Switchboard({ worker, title }: { worker: LiveWorker; title?: string }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands } = useStatewire<State | undefined, Commands>({ transport });
  const [problem, setProblem] = useState<string>();

  async function run(work: () => Promise<{ error?: string } | unknown>) {
    try {
      const r = await work();
      setProblem(r && typeof r === "object" && "error" in r && typeof r.error === "string" ? r.error : undefined);
    } catch (e) {
      setProblem(errorText(e));
    }
  }

  return (
    <>
      <Endpoint title={title} />
      {problem && <p className="pb-2 text-meta text-destructive">{problem}</p>}
      <section aria-label="Connections" className="pt-4">
        <h2 className={kicker}>Connections</h2>
        {state?.connections.map((c) => <ConnectionRow key={c.slug} c={c} run={run} commands={commands} />)}
        {state && !state.connections.length && <p className="py-3 text-muted-foreground">No connections yet. Add an MCP server below.</p>}
        <AddConnection run={run} commands={commands} />
      </section>
      <section aria-label="Log" className="pt-6">
        <h2 className={kicker}>Log</h2>
        {state?.log.map((e) => <LogRow key={e.id} e={e} />)}
        {state && !state.log.length && <p className="py-3 text-muted-foreground">Calls your agents make show here.</p>}
      </section>
      <footer className="pt-6 pb-8 text-meta text-muted-foreground">
        <p>Keys stay in this file. They go only to their own server, and nothing here shows them again.</p>
      </footer>
    </>
  );
}

/** The address agents use: this file's address plus /mcp, found among the app's files by its name. */
function Endpoint({ title }: { title?: string }) {
  const [address, setAddress] = useState<string>();
  useEffect(() => {
    void appos.files
      .recent({ limit: 20 })
      .then((files) => {
        const mine = files.find((f) => f.name === title && f.address.startsWith("https://")) ?? (files.length === 1 ? files[0] : undefined);
        if (mine?.address.startsWith("https://")) setAddress(`${mine.address.replace(/\.switchboard$/, "")}/mcp`);
      })
      .catch(() => {});
  }, [title]);
  const command = address && `claude mcp add --transport http switchboard ${address}`;
  return (
    <section aria-label="Endpoint" className="border-b py-4">
      <h2 className={kicker}>Your agents' address</h2>
      {address ? (
        <>
          <p className="font-mono text-meta [overflow-wrap:anywhere]">{address}</p>
          <p className="mt-2 text-meta text-muted-foreground">
            Claude Code: <code className="font-mono [overflow-wrap:anywhere]">{command}</code>, then <code className="font-mono">/mcp</code> to sign in (on a machine without a browser:{" "}
            <code className="font-mono">claude mcp login switchboard --no-browser</code>).{" "}
            <Button variant="ghost" size="sm" onClick={() => void navigator.clipboard?.writeText(command!)}>
              Copy
            </Button>
          </p>
        </>
      ) : (
        <p className="text-meta text-muted-foreground">This file's address (Share, then copy its address) plus /mcp.</p>
      )}
    </section>
  );
}

function ConnectionRow({ c, run, commands }: { c: ShownConnection; run: (w: () => Promise<unknown>) => Promise<void>; commands: Sent }) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const status = c.status === "ok" ? `${c.tools.length} tool${c.tools.length === 1 ? "" : "s"}` : (c.error ?? "Not reached yet");
  function setNewKey(e: FormEvent) {
    e.preventDefault();
    if (key.trim()) void run(() => commands.change({ slug: c.slug, key }).then((r) => (setKey(""), r)));
  }
  return (
    <article className="border-b py-2.5">
      <div className="flex items-baseline gap-2">
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className="font-medium">{c.name}</span> <span className="font-mono text-meta text-muted-foreground">{c.slug}.*</span>
          <span className={`ml-2 text-meta ${c.status === "ok" ? "text-muted-foreground" : "text-destructive"}`}>{status}</span>
        </button>
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => void run(() => commands.refresh({ slug: c.slug }))}>
          Refresh
        </Button>
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => void run(() => commands.remove({ slug: c.slug }))}>
          Remove
        </Button>
      </div>
      {open && (
        <div className="mt-2 ml-1 text-meta text-muted-foreground">
          <p className="font-mono [overflow-wrap:anywhere]">{c.url}</p>
          <p className="mt-1">{c.hasKey ? "A key is set." : "No key."}</p>
          <form aria-label={`New key for ${c.name}`} className="mt-1 flex items-center gap-1" onSubmit={setNewKey}>
            <Input type="password" autoComplete="off" aria-label="Key" placeholder={c.hasKey ? "A new key" : "A key (sent as Authorization: Bearer)"} value={key} className="h-control flex-1" onChange={(e) => setKey(e.target.value)} />
            <Button type="submit" variant="secondary" disabled={!key.trim()}>
              Set key
            </Button>
          </form>
          {c.tools.length > 0 && (
            <ul className="mt-2">
              {c.tools.map((t) => (
                <li key={t.name} className="py-0.5">
                  <span className="font-mono text-foreground">
                    {c.slug}.{t.name}
                  </span>
                  {t.description && <span> {t.description}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </article>
  );
}

function AddConnection({ run, commands }: { run: (w: () => Promise<unknown>) => Promise<void>; commands: Sent }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  function add(e: FormEvent) {
    e.preventDefault();
    if (name.trim() && url.trim()) void run(() => commands.add({ name, url, ...(key.trim() && { key }) }).then((r) => (setName(""), setUrl(""), setKey(""), r)));
  }
  return (
    <form aria-label="Add a connection" className="grid gap-1 py-3 sm:grid-cols-[1fr_2fr]" onSubmit={add}>
      <Input aria-label="Name" placeholder="Name (Twenty)" value={name} className="h-control" onChange={(e) => setName(e.target.value)} />
      <Input aria-label="MCP server address" placeholder="https://crm.example.com/mcp" value={url} className="h-control" onChange={(e) => setUrl(e.target.value)} />
      <Input type="password" autoComplete="off" aria-label="Key" placeholder="Key, if it needs one" value={key} className="h-control" onChange={(e) => setKey(e.target.value)} />
      <Button type="submit" variant="secondary" disabled={!name.trim() || !url.trim()}>
        Add connection
      </Button>
    </form>
  );
}

function LogRow({ e }: { e: LogEntry }) {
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
      {open && <pre className="mt-1 max-h-[40vh] overflow-auto rounded-surface bg-muted px-3 py-2 font-mono whitespace-pre-wrap [overflow-wrap:anywhere]">{e.detail}</pre>}
    </article>
  );
}

function Page({ worker, title, problem }: { worker?: LiveWorker; title?: string; problem?: string }) {
  return (
    <div className="text-body">
      <header className="sticky top-0 z-10 flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title">Switchboard</h1>
      </header>
      <main className="mx-auto max-w-3xl px-gutter">{worker ? <Switchboard worker={worker} title={title} /> : <p className="py-6 text-center text-muted-foreground">{problem}</p>}</main>
    </div>
  );
}

/** The file appOS opened the app on, or the person's home file. */
async function start(): Promise<{ worker?: LiveWorker; title?: string; problem?: string }> {
  let id: string | undefined;
  let title: string | undefined;
  try {
    const file = await appos.liveFile();
    id = file?.actor ?? (await appos.files.open({ kind: "Switchboard" }))?.ids[0];
    title = file?.title;
  } catch (e) {
    return { problem: `Open Switchboard from appOS. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open a Switchboard file from appOS's Home." };
  try {
    return { worker: await appos.liveWorkers.open(id), title };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
