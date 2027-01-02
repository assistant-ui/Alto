// A community as one JSON document, to take out of its file (copyOf) and into a new one (Import): everything said and who
// said it, by id, with the members' names. Not in it: the bytes of files (a message says which it had), who has read
// what, who is an admin, who was removed, and which sessions its agents were: they are in it by name, among the members
// who left, and don't come along. Its format is a promise: a later version adds to it and still reads this one,
// and this one leaves out what it doesn't know. Times are in milliseconds, `slow` in seconds. The messages are in order;
// a thread or a pin whose message was deleted while the copy was made is left out on its way in.
//
// A copy comes from anywhere, so each part of it is checked as a member's command is, with the same limits.
import { channelName, fileName, HAPPENED, ID, LIMITS, SLOW, type AuthorKind, type Mention, type Thread } from "../../shared/community";
import { EMOJI } from "./messages";
import type { Person, Store } from "./store";
import { FORMAT, COPY_CHARS, type CopyPart } from "../../shared/copy-format";

type CopyMessage = { id: string; channel: string; thread?: string; kind?: AuthorKind; author: string; text: string; at: number; editedAt?: number; replyTo?: string; reactions?: { emoji: string; users: string[] }[]; files?: { name: string; type: string; size: number }[]; mentions?: Mention[]; deleted?: true };

const copyThread = ({ id, channel, root, title, suggested, by, at, locked, solved, tags }: Thread) => ({ id, channel, root, title, suggested, by, at, locked, solved, tags });

/** Messages in one piece of a copy on its way out: all that is in memory at a time. */
const PIECE = 200;

/**
 * The copy, in pieces that make one JSON document, each read as it is asked for: what the community is as it starts, then
 * the messages there were by then. Every field is named here, so nothing gets into the format by itself.
 */
export function* copyOf(store: Store, people: Person[]): Generator<string> {
  const { community, categories, channels, threads, members, agents, pins } = store.state(people);
  const last = store.newest();
  const head = {
    format: FORMAT,
    version: 1,
    exportedAt: Date.now(),
    community: { name: community.name, about: community.about, welcome: community.welcome, at: community.at },
    categories: categories.map(({ id, name, pos }) => ({ id, name, pos })),
    channels: channels.map(({ id, name, topic, forum, tags, category, pos, adminsOnly, slow, at }) => ({ id, name, topic, forum, tags, category, pos, adminsOnly, slow, at })),
    members: [...members.map(({ id, name, role, joinedAt }) => ({ id, name, role, joinedAt })), ...agents.map(({ id, name }) => ({ id, name, role: null }))],
    threads: threads.map((t) => copyThread(t.suggested === "unchecked" ? store.checkTitle(t) : t)),
    pins: pins.map(({ channel, message, by, at }) => ({ channel, message, by, at })),
  };
  yield `${JSON.stringify(head).slice(0, -1)},"messages":[`;
  for (let after = 0, first = true; ; first = false) {
    const page = store.between(after, last, PIECE);
    if (!page.length) break;
    after = page.at(-1)!.n;
    const piece = page.map(({ id, channel, thread, authorKind, author, text, at, editedAt, replyTo, reactions, files, mentions, deleted }): CopyMessage => ({ id, channel, thread, kind: authorKind === "person" ? undefined : authorKind, author, text, at, editedAt, replyTo, reactions, files: files?.map(({ name, type, size }) => ({ name, type, size })), mentions, deleted }));
    yield `${first ? "" : ","}${JSON.stringify(piece).slice(1, -1)}`;
  }
  yield "]}";
}

/** How long a download may stand still before another may start. */
const STILL_MS = 30_000;

/** The community's downloads: one at a time, each sent as it is read, so its size is never in memory. */
export class Downloads {
  #running?: { at: number };

