// Harvest's page: the file's items, newest first, for a person to triage.
// Each item's first line is its title; the rest folds under it. Every triage
// but keep says why: Park, Kill and putting an item back in New ask for a
// reason first. The last reason (a person's, or an agent's from harvest mark,
// with its links) shows under the item. Everything is read from and written to
// the file's LiveWorker (backend/index.ts); nothing is kept here. Drawn with
// appos-ui, as nomOS and the Board are: quiet, no spinners, nothing moves.
import "./styles.css";
import { appos, CloudError, type LiveWorker } from "appos-client";
import { Button, cn, Input, SEGMENT, SEGMENT_ON, SEGMENTS } from "appos-ui";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { Item, Mark, Page, State } from "../backend/src/items";

/** `agent`: a state only an agent sets, shown while it has items (or is the one showing). */
const FILTERS: { state: State; label: string; empty: string; agent?: true }[] = [
  { state: "new", label: "New", empty: "Nothing new." },
  { state: "needs-owner", label: "Needs you", empty: "Nothing needs you.", agent: true },
  { state: "in-progress", label: "In progress", empty: "Nothing in progress.", agent: true },
  { state: "snoozed", label: "Snoozed", empty: "Nothing snoozed.", agent: true },
  { state: "keep", label: "Kept", empty: "Nothing kept." },
  { state: "park", label: "Parked", empty: "Nothing parked." },
  { state: "kill", label: "Killed", empty: "Nothing killed." },
  { state: "fixed", label: "Fixed", empty: "Nothing fixed.", agent: true },
  { state: "invalid", label: "Invalid", empty: "Nothing invalid.", agent: true },
];
/** How a mark reads: "Fixed: <note>". */
const MARKED: Record<State, string> = { new: "Reopened", "in-progress": "In progress", snoozed: "Snoozed", keep: "Keep", park: "Park", kill: "Kill", fixed: "Fixed", invalid: "Invalid", "needs-owner": "Needs you" };
const ACTIONS: { state: State; label: string }[] = [
  { state: "keep", label: "Keep" },
  { state: "park", label: "Park" },
  { state: "kill", label: "Kill" },
];
/** What the reason field asks, and its button, for each state the page asks a reason for (every one but keep). */
const ASK: Partial<Record<State, { question: string; button: string }>> = {
  new: { question: "Why put it back in New?", button: "Reopen" },
  park: { question: "Why park it?", button: "Park" },
  kill: { question: "Why kill it?", button: "Kill" },
};

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

let worker: LiveWorker | undefined;
async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await worker!.fetch(path, init);
  const body = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!res.ok) throw new Error(body?.message ?? `Harvest answered ${res.status}.`);
  return body as T;
}

/** The first non-empty line, and what follows it. */
function split(text: string): { title: string; rest: string } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const i = lines.findIndex((l) => l.trim());
  if (i < 0) return { title: "(empty)", rest: "" };
  return { title: lines[i]!.trim(), rest: lines.slice(i + 1).join("\n").replace(/^\n+/, "").replace(/\s+$/, "") };
}

const size = (chars: number) => (chars < 1024 ? `${chars} characters` : chars < 1024 * 1024 ? `${Math.round(chars / 1024)} KB` : `${(chars / 1024 / 1024).toFixed(1)} MB`);

