// Harvest item types, limits, mark/facts parsing, and SQLite row mappers.
import { LINK_CHARS, NOTE_CHARS, noteLength } from "../../shared/limits.ts";

/** Park and kill are a person's buttons; an agent also says in-progress, snoozed, fixed, invalid or needs-owner. */
export const STATES = ["new", "in-progress", "snoozed", "park", "kill", "fixed", "invalid", "needs-owner"] as const;
export type State = (typeof STATES)[number];

/** Where an item came from: a review finding (and every item from before sources), an error case, a slow-frame group. */
export const SOURCES = ["review", "error", "perf"] as const;
export type Source = (typeof SOURCES)[number];
export const isSource = (v: unknown): v is Source => typeof v === "string" && (SOURCES as readonly string[]).includes(v);

/** An error or perf item's severity, as its case has it; the open ones list most severe first. */
export const SEVERITIES = ["low", "medium", "high", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** The states an item goes back to New from by itself: in-progress after an hour, snoozed at its until, park at its until when it has one. Every door schedules the return after such a mark. */
export const RETURNS: readonly State[] = ["in-progress", "snoozed", "park"];
/** The states the dashboard counts as open: waiting for someone to fix or decide it. */
export const OPEN: readonly State[] = ["new", "in-progress", "needs-owner"];

/** What an error or perf item says of its case beside its text, updated in place as the case moves. */
export interface Facts {
  severity?: Severity;
  /** How often it happened. */
  count?: number;
  /** When it was first and last seen (ISO). */
  firstSeen?: string;
  lastSeen?: string;
  /** The route or page it happened on, and the app or service. */
  route?: string;
  app?: string;
  /** The command that shows the case whole (nomos errors show ER-12). */
  show?: string;
  /** A slow-frame group's 95th percentile (ms). */
  p95?: number;
}
const FACT_STRINGS = ["firstSeen", "lastSeen", "route", "app", "show"] as const;
const FACT_CHARS = 300;
/** A case's key: ER-12, PF-3, up to 100 characters. */
export const isKey = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9][\w.:-]{0,99}$/.test(v);

/** A post's facts, the known keys only, each checked and cut short; an error for anything else. */
export function parseFacts(raw: unknown): Facts | { error: string } {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) return { error: "facts is an object: severity, count, firstSeen, lastSeen, route, app, show, p95." };
  const o = raw as Record<string, unknown>;
  const facts: Facts = {};
  if (o.severity !== undefined) {
    if (!(SEVERITIES as readonly unknown[]).includes(o.severity)) return { error: `facts.severity is one of ${SEVERITIES.join(", ")}.` };
    facts.severity = o.severity as Severity;
  }
  for (const k of ["count", "p95"] as const)
    if (o[k] !== undefined) {
      if (typeof o[k] !== "number" || !Number.isFinite(o[k]) || (o[k] as number) < 0) return { error: `facts.${k} is a number, 0 or more.` };
      facts[k] = Math.round(o[k] as number);
    }
  for (const k of FACT_STRINGS)
    if (o[k] !== undefined) {
      if (typeof o[k] !== "string") return { error: `facts.${k} is a string.` };
      if ((k === "firstSeen" || k === "lastSeen") && Number.isNaN(Date.parse(o[k] as string))) return { error: `facts.${k} is a time (ISO 8601).` };
      if ((o[k] as string).trim()) facts[k] = (o[k] as string).trim().slice(0, FACT_CHARS);
    }
  return facts;
}

/** A severity as a number to sort by (critical 4, none 0). */
export const rankOf = (s: Severity | undefined) => (s ? SEVERITIES.indexOf(s) + 1 : 0);

/** One change in an item's history: posted, its facts' severity changed (updated), a status set (marked), or Harvest's own return to New (back). */
export interface Step {
  at: number;
  what: "posted" | "updated" | "marked" | "back";
  state?: State;
  note?: string;
  by?: By;
}

/** What a client may say about where an item came from. Anything else in a post is dropped. */
const FROM_KEYS = ["run", "card", "repo", "cwd", "commit"] as const;
export type From = Partial<Record<(typeof FROM_KEYS)[number], string>>;

/** An item in progress that nobody marks again for this long goes back to New. */
export const IN_PROGRESS_MS = 60 * 60_000;
/** The furthest a snooze reaches (a schedule's own limit is a year). */
const MAX_SNOOZE_MS = 365 * 86_400_000;

