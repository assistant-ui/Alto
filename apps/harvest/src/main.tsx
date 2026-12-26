// Harvest's page: the file's items, for a person to triage, by source: Review (the findings and ideas agents post,
// newest first, as always), Errors and Perf (nomOS's error cases and slow-frame groups, one item each). An error or
// perf source opens on its dashboard: its counts by status, what's open (most severe, then most recently seen), what
// came back, and what's parked, with why and until when. Each item's first line is its title; the rest folds under
// it, with its history. Every triage says why: Park, Kill and putting an item back in New ask for a reason first, and
// Fixed (errors and perf) asks where. An item an agent left elsewhere (needs you, in progress, fixed) goes back to New
// with its answer. Only the owner and editors get these buttons. The last reason (a person's, or an agent's from
// harvest mark, with its links) shows under the item. Everything is read from and written to the file's LiveWorker
// (backend/src/index.ts); nothing is kept here. The page is live: the file's head moves with every change (Statewire,
// as the baseline app's page syncs), and the page reads what it shows again; a line under the tabs says when the file
// can't be reached. Drawn with alto-ui, as nomOS and the Board are: quiet, no spinners, nothing moves.
import "./styles.css";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { AppName } from "alto-ui/app-name";
import { escapes } from "alto-ui/keys";
import { Button, cn, CommandLine, Input, SEGMENT, SEGMENT_ON, SEGMENTS } from "alto-ui";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Offline, useCanWrite } from "alto-ui/live";
import { useStatewire } from "statewire";
import { useCliLogin } from "../../shared/cli-login";
import type { Dashboard, Facts, Item, Mark, Page, Source, State, Step } from "../backend/src/items";