  start(store: Store, people: Person[]): Response {
    if (store.size() > COPY_CHARS) return Response.json({ error: "too-big", message: `This community is over ${COPY_CHARS >> 20} MB, the most one copy holds. Its owner can fork it in Files instead.` }, { status: 413 });
    if (this.#running && Date.now() - this.#running.at < STILL_MS) return Response.json({ error: "busy", message: "Someone is downloading a copy right now. Try again in a moment." }, { status: 429 });
    const run = (this.#running = { at: Date.now() });
    const end = () => void (this.#running === run && (this.#running = undefined));
    const pieces = copyOf(store, people);
    const text = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      pull: (to) => {
        // It stood still, and another took its place.
        if (this.#running !== run) return to.error(new Error("stopped"));
        run.at = Date.now();
        const next = pieces.next();
        if (!next.done) return to.enqueue(text.encode(next.value));
        end();
        to.close();
      },
      cancel: end,
    });
    return new Response(body, { headers: { "content-type": "application/json", "content-disposition": "attachment", "x-content-type-options": "nosniff", "cache-control": "no-store" } });
  }
}

/** What is wrong with a copy, in words for the person who brought it. */
export class BadCopy extends Error {}
const bad = (what: string): never => {
  throw new BadCopy(`This copy can't be brought in: ${what}.`);
};

const text = (v: unknown, max: number, what: string): string => (typeof v === "string" && [...v].length <= max ? v : bad(`${what} is missing or too long`));
const named = (v: unknown, max: number, what: string): string => text(v, max, what).trim() || bad(`${what} is empty`);
const idOf = (v: unknown, what: string): string => (typeof v === "string" && ID.test(v) ? v : bad(`${what} has no id`));
const user = (v: unknown): string => (typeof v === "string" && v.length > 0 && v.length <= 200 ? v : bad("someone in it has no id"));
const list = (v: unknown, max: number, what: string): unknown[] => (v === undefined ? [] : Array.isArray(v) && v.length <= max ? v : bad(`${what} are too many, or no list`));
const place = (v: unknown): number => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : bad("a place in the sidebar is no number"));

/** Puts a copy's parts in an empty file, one after another, then `done`. Run in one transaction: it throws BadCopy at the first thing wrong. */
export class Import {
  readonly #store: Store;
  readonly #now: number;
  #welcome = "";
  #categories = new Set<string>();
  /** Each channel's id, and whether it is a forum. */
  #channels = new Map<string, boolean>();
  /** Each thread's channel and root. */
  #threads = new Map<string, { channel: string; root: string }>();
  #pins = new Map<string, number>();

  constructor(store: Store, now: number) {
    this.#store = store;
    this.#now = now;
    store.clear();
  }

  /** A time, never one to come. */
  #at(v: unknown): number {
    return Number.isSafeInteger(v) && (v as number) >= 0 ? Math.min(v as number, this.#now) : bad("a time in it is no time");
  }

  add({ of, items }: CopyPart): void {
    for (const raw of items) {
      if (typeof raw !== "object" || raw === null) bad("a part of it is empty");
      const r = raw as Record<string, unknown>;
      if (of === "community") this.#community(r);
      if (of === "categories") this.#category(r);
      if (of === "channels") this.#channel(r);
      if (of === "members" && r.name !== undefined) this.#store.know(user(r.id), named(r.name, 200, "a member's name"));
      if (of === "threads") this.#thread(r);
      if (of === "messages") this.#message(r);
      if (of === "pins") this.#pin(r);
    }
  }

  #community(r: Record<string, unknown>) {
    this.#welcome = idOf(r.welcome, "its welcome channel");
    this.#store.setCommunity({ name: named(r.name, LIMITS.communityName, "its name"), about: text(r.about, LIMITS.about, "what it is about"), welcome: this.#welcome, at: this.#at(r.at) });
  }