/** A technical cap, so a runaway command can't fill the file. */
export const MAX_BYTES = 1024 * 1024;
/** All items' text, far past real use and under the file's quota, so a full Harvest still takes marks. */
export const MAX_TEXT_BYTES = 100 * MAX_BYTES;
/** How much of each item's text a list carries; get() has all of it. */
export const PREVIEW_CHARS = 4000;
const MAX_LINKS = 3;
const MAX_FROM_CHARS = 1000;
/** An http(s) URL, a card key (AUI-421) or a GitHub ref (assistant-ui/alto#120). */
const LINK = /^(?:https?:\/\/\S+|[A-Z][A-Z0-9]{0,15}-\d{1,9}|[\w.-]{1,100}\/[\w.-]{1,100}#\d{1,9})$/;

/** The last triage of an item that said why: the state it set, the note, and where it happened. An in-progress without a note keeps it. */
export interface Mark {
  state: State;
  note: string;
  links: string[];
  /** A snooze's or a park's end (ms): when it goes back to New. The item keeps it (Item.until), not the mark. */
  until?: number;
  /** When (ms). */
  at: number;
}

/** Who last set an item's status: a person on the page, an agent (MCP, a CLI's token), or Harvest itself (back to New). */
export type By = "page" | "agent" | "harvest";

export interface Item {
  id: string;
  /** When it arrived (ms). */
  at: number;
  state: State;
  source: Source;
  /** An error or perf item's case (ER-12, PF-3): one item per key and source. */
  key?: string;
  facts?: Facts;
  /** How often it was put back in New from fixed, park, kill or invalid, and when last (ms). */
  cameBack?: { times: number; at: number };
  /** Every change to it, oldest first (get() only). */
  history?: Step[];
  /** The text as posted; in a list, its first PREVIEW_CHARS. */
  text: string;
  /** The whole text's length in characters. */
  size: number;
  from: From;
  mark?: Mark;
  /** When a post last replaced its text and facts (ms); none while it was never replaced. */
  updated?: number;
  /** When its status last changed (ms), and who changed it; none while it was never triaged. */
  changed?: number;
  changedBy?: By;
  /** When it goes back to New by itself (ms): in-progress, an hour after its last mark; snoozed, at the snooze's end; park, at its end when it has one. */
  until?: number;
}

export interface Page {
  items: Item[];
  /** Pass as `before` for the next, older page (as `offset` when sorted). */
  next?: number;
  /** The items in each state, of the source asked for (all sources when none was). */
  counts: Record<State, number>;
  /** The items of each source. */
  sources: Record<Source, number>;
}

/** A source's dashboard (GET /dashboard): its counts, what's open (most severe, then most recently seen), what came back while open, and what's parked. */
export interface Dashboard {
  source: Source;
  counts: Record<State, number>;
  sources: Record<Source, number>;
  open: Item[];
  back: Item[];
  /** How many came back in all (`back` is the first rows of them). */
  backCount: number;
  parked: Item[];
}

/** An item as an agent lists it. */
export interface Listed {
  id: string;
  /** When it arrived (ISO). */
  created: string;
  status: State;
  /** review (every item from before sources), error or perf. */
  source: Source;
  key?: string;
  facts?: Facts;
  card?: string;
  repo?: string;
  /** How often it came back (put back in New from fixed, park, kill or invalid), and when last (ISO). */
  cameBack?: { times: number; last: string };
  /** Every change to it, oldest first, each time ISO (a list by id only). */
  history?: (Omit<Step, "at"> & { at: string })[];
  /** Whole, or cut when it has fewer characters than size. */
  text: string;
  /** The whole text's length in characters (code points, as SQLite counts them). */
  size: number;
  /** A list's cut text: where the rest starts, as `from` takes it. */
  rest?: number;
  /** When a post under its key last replaced its text (ISO): a read in parts that sees it change starts again. */
  updated?: string;
  note?: string;
  links?: string[];
  /** When its status last changed (ISO), and who changed it. */
  changed?: string;
  changedBy?: By;
  /** When it goes back to New by itself (ISO). */
  until?: string;
}

/** An item as the `marked` event carries it: as listed, and the status it had before (keep: an item kept before Keep went away, in build 11, back in New). */
type Marked = Listed & { from: State | "keep" };

/** A change as the MCP server's events tell it: `posted` a new item, `marked` a status change. */
export type Told = { event: "posted"; item: Listed } | { event: "marked"; item: Marked };

export interface Query {
  /** Only this item (harvest show). */
  id?: string;
  /** With id: its text from this character on (0-based, in characters as size counts them), for an item a list cut. */
  from?: number;
  state?: State;
  /** Only items in one of these states. */
  states?: readonly State[];
  /** Only items of this source (review: also those from before sources). */
  source?: Source;
  /** Only the item with this key (with source). */
  key?: string;
  /** Only items that came back. */
  cameBack?: boolean;
  /** Most severe first, then most recently seen; a page's next is then an offset. */
  sort?: "severity" | "came-back";
  offset?: number;
  /** Only items posted with this --card. */
  card?: string;
  /** Only items that arrived at or after this (ms). */
  since?: number;
  /** Only items whose status changed at or after this (ms). */
  changedSince?: number;
  /** A page's `next`: only items older than it. */
  before?: number;
}

export const isState = (v: unknown): v is State => typeof v === "string" && (STATES as readonly string[]).includes(v);

/** What of a post was longer than is kept, and so is cut, for who posted it; undefined when nothing was. */
export function cutShort(facts: unknown, origin: Record<string, unknown>): string | undefined {
  const long = (o: unknown, keys: readonly string[], most: number) => keys.filter((k) => String((o as Record<string, unknown> | undefined)?.[k] ?? "").trim().length > most);
  const said = [...long(facts, FACT_STRINGS, FACT_CHARS).map((k) => `facts.${k} (${FACT_CHARS} characters are kept)`), ...long(origin, FROM_KEYS, MAX_FROM_CHARS).map((k) => `${k} (${MAX_FROM_CHARS} characters are kept)`)];
  return said.length ? `Cut short: ${said.join(", ")}. Put what is longer in the text.` : undefined;
}

/** Where a post says it came from (MCP's post): the From keys it names, each cut short. */
export function originOf(o: Record<string, unknown>): From {
  const from: From = {};
  for (const k of FROM_KEYS) if (typeof o[k] === "string" && o[k]) from[k] = (o[k] as string).slice(0, MAX_FROM_CHARS);
  return from;
}

/**
 * A mark as any door sends it: { status, note?, links?, until? }. Every status but in-progress (an agent starting on it)
 * needs a note; fixed also needs a link; snoozed needs until (ms), when it comes back, park may take one, and nothing else does. Keep,
 * gone since build 11, is refused with what to send instead.
 */
export function parseMark(o: Record<string, unknown>): Omit<Mark, "at"> | { error: string } {
  const now = Date.now();
  if (o.status === "keep") return { error: "Keep is gone: mark it park if it can wait, or in-progress if you're working on it." };
  if (!isState(o.status)) return { error: `status is one of ${STATES.join(", ")}.` };
  const note = typeof o.note === "string" ? o.note.trim() : "";
  if (!note && o.status !== "in-progress") return { error: "Say why in a note: every status but in-progress needs one." };
  if (noteLength(note) > NOTE_CHARS) return { error: `A note is at most ${NOTE_CHARS} characters.` };
  const links = o.links === undefined ? [] : o.links;
  if (!Array.isArray(links) || links.length > MAX_LINKS || !links.every((l) => typeof l === "string" && l.length <= LINK_CHARS && LINK.test(l)))
    return { error: `A link is a URL, a card key (AUI-1) or owner/repo#n, up to ${MAX_LINKS}.` };
  if (o.status === "fixed" && !links.length) return { error: "fixed needs a link: the PR, commit or card." };
  // A park may say when it ends (a known error case's expiry); a snooze must.
  if (o.status !== "snoozed" && (o.status !== "park" || o.until === undefined)) return o.until === undefined ? { state: o.status, note, links: links as string[] } : { error: "until is for snoozed and park only." };
  const until = o.until;
  if (until === undefined) return { error: "snoozed needs until: when it comes back to New." };
  if (typeof until !== "number" || !Number.isSafeInteger(until) || until <= now || until > now + MAX_SNOOZE_MS)
    return { error: "until is a time within the next year: when it comes back to New." };
  return { state: o.status, note, links: links as string[], until };
}

/** When facts say it was last seen (ms), if they do. */
export function seenOf(facts: Facts | undefined): number | undefined {
  const at = facts?.lastSeen ? Date.parse(facts.lastSeen) : NaN;
  return Number.isNaN(at) ? undefined : at;
}

export function factsOf(raw: unknown): Facts | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    const f = parseFacts(JSON.parse(raw));
    return "error" in f || !Object.keys(f).length ? undefined : f;
  } catch {
    return undefined;
  }
}