/** `agent`: a state only an agent sets, shown while it has items (or is the one showing). */
const FILTERS: { state: State; label: string; empty: string; agent?: true }[] = [
  { state: "new", label: "New", empty: "Nothing new." },
  { state: "needs-owner", label: "Needs you", empty: "Nothing needs you.", agent: true },
  { state: "in-progress", label: "In progress", empty: "Nothing in progress.", agent: true },
  { state: "snoozed", label: "Snoozed", empty: "Nothing snoozed.", agent: true },
  { state: "park", label: "Parked", empty: "Nothing parked." },
  { state: "kill", label: "Killed", empty: "Nothing killed." },
  { state: "fixed", label: "Fixed", empty: "Nothing fixed.", agent: true },
  { state: "invalid", label: "Invalid", empty: "Nothing invalid.", agent: true },
];
const SOURCE_TABS: { source: Source; label: string }[] = [
  { source: "review", label: "Review" },
  { source: "error", label: "Errors" },
  { source: "perf", label: "Perf" },
];
/** What a tab shows: a state's items, or (errors and perf) the source's dashboard. */
type View = State | "overview";
/** How a mark reads: "Fixed: <note>". */
const MARKED: Record<State, string> = { new: "Reopened", "in-progress": "In progress", snoozed: "Snoozed", park: "Parked", kill: "Killed", fixed: "Fixed", invalid: "Invalid", "needs-owner": "Needs you" };
/** How a step of an item's history reads. */
const STEP: Record<Step["what"], string> = { posted: "Posted", updated: "Updated", marked: "Marked", back: "Back in New" };
const BY: Record<NonNullable<Step["by"]>, string> = { page: "on this page", agent: "by an agent", harvest: "by Harvest" };
/** The page's buttons: Park and Kill on every item, Fixed on an error's or a slow frame's too. */
const ACTIONS: { state: State; label: string; cases?: true }[] = [
  { state: "fixed", label: "Fixed", cases: true },
  { state: "park", label: "Park" },
  { state: "kill", label: "Kill" },
];
/** What the reason field asks, and its button, for each state the page sets. Fixed asks where: its link. */
const ASK: Partial<Record<State, { question: string; button: string }>> = {
  new: { question: "Why put it back in New?", button: "Reopen" },
  park: { question: "Why park it?", button: "Park" },
  kill: { question: "Why kill it?", button: "Kill" },
  fixed: { question: "Fixed where? A link, AUI-1 or owner/repo#n", button: "Fixed" },
};
/** A severity's color: critical and high stand out, the rest are quiet. */
const SEVERITY: Record<NonNullable<Facts["severity"]>, string> = {
  critical: "bg-destructive/15 text-destructive",
  high: "bg-destructive/10 text-destructive",
  medium: "bg-foreground/[0.07] text-foreground",
  low: "bg-foreground/[0.05] text-muted-foreground",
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

const dateTime = (at: number) => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Where it came from, small: card, repo, commit, run, folder. */
function fromLine(item: Item): string {
  const f = item.from;
  return [f.card, f.repo, f.commit && f.commit.slice(0, 7), f.run && `run ${f.run.slice(0, 8)}`, f.cwd].filter(Boolean).join(" · ");
}

/** An error's or a slow frame's case, small: in progress or needing you, its key, how often, when last, where, and the command that shows it. */
function factsLine(item: Item): string {
  const f = item.facts ?? {};
  const seen = f.lastSeen ? Date.parse(f.lastSeen) : NaN;
  const state = item.state === "in-progress" || item.state === "needs-owner" ? MARKED[item.state].toLowerCase() : undefined;
  return [state, item.key, f.count !== undefined && `×${f.count.toLocaleString()}`, f.p95 !== undefined && `p95 ${f.p95} ms`, !Number.isNaN(seen) && `seen ${when(seen)}`, f.route, f.app, item.from.card].filter(Boolean).join(" · ");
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

/** The last reason under an item; a snoozed or parked one with an end (`until`, given only then) says until when. */
function MarkLine({ mark, state, until }: { mark: Mark; state: State; until?: number }) {
  const label = until ? `${state === "park" ? "Parked" : "Snoozed"} until ${dateTime(until)}` : MARKED[mark.state];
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

/** An item's history, oldest first: each post, update, mark and return to New, with who and why. */
function History({ steps }: { steps: Step[] }) {
  return (
    <ol aria-label="History" className="mt-2 ml-5.5 space-y-0.5 border-l pl-3 text-meta text-muted-foreground">
      {steps.map((s, i) => (
        <li key={i} className="[overflow-wrap:anywhere]">
          <time dateTime={new Date(s.at).toISOString()} className="tabular-nums">
            {dateTime(s.at)}
          </time>
          <span className="text-foreground">{` ${s.what === "marked" && s.state ? MARKED[s.state] : STEP[s.what]}`}</span>
          {s.by && s.what !== "back" ? ` ${BY[s.by]}` : ""}
          {s.note ? `: ${s.note}` : ""}
        </li>
      ))}
    </ol>
  );
}

/** The reason field under an item's buttons: the triage goes once it says why (for fixed: where). */
function ReasonForm({ to, note, sending, onNote, onSend, onCancel }: { to: State; note: string; sending: boolean; onNote: (note: string) => void; onSend: () => void; onCancel: () => void }) {
  const { question, button } = ASK[to]!;
  return (
    <form
      aria-label={question}
      className="mt-1.5 ml-5.5 flex items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (note.trim() && !sending) onSend();
      }}
    >
      <Input autoFocus aria-label={question} placeholder={question} maxLength={to === "fixed" ? 200 : 500} value={note} className="h-control flex-1" onChange={(e) => onNote(e.target.value)} onKeyDown={(e) => escapes(e) && onCancel()} />
      <Button type="submit" variant="secondary" disabled={!note.trim() || sending}>
        {button}
      </Button>
      <Button type="button" variant="ghost" className="text-muted-foreground" onClick={onCancel}>
        Cancel
      </Button>
    </form>
  );
}

type Asking = { id: string; to: State; note: string };

/** Where the page last was, so a reload opens there. */
const SAVED = "harvest:view";
function saved(): { source: Source; view: View } {
  try {
    const v = JSON.parse(localStorage.getItem(SAVED) ?? "null") as { source?: unknown; view?: unknown } | null;
    if (v && SOURCE_TABS.some((t) => t.source === v.source) && (v.view === "overview" || FILTERS.some((f) => f.state === v.view))) return { source: v.source as Source, view: v.view as View };
  } catch {
    // Storage is off: start on Review.
  }
  return { source: "review", view: "new" };
}

function Harvest({ startProblem }: { startProblem?: string }) {
  const [start] = useState(saved);
  const [source, setSource] = useState<Source>(start.source);
  const [view, setView] = useState<View>(start.view);
  const [page, setPage] = useState<Page>();
  const [board, setBoard] = useState<Dashboard>();
  const [problem, setProblem] = useState(startProblem);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  /** Items read whole (their whole text and history), on opening one. */
  const [whole, setWhole] = useState<ReadonlyMap<string, Item>>(new Map());
  const [failed, setFailed] = useState<ReadonlyMap<string, string>>(new Map());
  /** The item whose reason field is open, the state it would go to, and what's typed so far. */
  const [asking, setAsking] = useState<Asking>();
  const shown = useRef({ source, view });
  /** How many pages of the tab are on screen: a reload reads as many, so Older's items stay. */
  const pages = useRef(1);
  /** The newest read of the tab, and of each item whole: an answer to an older one is dropped, never shown over it. */
  const loads = useRef(0);
  const wholeLoads = useRef(new Map<string, number>());
  /** Items whose triage is on its way: one at a time each, so a later choice never lands before an earlier one. */
  const sending = useRef(new Set<string>());
  const [, setSent] = useState(0);
  // Without a file (start() failed) no items load, so no row asks.
  const canEdit = useCanWrite(worker);

  const counts = view === "overview" ? board?.counts : page?.counts;
  const sources = (view === "overview" ? board : page)?.sources;
  const failedAs = (id: string, text?: string) =>
    setFailed((m) => {
      const n = new Map(m);
      if (text === undefined) n.delete(id);
      else n.set(id, text);
      return n;
    });

  /** A state's items of a source: most severe first for errors and perf, newest first for review. */
  const itemsPath = (s: Source, state: State, before?: number) => `/items?state=${state}&source=${s}${s === "review" ? "" : "&sort=severity"}${before !== undefined ? `&before=${before}` : ""}`;

  async function load(s: Source, v: View) {
    const n = ++loads.current;
    if (v === "overview") {
      const d = await call<Dashboard>(`/dashboard?source=${s}`);
      if (n !== loads.current || shown.current.source !== s || shown.current.view !== v) return;
      setBoard(d);
    } else {
      let p = await call<Page>(itemsPath(s, v));
      for (let n = 1; n < pages.current && p.next !== undefined; n++) {
        const more = await call<Page>(itemsPath(s, v, p.next));
        p = { ...more, items: [...p.items, ...more.items] };
      }
      if (n !== loads.current || shown.current.source !== s || shown.current.view !== v) return;
      setPage(p);
    }
    setProblem(undefined);
    // An item open stays whole as it changes: its history grows.
    for (const id of open) void loadWhole(id);
  }

  async function show(s: Source, v: View) {
    if (s !== shown.current.source || v !== shown.current.view) pages.current = 1;
    shown.current = { source: s, view: v };
    setSource(s);
    setView(v);
    try {
      localStorage.setItem(SAVED, JSON.stringify({ source: s, view: v }));
    } catch {
      // Storage is off: the page opens on Review next time.
    }
    try {
      await load(s, v);
    } catch (e) {
      setProblem(errorText(e));
    }
  }

  useEffect(() => {
    if (worker) void show(start.source, start.view);
  }, []);

  async function older() {
    if (page?.next === undefined || view === "overview") return;
    const { source: s, view: v } = shown.current;
    if (v === "overview") return;
    // The list read again meanwhile (a change heard): this page goes on from the older list, so the pages are read
    // again, one more of them, against the list as it is now.
    const n = loads.current;
    try {
      const more = await call<Page>(itemsPath(s, v, page.next));
      if (shown.current.source !== s || shown.current.view !== v) return;
      pages.current++;
      if (n !== loads.current) return await load(s, v);
      setPage({ ...more, items: [...page.items, ...more.items] });
    } catch (e) {
      setProblem(errorText(e));
    }
  }

  async function loadWhole(id: string) {
    const n = (wholeLoads.current.get(id) ?? 0) + 1;
    wholeLoads.current.set(id, n);
    try {
      const item = await call<Item>(`/items/${encodeURIComponent(id)}`);
      if (wholeLoads.current.get(id) !== n) return;
      setWhole((m) => new Map(m).set(id, item));
      failedAs(id);
    } catch (e) {
      if (wholeLoads.current.get(id) === n) failedAs(id, errorText(e));
    }
  }

  async function triage(item: Item, to: State, note?: string) {
    // Fixed says where: its one link, and a note saying so.
    const mark = to === "fixed" && note ? { state: to, note: `Fixed in ${note}`, links: [note] } : { state: to, ...(note && { note }) };
    if (sending.current.has(item.id)) return;
    sending.current.add(item.id);
    setSent((x) => x + 1);
    try {
      await call(`/items/${encodeURIComponent(item.id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(mark) });
      failedAs(item.id);
      // The field closes only if it still holds what was sent: words typed since stay.
      setAsking((a) => (a?.id === item.id && a.to === to && a.note.trim() === (note ?? "") ? undefined : a));
      await load(shown.current.source, shown.current.view);
    } catch (e) {
      failedAs(item.id, errorText(e));
    } finally {
      sending.current.delete(item.id);
      setSent((x) => x + 1);
    }
  }

  /** A button asks why first. Pressing the state it is in puts it back in New. */
  function choose(item: Item, state: State) {
    const to: State = item.state === state ? "new" : state;
    setAsking((a) => (a?.id === item.id && a.to === to ? undefined : { id: item.id, to, note: "" }));
  }

  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (!n.delete(id)) {
        n.add(id);
        void loadWhole(id);
      }
      return n;
    });

  const note = (text: ReactNode) => <p className="py-6 text-center text-muted-foreground">{text}</p>;
  let body: ReactNode = null;
  if (problem) body = note(problem);
  else if (view === "overview" && board) body = overview(board);
  else if (view !== "overview" && page) {
    body = (
      <>
        {page.items.length ? page.items.map(row) : note(FILTERS.find((f) => f.state === view)!.empty)}
        {page.next !== undefined && (
          <Button variant="link" className="mx-auto mt-4 flex" onClick={() => void older()}>
            Older
          </Button>
        )}
      </>
    );
  }

  /** A source's dashboard: a count for each status (each opens its list), then what's open, what came back, what's parked. */
  function overview(d: Dashboard) {
    const open = d.counts.new + d.counts["in-progress"] + d.counts["needs-owner"];
    const section = (title: string, items: Item[], empty: string, total?: number) => (
      <section aria-label={title} className="mt-5">
        <h2 className="flex items-baseline gap-2 border-b pb-1.5 text-meta font-medium">
          {title}
          <span className="text-muted-foreground tabular-nums">{total ?? items.length}</span>
        </h2>
        {items.length ? items.map(row) : <p className="py-3 text-meta text-muted-foreground">{empty}</p>}
      </section>
    );
    return (
      <>
        <dl aria-label="By status" className="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-8">
          {FILTERS.map((f) => (
            <button key={f.state} type="button" onClick={() => void show(d.source, f.state)} className="rounded-control border px-2 py-1.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50">
              <dt className="truncate text-caption text-muted-foreground">{f.label}</dt>
              <dd className="text-body font-medium tabular-nums">{d.counts[f.state]}</dd>
            </button>
          ))}
        </dl>
        {section("Open", d.open, d.source === "error" ? "No open error cases." : "No open slow-frame groups.", open)}
        {section("Came back", d.back, "Nothing came back.", d.backCount)}
        {section("Parked", d.parked, "Nothing parked.", d.counts.park)}
      </>
    );
  }

  function row(item: Item) {
    const isOpen = open.has(item.id);
    // Its whole text only while it is open (opening reads it again), and only while it is the text the list has now (an
    // older read, from before a post replaced it, isn't: the post's time tells, even past the preview): otherwise the
    // row says what the list says.
    const read = isOpen ? whole.get(item.id) : undefined;
    const full = read && read.updated === item.updated && read.size === item.size && read.text.startsWith(item.text) ? read : undefined;
    const { title, rest } = split(full?.text ?? item.text);
    // size counts code points, as the preview is cut: an emoji is one, not two of JavaScript's length.
    const cut = !full && item.size > [...item.text].length;
    const from = item.source === "review" ? fromLine(item) : factsLine(item);
    const severity = item.facts?.severity;
    const Chevron = isOpen ? ChevronDown : ChevronRight;
    const seen = item.facts?.lastSeen ? Date.parse(item.facts.lastSeen) : NaN;
    const at = Number.isNaN(seen) ? item.at : seen;
    const ended = item.state === "snoozed" || item.state === "park" ? item.until : undefined;
    const actions = ACTIONS.filter((a) => !a.cases || item.source !== "review");
    // Not new and in no state a button here undoes (needs you, in progress, snoozed, invalid; a review item's fixed).
    const elsewhere = item.state !== "new" && !actions.some((a) => a.state === item.state);
    return (
      <article key={item.id} className="border-b py-2.5">
        <button type="button" aria-expanded={isOpen} onClick={() => toggle(item.id)} className="flex w-full items-baseline gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
          <Chevron aria-hidden className="size-3.5 shrink-0 self-center text-muted-foreground" />
          {severity && <span className={cn("shrink-0 rounded px-1.5 text-caption font-medium", SEVERITY[severity])}>{severity}</span>}
          <span className={cn("min-w-0 flex-1 font-medium", isOpen ? "[overflow-wrap:anywhere]" : "truncate")}>{title}</span>
          {item.cameBack && item.source !== "review" && (
            <span className="shrink-0 text-caption text-muted-foreground" title={`Came back ${dateTime(item.cameBack.at)}`}>
              {item.cameBack.times > 1 ? `back ×${item.cameBack.times}` : "back"}
            </span>
          )}
          <time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString()} className="shrink-0 text-meta text-muted-foreground">
            {when(at)}
          </time>
        </button>
        {from && <p className="mt-0.5 ml-5.5 text-caption text-muted-foreground [overflow-wrap:anywhere]">{from}</p>}
        {item.mark && <MarkLine mark={item.mark} state={item.state} until={ended} />}
        {isOpen && rest && <pre className="mt-2 ml-5.5 max-h-[60vh] overflow-auto rounded-surface bg-muted px-3 py-2.5 font-mono text-meta whitespace-pre-wrap [overflow-wrap:anywhere]">{rest}</pre>}
        {isOpen && cut && (
          <Button variant="link" size="xs" className="mt-1 ml-5.5 px-0" onClick={() => void loadWhole(item.id)}>
            {`Show all (${size(item.size)})`}
          </Button>
        )}
        {isOpen && full?.history && <History steps={full.history} />}
        {canEdit && (
          <div className="mt-1.5 ml-4 flex items-center gap-0.5">
            {actions.map((a) => (
              <Button key={a.state} variant="ghost" size="sm" aria-pressed={item.state === a.state} className="text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground" onClick={() => choose(item, a.state)}>
                {a.label}
              </Button>
            ))}
            {elsewhere && (
              <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => choose(item, "new")}>
                Back to New
              </Button>
            )}
            {failed.has(item.id) && <span className="ml-2 text-meta text-destructive">{failed.get(item.id)}</span>}
          </div>
        )}
        {asking?.id === item.id && (
          <ReasonForm to={asking.to} note={asking.note} sending={sending.current.has(item.id)} onNote={(n) => setAsking({ ...asking, note: n })} onSend={() => void triage(item, asking.to, asking.note.trim())} onCancel={() => setAsking(undefined)} />
        )}
      </article>
    );
  }

  const cases = source !== "review";
  return (
    <div className="text-body">
      <header className="sticky top-0 z-10 border-b bg-background">
        <div className="flex h-bar items-center gap-4 px-gutter">
          <h1 className="text-title"><AppName /></h1>
          <nav aria-label="Source" className={cn(SEGMENTS, "min-w-0 overflow-x-auto")}>
            {SOURCE_TABS.map((t) => (
              <button key={t.source} type="button" aria-pressed={t.source === source} className={cn(SEGMENT, "whitespace-nowrap", t.source === source && SEGMENT_ON)} onClick={() => void show(t.source, t.source === "review" ? "new" : "overview")}>
                {t.label}
                {sources?.[t.source] ? <span className="ml-1.5 text-muted-foreground tabular-nums">{sources[t.source]}</span> : null}
              </button>
            ))}
          </nav>
        </div>
        <nav aria-label="Show" className="flex h-subbar items-center gap-1 overflow-x-auto px-gutter">
          <div className={SEGMENTS}>
            {cases && (
              <button type="button" aria-pressed={view === "overview"} className={cn(SEGMENT, "whitespace-nowrap", view === "overview" && SEGMENT_ON)} onClick={() => void show(source, "overview")}>
                Overview
              </button>
            )}
            {FILTERS.filter((f) => !f.agent || counts?.[f.state] || f.state === view).map((f) => (
              <button key={f.state} type="button" aria-pressed={f.state === view} className={cn(SEGMENT, "whitespace-nowrap", f.state === view && SEGMENT_ON)} onClick={() => void show(source, f.state)}>
                {f.label}
                {counts?.[f.state] ? <span className="ml-1.5 text-muted-foreground tabular-nums">{counts[f.state]}</span> : null}
              </button>
            ))}
          </div>
        </nav>
        {worker && <Live worker={worker} onChange={() => void load(shown.current.source, shown.current.view).catch((e: unknown) => setProblem(errorText(e)))} />}
      </header>
      <main aria-live="polite" className="mx-auto max-w-3xl px-gutter pt-1 pb-6">
        {body}
      </main>
      {worker && <HowAgentsPost worker={worker} />}
    </div>
  );
}

/**
 * The file's head over Statewire: each change moves it, and `onChange` reads what the page shows again. While the
 * stream is down, a line says what's shown may be behind (triage goes over REST, so nothing waits to save).
 */
function Live({ worker, onChange }: { worker: LiveWorker; onChange: () => void }) {
  const [transport] = useState(() => cloudTransport<{ head: number }>(worker));
  const { state, connection } = useStatewire<{ head: number } | undefined>({ transport });
  const head = state?.head;
  const heard = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (head === undefined) return;
    const was = heard.current;
    heard.current = head;
    // The first head too: a change between the first read and the stream's start shows without waiting for another.
    if (head !== was) onChange();
  }, [head]);
  return <Offline connection={connection} className="border-t px-gutter py-1.5" />;
}

/**
 * How agents post: the harvest CLI, which the app publishes beside its DID document (manifest alto.cli), and the one
 * line that installs it and signs it in to this file by its address (useCliLogin); or any MCP client, at the
 * file's address plus /mcp.
 */
function HowAgentsPost({ worker }: { worker: LiveWorker }) {
  const how = useCliLogin(worker, "harvest");
  if (how === undefined) return null;
  return (
    <footer className="mx-auto flex max-w-3xl flex-col gap-2 px-gutter pt-4 pb-8 text-meta text-muted-foreground">
      <p>Agents post with the harvest CLI. In a terminal (Node 22.18 or newer), run</p>
      {how ? <CommandLine line={how.line} /> : <p>This file has no address on its host yet, so the command can't name it.</p>}
      <p>
        It installs harvest in ~/.local/bin and signs it in to this file: open the link it prints and approve. Then harvest "&lt;text&gt;" posts, or harvest - posts stdin.
      </p>
      {how && (
        <p>
          MCP clients: <code className="font-mono [overflow-wrap:anywhere] select-all">{how.address}/mcp</code>
        </p>
      )}
    </footer>
  );
}

async function start(): Promise<string | undefined> {
  let id: string | undefined;
  try {
    id = (await alto.liveFile())?.actor;
    if (!id) id = (await alto.files.open({ kind: "Harvest" }))?.ids[0];
  } catch (e) {
    return `Open Harvest from Alto. (${errorText(e)})`;
  }
  if (!id) return "Open a Harvest file from Alto's Home.";
  try {
    worker = await alto.liveWorkers.open(id);
  } catch (e) {
    return errorText(e);
  }
}

void start().then((problem) => createRoot(document.getElementById("root")!).render(<Harvest startProblem={problem} />));
