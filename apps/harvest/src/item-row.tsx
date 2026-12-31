import { otherYear } from "alto-ui/by-day";
import { escapes } from "alto-ui/keys";
import { tooLong } from "alto-ui/too-long";
import { Button, cn, Input } from "alto-ui";
import { ErrorLine } from "alto-ui/kit/error-line";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { Facts, Item, Mark, State, Step } from "../backend/src/model";
import { LINK_CHARS, NOTE_CHARS, noteLength } from "../shared/limits";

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
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", ...otherYear(at) });
}

const dateTime = (at: number) => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", ...otherYear(at), hour: "numeric", minute: "2-digit" });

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

/** The reason field under an item's buttons: the triage goes once it says why (for fixed: where). For a viewer what was written stays to read. */
function ReasonForm({ to, note, canEdit, sending, onNote, onSend, onCancel }: { to: State; note: string; canEdit: boolean; sending: boolean; onNote: (note: string) => void; onSend: () => void; onCancel: () => void }) {
  const { question, button } = ASK[to]!;
  const long = to === "fixed" ? tooLong(note.trim().length, LINK_CHARS, "save it") : tooLong(noteLength(note.trim()), NOTE_CHARS, "save it");
  return (
    <form
      aria-label={question}
      className="mt-1.5 ml-5.5 flex flex-wrap items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (canEdit && note.trim() && !long && !sending) onSend();
      }}
    >
      <Input autoFocus aria-label={question} placeholder={question} value={note} readOnly={!canEdit} className="h-control min-w-0 flex-1" onChange={(e) => onNote(e.target.value)} onKeyDown={(e) => escapes(e) && onCancel()} />
      <Button type="submit" variant="secondary" disabled={!canEdit || !note.trim() || !!long || sending}>
        {button}
      </Button>
      <Button type="button" variant="ghost" className="text-muted-foreground" onClick={onCancel}>
        Cancel
      </Button>
      {long && <p role="status" className="basis-full text-meta text-destructive">{long}</p>}
    </form>
  );
}

export type Asking = { id: string; to: State; note: string };

export function ItemRow({
  item,
  isOpen,
  read,
  canEdit,
  error,
  asking,
  sending,
  onToggle,
  onLoadWhole,
  onChoose,
  onAskingNote,
  onSend,
  onCancelAsking,
}: {
  item: Item;
  isOpen: boolean;
  read?: Item;
  canEdit: boolean;
  error?: string;
  asking?: Asking;
  sending: boolean;
  onToggle: (id: string) => void;
  onLoadWhole: (id: string) => void;
  onChoose: (item: Item, state: State) => void;
  onAskingNote: (note: string) => void;
  onSend: (item: Item, to: State, note: string) => void;
  onCancelAsking: () => void;
}) {
  // Its whole text only while it is open (opening reads it again), and only while it is the text the list has now (an
  // older read, from before a post replaced it, isn't: the post's time tells, even past the preview): otherwise the
  // row says what the list says.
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
  const actions = ACTIONS.filter((a) => canEdit && (!a.cases || item.source !== "review"));
  // Not new and in no state a button here undoes (needs you, in progress, snoozed, invalid; a review item's fixed).
  const elsewhere = canEdit && item.state !== "new" && !actions.some((a) => a.state === item.state);
  return (
    <article className="border-b py-2.5">
      <button type="button" aria-expanded={isOpen} onClick={() => onToggle(item.id)} className="flex w-full items-baseline gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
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
        <Button variant="link" size="xs" className="mt-1 ml-5.5 px-0" onClick={() => onLoadWhole(item.id)}>
          {`Show all (${size(item.size)})`}
        </Button>
      )}
      {isOpen && full?.history && <History steps={full.history} />}
      {/* What failed is said to a viewer, too: the text didn't load, or their role went to viewer while they wrote why. */}
      {(canEdit || error !== undefined) && (
        <div className="mt-1.5 ml-4 flex items-center gap-0.5">
          {actions.map((a) => (
            <Button key={a.state} variant="ghost" size="sm" aria-pressed={item.state === a.state} className="text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground" onClick={() => onChoose(item, a.state)}>
              {a.label}
            </Button>
          ))}
          {elsewhere && (
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => onChoose(item, "new")}>
              Back to New
            </Button>
          )}
          {error !== undefined && <ErrorLine className="ml-2 text-meta">{error}</ErrorLine>}
        </div>
      )}
      {asking && (canEdit || asking.note.trim()) && (
        <ReasonForm to={asking.to} note={asking.note} canEdit={canEdit} sending={sending} onNote={onAskingNote} onSend={() => onSend(item, asking.to, asking.note.trim())} onCancel={onCancelAsking} />
      )}
    </article>
  );
}