export function stepOf(r: Record<string, unknown>): Step {
  const by = r.by === "page" || r.by === "agent" || r.by === "harvest" ? r.by : undefined;
  const what = r.what === "posted" || r.what === "updated" || r.what === "marked" || r.what === "back" ? r.what : "marked";
  return { at: Number(r.at), what, ...(isState(r.state) && { state: r.state }), ...(typeof r.note === "string" && r.note && { note: r.note }), ...(by && { by }) };
}

/** An item's history: its steps, or for one from before steps were kept, its arrival and its last mark. */
export function stepsOf(item: Item, steps: Step[]): Step[] {
  if (steps.length) return steps;
  const posted: Step = { at: item.at, what: "posted" };
  const m = item.mark;
  return m ? [posted, { at: item.changed ?? m.at, what: item.changedBy === "harvest" ? "back" : "marked", state: item.state, ...(m.note && { note: m.note }), ...(item.changedBy && { by: item.changedBy }) }] : [posted];
}

/** The longest start of `o.text` that `fits` (never half a surrogate pair). */
export function cut<T extends { text: string }>(o: T, fits: (text: string) => boolean): T {
  let lo = 0;
  let hi = o.text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(o.text.slice(0, mid))) lo = mid;
    else hi = mid - 1;
  }
  const code = o.text.charCodeAt(lo - 1);
  if (lo > 0 && code >= 0xd800 && code <= 0xdbff) lo--;
  return { ...o, text: o.text.slice(0, lo) };
}

