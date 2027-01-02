import { NEW_NAME, QUOTE_CHARS, type Agent, type Attachment, type AuthorKind, type Category, type Channel, type Community, type Mention, type Message, type Pin, type Reaction, type State, type Thread } from "../../shared/community";

export type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The first channels, made with the community: #welcome (where new members land), #general, and #help, a forum. */
export const SEED = {
  welcome: { id: "welcome", name: "welcome", topic: "Start here.", adminsOnly: true, forum: false, tags: [] as string[] },
  general: { id: "general", name: "general", topic: "Talk about anything.", adminsOnly: false, forum: false, tags: [] as string[] },
  help: { id: "help", name: "help", topic: "Make a post to ask, and answer someone else's.", adminsOnly: false, forum: true, tags: ["question", "bug", "idea"] },
};
/** The same as they are kept, in their order. */
const FIRST = Object.values(SEED).map((c, pos) => ({ ...c, category: null, pos, slow: 0 }));
/** What a community from before 0.0.7 says of #help: a channel of messages there, and it stays one. */
const HELP_WAS = { topic: "Ask a question, and answer one.", welcome: "- **#help** is for questions: ask, and reply to answer one." };
const HELP_IS = "- **#help** is for questions: make a post to ask, and answer someone else's.";

/** The owner's first message, pinned in #welcome: what this place is, its channels, and how to ask for help. */
const WELCOME = `**Welcome.** This community is one file: everyone here is a member of it, and everything said here stays in it.

- **#welcome** is where new members land, and where the admins post news.
- **#general** is for talking about anything.
${HELP_IS}

New here? Say hello in #general.`;

function hasColumn(sql: Sql, table: string, column: string): boolean {
  return sql(`PRAGMA table_info(${table})`).some((c) => c.name === column);
}

