import { LIMITS, quoteText, suggestedTitle, type Agent, type Attachment, type AuthorKind, type Category, type Channel, type Community, type Member, type Mention, type Message, type Pin, type Removed, type Role, type Saw, type State, type Stream, type Thread } from "../../shared/community";
import { agentOf, categoryOf, channelOf, communityOf, fileOf, initSchema, isHalfSeeded, isSeeded, messageOf, pinOf, SEED, seedStore, SELECT, threadOf, type Sql, type StoredThread } from "./store-schema";

/** Someone Alto says is or was on the file (env.alto.people()): role null once they left or were removed. */
export type Person = { id: string; role: Role | null; name?: string; image?: string };

/** What Alto tells the file as someone's access changes (the LiveWorker's onAccess). */
export type AccessEvent = { type: "granted" | "role" | "revoked" | "left"; user: string; role?: Role; at: number };

/** Messages in thread ?1. With its channel too, SQLite finds them by messages_in, and doesn't read every message. */
const IN_THREAD = "channel = (SELECT channel FROM thread_list WHERE id = ?1) AND thread_id = ?1";

function pageThread(t: StoredThread): Thread {
  if (t.suggested !== "unchecked") return t;
  const { suggested, ...thread } = t;
  return thread;
}

/** The community's file, in its SQLite: only what the commands read and write. A later part adds its own tables and columns. */
export class Store {
  readonly #sql: Sql;
  /** How much old text this turn may still read for quotes (stream). */
  #toFill: number = LIMITS.chars;

  constructor(sql: Sql) {
    this.#sql = sql;
    const titled = initSchema(sql);
    // -1 means the title predates this flag. Check it before it or its root changes, not on file open.
    if (titled) sql(`UPDATE thread_list SET suggested = -1 WHERE root != id`);
  }

  /** A title from before the file recorded whether deleting the message should clear it. */
  checkTitle(t: StoredThread): Thread {
    if (t.suggested !== "unchecked") {
      if (t.root === t.id || t.suggested) return t;
      // A copy may have checked the title since the page state was made.
      const [row] = this.#sql(`SELECT suggested FROM thread_list WHERE id = ?`, t.id);
      if (row?.suggested === 1) t.suggested = true;
      if (row?.suggested !== -1) return t;
    }
    const thread = pageThread(t);
    const root = this.message(thread.root);
    if (root && this.titleFor(root).startsWith(thread.title)) thread.suggested = true;
    this.setThread(thread);
    return thread;
  }

  titleFor(m: Message): string {
    const [row] = this.#sql(`SELECT quote FROM messages WHERE id = ?`, m.id);
    return suggestedTitle(m, row?.quote == null ? this.#keepQuote(m.id, m.text) : String(row.quote));
  }

  #keepQuote(id: string, text: string): string {
    const quote = quoteText(text);
    this.#sql(`UPDATE messages SET quote = ? WHERE id = ?`, quote, id);
    return quote;
  }