function markOf(raw: unknown): Mark | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    const m = JSON.parse(raw) as Mark;
    return isState(m.state) ? m : undefined;
  } catch {
    return undefined;
  }
}

function fromOf(raw: unknown): From {
  try {
    return JSON.parse(String(raw)) as From;
  } catch {
    return {};
  }
}

export function itemOf(r: Record<string, unknown>): Item {
  const mark = markOf(r.mark);
  const facts = factsOf(r.facts);
  const by = r.state_by === "page" || r.state_by === "agent" || r.state_by === "harvest" ? r.state_by : undefined;
  return {
    id: String(r.id),
    at: Number(r.at),
    state: isState(r.state) ? r.state : "new",
    text: String(r.text),
    size: Number(r.size),
    from: fromOf(r.src),
    source: isSource(r.source) ? r.source : "review",
    ...(typeof r.key === "string" && { key: r.key }),
    ...(facts && { facts }),
    ...(typeof r.came_back_at === "number" && { cameBack: { times: Number(r.came_back ?? 1), at: r.came_back_at } }),
    ...(mark && { mark }),
    ...(typeof r.updated_at === "number" && { updated: r.updated_at }),
    ...(typeof r.state_at === "number" && { changed: r.state_at }),
    ...(by && { changedBy: by }),
    ...(typeof r.back_at === "number" && { until: r.back_at }),
  };
}

/** Provenance that a list has room for: short (a card key, owner/repo), else left to the page. */
const short = (s: string | undefined) => (s && JSON.stringify(s).length <= 102 ? s : undefined);

export function listedOf(r: Record<string, unknown>): Listed {
  const item = itemOf(r);
  const card = short(item.from.card);
  const repo = short(item.from.repo);
  return {
    id: item.id,
    created: new Date(item.at).toISOString(),
    status: item.state,
    source: item.source,
    ...(item.key && { key: item.key }),
    ...(item.facts && { facts: item.facts }),
    ...(card && { card }),
    ...(repo && { repo }),
    text: item.text,
    size: item.size,
    ...(typeof r.updated_at === "number" && { updated: new Date(r.updated_at).toISOString() }),
    ...(item.mark?.note && { note: item.mark.note }),
    ...(item.mark && item.mark.links.length > 0 && { links: item.mark.links }),
    ...(item.changed !== undefined && { changed: new Date(item.changed).toISOString() }),
    ...(item.changedBy && { changedBy: item.changedBy }),
    ...(item.until !== undefined && { until: new Date(item.until).toISOString() }),
    ...(item.cameBack && { cameBack: { times: item.cameBack.times, last: new Date(item.cameBack.at).toISOString() } }),
  };
}