/** A column an older file's table hasn't got; answers whether it was added now. */
function addColumn(sql: Sql, table: string, column: string, type: string): boolean {
  if (hasColumn(sql, table, column)) return false;
  sql(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  return true;
}

/**
 * A file Community 0.0.1 made: it had tables and columns for parts not built (its channels' `kind` NOT NULL with no
 * default, which a new channel's insert here leaves out), and #help as a forum. They go, so this code's writes fit
 * it; each step checks first, so an open cut off part way finishes at the next.
 */
function from001(sql: Sql): void {
  for (const table of ["threads", "reactions", "agents"]) sql(`DROP TABLE IF EXISTS ${table}`);
  // Its stream index named the thread column, which can't go while an index names it. initSchema makes it again.
  if (hasColumn(sql, "messages", "thread")) sql(`DROP INDEX IF EXISTS messages_stream`);
  const gone: [string, string[]][] = [["channels", ["kind", "slow_s", "tags_json"]], ["messages", ["thread", "mentions_json", "attachments_json"]], ["reads", ["mentions"]], ["members", ["kicked_at"]]];
  for (const [table, columns] of gone) for (const column of columns) if (hasColumn(sql, table, column)) sql(`ALTER TABLE ${table} DROP COLUMN ${column}`);
  // #help's topic and the pinned welcome, as 0.0.1 seeded them, say what 0.0.3's did; changed ones stay.
  sql(`UPDATE channels SET topic = ? WHERE id = ? AND topic = ?`, HELP_WAS.topic, SEED.help.id, "Ask a question: one post for each.");
  sql(`UPDATE messages SET text = ? WHERE id = 'welcome' AND text = ?`, WELCOME.replace(HELP_IS, HELP_WAS.welcome), WELCOME.replace(HELP_IS, "- **#help** is for questions: one post for each, and the answers under it."));
}

/** Creates and migrates the community's SQLite tables; answers whether `thread_list.suggested` was added now. */
export function initSchema(sql: Sql): boolean {
  sql(`CREATE TABLE IF NOT EXISTS community (one INTEGER PRIMARY KEY CHECK (one = 1), name TEXT NOT NULL, about TEXT NOT NULL, welcome_channel TEXT NOT NULL, created_at INTEGER NOT NULL)`);
  sql(`CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, pos INTEGER NOT NULL)`);
  sql(`CREATE TABLE IF NOT EXISTS channels (id TEXT PRIMARY KEY, name TEXT NOT NULL, topic TEXT NOT NULL, category TEXT, pos INTEGER NOT NULL, admins_only INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`);
  // n orders the messages: a stream reads its newest by it, and a read marker is the n of the newest one read.
  sql(`CREATE TABLE IF NOT EXISTS messages (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, channel TEXT NOT NULL, author_kind TEXT NOT NULL, author TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, edited_at INTEGER, reply_to TEXT, deleted INTEGER NOT NULL DEFAULT 0)`);
  sql(`CREATE TABLE IF NOT EXISTS pins (channel TEXT NOT NULL, message TEXT NOT NULL, by_ TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (channel, message))`);
  sql(`CREATE TABLE IF NOT EXISTS reads (user TEXT NOT NULL, stream TEXT NOT NULL, last_id TEXT NOT NULL, last_n INTEGER NOT NULL, PRIMARY KEY (user, stream))`);
  sql(`CREATE TABLE IF NOT EXISTS members (user TEXT PRIMARY KEY, admin INTEGER NOT NULL DEFAULT 0, joined_at INTEGER NOT NULL)`);
  // A file on a message, or uploaded for one (message NULL). done: its bytes are here. pos: its place on the message.
  // dropped: no longer anyone's; Files.sweep deletes its bytes, then this row.
  sql(`CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, message TEXT, pos INTEGER NOT NULL DEFAULT 0, author TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, w INTEGER, h INTEGER, at INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0, dropped INTEGER NOT NULL DEFAULT 0)`);
  sql(`CREATE INDEX IF NOT EXISTS files_message ON files (message, pos)`);
  from001(sql);
  sql(`CREATE INDEX IF NOT EXISTS messages_reply ON messages (reply_to)`);
  // What versions after 0.0.3 added. Never under a name from001 drops (threads, reactions, kicked_at...): 0.0.3 drops those on every
  // open too, so a file it opens again would lose what was in them.
  sql(`CREATE TABLE IF NOT EXISTS thread_list (id TEXT PRIMARY KEY, channel TEXT NOT NULL, root TEXT NOT NULL UNIQUE, title TEXT NOT NULL, by_ TEXT NOT NULL, at INTEGER NOT NULL, locked INTEGER NOT NULL DEFAULT 0, solved INTEGER NOT NULL DEFAULT 0, post_tags TEXT NOT NULL DEFAULT '[]')`);
  addColumn(sql, "messages", "thread_id", "TEXT");
  const titled = addColumn(sql, "thread_list", "suggested", "INTEGER NOT NULL DEFAULT 0");
  sql(`DROP INDEX IF EXISTS messages_stream`);
  sql(`CREATE INDEX IF NOT EXISTS messages_in ON messages (channel, thread_id, n)`);
  addColumn(sql, "channels", "post_tags", "TEXT NOT NULL DEFAULT '[]'");
  addColumn(sql, "channels", "forum", "INTEGER NOT NULL DEFAULT 0");
  sql(`CREATE TABLE IF NOT EXISTS reacted (message TEXT NOT NULL, emoji TEXT NOT NULL, user TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (message, emoji, user))`);
  // When someone last wrote in a channel in slow mode.
  sql(`CREATE TABLE IF NOT EXISTS slow_sends (user TEXT NOT NULL, channel TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user, channel))`);
  addColumn(sql, "channels", "slow", "INTEGER NOT NULL DEFAULT 0");
  addColumn(sql, "members", "removed_at", "INTEGER");
  // Who a message mentions (JSON, Mention), and each one's messages that do and that they haven't read.
  addColumn(sql, "messages", "mentioned", "TEXT NOT NULL DEFAULT '[]'");
  // The names of people a copy brought in speaks of, who may never have been on this file; and the parts of a copy on its
  // way in (part -1: it is all in).
  sql(`CREATE TABLE IF NOT EXISTS known_names (user TEXT PRIMARY KEY, name TEXT NOT NULL)`);
  sql(`CREATE TABLE IF NOT EXISTS copy_parts (copy TEXT NOT NULL, part INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (copy, part))`);
  sql(`CREATE TABLE IF NOT EXISTS unread_mentions (user TEXT NOT NULL, message TEXT NOT NULL, PRIMARY KEY (user, message))`);
  // The agents (`agents` is a name from001 drops), and each one's messages that mention it, by people. session: NULL
  // once it ended or has the community open no longer.
  sql(`CREATE TABLE IF NOT EXISTS agent_list (id TEXT PRIMARY KEY, session TEXT, name TEXT NOT NULL, provider TEXT NOT NULL, by_ TEXT NOT NULL, channels TEXT NOT NULL, mode TEXT NOT NULL, at INTEGER NOT NULL, ended_at INTEGER)`);
  sql(`CREATE TABLE IF NOT EXISTS agent_mentions (agent TEXT NOT NULL, message TEXT NOT NULL, PRIMARY KEY (agent, message))`);
  sql(`CREATE INDEX IF NOT EXISTS agent_mentions_message ON agent_mentions (message)`);
  // The changes a late command could undo (Saw): each thing's last one, its number and the page that made it
  // ('' for one that didn't say). The thing '' has the count, which never goes back.
  sql(`CREATE TABLE IF NOT EXISTS changed (what TEXT PRIMARY KEY, v INTEGER NOT NULL, page TEXT NOT NULL)`);
  addColumn(sql, "messages", "changed_v", "INTEGER NOT NULL DEFAULT 0");
  addColumn(sql, "messages", "changed_page", "TEXT NOT NULL DEFAULT ''");
  addColumn(sql, "messages", "quote", "TEXT");
  // An older build can still edit or delete a message without knowing about its quote.
  sql(`CREATE TRIGGER IF NOT EXISTS forget_quote AFTER UPDATE OF text ON messages
       WHEN OLD.text != NEW.text AND NEW.quote IS NOT NULL
       BEGIN UPDATE messages SET quote = NULL WHERE n = NEW.n; END`);
  return titled;
}

interface SeedTarget {
  isNew(): boolean;
  state(): Pick<State, "community" | "channels">;
  addChannel(c: Omit<Channel, "last">): void;
  addMessage(m: { id: string; channel: string; authorKind: AuthorKind; author: string; text: string; at: number }): number;
  setRead(user: string, stream: string, id: string, n: number): void;
}

export function isSeeded(sql: Sql): boolean {
  return sql(`SELECT 1 FROM community`).length > 0;
}

/**
 * Whether the file was left half made: a seed used to write its first rows on their own, and one that broke off left the
 * channels without the welcome. No message was ever written in such a file, which SQLite's count of the table's keys
 * tells apart from one whose welcome was deleted; and nobody has changed its name or its channels since. Its members say
 * nothing: opening it makes its owner one.
 */
export function isHalfSeeded(sql: Sql, store: Pick<SeedTarget, "isNew" | "state">): boolean {
  if (!store.isNew() || sql(`SELECT 1 FROM sqlite_sequence WHERE name = 'messages'`).length) return false;
  if (!isSeeded(sql)) return false;
  const { community, channels } = store.state();
  const asMade = (c: (typeof FIRST)[number]) => {
    const now: Record<string, unknown> | undefined = channels.find((x) => x.id === c.id);
    return !!now && Object.entries(c).every(([key, value]) => JSON.stringify(now[key]) === JSON.stringify(value));
  };
  return community.name === NEW_NAME && !community.about && FIRST.every(asMade);
}

function seedWelcome(sql: Sql, store: Pick<SeedTarget, "addMessage" | "setRead">, owner: string, now: number): void {
  const n = store.addMessage({ id: "welcome", channel: SEED.welcome.id, authorKind: "person", author: owner, text: WELCOME, at: now });
  sql(`INSERT INTO pins (channel, message, by_, at) VALUES (?, ?, ?, ?)`, SEED.welcome.id, "welcome", owner, now);
  store.setRead(owner, SEED.welcome.id, "welcome", n);
  sql(`INSERT OR IGNORE INTO members (user, admin, joined_at) VALUES (?, 0, ?)`, owner, now);
}

/** A new community: its first channels, and the owner's welcome pinned in #welcome, which they have read. All of it, or nothing: call it in a transaction. One left half made (halfSeeded) gets the rest. */
export function seedStore(sql: Sql, store: SeedTarget, owner: string, now: number): void {
  if (isHalfSeeded(sql, store)) return seedWelcome(sql, store, owner, now);
  if (isSeeded(sql)) return;
  sql(`INSERT INTO community (one, name, about, welcome_channel, created_at) VALUES (1, ?, '', ?, ?)`, NEW_NAME, SEED.welcome.id, now);
  for (const c of FIRST) store.addChannel({ ...c, at: now });
  seedWelcome(sql, store, owner, now);
}

export function communityOf(r: Record<string, unknown>): Community {
  return { name: String(r.name), about: String(r.about), welcome: String(r.welcome_channel), at: Number(r.created_at) };
}

export function categoryOf(r: Record<string, unknown>): Category {
  return { id: String(r.id), name: String(r.name), pos: Number(r.pos) };
}

export function channelOf(r: Record<string, unknown>): Channel {
  return {
    id: String(r.id),
    name: String(r.name),
    topic: String(r.topic),
    forum: Number(r.forum) === 1,
    tags: JSON.parse(String(r.post_tags)) as string[],
    category: r.category === null ? null : String(r.category),
    pos: Number(r.pos),
    adminsOnly: Number(r.admins_only) === 1,
    slow: Number(r.slow),
    at: Number(r.created_at),
  };
}

export function pinOf(r: Record<string, unknown>): Pin {
  return { channel: String(r.channel), message: String(r.message), by: String(r.by_), at: Number(r.at) };
}

export function agentOf(r: Record<string, unknown>): Agent {
  return {
    id: String(r.id),
    name: String(r.name),
    provider: String(r.provider),
    by: String(r.by_),
    channels: JSON.parse(String(r.channels)) as string[],
    mode: r.mode === "all" ? "all" : "mentions",
    at: Number(r.at),
    ...(r.ended_at !== null ? { endedAt: Number(r.ended_at) } : {}),
  };
}

/** Older titles are checked against their root before a change or a copy. */
export type StoredThread = Thread | (Omit<Thread, "suggested"> & { suggested: "unchecked" });

export function threadOf(r: Record<string, unknown>, last: Record<string, unknown> | undefined): StoredThread {
  return {
    id: String(r.id),
    channel: String(r.channel),
    root: String(r.root),
    title: String(r.title),
    ...(Number(r.suggested) === -1 ? { suggested: "unchecked" as const } : Number(r.suggested) === 1 ? { suggested: true as const } : {}),
    by: String(r.by_),
    at: Number(r.at),
    count: Number(last?.count ?? 0),
    ...(last ? { last: { id: String(last.id), n: Number(last.n), at: Number(last.at), author: String(last.author) } } : {}),
    locked: Number(r.locked) === 1,
    solved: Number(r.solved) === 1,
    tags: JSON.parse(String(r.post_tags)) as string[],
  };
}

export function fileOf(r: Record<string, unknown>) {
  return { name: String(r.name), type: String(r.type), size: Number(r.size), author: String(r.author), message: r.message === null ? null : String(r.message), done: Number(r.done) === 1, dropped: Number(r.dropped) === 1 };
}

/** A message with the one it answers, its reactions in the order they came (JSON: [[emoji, user], ...]) and its files (JSON), for messageOf. */
export const SELECT = `SELECT m.n, m.id, m.channel, m.thread_id, m.author_kind, m.author, m.text, m.at, m.edited_at, m.reply_to, m.mentioned, m.deleted, (SELECT json_group_array(json_array(x.emoji, x.user)) FROM (SELECT emoji, user FROM reacted WHERE message = m.id ORDER BY at, rowid) x) AS reacted, (SELECT json_group_array(json_object('id', f.id, 'name', f.name, 'type', f.type, 'size', f.size, 'w', f.w, 'h', f.h)) FROM (SELECT * FROM files WHERE message = m.id ORDER BY pos) f) AS files, (SELECT count(*) FROM files WHERE message = r.id) AS r_files, r.author AS r_author, r.author_kind AS r_kind, r.quote AS r_quote, CASE WHEN r.quote IS NULL AND r.deleted = 0 THEN r.text END AS r_source, r.deleted AS r_deleted FROM messages m LEFT JOIN messages r ON r.id = m.reply_to`;

export function messageOf(r: Record<string, unknown>): Message {
  const kind = (v: unknown): AuthorKind => (v === "agent" || v === "system" ? v : "person");
  const replyTo = r.reply_to === null ? undefined : String(r.reply_to);
  // Pages that predate source still have a short preview until the quote is saved.
  const source = r.r_quote === null && r.r_source != null ? String(r.r_source) : undefined;
  const reactions: Reaction[] = [];
  for (const [emoji, user] of JSON.parse(String(r.reacted)) as [string, string][]) {
    const one = reactions.find((x) => x.emoji === emoji);
    if (one) one.users.push(user);
    else reactions.push({ emoji, users: [user] });
  }
  const mentions = JSON.parse(String(r.mentioned)) as Mention[];
  const files = (JSON.parse(String(r.files)) as (Attachment & { w: number | null; h: number | null })[]).map(({ w, h, ...f }): Attachment => (w && h ? { ...f, w, h } : f));
  return {
    id: String(r.id),
    n: Number(r.n),
    channel: String(r.channel),
    ...(r.thread_id !== null ? { thread: String(r.thread_id) } : {}),
    authorKind: kind(r.author_kind),
    author: String(r.author),
    text: String(r.text),
    at: Number(r.at),
    ...(r.edited_at !== null ? { editedAt: Number(r.edited_at) } : {}),
    ...(replyTo !== undefined
      ? {
          replyTo,
          reply:
            r.r_author === null || Number(r.r_deleted) === 1
              ? { id: replyTo, author: r.r_author === null ? "" : String(r.r_author), authorKind: kind(r.r_kind), text: "", deleted: true as const }
              : { id: replyTo, author: String(r.r_author), authorKind: kind(r.r_kind), ...(source === undefined ? { text: String(r.r_quote) } : { source, text: [...source.slice(0, 2 * QUOTE_CHARS)].slice(0, QUOTE_CHARS).join("") }), ...(Number(r.r_files) ? { files: Number(r.r_files) } : {}) },
        }
      : {}),
    ...(reactions.length ? { reactions } : {}),
    ...(files.length ? { files } : {}),
    ...(mentions.length ? { mentions } : {}),
    ...(Number(r.deleted) === 1 ? { deleted: true as const } : {}),
  };
}