  /** How many changes there were. */
  get v(): number {
    return Number(this.#sql(`SELECT v FROM changed WHERE what = ''`)[0]?.v ?? 0);
  }
  #count(): number {
    return Number(this.#sql(`INSERT INTO changed (what, v, page) VALUES ('', 1, '') ON CONFLICT (what) DO UPDATE SET v = v + 1 RETURNING v`)[0]!.v);
  }
  /** `what` ("channel:<id>:name") changed, by the page `page`. */
  note(what: string, page: string): void {
    this.#sql(`INSERT OR REPLACE INTO changed (what, v, page) VALUES (?, ?, ?)`, what, this.#count(), page);
  }
  /** Whether another page changed `what`, or a part of it ("channel:<id>"), after `saw`. */
  changedSince(what: string, { v, page }: Saw): boolean {
    return typeof v === "number" && this.#sql(`SELECT 1 FROM changed WHERE (what = ?1 OR substr(what, 1, length(?1) + 1) = ?1 || ':') AND v > ?2 AND page != ?3 LIMIT 1`, what, v, String(page)).length > 0;
  }
  /** `what` is gone, and what was noted of it. */
  forget(what: string): void {
    this.#sql(`DELETE FROM changed WHERE what = ?1 OR substr(what, 1, length(?1) + 1) = ?1 || ':'`, what);
  }
  /** Whether message `id` was given other words after `saw`, by another page. */
  editedSince(id: string, { v, page }: Saw): boolean {
    return typeof v === "number" && this.#sql(`SELECT 1 FROM messages WHERE id = ? AND changed_v > ? AND changed_page != ?`, id, v, String(page)).length > 0;
  }
  /** Whether a channel (with its threads) or a thread has words nobody at that page had seen: a message after its newest, or one changed since. */
  wroteSince(where: "channel" | "thread_id", id: string, { v, page, n, own }: Saw): boolean {
    const none = Number.MAX_SAFE_INTEGER;
    return this.#sql(`SELECT 1 FROM messages WHERE ${where === "thread_id" ? IN_THREAD : "channel = ?1"} AND deleted = 0 AND author_kind != 'system' AND ((n > ? AND id NOT IN (SELECT value FROM json_each(?))) OR (changed_v > ? AND changed_page != ?)) LIMIT 1`, id, n ?? none, JSON.stringify(Array.isArray(own) ? own : []), v ?? none, String(page)).length > 0;
  }

  seeded(): boolean {
    return isSeeded(this.#sql);
  }

  halfSeeded(): boolean {
    return isHalfSeeded(this.#sql, this);
  }

  seed(owner: string, now: number): void {
    seedStore(this.#sql, this, owner, now);
  }

  community(): Community {
    const [r] = this.#sql(`SELECT name, about, welcome_channel, created_at FROM community`);
    return communityOf(r!);
  }

  setCommunity(c: Community): void {
    this.#sql(`UPDATE community SET name = ?, about = ?, welcome_channel = ?, created_at = ?`, c.name, c.about, c.welcome, c.at);
  }

  /** Whether the file is as it was made: only its first channels, nothing said in them but the welcome and who came and went, and no agent. */
  isNew(): boolean {
    return !this.#sql(`SELECT 1 FROM messages WHERE id != 'welcome' AND author_kind != 'system' UNION ALL SELECT 1 FROM thread_list UNION ALL SELECT 1 FROM categories UNION ALL SELECT 1 FROM agent_list UNION ALL SELECT 1 FROM channels WHERE id NOT IN (?, ?, ?) LIMIT 1`, ...Object.keys(SEED)).length;
  }
  /** Everything said and every channel goes, for a copy to come in their place. */
  clear(): void {
    for (const table of ["messages", "reacted", "pins", "reads", "unread_mentions", "slow_sends", "thread_list", "channels", "categories", "known_names"]) this.#sql(`DELETE FROM ${table}`);
  }
  know(user: string, name: string): void {
    this.#sql(`INSERT OR REPLACE INTO known_names (user, name) VALUES (?, ?)`, user, name);
  }
  /** A message that came with a copy: as it was left there. */
  setPast(id: string, deleted: boolean, editedAt: number | null): void {
    this.#sql(`UPDATE messages SET deleted = ?, edited_at = ? WHERE id = ?`, deleted ? 1 : 0, editedAt, id);
  }
  /** Keeps part `at` of copy `copy`, in the place of any other copy's; answers how many characters it has by now. */
  addPart(copy: string, at: number, data: string): number {
    this.#sql(`DELETE FROM copy_parts WHERE copy != ?`, copy);
    this.#sql(`INSERT OR REPLACE INTO copy_parts (copy, part, data) VALUES (?, ?, ?)`, copy, at, data);
    return Number(this.#sql(`SELECT sum(length(data)) AS size FROM copy_parts`)[0]!.size);
  }
  part(copy: string, at: number): string | undefined {
    const [r] = this.#sql(`SELECT data FROM copy_parts WHERE copy = ? AND part = ?`, copy, at);
    return r && String(r.data);
  }
  /** The parts of a copy that isn't all in go; that one was brought in (part -1) stays known. */
  dropParts(): void {
    this.#sql(`DELETE FROM copy_parts WHERE part >= 0`);
  }

  pageState(): State {
    const state = this.state();
    return { ...state, threads: state.threads.map(pageThread) };
  }

  state(people: Person[] = []): Omit<State, "threads"> & { threads: StoredThread[] } {
    const categories = this.#sql(`SELECT id, name, pos FROM categories ORDER BY pos`).map(categoryOf);
    const channels = this.#sql(`SELECT id, name, topic, forum, post_tags, category, pos, admins_only, slow, created_at FROM channels ORDER BY pos`).map((r) => this.#withLast(channelOf(r)));
    const pins = this.#sql(`SELECT channel, message, by_, at FROM pins ORDER BY at`).map(pinOf);
    const reads: State["reads"] = {};
    for (const r of this.#sql(`SELECT user, stream, last_n FROM reads`)) (reads[String(r.user)] ??= {})[String(r.stream)] = Number(r.last_n);
    return { community: this.community(), categories, channels, threads: this.threads(), members: this.members(people), agents: this.agents(), sessions: this.sessions(), pins, reads, mentions: this.unread(), here: [], removed: this.removed(people), touched: [], isNew: this.isNew(), v: this.v };
  }

  agents(): Agent[] {
    return this.#sql(`SELECT id, name, provider, by_, channels, mode, at, ended_at FROM agent_list ORDER BY at`).map(agentOf);
  }
  /** The sessions that may still have the community open, by who added them, then by agent. */
  sessions(): State["sessions"] {
    const all: State["sessions"] = {};
    for (const r of this.#sql(`SELECT id, session, by_ FROM agent_list WHERE session IS NOT NULL`)) (all[String(r.by_)] ??= {})[String(r.id)] = String(r.session);
    return all;
  }
  /** The agent that session `session` of the person `by` is here now, if it is one: by its id. */
  agentIn(session: string, by: string): string | undefined {
    const [r] = this.#sql(`SELECT id FROM agent_list WHERE session = ? AND by_ = ? AND ended_at IS NULL`, session, by);
    return r && String(r.id);
  }
  addAgent(a: Agent, session: string): void {
    // One removed and added again is a new agent; the old one has no session to let go of.
    this.#sql(`UPDATE agent_list SET session = NULL WHERE session = ? AND by_ = ?`, session, a.by);
    this.#sql(`INSERT INTO agent_list (id, session, name, provider, by_, channels, mode, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, a.id, session, a.name, a.provider, a.by, JSON.stringify(a.channels), a.mode, a.at);
  }
  /** `gone`: its session ended too, or has the community open no longer. */
  setAgent(a: Agent, gone = false): void {
    this.#sql(`UPDATE agent_list SET channels = ?, mode = ?, ended_at = ?, session = CASE WHEN ? THEN NULL ELSE session END WHERE id = ?`, JSON.stringify(a.channels), a.mode, a.endedAt ?? null, gone ? 1 : 0, a.id);
  }
  /** Whether message `id`, a person's, mentions the agent. */
  setNamed(agent: string, id: string, on: boolean): void {
    if (on) this.#sql(`INSERT OR IGNORE INTO agent_mentions (agent, message) VALUES (?, ?)`, agent, id);
    else this.#sql(`DELETE FROM agent_mentions WHERE agent = ? AND message = ?`, agent, id);
  }
  isNamed(agent: string, id: string): boolean {
    return this.#sql(`SELECT 1 FROM agent_mentions WHERE agent = ? AND message = ?`, agent, id).length > 0;
  }
  /** Where people's messages mention the agent: each channel (thread null) or thread one is in, or that started from one. */
  named(agent: string): { channel: string; thread: string | null }[] {
    return this.#sql(`SELECT m.channel, m.thread_id AS thread FROM agent_mentions a JOIN messages m ON m.id = a.message WHERE a.agent = ?1 UNION SELECT l.channel, l.id FROM agent_mentions a JOIN thread_list l ON l.root = a.message WHERE a.agent = ?1`, agent).map((r) => ({ channel: String(r.channel), thread: r.thread === null ? null : String(r.thread) }));
  }
  /** People's messages that mention the agent and that it wrote nothing after, there or in the thread from one: the newest first. */
  unanswered(agent: string, limit: number): { channel: string; thread?: string; id: string }[] {
    return this.#sql(`SELECT m.id, m.channel, m.thread_id FROM agent_mentions a JOIN messages m ON m.id = a.message WHERE a.agent = ?1 AND NOT EXISTS (SELECT 1 FROM messages x WHERE x.channel = m.channel AND (x.thread_id IS m.thread_id OR x.thread_id = (SELECT id FROM thread_list WHERE root = m.id)) AND x.n > m.n AND x.author = ?1) ORDER BY m.n DESC LIMIT ?2`, agent, limit).map((r) => ({ channel: String(r.channel), ...(r.thread_id !== null ? { thread: String(r.thread_id) } : {}), id: String(r.id) }));
  }
  /** Whether `by` mentions the agent in thread `thread`. */
  isAskedIn(agent: string, thread: string, by: string): boolean {
    return this.#sql(`SELECT 1 FROM agent_mentions a JOIN messages m ON m.id = a.message WHERE a.agent = ? AND m.thread_id = ? AND m.author = ? LIMIT 1`, agent, thread, by).length > 0;
  }

  /** Every thread, or the one with this id, each with its replies counted and its newest message. */
  threads(id?: string): StoredThread[] {
    // SQLite takes the bare columns (id, at, author) from the row max() picked.
    const said = new Map(this.#sql(`SELECT m.thread_id AS t, sum(m.deleted = 0 AND m.id != l.root) AS count, max(m.n) AS n, m.id, m.at, m.author FROM thread_list l JOIN messages m ON m.channel = l.channel AND m.thread_id = l.id ${id === undefined ? "" : "WHERE l.id = ?"} GROUP BY m.thread_id`, ...(id === undefined ? [] : [id])).map((r) => [String(r.t), r]));
    return this.#sql(`SELECT id, channel, root, title, suggested, by_, at, locked, solved, post_tags FROM thread_list ${id === undefined ? "ORDER BY at" : "WHERE id = ?"}`, ...(id === undefined ? [] : [id])).map((r) => threadOf(r, said.get(String(r.id))));
  }
  /** Everyone's unread mentions, or one person's. */
  unread(user?: string): State["mentions"] {
    const all: State["mentions"] = {};
    for (const r of this.#sql(`SELECT u.user, m.id, coalesce(m.thread_id, m.channel) AS stream, m.n, m.author FROM unread_mentions u JOIN messages m ON m.id = u.message ${user === undefined ? "" : "WHERE u.user = ?"} ORDER BY m.n`, ...(user === undefined ? [] : [user]))) (all[String(r.user)] ??= []).push({ id: String(r.id), stream: String(r.stream), n: Number(r.n), author: String(r.author) });
    return all;
  }
  /** Someone hasn't read this message, which mentions them. Of more than LIMITS.unread the oldest is let go. */
  addUnread(user: string, message: string): void {
    this.#sql(`INSERT OR IGNORE INTO unread_mentions (user, message) VALUES (?, ?)`, user, message);
    this.#sql(`DELETE FROM unread_mentions WHERE user = ?1 AND message NOT IN (SELECT u.message FROM unread_mentions u JOIN messages m ON m.id = u.message WHERE u.user = ?1 ORDER BY m.n DESC LIMIT ?2)`, user, LIMITS.unread);
  }
  /** This message doesn't mention them any more. */
  dropUnread(user: string, message: string): void {
    this.#sql(`DELETE FROM unread_mentions WHERE user = ? AND message = ?`, user, message);
  }
  /** They have read stream `stream` up to `n`. */
  readUnread(user: string, stream: string, n: number): void {
    this.#sql(`DELETE FROM unread_mentions WHERE user = ?1 AND message IN (SELECT m.id FROM unread_mentions u JOIN messages m ON m.id = u.message WHERE u.user = ?1 AND coalesce(m.thread_id, m.channel) = ?2 AND m.n <= ?3)`, user, stream, n);
  }
  /** Someone went: nothing waits for them. */
  forgetUnread(user: string): void {
    this.#sql(`DELETE FROM unread_mentions WHERE user = ?`, user);
  }

  /** The threads that started from message `id`, or from one that quotes it. */
  threadsShowing(id: string): string[] {
    return this.#sql(`SELECT l.id FROM thread_list l JOIN messages m ON m.id = l.root WHERE m.id = ?1 OR m.reply_to = ?1`, id).map((r) => String(r.id));
  }
  addThread(t: Thread): void {
    this.#sql(`INSERT INTO thread_list (id, channel, root, title, suggested, by_, at, post_tags) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, t.id, t.channel, t.root, t.title, t.suggested ? 1 : 0, t.by, t.at, JSON.stringify(t.tags));
  }
  setThread(t: Thread): void {
    this.#sql(`UPDATE thread_list SET title = ?, suggested = ?, locked = ?, solved = ?, post_tags = ? WHERE id = ?`, t.title, t.suggested ? 1 : 0, t.locked ? 1 : 0, t.solved ? 1 : 0, JSON.stringify(t.tags), t.id);
  }
  /** A thread and every message in it, with their reactions and files, and its read markers. */
  removeThread(id: string): void {
    this.#sql(`UPDATE files SET message = NULL, dropped = 1 WHERE message IN (SELECT id FROM messages WHERE ${IN_THREAD})`, id);
    this.#sql(`DELETE FROM reacted WHERE message IN (SELECT id FROM messages WHERE ${IN_THREAD})`, id);
    for (const table of ["unread_mentions", "agent_mentions"]) this.#sql(`DELETE FROM ${table} WHERE message IN (SELECT id FROM messages WHERE ${IN_THREAD})`, id);
    this.#sql(`DELETE FROM messages WHERE ${IN_THREAD}`, id);
    this.#sql(`DELETE FROM reads WHERE stream = ?`, id);
    this.#sql(`DELETE FROM thread_list WHERE id = ?`, id);
    this.forget(`thread:${id}`);
  }

  /** The channel with its newest message (a forum's newest post's first), if it has one. */
  #withLast(c: Channel): Channel {
    const [r] = c.forum
      ? this.#sql(`SELECT m.id, m.n, m.author FROM thread_list l JOIN messages m ON m.id = l.root WHERE l.channel = ? ORDER BY m.n DESC LIMIT 1`, c.id)
      : this.#sql(`SELECT id, n, author FROM messages WHERE channel = ? AND thread_id IS NULL ORDER BY n DESC LIMIT 1`, c.id);
    if (r) c.last = { id: String(r.id), n: Number(r.n), author: String(r.author) };
    else delete c.last;
    return c;
  }
  lastOf(c: Channel): Channel {
    return this.#withLast(c);
  }

  /**
   * Alto's people, each with the file's word on them (admin, joined): the member list, and names for past authors.
   * Someone removed has no role here, whatever Alto's is. Then the people only a copy speaks of.
   */
  members(people: Person[]): Member[] {
    const rows = new Map(this.#sql(`SELECT user, admin, joined_at, removed_at FROM members`).map((r) => [String(r.user), r]));
    const known = new Map(this.#sql(`SELECT user, name FROM known_names`).map((r) => [String(r.user), String(r.name)]));
    const here = people.map((p) => {
      const row = rows.get(p.id);
      const role = row && row.removed_at !== null ? null : p.role;
      return {
        id: p.id,
        ...(p.name ? { name: p.name } : {}),
        ...(p.image ? { image: p.image } : {}),
        role,
        // Only an editor is an admin: the owner is more, a guest or someone gone is not one.
        admin: role === "editor" && Number(row?.admin ?? 0) === 1,
        ...(row ? { joinedAt: Number(row.joined_at) } : {}),
      };
    });
    for (const p of people) known.delete(p.id);
    return [...here, ...[...known].map(([id, name]) => ({ id, name, role: null, admin: false }))];
  }

  /** Someone on the file the file hasn't counted yet: their row, from now. */
  joined(user: string, at: number): void {
    this.#sql(`INSERT OR IGNORE INTO members (user, admin, joined_at) VALUES (?, 0, ?)`, user, at);
  }

  setAdmin(user: string, on: boolean, at: number): void {
    this.joined(user, at);
    this.#sql(`UPDATE members SET admin = ? WHERE user = ?`, on ? 1 : 0, user);
  }

  /** Whether an admin removed this person, and the owner hasn't let them back in. */
  isRemoved(user: string): boolean {
    return this.#sql(`SELECT 1 FROM members WHERE user = ? AND removed_at IS NOT NULL`, user).length > 0;
  }
  /** Someone goes, no admin any more; or, with `at` null, may come back. */
  setRemoved(user: string, at: number | null): void {
    this.joined(user, at ?? Date.now());
    this.#sql(`UPDATE members SET removed_at = ?, admin = 0 WHERE user = ?`, at, user);
  }
  removed(people: Person[]): Record<string, Removed> {
    return Object.fromEntries(
      this.#sql(`SELECT user, removed_at FROM members WHERE removed_at IS NOT NULL ORDER BY removed_at DESC`).map((r) => {
        const p = people.find((x) => x.id === r.user);
        return [String(r.user), { ...(p?.name ? { name: p.name } : {}), at: Number(r.removed_at), onFile: !!p?.role }];
      }),
    );
  }

  /** When someone last wrote in a channel while it was in slow mode. */
  slowSend(user: string, channel: string): number {
    return Number(this.#sql(`SELECT at FROM slow_sends WHERE user = ? AND channel = ?`, user, channel)[0]?.at ?? 0);
  }
  setSlowSend(user: string, channel: string, at: number): void {
    this.#sql(`INSERT OR REPLACE INTO slow_sends (user, channel, at) VALUES (?, ?, ?)`, user, channel, at);
  }

  addCategory(c: Category): void {
    this.#sql(`INSERT INTO categories (id, name, pos) VALUES (?, ?, ?)`, c.id, c.name, c.pos);
  }
  setCategory(c: Category): void {
    this.#sql(`UPDATE categories SET name = ?, pos = ? WHERE id = ?`, c.name, c.pos, c.id);
  }
  removeCategory(id: string): void {
    this.#sql(`DELETE FROM categories WHERE id = ?`, id);
    this.forget(`category:${id}`);
  }

  addChannel(c: Omit<Channel, "last">): void {
    this.#sql(`INSERT INTO channels (id, name, topic, forum, post_tags, category, pos, admins_only, slow, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, c.id, c.name, c.topic, c.forum ? 1 : 0, JSON.stringify(c.tags), c.category, c.pos, c.adminsOnly ? 1 : 0, c.slow, c.at);
  }
  setChannel(c: Channel): void {
    this.#sql(`UPDATE channels SET name = ?, topic = ?, forum = ?, post_tags = ?, category = ?, pos = ?, admins_only = ?, slow = ? WHERE id = ?`, c.name, c.topic, c.forum ? 1 : 0, JSON.stringify(c.tags), c.category, c.pos, c.adminsOnly ? 1 : 0, c.slow, c.id);
  }
  /** A channel and everything in it: its threads, its messages with their reactions and files, pins and read markers. */
  removeChannel(id: string): void {
    this.#sql(`DELETE FROM reads WHERE stream IN (SELECT id FROM thread_list WHERE channel = ?)`, id);
    for (const r of this.#sql(`SELECT id FROM thread_list WHERE channel = ?`, id)) this.forget(`thread:${String(r.id)}`);
    for (const r of this.#sql(`SELECT message FROM pins WHERE channel = ?`, id)) this.forget(`pin:${String(r.message)}`);
    this.forget(`channel:${id}`);
    this.#sql(`DELETE FROM thread_list WHERE channel = ?`, id);
    this.#sql(`DELETE FROM reacted WHERE message IN (SELECT id FROM messages WHERE channel = ?)`, id);
    for (const table of ["unread_mentions", "agent_mentions"]) this.#sql(`DELETE FROM ${table} WHERE message IN (SELECT id FROM messages WHERE channel = ?)`, id);
    this.#sql(`DELETE FROM slow_sends WHERE channel = ?`, id);
    this.#sql(`UPDATE files SET message = NULL, dropped = 1 WHERE message IN (SELECT id FROM messages WHERE channel = ?)`, id);
    this.#sql(`DELETE FROM messages WHERE channel = ?`, id);
    this.#sql(`DELETE FROM pins WHERE channel = ?`, id);
    this.#sql(`DELETE FROM reads WHERE stream = ?`, id);
    this.#sql(`DELETE FROM channels WHERE id = ?`, id);
  }

  /** Keeps a new message; answers its n. */
  addMessage(m: { id: string; channel: string; thread?: string; authorKind: AuthorKind; author: string; text: string; at: number; replyTo?: string; files?: string[]; mentions?: Mention[] }, fromCopy = false): number {
    // A copy can contain thousands of messages. Fill those like an existing file.
    const quote = fromCopy ? null : quoteText(m.text);
    const [r] = this.#sql(`INSERT INTO messages (id, channel, thread_id, author_kind, author, text, quote, at, reply_to, mentioned) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING n`, m.id, m.channel, m.thread ?? null, m.authorKind, m.author, m.text, quote, m.at, m.replyTo ?? null, JSON.stringify(m.mentions ?? []));
    m.files?.forEach((file, pos) => this.#sql(`UPDATE files SET message = ?, pos = ? WHERE id = ?`, m.id, pos, file));
    return Number(r!.n);
  }

  message(id: string): Message | undefined {
    const [r] = this.#sql(`${SELECT} WHERE m.id = ?`, id);
    return r && messageOf(r);
  }

  /**
   * The messages of a channel, or of its thread, before n `before` (all, with none), at most `limit`, oldest first, and
   * whether older ones are kept; with a thread that started from a message, that message.
   */
  stream(channel: string, thread: Thread | undefined, before: number | undefined, limit: number): Stream {
    const rows = this.#sql(`${SELECT} WHERE m.channel = ? AND m.thread_id IS ? AND m.n < ? ORDER BY m.n DESC LIMIT ?`, channel, thread?.id ?? null, before ?? Number.MAX_SAFE_INTEGER, limit + 1);
    const page = rows.slice(0, limit);
    const root = thread && thread.root !== thread.id ? this.#sql(`${SELECT} WHERE m.id = ?`, thread.root)[0] : undefined;
    // Fill quotes of old messages, over all the streams one command refreshes as much text as one message can have: to read
    // Markdown takes long, and everybody here waits for it.
    const showing = root ? [...page, root] : page;
    for (const r of showing) {
      if (r.r_source == null || r.r_quote != null) continue;
      const source = String(r.r_source);
      if (this.#toFill < Math.min(source.length, LIMITS.chars)) break; // In UTF-16 units a message can be longer.
      if (this.#toFill === LIMITS.chars) queueMicrotask(() => { this.#toFill = LIMITS.chars; });
      this.#toFill -= Math.max(1, source.length);
      const quote = this.#keepQuote(String(r.reply_to), source);
      for (const x of showing) if (x.reply_to === r.reply_to) x.r_quote = quote;
    }
    return { messages: page.reverse().map(messageOf), more: rows.length > limit, ...(root ? { root: messageOf(root) } : {}) };
  }

  /** The newest message's n. */
  newest(): number {
    return Number(this.#sql(`SELECT max(n) AS n FROM messages`)[0]!.n ?? 0);
  }
  /** Every stream's messages after n `after` up to n `last`, at most `limit`, oldest first. */
  between(after: number, last: number, limit: number): Message[] {
    return this.#sql(`${SELECT} WHERE m.n > ? AND m.n <= ? ORDER BY m.n LIMIT ?`, after, last, limit).map(messageOf);
  }
  /** About how many characters a copy of everything said is. */
  size(): number {
    return Number(this.#sql(`SELECT sum(length(text) + length(mentioned) + 120) + (SELECT count(*) * 12 FROM reacted) AS size FROM messages`)[0]!.size ?? 0);
  }

  edit(id: string, text: string, mentions: Mention[], at: number, page: string): void {
    this.#sql(`UPDATE messages SET text = ?, quote = NULL, mentioned = ?, edited_at = ?, changed_v = ?, changed_page = ? WHERE id = ?`, text, JSON.stringify(mentions), at, this.#count(), page, id);
    this.#keepQuote(id, text);
  }

  /** Someone's emoji on a message, or off it. */
  react(id: string, emoji: string, user: string, on: boolean, at: number): void {
    if (on) this.#sql(`INSERT OR IGNORE INTO reacted (message, emoji, user, at) VALUES (?, ?, ?, ?)`, id, emoji, user, at);
    else this.#sql(`DELETE FROM reacted WHERE message = ? AND emoji = ? AND user = ?`, id, emoji, user);
  }

  pin(p: Pin): void {
    this.#sql(`INSERT OR IGNORE INTO pins (channel, message, by_, at) VALUES (?, ?, ?, ?)`, p.channel, p.message, p.by, p.at);
  }
  unpin(id: string): void {
    this.#sql(`DELETE FROM pins WHERE message = ?`, id);
  }
  /** A channel's pinned messages, the newest pin first. */
  pinned(channel: string): Message[] {
    return this.#sql(`${SELECT} JOIN pins p ON p.message = m.id WHERE p.channel = ? ORDER BY p.at DESC`, channel).map(messageOf);
  }

  /**
   * A message goes, with its reactions, its files and its pin. One a reply quotes, or a thread started from, stays as
   * "Message deleted", without its words.
   */
  delete(id: string): void {
    this.unpin(id);
    this.forget(`pin:${id}`);
    this.#sql(`DELETE FROM reacted WHERE message = ?`, id);
    for (const table of ["unread_mentions", "agent_mentions"]) this.#sql(`DELETE FROM ${table} WHERE message = ?`, id);
    this.#sql(`UPDATE files SET message = NULL, dropped = 1 WHERE message = ?`, id);
    if (this.#sql(`SELECT 1 FROM messages WHERE reply_to = ?1 UNION ALL SELECT 1 FROM thread_list WHERE root = ?1 LIMIT 1`, id).length) this.#sql(`UPDATE messages SET text = '', quote = NULL, mentioned = '[]', deleted = 1, edited_at = NULL WHERE id = ?`, id);
    else this.#sql(`DELETE FROM messages WHERE id = ?`, id);
  }

  /** An upload's row, from before its bytes are here (again, if it is sent again). */
  addFile(f: Attachment & { author: string; at: number }): void {
    this.#sql(`INSERT OR REPLACE INTO files (id, author, name, type, size, w, h, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, f.id, f.author, f.name, f.type, f.size, f.w ?? null, f.h ?? null, f.at);
  }
  file(id: string): { name: string; type: string; size: number; author: string; message: string | null; done: boolean; dropped: boolean } | undefined {
    const [r] = this.#sql(`SELECT name, type, size, author, message, done, dropped FROM files WHERE id = ?`, id);
    return r && fileOf(r);
  }
  fileDone(id: string): void {
    this.#sql(`UPDATE files SET done = 1 WHERE id = ?`, id);
  }
  /** An upload its uploader took off before it was sent. */
  dropFile(id: string): void {
    this.#sql(`UPDATE files SET dropped = 1 WHERE id = ? AND message IS NULL`, id);
  }
  /** Every upload of someone who is gone that no message took: only they could send or take off those. */
  dropUnsent(author: string): void {
    this.#sql(`UPDATE files SET dropped = 1 WHERE author = ? AND message IS NULL`, author);
  }
  /** Drops the oldest uploads of `author` that no message took, past `bytes` or `count` of them. */
  trimFiles(author: string, bytes: number, count: number): void {
    for (const r of this.#sql(`SELECT id, size FROM files WHERE author = ? AND message IS NULL AND dropped = 0 ORDER BY at DESC, rowid DESC`, author)) if ((bytes -= Number(r.size)) < 0 || --count < 0) this.dropFile(String(r.id));
  }
  /** Every dropped file, with those uploaded before `before` that no message took, which are dropped now. */
  droppedFiles(before: number): string[] {
    this.#sql(`UPDATE files SET dropped = 1 WHERE message IS NULL AND at < ?`, before);
    return this.#sql(`SELECT id FROM files WHERE dropped = 1`).map((r) => String(r.id));
  }
  forgetFile(id: string): void {
    this.#sql(`DELETE FROM files WHERE id = ? AND dropped = 1`, id);
  }

  setRead(user: string, stream: string, id: string, n: number): void {
    this.#sql(`INSERT INTO reads (user, stream, last_id, last_n) VALUES (?, ?, ?, ?) ON CONFLICT (user, stream) DO UPDATE SET last_id = excluded.last_id, last_n = excluded.last_n WHERE excluded.last_n > reads.last_n`, user, stream, id, n);
  }
}