function when(at: number): string {
  const s = (Date.now() - at) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Where it came from, small: card, repo, commit, run, folder. */
function fromLine(item: Item): string {
  const f = item.from;
  return [f.card, f.repo, f.commit && f.commit.slice(0, 7), f.run && `run ${f.run.slice(0, 8)}`, f.cwd].filter(Boolean).join(" · ");
}

const LINK = "text-brand hover:underline";

/** A link of a mark: a URL (a GitHub PR or issue as repo#n), owner/repo#n, or a card key as text. */
function MarkLink({ link }: { link: string }) {
  const gh = /^https:\/\/github\.com\/[^/]+\/([^/]+)\/(?:pull|issues)\/(\d+)/.exec(link);
  if (/^https?:\/\//.test(link))
    return (
      <a href={link} target="_blank" rel="noopener noreferrer" className={LINK}>
        {gh ? `${gh[1]}#${gh[2]}` : link.replace(/^https?:\/\//, "")}
      </a>
    );
  const ref = /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(link);
  if (ref)
    return (
      <a href={`https://github.com/${ref[1]}/${ref[2]}/issues/${ref[3]}`} target="_blank" rel="noopener noreferrer" className={LINK}>
        {`${ref[2]}#${ref[3]}`}
      </a>
    );
  return <span>{link}</span>;
}

/** The last reason under an item; a snoozed one says until when. */
function MarkLine({ mark, until }: { mark: Mark; until?: number }) {
  const label = mark.state === "snoozed" && until ? `Snoozed until ${new Date(until).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : MARKED[mark.state];
  return (
    <p className="mt-1 ml-5.5 text-meta text-muted-foreground [overflow-wrap:anywhere]" title={`Marked ${new Date(mark.at).toLocaleString()}`}>
      <span className="font-medium text-foreground">{`${label}:`}</span>
      {mark.note ? ` ${mark.note}` : undefined}
      {mark.links.map((l, i) => (
        <span key={l}>
          {mark.note || i ? " · " : " "}
          <MarkLink link={l} />
        </span>
      ))}
    </p>
  );
}

/** The reason field under an item's buttons: the triage goes once it says why. */
function ReasonForm({ to, note, onNote, onSend, onCancel }: { to: State; note: string; onNote: (note: string) => void; onSend: () => void; onCancel: () => void }) {
  const { question, button } = ASK[to]!;
  return (
    <form
      aria-label={question}
      className="mt-1.5 ml-5.5 flex items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (note.trim()) onSend();
      }}
    >
      <Input autoFocus aria-label={question} placeholder={question} maxLength={500} value={note} className="h-control flex-1" onChange={(e) => onNote(e.target.value)} onKeyDown={(e) => e.key === "Escape" && onCancel()} />
      <Button type="submit" variant="secondary" disabled={!note.trim()}>
        {button}
      </Button>
      <Button type="button" variant="ghost" className="text-muted-foreground" onClick={onCancel}>
        Cancel
      </Button>
    </form>
  );
}

type Asking = { id: string; to: State; note: string };

function Harvest({ startProblem }: { startProblem?: string }) {
  const [filter, setFilter] = useState<State>("new");
  const [page, setPage] = useState<Page>();
  const [problem, setProblem] = useState(startProblem);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  /** Whole texts of items whose list entry was cut (a long log). */
  const [whole, setWhole] = useState<ReadonlyMap<string, string>>(new Map());
  const [failed, setFailed] = useState<ReadonlyMap<string, string>>(new Map());
  /** The item whose reason field is open, the state it would go to, and what's typed so far. */
  const [asking, setAsking] = useState<Asking>();
  const shown = useRef(filter);

  const counts = page?.counts;
  const failedAs = (id: string, text?: string) =>
    setFailed((m) => {
      const n = new Map(m);
      if (text === undefined) n.delete(id);
      else n.set(id, text);
      return n;
    });

  async function load(state: State) {
    const p = await call<Page>(`/items?state=${state}`);
    if (shown.current !== state) return;
    setPage(p);
    setProblem(undefined);
  }

  async function show(state: State) {
    shown.current = state;
    setFilter(state);
    try {
      await load(state);
    } catch (e) {
      setProblem(errorText(e));
    }
  }

  useEffect(() => {
    if (!worker) return;
    void show("new");
    // New posts show when you come back to the page.
    const back = () => document.visibilityState === "visible" && void show(shown.current);
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);

  async function older() {
    if (page?.next === undefined) return;
    try {
      const more = await call<Page>(`/items?state=${filter}&before=${page.next}`);
      setPage({ items: [...page.items, ...more.items], next: more.next, counts: more.counts });
    } catch (e) {
      setProblem(errorText(e));
    }
  }

  async function loadWhole(id: string) {
    try {
      const { text } = await call<Item>(`/items/${encodeURIComponent(id)}`);
      setWhole((m) => new Map(m).set(id, text));
      failedAs(id);
    } catch (e) {
      failedAs(id, errorText(e));
    }
  }

  async function triage(item: Item, to: State, note?: string) {
    try {
      await call(`/items/${encodeURIComponent(item.id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ state: to, ...(note && { note }) }) });
      failedAs(item.id);
      setAsking((a) => (a?.id === item.id ? undefined : a));
      await load(shown.current);
    } catch (e) {
      failedAs(item.id, errorText(e));
    }
  }

  /** A button: keep goes at once; any other state asks why first. Pressing the state it is in puts it back in New. */
  function choose(item: Item, state: State) {
    const to: State = item.state === state ? "new" : state;
    if (!ASK[to]) return void triage(item, to);
    setAsking((a) => (a?.id === item.id && a.to === to ? undefined : { id: item.id, to, note: "" }));
  }

  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });

  const note = (text: ReactNode) => <p className="py-6 text-center text-muted-foreground">{text}</p>;
  let body: ReactNode = null;
  if (problem) body = note(problem);
  else if (page) {
    body = (
      <>
        {page.items.length ? page.items.map(row) : note(FILTERS.find((f) => f.state === filter)!.empty)}
        {page.next !== undefined && (
          <Button variant="link" className="mx-auto mt-4 flex" onClick={() => void older()}>
            Older
          </Button>
        )}
      </>
    );
  }

  function row(item: Item) {
    const isOpen = open.has(item.id);
    const { title, rest } = split(whole.get(item.id) ?? item.text);
    const cut = !whole.has(item.id) && item.size > item.text.length;
    const from = fromLine(item);
    const Chevron = isOpen ? ChevronDown : ChevronRight;
    return (
      <article key={item.id} className="border-b py-2.5">
        <button type="button" aria-expanded={isOpen} onClick={() => toggle(item.id)} className="flex w-full items-baseline gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
          <Chevron aria-hidden className="size-3.5 shrink-0 self-center text-muted-foreground" />
          <span className={cn("min-w-0 flex-1 font-medium", isOpen ? "[overflow-wrap:anywhere]" : "truncate")}>{title}</span>
          <time dateTime={new Date(item.at).toISOString()} title={new Date(item.at).toLocaleString()} className="shrink-0 text-meta text-muted-foreground">
            {when(item.at)}
          </time>
        </button>
        {from && <p className="mt-0.5 ml-5.5 text-caption text-muted-foreground [overflow-wrap:anywhere]">{from}</p>}
        {item.mark && <MarkLine mark={item.mark} until={item.until} />}
        {isOpen && rest && <pre className="mt-2 ml-5.5 max-h-[60vh] overflow-auto rounded-surface bg-muted px-3 py-2.5 font-mono text-meta whitespace-pre-wrap [overflow-wrap:anywhere]">{rest}</pre>}
        {isOpen && cut && (
          <Button variant="link" size="xs" className="mt-1 ml-5.5 px-0" onClick={() => void loadWhole(item.id)}>
            {`Show all (${size(item.size)})`}
          </Button>
        )}
        <div className="mt-1.5 ml-4 flex items-center gap-0.5">
          {ACTIONS.map((a) => (
            <Button key={a.state} variant="ghost" size="sm" aria-pressed={item.state === a.state} className="text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground" onClick={() => choose(item, a.state)}>
              {a.label}
            </Button>
          ))}
          {failed.has(item.id) && <span className="ml-2 text-meta text-destructive">{failed.get(item.id)}</span>}
        </div>
        {asking?.id === item.id && (
          <ReasonForm to={asking.to} note={asking.note} onNote={(n) => setAsking({ ...asking, note: n })} onSend={() => void triage(item, asking.to, asking.note.trim())} onCancel={() => setAsking(undefined)} />
        )}
      </article>
    );
  }

  return (
    <div className="text-body">
      <header className="sticky top-0 z-10 flex h-bar items-center gap-4 border-b bg-background px-gutter">
        <h1 className="text-title">Harvest</h1>
        <nav aria-label="Show" className={cn(SEGMENTS, "min-w-0 overflow-x-auto")}>
          {FILTERS.filter((f) => !f.agent || counts?.[f.state] || f.state === filter).map((f) => (
            <button key={f.state} type="button" aria-pressed={f.state === filter} className={cn(SEGMENT, "whitespace-nowrap", f.state === filter && SEGMENT_ON)} onClick={() => void show(f.state)}>
              {f.label}
              {counts?.[f.state] ? <span className="ml-1.5 text-muted-foreground tabular-nums">{counts[f.state]}</span> : null}
            </button>
          ))}
        </nav>
      </header>
      <main aria-live="polite" className="mx-auto max-w-3xl px-gutter pt-1 pb-6">
        {body}
      </main>
      {worker && <PostUrl />}
    </div>
  );
}