  #category(r: Record<string, unknown>) {
    const id = idOf(r.id, "a category");
    if (this.#categories.has(id)) bad("two categories have one id");
    if (this.#categories.size >= LIMITS.categories) bad(`it has over ${LIMITS.categories} categories`);
    this.#store.addCategory({ id, name: named(r.name, LIMITS.categoryName, "a category's name"), pos: place(r.pos) });
    this.#categories.add(id);
  }

  #channel(r: Record<string, unknown>) {
    const id = idOf(r.id, "a channel");
    if (this.#channels.has(id)) bad("two channels have one id");
    if (this.#channels.size >= LIMITS.channels) bad(`it has over ${LIMITS.channels} channels`);
    const given = named(r.name, LIMITS.name, "a channel's name");
    const name = channelName(given) || bad(`#${given} is no channel's name`);
    if (r.category !== null && !this.#categories.has(r.category as string)) bad(`#${name} is in a category it doesn't have`);
    const forum = r.forum === true;
    const tags = list(r.tags, LIMITS.tags, "a forum's tags").map((t) => named(t, LIMITS.tag, "a tag"));
    this.#store.addChannel({ id, name, topic: text(r.topic, LIMITS.topic, "a topic"), forum, tags: forum ? [...new Set(tags)] : [], category: r.category as string | null, pos: place(r.pos), adminsOnly: r.adminsOnly === true, slow: SLOW.find((s) => s === r.slow) ?? 0, at: this.#at(r.at) });
    this.#channels.set(id, forum);
  }

  #thread(r: Record<string, unknown>) {
    const id = idOf(r.id, "a thread");
    const channel = idOf(r.channel, "a thread's channel");
    const root = idOf(r.root, "a thread's first message");
    const forum = this.#channels.get(channel) ?? bad("a thread is in a channel it doesn't have");
    if (this.#threads.has(id) || this.#channels.has(id)) bad("two threads or channels have one id");
    if ((id === root) !== forum) bad("a thread starts from the wrong message");
    if (this.#threads.size >= LIMITS.threads) bad(`it has over ${LIMITS.threads.toLocaleString("en")} threads and posts`);
    const t = { id, channel, root, title: named(r.title, LIMITS.title, "a thread's title"), ...(!forum && r.suggested === true ? { suggested: true as const } : {}), by: user(r.by), at: this.#at(r.at), count: 0, locked: r.locked === true, solved: forum && r.solved === true, tags: forum ? list(r.tags, LIMITS.tags, "a post's tags").map((x) => named(x, LIMITS.tag, "a tag")) : [] };
    this.#store.addThread(t);
    this.#store.setThread(t);
    this.#threads.set(id, { channel, root });
  }

  #message(r: Record<string, unknown>) {
    const id = idOf(r.id, "a message");
    const channel = idOf(r.channel, "a message's channel");
    const forum = this.#channels.get(channel) ?? bad("a message is in a channel it doesn't have");
    const thread = r.thread === undefined ? undefined : idOf(r.thread, "a message's thread");
    if (thread === undefined ? forum : this.#threads.get(thread)?.channel !== channel) bad("a message is in a thread it doesn't have");
    if (this.#store.message(id)) bad("two messages have one id");
    const authorKind: AuthorKind = r.kind === "system" || r.kind === "agent" ? r.kind : "person";
    const deleted = r.deleted === true;
    const files = deleted ? [] : list(r.files, LIMITS.files, "a message's files").map((f) => fileName(text((f as { name?: unknown } | null)?.name, 300, "a file's name")).replaceAll("`", "'"));
    let words = text(r.text, LIMITS.chars + 1000, "a message");
    if (authorKind === "system" && !Object.hasOwn(HAPPENED, words)) bad("a line in it says what no line here does");
    if (!deleted && !words.trim() && !files.length) bad("a message is empty");
    if (files.length) words = `${words}\n\nNot in this copy: ${files.map((f) => `\`${f}\``).join(", ")}`.trim();
    const at = this.#at(r.at);
    this.#store.addMessage({
      id,
      channel,
      ...(thread === undefined ? {} : { thread }),
      authorKind,
      author: user(r.author),
      text: deleted ? "" : words,
      at,
      ...(r.replyTo === undefined ? {} : { replyTo: idOf(r.replyTo, "an answered message") }),
      mentions: deleted ? [] : list(r.mentions, 200, "a message's mentions").map((m) => ({ id: user((m as Partial<Mention> | null)?.id), as: named((m as Partial<Mention>).as, 200, "a mentioned name") })),
    }, true);
    if (deleted || r.editedAt !== undefined) this.#store.setPast(id, deleted, r.editedAt === undefined ? null : this.#at(r.editedAt));
    for (const x of list(r.reactions, LIMITS.reactions, "a message's reactions") as ({ emoji?: unknown; users?: unknown } | null)[]) {
      if (typeof x?.emoji !== "string" || !EMOJI.test(x.emoji)) return bad("a reaction is no emoji");
      for (const u of list(x.users, 1000, "a reaction's people")) this.#store.react(id, x.emoji, user(u), true, at);
    }
  }

  #pin(r: Record<string, unknown>) {
    const m = this.#store.message(idOf(r.message, "a pinned message"));
    if (!m || m.deleted) return;
    if (m.thread || m.channel !== r.channel) bad("a message is pinned in another channel");
    const n = (this.#pins.get(m.channel) ?? 0) + 1;
    if (n > LIMITS.pins) bad(`a channel has over ${LIMITS.pins} pinned messages`);
    this.#pins.set(m.channel, n);
    this.#store.pin({ channel: m.channel, message: m.id, by: user(r.by), at: this.#at(r.at) });
  }

  /** Everything is in: what only the whole shows. `owner` has read it all. */
  done(owner: string): void {
    if (this.#channels.get(this.#welcome) !== false) bad("it has no welcome channel");
    if (this.#store.state().channels.some((c, i, all) => all.findIndex((x) => x.name === c.name) !== i)) bad("two channels have one name");
    for (const [id, t] of this.#threads) {
      const root = this.#store.message(t.root);
      if (!root && !this.#store.stream(t.channel, { ...t, id } as Thread, undefined, 1).messages.length) this.#store.removeThread(id);
      else if (!root || root.channel !== t.channel || root.thread !== (t.root === id ? id : undefined)) bad("a thread's first message isn't in it");
    }
    this.#store.addMessage({ id: `imported-${this.#now}`, channel: this.#welcome, authorKind: "system", author: owner, text: "imported", at: this.#now });
    for (const c of this.#store.state().channels) if (c.last) this.#store.setRead(owner, c.id, c.last.id, c.last.n);
  }
}