/** Where agents post: the file's webhook URL. */
function PostUrl() {
  const [url, setUrl] = useState<string>();
  const [why, setWhy] = useState<string>();
  const [copied, setCopied] = useState<string>();
  useEffect(() => {
    // A public URL needs the owner's yes in appOS's own prompt; an open file answers at once.
    appos
      .requestOpenWeb()
      .then(() => call<{ url: string }>("/url"))
      .then(
        (r) => setUrl(r.url),
        (e) => setWhy(errorText(e)),
      );
  }, []);
  if (!url && !why) return null;
  return (
    <footer className="mx-auto max-w-3xl px-gutter pt-4 pb-8 text-meta text-muted-foreground">
      {!url ? (
        <p>{`No address to post to: ${why}`}</p>
      ) : (
        <>
          <p className="mb-1.5">
            Agents post here (no sign-in: keep it to yourself){" "}
            <Button
              variant="link"
              size="xs"
              className="h-auto px-0 text-meta text-brand"
              onClick={() =>
                void navigator.clipboard.writeText(url).then(
                  () => setCopied("Copied"),
                  () => setCopied("Select it and copy"),
                )
              }
            >
              {copied ?? "Copy"}
            </Button>
          </p>
          <code className="block rounded-surface bg-muted px-2.5 py-2 font-mono text-foreground select-all [overflow-wrap:anywhere]">{url}</code>
          <p className="mt-1.5">harvest url &lt;this address&gt;, then harvest "&lt;text&gt;" or harvest - to post stdin.</p>
        </>
      )}
    </footer>
  );
}

async function start(): Promise<string | undefined> {
  let id: string | undefined;
  try {
    id = (await appos.liveFile())?.actor;
    if (!id) id = (await appos.files.open({ kind: "Harvest" }))?.ids[0];
  } catch (e) {
    return `Open Harvest from appOS. (${errorText(e)})`;
  }
  if (!id) return "Open a Harvest file from appOS's Home.";
  try {
    worker = await appos.liveWorkers.open(id);
  } catch (e) {
    return errorText(e);
  }
}

void start().then((problem) => createRoot(document.getElementById("root")!).render(<Harvest startProblem={problem} />));
