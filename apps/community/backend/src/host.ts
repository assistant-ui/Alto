// Community's Statewire host: one community's channels, messages and members for its pages, their commands, and the
// MCP server agents use, all one instance, served by @alto-os/sdk/statewire's statewireFile (communityHost). Everything
// lives in the file's SQLite (Store); the state is what every page shows, read from there when the host is built and
// kept in step by each command.
//
//   State      community.ts State: the community, its categories and channels (each with its newest message), its
//              members (Alto's people, with the file's admin list), who is here now, pins, read markers, unread
//              mentions, its agents, and who was removed. A page receives only its own person's markers, mentions and
//              agent sessions, and only the owner's receives the removed: the host's read filter (`filter`) picks them
//              out for each attach.
//   Documents  [<channel or thread id>] (keyed, STREAM_PROTOCOL): a stream's newest STREAM_SIZE messages (community.ts
//              Stream). The page asks for the channel it shows, and the thread beside it, with view, which includes them
//              for that attach and drops the ones before; older ones come from history, which answers and keeps nothing.
//   Tools      channels {}                              anyone on the file: the channels, in the sidebar's order
//              members {}                               anyone: who is in the community, and their role
//              read { channel, thread?, before?, upTo?, limit? }  anyone: a channel's or a thread's messages, newest
//                                                       last; a forum's posts
//              file { id }                              anyone: a file on a message (its bytes)
//              send { channel, thread?, text, replyTo?, id? }  owner, editors: a message; answers its id
//              edit { id, text }                        its author: new words for their message
//              delete { id }                            its author: their message goes ("Message deleted" if a
//                                                       reply quotes it)
//              react { id, emoji, on? }                 owner, editors: an emoji on a message, or off it again
//              thread { message, title }                owner, editors: a thread from a channel's message; answers its id
//              post.solve { thread }                    a post's author, or an agent they mention in it: marks it solved
//              export {}                                anyone but an agent: the whole community as one JSON document (copy.ts)
//   Events     message, post                            to each agent that hears it: where it is, never its words
//              bound                                    to an agent: its channels and rules, as it is added or changed
//
// Roles sit on Alto's: Alto's owner is the owner; an editor is a member, or an admin once the owner makes them one (the
// file's admin list); a viewer is a guest, who reads and writes nothing. The owner and admins make, change, order and
// delete channels and categories, post where only admins may, delete anyone's message, pin, lock threads, and remove
// people. A call through MCP is a member's at most, whoever's it is. Alto tells the file who joins and leaves
// (its LiveWorker's onAccess, handed over by Heard), which shows as a line in the welcome channel.
//
// Someone removed (kick) is refused from then on: the LiveWorker's doors answer them 403 (index.ts), and the pages they
// have open are ended here. Only the owner can take them off the file itself, so the owner's page does that when it
// next sees them in `removed`; until the owner lets them back in, being on the file again changes nothing.
//
// An agent is one agent session, added by the owner or an admin from their page (agentAdd). A call its session relays
// (Alto's caller().session) is the agent's, never its person's: it is recorded so, and reaches, for reads, writes and
// events alike, only the agent's channels, their threads, and where a person's message mentions it (`reaches`). A
// session that is no agent here, or no more, reaches nothing. Events name a message and leave out its words, which the
// agent reads: so none that was deleted or changed meanwhile gets to it. What agents write reaches no agent, so no two
// set each other off. An agent ends with its session (the LiveWorker's onSessionEnded), as it is removed, or once the
// person who added it can't write here any more.
//
// A message's files are uploaded first (files.ts), then named by the send that puts them on it.
//
// Ids come from whoever writes, so a command sent twice adds nothing. Hooks come from "react", which this package's
// build (apps/static-app.vite.ts) and scripts/app-stub.mjs read as tap's react-shim.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type AltoClaims, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { getStateHost, readFilter, StatewireReject, useOnConnect, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { useEffect, useState } from "react";
import { tool, toolResult, useMcpEvent, useMcpServer } from "statewire/mcp";
import { AGENT_ID, AGENT_RULES, agentName, channelName, ID, LIMITS, moveChannel, place, siblings as inOrder, SLOW, STREAM_PROTOCOL, STREAM_SIZE, suggestedTitle, type Agent, type Attachment, type AuthorKind, type Category, type Channel, type Community, type Member, type Mention, type Message, type Pin, type Reaction, type Removed, type Role, type Saw, type State, type Stream, type Thread } from "../../shared/community";
import { PARTS_CHARS, type CopyPart } from "../../shared/copy-format";
import { BadCopy, copyOf, Import } from "./copy";
import type { Files } from "./files";
import { EVERYONE, EVERYONE_NAME, mentionsIn } from "../../shared/mentions";

export type { State };
type ChannelSettings = { topic?: string; adminsOnly?: boolean; slow?: number; tags?: string[] };
export type Commands = {
  me(): { id: string; now: number };
  view(stream: string, thread?: string): Record<string, never>;
  seen(stream: string, id: string): { n: number };
  history(stream: string, before: string, limit?: number): Stream;
  message(id: string): Message | null;
  send(channel: string, id: string, text: string, replyTo?: string | null, files?: string[], thread?: string): { id: string };
  discard(file: string): Record<string, never>;
  edit(id: string, text: string, saw?: Saw): { id: string };
  delete(id: string, saw?: Saw): { deleted: string };
  react(id: string, emoji: string, on: boolean): { id: string };
  pin(id: string, on: boolean, saw?: Saw): { id: string };
  pinned(channel: string): Message[];
  threadNew(id: string, message: string, title: string | null, saw?: Saw): { id: string };
  postNew(id: string, channel: string, title: string, tags: string[], text: string, saw?: Saw): { id: string };
  threadEdit(id: string, changes: { title?: string; tags?: string[]; locked?: boolean; solved?: boolean }, saw?: Saw): { id: string };
  communityEdit(changes: { name?: string; about?: string }, saw?: Saw): Record<string, never>;
  channelNew(id: string, name: string, category: string | null, forum?: boolean, settings?: ChannelSettings, saw?: Saw): { id: string };
  channelEdit(id: string, changes: ChannelSettings & { name?: string }, saw?: Saw): { id: string };
  /** `after`, here and in categoryMove: the one it was put after, null for none; where that is still there, it says the place, not `index`. */
  channelMove(id: string, category: string | null, index: number, saw?: Saw & { after?: string | null }): { id: string };
  channelDelete(id: string, saw?: Saw): { deleted: string };
  categoryNew(id: string, name: string, saw?: Saw): { id: string };
  categoryRename(id: string, name: string, saw?: Saw): { id: string };
  categoryMove(id: string, index: number, saw?: Saw & { after?: string | null }): { id: string };
  categoryDelete(id: string, saw?: Saw): { deleted: string };
  importPart(copy: string, at: number, part: CopyPart): Record<string, never>;
  importDone(copy: string, parts: number): Record<string, never>;
  agentAdd(id: string, session: string, agent: { name: string; provider: string; channels: string[]; mode: Agent["mode"] }): { id: string };
  agentEdit(id: string, changes: { channels?: string[]; mode?: Agent["mode"] }, saw?: Saw): { id: string };
  agentRemove(id: string): { id: string };
  agentsGone(sessions: string[]): Record<string, never>;
  setAdmin(user: string, on: boolean, saw?: Saw): { user: string };
  kick(user: string, saw?: Saw): { user: string };
  unkick(user: string, saw?: Saw): { user: string };
};

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** Someone Alto says is or was on the file (env.alto.people()): role null once they left or were removed. */
export type Person = { id: string; role: Role | null; name?: string; image?: string };

/** What Alto tells the file as someone's access changes (the LiveWorker's onAccess). */
export type AccessEvent = { type: "granted" | "role" | "revoked" | "left"; user: string; role?: Role };

/** The first channels, made with the community: #welcome (where new members land), #general, and #help, a forum. */
const SEED = {
  welcome: { id: "welcome", name: "welcome", topic: "Start here.", adminsOnly: true, forum: false, tags: [] as string[] },
  general: { id: "general", name: "general", topic: "Talk about anything.", adminsOnly: false, forum: false, tags: [] as string[] },
  help: { id: "help", name: "help", topic: "Make a post to ask, and answer someone else's.", adminsOnly: false, forum: true, tags: ["question", "bug", "idea"] },
};
/** The same as they are kept, in their order. */
const FIRST = Object.values(SEED).map((c, pos) => ({ ...c, category: null, pos, slow: 0 }));
const NEW_NAME = "New community";
/** What a community from before 0.0.7 says of #help: a channel of messages there, and it stays one. */
const HELP_WAS = { topic: "Ask a question, and answer one.", welcome: "- **#help** is for questions: ask, and reply to answer one." };
const HELP_IS = "- **#help** is for questions: make a post to ask, and answer someone else's.";

/** The owner's first message, pinned in #welcome: what this place is, its channels, and how to ask for help. */
const WELCOME = `**Welcome.** This community is one file: everyone here is a member of it, and everything said here stays in it.

- **#welcome** is where new members land, and where the admins post news.
- **#general** is for talking about anything.
${HELP_IS}

New here? Say hello in #general.`;

/** The community's file, in its SQLite: only what the commands read and write. A later part adds its own tables and columns. */
export class Store {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS community (one INTEGER PRIMARY KEY CHECK (one = 1), name TEXT NOT NULL, about TEXT NOT NULL, welcome_channel TEXT NOT NULL, created_at INTEGER NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, pos INTEGER NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS channels (id TEXT PRIMARY KEY, name TEXT NOT NULL, topic TEXT NOT NULL, category TEXT, pos INTEGER NOT NULL, admins_only INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`);
    // n orders the messages: a stream reads its newest by it, and a read marker is the n of the newest one read.
    sql(`CREATE TABLE IF NOT EXISTS messages (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, channel TEXT NOT NULL, author_kind TEXT NOT NULL, author TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, edited_at INTEGER, reply_to TEXT, deleted INTEGER NOT NULL DEFAULT 0)`);
    sql(`CREATE TABLE IF NOT EXISTS pins (channel TEXT NOT NULL, message TEXT NOT NULL, by_ TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (channel, message))`);
    sql(`CREATE TABLE IF NOT EXISTS reads (user TEXT NOT NULL, stream TEXT NOT NULL, last_id TEXT NOT NULL, last_n INTEGER NOT NULL, PRIMARY KEY (user, stream))`);
    sql(`CREATE TABLE IF NOT EXISTS members (user TEXT PRIMARY KEY, admin INTEGER NOT NULL DEFAULT 0, joined_at INTEGER NOT NULL)`);
    // A file on a message, or uploaded for one (message NULL). done: its bytes are here. pos: its place on the message.
    // dropped: no longer anyone's; files.ts sweep deletes its bytes, then this row.
    sql(`CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, message TEXT, pos INTEGER NOT NULL DEFAULT 0, author TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, w INTEGER, h INTEGER, at INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0, dropped INTEGER NOT NULL DEFAULT 0)`);
    sql(`CREATE INDEX IF NOT EXISTS files_message ON files (message, pos)`);
    this.#from001();
    sql(`CREATE INDEX IF NOT EXISTS messages_reply ON messages (reply_to)`);
    // What versions after 0.0.3 added. Never under a name #from001 drops (threads, reactions, kicked_at...): 0.0.3 drops those on every
    // open too, so a file it opens again would lose what was in them.
    sql(`CREATE TABLE IF NOT EXISTS thread_list (id TEXT PRIMARY KEY, channel TEXT NOT NULL, root TEXT NOT NULL UNIQUE, title TEXT NOT NULL, by_ TEXT NOT NULL, at INTEGER NOT NULL, locked INTEGER NOT NULL DEFAULT 0, solved INTEGER NOT NULL DEFAULT 0, post_tags TEXT NOT NULL DEFAULT '[]')`);
    this.#add("messages", "thread_id", "TEXT");
    const titled = this.#add("thread_list", "suggested", "INTEGER NOT NULL DEFAULT 0");
    sql(`DROP INDEX IF EXISTS messages_stream`);
    sql(`CREATE INDEX IF NOT EXISTS messages_in ON messages (channel, thread_id, n)`);
    this.#add("channels", "post_tags", "TEXT NOT NULL DEFAULT '[]'");
    this.#add("channels", "forum", "INTEGER NOT NULL DEFAULT 0");
    sql(`CREATE TABLE IF NOT EXISTS reacted (message TEXT NOT NULL, emoji TEXT NOT NULL, user TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (message, emoji, user))`);
    // When someone last wrote in a channel in slow mode.
    sql(`CREATE TABLE IF NOT EXISTS slow_sends (user TEXT NOT NULL, channel TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user, channel))`);
    this.#add("channels", "slow", "INTEGER NOT NULL DEFAULT 0");
    this.#add("members", "removed_at", "INTEGER");
    // Who a message mentions (JSON, community.ts Mention), and each one's messages that do and that they haven't read.
    this.#add("messages", "mentioned", "TEXT NOT NULL DEFAULT '[]'");
    // The names of people a copy brought in speaks of, who may never have been on this file; and the parts of a copy on its
    // way in (part -1: it is all in).
    sql(`CREATE TABLE IF NOT EXISTS known_names (user TEXT PRIMARY KEY, name TEXT NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS copy_parts (copy TEXT NOT NULL, part INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (copy, part))`);
    sql(`CREATE TABLE IF NOT EXISTS unread_mentions (user TEXT NOT NULL, message TEXT NOT NULL, PRIMARY KEY (user, message))`);
    // The agents (`agents` is a name #from001 drops), and each one's messages that mention it, by people. session: NULL
    // once it ended or has the community open no longer.
    sql(`CREATE TABLE IF NOT EXISTS agent_list (id TEXT PRIMARY KEY, session TEXT, name TEXT NOT NULL, provider TEXT NOT NULL, by_ TEXT NOT NULL, channels TEXT NOT NULL, mode TEXT NOT NULL, at INTEGER NOT NULL, ended_at INTEGER)`);
    sql(`CREATE TABLE IF NOT EXISTS agent_mentions (agent TEXT NOT NULL, message TEXT NOT NULL, PRIMARY KEY (agent, message))`);
    sql(`CREATE INDEX IF NOT EXISTS agent_mentions_message ON agent_mentions (message)`);
    // The changes a late command could undo (community.ts Saw): each thing's last one, its number and the page that made it
    // ('' for one that didn't say). The thing '' has the count, which never goes back.
    sql(`CREATE TABLE IF NOT EXISTS changed (what TEXT PRIMARY KEY, v INTEGER NOT NULL, page TEXT NOT NULL)`);
    this.#add("messages", "changed_v", "INTEGER NOT NULL DEFAULT 0");
    this.#add("messages", "changed_page", "TEXT NOT NULL DEFAULT ''");
    // Threads from before their title was known to be the suggested one: those whose title it is now.
    if (titled) for (const t of this.threads()) if (t.root !== t.id && suggestedTitle(this.message(t.root) ?? { text: "" }).startsWith(t.title)) this.setThread({ ...t, suggested: true });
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
    return this.#sql(`SELECT 1 FROM messages WHERE ${where} = ? AND deleted = 0 AND author_kind != 'system' AND ((n > ? AND id NOT IN (SELECT value FROM json_each(?))) OR (changed_v > ? AND changed_page != ?)) LIMIT 1`, id, n ?? none, JSON.stringify(Array.isArray(own) ? own : []), v ?? none, String(page)).length > 0;
  }

  #has(table: string, column: string): boolean {
    return this.#sql(`PRAGMA table_info(${table})`).some((c) => c.name === column);
  }
  /** A column an older file's table hasn't got; answers whether it was added now. */
  #add(table: string, column: string, type: string): boolean {
    if (this.#has(table, column)) return false;
    this.#sql(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    return true;
  }

  /**
   * A file Community 0.0.1 made: it had tables and columns for parts not built (its channels' `kind` NOT NULL with no
   * default, which a new channel's insert here leaves out), and #help as a forum. They go, so this code's writes fit
   * it; each step checks first, so an open cut off part way finishes at the next.
   */
  #from001(): void {
    const sql = this.#sql;
    for (const table of ["threads", "reactions", "agents"]) sql(`DROP TABLE IF EXISTS ${table}`);
    // Its stream index named the thread column, which can't go while an index names it. The constructor makes it again.
    if (this.#has("messages", "thread")) sql(`DROP INDEX IF EXISTS messages_stream`);
    const gone: [string, string[]][] = [["channels", ["kind", "slow_s", "tags_json"]], ["messages", ["thread", "mentions_json", "attachments_json"]], ["reads", ["mentions"]], ["members", ["kicked_at"]]];
    for (const [table, columns] of gone) for (const column of columns) if (this.#has(table, column)) sql(`ALTER TABLE ${table} DROP COLUMN ${column}`);
    // #help's topic and the pinned welcome, as 0.0.1 seeded them, say what 0.0.3's did; changed ones stay.
    sql(`UPDATE channels SET topic = ? WHERE id = ? AND topic = ?`, HELP_WAS.topic, SEED.help.id, "Ask a question: one post for each.");
    sql(`UPDATE messages SET text = ? WHERE id = 'welcome' AND text = ?`, WELCOME.replace(HELP_IS, HELP_WAS.welcome), WELCOME.replace(HELP_IS, "- **#help** is for questions: one post for each, and the answers under it."));
  }

  seeded(): boolean {
    return this.#sql(`SELECT 1 FROM community`).length > 0;
  }

  /**
   * Whether the file was left half made: a seed used to write its first rows on their own, and one that broke off left the
   * channels without the welcome. No message was ever written in such a file, which SQLite's count of the table's keys
   * tells apart from one whose welcome was deleted; and nobody has changed its name or its channels since. Its members say
   * nothing: opening it makes its owner one.
   */
  halfSeeded(): boolean {
    if (!this.isNew() || this.#sql(`SELECT 1 FROM sqlite_sequence WHERE name = 'messages'`).length) return false;
    if (!this.seeded()) return false;
    const { community, channels } = this.state();
    const asMade = (c: (typeof FIRST)[number]) => {
      const now: Record<string, unknown> | undefined = channels.find((x) => x.id === c.id);
      return !!now && Object.entries(c).every(([key, value]) => JSON.stringify(now[key]) === JSON.stringify(value));
    };
    return community.name === NEW_NAME && !community.about && FIRST.every(asMade);
  }

  /** A new community: its first channels, and the owner's welcome pinned in #welcome, which they have read. All of it, or nothing: call it in a transaction. One left half made (halfSeeded) gets the rest. */
  seed(owner: string, now: number): void {
    if (this.halfSeeded()) return this.#welcome(owner, now);
    if (this.seeded()) return;
    this.#sql(`INSERT INTO community (one, name, about, welcome_channel, created_at) VALUES (1, ?, '', ?, ?)`, NEW_NAME, SEED.welcome.id, now);
    for (const c of FIRST) this.addChannel({ ...c, at: now });
    this.#welcome(owner, now);
  }

  #welcome(owner: string, now: number): void {
    const n = this.addMessage({ id: "welcome", channel: SEED.welcome.id, authorKind: "person", author: owner, text: WELCOME, at: now });
    this.#sql(`INSERT INTO pins (channel, message, by_, at) VALUES (?, ?, ?, ?)`, SEED.welcome.id, "welcome", owner, now);
    this.setRead(owner, SEED.welcome.id, "welcome", n);
    this.#sql(`INSERT OR IGNORE INTO members (user, admin, joined_at) VALUES (?, 0, ?)`, owner, now);
  }

  community(): Community {
    const [r] = this.#sql(`SELECT name, about, welcome_channel, created_at FROM community`);
    return { name: String(r!.name), about: String(r!.about), welcome: String(r!.welcome_channel), at: Number(r!.created_at) };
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

  state(people: Person[] = []): State {
    const categories = this.#sql(`SELECT id, name, pos FROM categories ORDER BY pos`).map((r) => ({ id: String(r.id), name: String(r.name), pos: Number(r.pos) }));
    const channels = this.#sql(`SELECT id, name, topic, forum, post_tags, category, pos, admins_only, slow, created_at FROM channels ORDER BY pos`).map((r) => this.#withLast({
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
    }));
    const pins = this.#sql(`SELECT channel, message, by_, at FROM pins ORDER BY at`).map((r) => ({ channel: String(r.channel), message: String(r.message), by: String(r.by_), at: Number(r.at) }));
    const reads: State["reads"] = {};
    for (const r of this.#sql(`SELECT user, stream, last_n FROM reads`)) (reads[String(r.user)] ??= {})[String(r.stream)] = Number(r.last_n);
    return { community: this.community(), categories, channels, threads: this.threads(), members: this.members(people), agents: this.agents(), sessions: this.sessions(), pins, reads, mentions: this.unread(), here: [], removed: this.removed(people), touched: [], isNew: this.isNew(), v: this.v };
  }

  agents(): Agent[] {
    return this.#sql(`SELECT id, name, provider, by_, channels, mode, at, ended_at FROM agent_list ORDER BY at`).map((r) => ({
      id: String(r.id),
      name: String(r.name),
      provider: String(r.provider),
      by: String(r.by_),
      channels: JSON.parse(String(r.channels)) as string[],
      mode: r.mode === "all" ? "all" : "mentions",
      at: Number(r.at),
      ...(r.ended_at !== null ? { endedAt: Number(r.ended_at) } : {}),
    }));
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
  threads(id?: string): Thread[] {
    // SQLite takes the bare columns (id, at, author) from the row max() picked.
    const said = new Map(this.#sql(`SELECT m.thread_id AS t, sum(m.deleted = 0 AND m.id != l.root) AS count, max(m.n) AS n, m.id, m.at, m.author FROM thread_list l JOIN messages m ON m.channel = l.channel AND m.thread_id = l.id ${id === undefined ? "" : "WHERE l.id = ?"} GROUP BY m.thread_id`, ...(id === undefined ? [] : [id])).map((r) => [String(r.t), r]));
    return this.#sql(`SELECT id, channel, root, title, suggested, by_, at, locked, solved, post_tags FROM thread_list ${id === undefined ? "ORDER BY at" : "WHERE id = ?"}`, ...(id === undefined ? [] : [id])).map((r) => {
      const last = said.get(String(r.id));
      return {
        id: String(r.id),
        channel: String(r.channel),
        root: String(r.root),
        title: String(r.title),
        ...(Number(r.suggested) === 1 ? { suggested: true as const } : {}),
        by: String(r.by_),
        at: Number(r.at),
        count: Number(last?.count ?? 0),
        ...(last ? { last: { id: String(last.id), n: Number(last.n), at: Number(last.at), author: String(last.author) } } : {}),
        locked: Number(r.locked) === 1,
        solved: Number(r.solved) === 1,
        tags: JSON.parse(String(r.post_tags)) as string[],
      };
    });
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
    this.#sql(`DELETE FROM unread_mentions WHERE user = ? AND message IN (SELECT id FROM messages WHERE coalesce(thread_id, channel) = ? AND n <= ?)`, user, stream, n);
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
    this.#sql(`UPDATE files SET message = NULL, dropped = 1 WHERE message IN (SELECT id FROM messages WHERE thread_id = ?)`, id);
    this.#sql(`DELETE FROM reacted WHERE message IN (SELECT id FROM messages WHERE thread_id = ?)`, id);
    for (const table of ["unread_mentions", "agent_mentions"]) this.#sql(`DELETE FROM ${table} WHERE message IN (SELECT id FROM messages WHERE thread_id = ?)`, id);
    this.#sql(`DELETE FROM messages WHERE thread_id = ?`, id);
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
  addMessage(m: { id: string; channel: string; thread?: string; authorKind: AuthorKind; author: string; text: string; at: number; replyTo?: string; files?: string[]; mentions?: Mention[] }): number {
    const [r] = this.#sql(`INSERT INTO messages (id, channel, thread_id, author_kind, author, text, at, reply_to, mentioned) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING n`, m.id, m.channel, m.thread ?? null, m.authorKind, m.author, m.text, m.at, m.replyTo ?? null, JSON.stringify(m.mentions ?? []));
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
    const root = thread && thread.root !== thread.id ? this.message(thread.root) : undefined;
    return { messages: rows.slice(0, limit).reverse().map(messageOf), more: rows.length > limit, ...(root ? { root } : {}) };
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
    this.#sql(`UPDATE messages SET text = ?, mentioned = ?, edited_at = ?, changed_v = ?, changed_page = ? WHERE id = ?`, text, JSON.stringify(mentions), at, this.#count(), page, id);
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
    if (this.#sql(`SELECT 1 FROM messages WHERE reply_to = ?1 UNION ALL SELECT 1 FROM thread_list WHERE root = ?1 LIMIT 1`, id).length) this.#sql(`UPDATE messages SET text = '', mentioned = '[]', deleted = 1, edited_at = NULL WHERE id = ?`, id);
    else this.#sql(`DELETE FROM messages WHERE id = ?`, id);
  }

  /** An upload's row, from before its bytes are here (again, if it is sent again). */
  addFile(f: Attachment & { author: string; at: number }): void {
    this.#sql(`INSERT OR REPLACE INTO files (id, author, name, type, size, w, h, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, f.id, f.author, f.name, f.type, f.size, f.w ?? null, f.h ?? null, f.at);
  }
  file(id: string): { name: string; type: string; size: number; author: string; message: string | null; done: boolean; dropped: boolean } | undefined {
    const [r] = this.#sql(`SELECT name, type, size, author, message, done, dropped FROM files WHERE id = ?`, id);
    return r && { name: String(r.name), type: String(r.type), size: Number(r.size), author: String(r.author), message: r.message === null ? null : String(r.message), done: Number(r.done) === 1, dropped: Number(r.dropped) === 1 };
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

/** A message with the one it answers, its reactions in the order they came (JSON: [[emoji, user], ...]) and its files (JSON), for messageOf. */
const SELECT = `SELECT m.n, m.id, m.channel, m.thread_id, m.author_kind, m.author, m.text, m.at, m.edited_at, m.reply_to, m.mentioned, m.deleted, (SELECT json_group_array(json_array(x.emoji, x.user)) FROM (SELECT emoji, user FROM reacted WHERE message = m.id ORDER BY at, rowid) x) AS reacted, (SELECT json_group_array(json_object('id', f.id, 'name', f.name, 'type', f.type, 'size', f.size, 'w', f.w, 'h', f.h)) FROM (SELECT * FROM files WHERE message = m.id ORDER BY pos) f) AS files, (SELECT count(*) FROM files WHERE message = r.id) AS r_files, r.author AS r_author, r.author_kind AS r_kind, r.text AS r_text, r.deleted AS r_deleted FROM messages m LEFT JOIN messages r ON r.id = m.reply_to`;

/** How much of a message a reply quotes. */
const QUOTE_CHARS = 140;

function messageOf(r: Record<string, unknown>): Message {
  const kind = (v: unknown): AuthorKind => (v === "agent" || v === "system" ? v : "person");
  const replyTo = r.reply_to === null ? undefined : String(r.reply_to);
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
              : { id: replyTo, author: String(r.r_author), authorKind: kind(r.r_kind), text: [...String(r.r_text)].slice(0, QUOTE_CHARS).join(""), ...(Number(r.r_files) ? { files: Number(r.r_files) } : {}) },
        }
      : {}),
    ...(reactions.length ? { reactions } : {}),
    ...(files.length ? { files } : {}),
    ...(mentions.length ? { mentions } : {}),
    ...(Number(r.deleted) === 1 ? { deleted: true as const } : {}),
  };
}

/**
 * What the platform tells the file (Community's onAccess and onSessionEnded), handed to the host: each waits until the host listens, and
 * tell() settles once the host acted on it (or failed to: the platform then tells it again).
 */
export class Heard<T> {
  #listener?: (event: T) => unknown;
  #waiting: { event: T; done: () => void; fail: (e: unknown) => void }[] = [];

  tell(event: T): Promise<void> {
    return new Promise((done, fail) => {
      this.#waiting.push({ event, done, fail });
      this.#flush();
    });
  }

  listen(fn: (event: T) => unknown): () => void {
    this.#listener = fn;
    this.#flush();
    return () => {
      if (this.#listener === fn) this.#listener = undefined;
    };
  }

  #flush() {
    const fn = this.#listener;
    if (!fn) return;
    for (const w of this.#waiting.splice(0)) Promise.resolve().then(() => fn(w.event)).then(() => w.done(), w.fail);
  }
}

/** The file as the host reads and writes it. Community (index.ts) gives it. */
interface CommunityFile {
  store: Store;
  /** Who is or was on the file, as Alto has them now (env.alto.people()). */
  people: () => Promise<Person[]>;
  /** Alto's word that someone's access changed (Community's onAccess), which the host acts on. */
  access: Heard<AccessEvent>;
  /** Alto's word that an agent session that had the file open ended (Community's onSessionEnded): its id. */
  sessionEnds: Heard<string>;
  /** The file's events (@alto-os/sdk/statewire's fileEvents), which agents hear. */
  events: FileEvents;
  /** The bytes of the files on messages. */
  files: Files;
  /** Runs `fn` as one change to the file: all of it, or, if it throws, nothing. */
  atomic: <T>(fn: () => T) => T;
}

/** The largest community the export tool answers whole: it is in memory a few times over on its way out. */
const TOOL_CHARS = 2 * 1024 * 1024;

/** How many unanswered messages channels names to an agent. */
const UNANSWERED = 20;

/** Base64 of `bytes`, in chunks: one call takes only so many arguments. */
function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const reject = (message: string, code: string): never => {
  throw new StatewireReject(message, { code });
};

/** What a caller is in the community: by their Alto role, and the file's admin list for an editor. */
type Rank = "owner" | "admin" | "member" | "guest";

/** One emoji, whole: a flag, a family or a skin tone is one too. */
export const EMOJI = new RegExp("^\\p{RGI_Emoji}$", "v");

/** Seconds, as a person reads them: "12 s", "2 min". */
const wait = (s: number) => (s < 60 ? `${s} s` : `${Math.ceil(s / 60)} min`);

/** Where an event's message is, as every one names it. `session`: whose event it is, so the filter can tell. */
const PLACE = {
  session: { type: "string", description: "Your session's id." },
  channel: { type: "string", description: "The channel's id." },
  at: { type: "integer", description: "When it was written (ms)." },
  mentionsYou: { type: "boolean" },
} as const;

/** The agent session that relayed a call, or opened a subscription, if one did (Alto's caller().session): its id. */
const sessionOf = (who: { claims: unknown }): string | undefined => (who.claims as AltoClaims | undefined)?.session?.id;

/** What a system message says of the person it is about. */
const HAPPENED: Record<string, string> = { removed: "was removed", imported: "brought this community in from a copy" };

const CommunityHost = resource((file: CommunityFile) => {
  const [state] = useStatewireState<State>(() => file.store.state());
  /** The streams some attach has asked for: their documents stay mounted and follow every change. */
  const [mounted] = useState(() => new Set<string>());
  /** One read filter per person (and whether they own the file), kept: its identity is what their attaches share. */
  const [filters] = useState(() => new Map<string, StatewireHost.Filter>());
  /** The pages somebody is at, and who: each says so as it attaches. */
  const [at] = useState(() => new Map<StatewireHost.Attach, string>());
  /** Each person's open pages, by connection: what ends when they are removed. */
  const [open] = useState(() => new Map<string, Map<string, StatewireHost.Attach | undefined>>());

  const rankOf = (ctx: StatewireHost.Ctx): Rank => {
    const roles = (ctx.caller.claims as AltoClaims).roles;
    if (!canWrite(roles)) return "guest";
    // Through MCP, a member, whoever's call it is.
    if (ctx.caller.connection?.endpoint === "mcp") return "member";
    if (roles.includes("owner")) return "owner";
    return state.members.some((m) => m.id === ctx.caller.auth && m.admin) ? "admin" : "member";
  };
  const isAdmin = (ctx: StatewireHost.Ctx) => {
    const rank = rankOf(ctx);
    return rank === "owner" || rank === "admin";
  };
  const admin = (ctx: StatewireHost.Ctx, what: string) => {
    if (!isAdmin(ctx)) reject(`Only the owner and admins ${what}.`, "forbidden");
  };
  /** The agent a call is from, or none for a person's own. A session that is no agent here is refused, whoever's it is. */
  const agentOf = (caller: StatewireHost.Caller): Agent | undefined => {
    const session = sessionOf(caller);
    if (session === undefined) return undefined;
    const id = file.store.agentIn(session, String(caller.auth));
    return state.agents.find((a) => a.id === id) ?? reject("Your session is no agent in this community, or no more. The owner or an admin adds it there: Add an agent, in a channel's menu.", "not-added");
  };
  /** Whether an agent reaches a channel, or a thread of it: one of its own, or where a person's message mentions it. */
  const reaches = (a: Agent, channel: string, thread?: string) => a.channels.includes(channel) || file.store.named(a.id).some((n) => n.channel === channel && n.thread === (thread ?? null));
  /** Refuses an agent's call where it doesn't reach. */
  const within = (caller: StatewireHost.Caller, channel: string, thread?: string) => {
    const a = agentOf(caller);
    if (a && !reaches(a, channel, thread)) reject("You reach only your own channels and where someone mentions you. channels lists them.", "out-of-reach");
  };
  /** Who a call writes as, once they may: an agent as itself, never as its person. */
  const writer = (ctx: StatewireHost.Ctx, what: string): { id: string; kind: "person" | "agent" } => {
    if (!canWrite(ctx)) reject(`Guests read the community; only members ${what}.`, "forbidden");
    // Removed after the LiveWorker's door let this call in (index.ts).
    if (file.store.isRemoved(String(ctx.caller.auth))) reject("You were removed from this community.", "removed");
    const a = agentOf(ctx.caller);
    return a ? { id: a.id, kind: "agent" } : { id: String(ctx.caller.auth), kind: "person" };
  };
  /** `what` changed (Store.note), by the page that sent this. */
  const note = (saw: Saw | undefined, ...what: string[]) => {
    for (const w of what) file.store.note(w, typeof saw?.page === "string" ? saw.page : "");
    state.v = file.store.v;
  };
  /** Refuses a command that comes after somebody else changed `what`. A page from before Saw, and an agent, name nothing, and theirs goes. */
  const unchanged = (saw: Saw | undefined, what: string, why: string) => {
    if (saw && file.store.changedSince(what, saw)) reject(why, "changed");
  };
  /** As `unchanged`, for a change to several parts of `what`: it names every one somebody else changed, as the next try goes over all of them. `one`: the sentence for one alone. */
  const unchangedParts = <P extends string>(saw: Saw | undefined, what: string, parts: P[], names: Record<P, string>, one: (part: P) => string) => {
    const held = saw ? parts.filter((part) => file.store.changedSince(`${what}:${part}`, saw)) : [];
    if (held.length) reject(held.length === 1 ? one(held[0]!) : `Someone changed its ${new Intl.ListFormat("en").format(held.map((part) => names[part]))} since, so they stay.`, "changed");
    note(saw, ...parts.map((part) => `${what}:${part}`));
  };
  /** When each open page connected. */
  const [since] = useState(() => new Map<string, number>());
  /** How old a press may be before what others wrote meanwhile counts. */
  const LATE_MS = 10_000;
  /**
   * Whether a delete comes long after it was pressed: kept while the connection was gone, or slower than any line is. Only
   * then newer words hold it back; otherwise nobody could delete a channel that someone keeps writing in.
   */
  const isLate = (ctx: StatewireHost.Ctx, saw: Saw | undefined): saw is Saw =>
    typeof saw?.at === "number" && (Date.now() - saw.at > LATE_MS || saw.at < (since.get(ctx.caller.connection?.id ?? "") ?? 0));

  /** Refuses someone who may not write in `c`, whoever's turn it is. */
  const mayPost = (ctx: StatewireHost.Ctx, c: Channel) => {
    if (c.adminsOnly && !isAdmin(ctx)) reject(`Only the owner and admins post in #${c.name}.`, "admins-only");
  };
  /** Refuses a new message in `c` by `user` who may not write there, or not yet. */
  const poster = (ctx: StatewireHost.Ctx, c: Channel, user: string) => {
    mayPost(ctx, c);
    if (!c.slow || isAdmin(ctx)) return;
    const left = Math.ceil((file.store.slowSend(user, c.id) + c.slow * 1000 - Date.now()) / 1000);
    if (left > 0) reject(`#${c.name} is in slow mode. You can write again in ${wait(left)}.`, "slow");
  };
  /** `user` wrote in `c`: slow mode counts from now. */
  const posted = (ctx: StatewireHost.Ctx, c: Channel, user: string) => {
    if (c.slow && !isAdmin(ctx)) file.store.setSlowSend(user, c.id, Date.now());
  };
  /** The message `id`, there and not deleted. */
  const messageOfId = (id: unknown): Message => {
    const m = (typeof id === "string" && file.store.message(id)) || reject("No such message.", "not-found");
    if (m.deleted) reject("This message was deleted.", "deleted");
    return m;
  };
  const checkId = (id: unknown, what: string): string => {
    if (typeof id !== "string" || !ID.test(id)) reject(`A ${what}'s id is 1 to 40 letters, digits, dashes or underscores.`, "bad-id");
    return id as string;
  };
  /** The channel `ref` names: its id, or its name with or without the #. */
  const channelOf = (ref: unknown): Channel => {
    const name = typeof ref === "string" ? channelName(ref.replace(/^#/, "")) : "";
    return state.channels.find((c) => c.id === ref) ?? state.channels.find((c) => c.name === name) ?? reject("No such channel here. channels lists them.", "not-found");
  };
  const threadOf = (id: unknown): Thread => state.threads.find((t) => t.id === id) ?? reject("No such thread or post here.", "not-found");
  /** The stream `ref` names: a thread by its id, else a channel (a thread's own has it as `channel`). */
  const streamOf = (ref: unknown): { id: string; channel: string; thread?: Thread } => {
    const thread = state.threads.find((t) => t.id === ref);
    if (thread) return { id: thread.id, channel: thread.channel, thread };
    const c = channelOf(ref);
    return { id: c.id, channel: c.id };
  };
  /** Tags as they are kept: trimmed, each once. `from`: the ones a post may have. */
  const tagsOf = (raw: unknown, from?: string[]): string[] => {
    if (!Array.isArray(raw) || raw.some((t) => typeof t !== "string")) reject("Tags are a list of words.", "bad-tags");
    const tags = [...new Set((raw as string[]).map((t) => t.trim()).filter(Boolean))];
    if (tags.length > LIMITS.tags) reject(`A forum has at most ${LIMITS.tags} tags.`, "full");
    if (tags.some((t) => [...t].length > LIMITS.tag)) reject(`A tag is at most ${LIMITS.tag} characters.`, "too-long");
    const no = from && tags.find((t) => !from.includes(t));
    if (no) reject(`This forum has no tag "${no}".`, "bad-tags");
    return tags;
  };
  const categoryOf = (id: unknown): Category => state.categories.find((c) => c.id === id) ?? reject("No such category here.", "not-found");
  /** A message's words; one with files needs none. */
  const words = (text: unknown, files: boolean): string => {
    if (typeof text !== "string" || (!text.trim() && !files)) reject("Write something first.", "empty");
    if ([...(text as string)].length > LIMITS.chars) reject(`A message is at most ${LIMITS.chars.toLocaleString("en")} characters.`, "too-long");
    return (text as string).trim();
  };
  /** The uploads a new message takes, checked: the sender's own, whole, and on no message yet. */
  const uploads = (ids: unknown, user: string): string[] => {
    if (ids == null) return [];
    if (!Array.isArray(ids) || new Set(ids).size !== ids.length) reject("files is a list of uploaded files' ids, each once.", "bad-files");
    const list = ids as unknown[];
    if (list.length > LIMITS.files) reject(`A message takes at most ${LIMITS.files} files.`, "too-many");
    for (const id of list) {
      const f = typeof id === "string" ? file.store.file(id) : undefined;
      if (!f?.done || f.dropped || f.message !== null || f.author !== user) reject("A file on this message isn't here any more. Attach it again.", "no-file");
    }
    return list as string[];
  };
  /** A channel's name as it is kept, checked: not empty, not too long, not another channel's. */
  const nameFor = (raw: unknown, self?: string): string => {
    const name = typeof raw === "string" ? channelName(raw) : "";
    if (!name) reject("A channel's name needs a letter or a digit.", "bad-name");
    if ([...name].length > LIMITS.name) reject(`A channel's name is at most ${LIMITS.name} characters.`, "bad-name");
    if (state.channels.some((c) => c.name === name && c.id !== self)) reject(`There is a #${name} already.`, "taken");
    return name;
  };
  const text = (raw: unknown, max: number, what: string, required = false): string => {
    if (typeof raw !== "string" || (required && !raw.trim())) reject(`${what} needs some words.`, "empty");
    const t = (raw as string).trim();
    if ([...t].length > max) reject(`${what} is at most ${max} characters.`, "too-long");
    return t;
  };

  /** Stream `id`'s document, read again from the file, for the attaches that include it. */
  const remount = (id: string) => {
    if (!mounted.has(id)) return;
    const { channel, thread } = streamOf(id);
    getStateHost(state)!.mount(STREAM_PROTOCOL, file.store.stream(channel, thread, undefined, STREAM_SIZE), { key: [id] });
  };
  const unmount = (id: string) => {
    if (mounted.delete(id)) getStateHost(state)!.unmount(STREAM_PROTOCOL, [id]);
  };
  /** Message `m` changed or went: its stream's document, those of threads that show it at their top, and pages that have it from further back. */
  const changed = (m: Message) => {
    remount(m.thread ?? m.channel);
    for (const id of file.store.threadsShowing(m.id)) remount(id);
    // After the documents: a page that hears of it has them as they are now.
    state.touched = [...state.touched.slice(-19), { id: m.id, stream: m.thread ?? m.channel, v: (state.touched.at(-1)?.v ?? 0) + 1 }];
  };
  /** A thread's count and newest message, after one came or went. */
  const recount = (id: string) => {
    const t = threadOf(id);
    const [now] = file.store.threads(id);
    t.count = now!.count;
    if (now!.last) t.last = now!.last;
    else delete t.last;
  };
  /** Their marker in a stream, moved on to message `n`. */
  const mark = (user: string, stream: string, id: string, n: number) => {
    file.store.setRead(user, stream, id, n);
    // Through the state each time: what `??=` answers is the plain object it set, whose changes no page would hear.
    state.reads[user] ??= {};
    state.reads[user]![stream] = Math.max(state.reads[user]![stream] ?? 0, n);
    if (!state.mentions[user]?.some((m) => m.stream === stream && m.n <= n)) return;
    file.store.readUnread(user, stream, n);
    unreadAgain(user);
  };
  /** Someone's unread mentions, read again from the file. */
  const unreadAgain = (user: string) => {
    const now = file.store.unread(user)[user];
    if (now) state.mentions[user] = now;
    else delete state.mentions[user];
  };
  /** After messages went: whoever had one of them unread. */
  const unreadGone = () => {
    const now = file.store.unread();
    for (const user of Object.keys(state.mentions)) if ((now[user]?.length ?? 0) !== state.mentions[user]!.length) unreadAgain(user);
  };
  /** Who `raw` mentions, written by the caller: people on the file, its agents, and everyone for an admin; `had` stay while they are written. */
  const mentioned = (ctx: StatewireHost.Ctx, raw: string, had: Mention[] = []): Mention[] =>
    mentionsIn(raw, [...(isAdmin(ctx) ? [{ id: EVERYONE, name: EVERYONE_NAME }] : []), ...state.members.filter((m) => m.role).map((m) => ({ id: m.id, name: m.name ?? m.id })), ...live().map((a) => ({ id: a.id, name: a.name })), ...had.map((m) => ({ id: m.id, name: m.as }))]);
  /**
   * Message `id` by `author` mentions these, and no one else: each who hasn't read past it has it to read. A page says so
   * once for a message, however often its words change.
   */
  const tell = (mentions: Mention[], id: string, author: string, stream: string, n: number) => {
    const all = mentions.some((m) => m.id === EVERYONE);
    const named = new Set(state.members.filter((m) => m.role && m.id !== author && (all || mentions.some((x) => x.id === m.id))).map((m) => m.id));
    const had = Object.keys(state.mentions).filter((user) => state.mentions[user]!.some((m) => m.id === id));
    for (const user of had.filter((u) => !named.has(u))) {
      file.store.dropUnread(user, id);
      unreadAgain(user);
    }
    for (const user of named) {
      if (had.includes(user) || (state.reads[user]?.[stream] ?? 0) >= n) continue;
      file.store.addUnread(user, id);
      unreadAgain(user);
    }
  };
  /** The agents that are here now. */
  const live = () => state.agents.filter((a) => a.endedAt === undefined);
  /**
   * What a person wrote (message `id`, or a new post's first) or changed reaches the agents that hear it, each through an
   * event of its own: one whose name is new in it, and as it is `fresh`, one that hears everything in the channel. A
   * mention of everyone is people's.
   */
  const hear = (mentions: Mention[], id: string, channel: string, thread: string | undefined, fresh?: "message" | "post") => {
    for (const a of live()) {
      const named = mentions.some((m) => m.id === a.id);
      const had = file.store.isNamed(a.id, id);
      if (named !== had) file.store.setNamed(a.id, id, named);
      if (!(named && !had) && !(fresh && a.mode === "all" && a.channels.includes(channel))) continue;
      const place = { session: state.sessions[a.by]![a.id]!, channel, at: Date.now(), mentionsYou: named };
      if (fresh === "post") file.events.emit("post", { ...place, thread: id });
      else file.events.emit("message", { ...place, ...(thread === undefined ? {} : { thread }), id });
    }
  };
  /** Tells an agent where it is and what it may do there. */
  const sayBound = (a: Agent) =>
    file.events.emit("bound", { session: state.sessions[a.by]![a.id]!, name: a.name, channels: a.channels.flatMap((id) => state.channels.filter((c) => c.id === id).map((c) => ({ id, name: c.name }))), hears: a.mode, rules: AGENT_RULES, at: a.at });
  /** An agent goes: refused from now on. `gone`: its session ended too, or has the community open no longer. */
  const endAgent = (a: Agent, gone = false) => {
    a.endedAt ??= Date.now();
    file.store.setAgent(a, gone);
    if (gone && state.sessions[a.by]) delete state.sessions[a.by]![a.id];
  };
  /** The channels an agent is given, checked. */
  const channelsFor = (raw: unknown): string[] => {
    if (!Array.isArray(raw) || !raw.length) reject("Pick at least one channel for it.", "no-channel");
    return [...new Set((raw as unknown[]).map((id) => state.channels.find((c) => c.id === id)?.id ?? reject("One of those channels is gone.", "not-found")))];
  };
  const modeFor = (raw: unknown): Agent["mode"] => (raw === "all" || raw === "mentions" ? raw : reject("An agent hears mentions, or all.", "bad-mode"));
  /** An id for a new thread: no channel's or thread's, since both name streams. */
  const freshStream = (id: string) => {
    if (state.channels.some((c) => c.id === id) || state.threads.some((t) => t.id === id)) reject("That id is taken. Send a new one.", "taken");
  };
  const roomForThread = () => {
    if (state.threads.length >= LIMITS.threads) reject(`A community has at most ${LIMITS.threads.toLocaleString("en")} threads and posts. Delete old posts first.`, "full");
  };
  /** A channel's newest message, after one came or went. */
  const relast = (c: Channel) => {
    const next = file.store.lastOf({ ...c });
    if (next.last) c.last = next.last;
    else delete c.last;
  };
  const siblings = (category: string | null) => inOrder(state.channels, category);
  /** Where `moved` goes in `list`: after the one it was put after, while that is there. */
  const indexIn = (list: { id: string }[], moved: { id: string }, index: number, after: unknown): number => {
    if (after === null) return 0;
    const at = list.filter((t) => t.id !== moved.id).findIndex((t) => t.id === after);
    return at < 0 ? index : at + 1;
  };
  /** Who is or was on the file, as Alto has them now, with the file's word on each. */
  const refresh = () =>
    file.people().then(
      (people) => commands.as(commands.self).people(people),
      () => {},
    );
  /** A line in the welcome channel: someone joined, left or was removed. */
  const line = (user: string, what: "joined" | "left" | "removed", at: number) => {
    const c = state.channels.find((ch) => ch.id === state.community.welcome) ?? state.channels[0];
    if (!c) return;
    file.store.addMessage({ id: `${what}-${user.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 16)}-${at}`, channel: c.id, authorKind: "system", author: user, text: what, at });
    relast(c);
    remount(c.id);
  };

  /** Refuses a copy in a community that is in use, and what came of it so far goes. */
  const onlyNew = () => {
    if (file.store.isNew()) return;
    file.store.dropParts();
    reject("A copy goes into a new community. This one has messages, channels or agents of its own already.", "not-new");
  };

  /** The n of message `id`, which `what` says is in stream `stream`. */
  const orderOf = (id: unknown, stream: string, what: string): number => {
    const m = typeof id === "string" ? file.store.message(id) : undefined;
    return m && (m.thread ?? m.channel) === stream ? m.n : reject(`${what} names a message of this channel or thread.`, "not-found");
  };

  /** A channel's name and settings once `changes` are made: every part checked before any is taken. */
  const settingsOf = (c: Channel, changes?: ChannelSettings & { name?: string }) => {
    if (changes?.tags !== undefined && !c.forum) reject("Only a forum has tags.", "not-forum");
    return {
      name: changes?.name !== undefined ? nameFor(changes.name, c.id) : c.name,
      topic: changes?.topic !== undefined ? text(changes.topic, LIMITS.topic, "A topic") : c.topic,
      adminsOnly: changes?.adminsOnly !== undefined ? changes.adminsOnly === true : c.adminsOnly,
      slow: changes?.slow !== undefined ? (SLOW.find((s) => s === changes.slow) ?? reject(`Slow mode waits ${SLOW.map(wait).join(", ")}.`, "bad-slow")) : c.slow,
      tags: changes?.tags !== undefined ? tagsOf(changes.tags) : [...c.tags],
    };
  };
  /** Gives a message other words, for its author. */
  const reword = (ctx: StatewireHost.Ctx, m: Message, raw: string, saw?: Saw) => {
    const kept = words(raw, !!m.files);
    if (kept === m.text) return;
    const mentions = mentioned(ctx, kept, m.mentions);
    if (saw && file.store.editedSince(m.id, saw)) reject("This message was changed somewhere else since, so it stays.", "changed");
    file.store.edit(m.id, kept, mentions, Date.now(), typeof saw?.page === "string" ? saw.page : "");
    state.v = file.store.v;
    tell(mentions, m.id, m.author, m.thread ?? m.channel, m.n);
    if (m.authorKind === "person") hear(mentions, m.id, m.channel, m.thread);
    changed(m);
  };

  const commands = useStatewireCommands({
    /** The caller's own id, which the page reads its markers and name by, and the file's clock (Saw's `at`). One the member list doesn't have yet is looked up. */
    me() {
      const id = String(this.caller.auth);
      if (!state.members.some((m) => m.id === id && m.role)) void refresh();
      return { id, now: Date.now() };
    },
    /** The caller's attach follows stream `stream`, and the thread beside it, from now on, and the ones before no longer. */
    view(stream: string, thread?: string) {
      const ids = [streamOf(stream).id, ...(thread == null ? [] : [threadOf(thread).id])];
      for (const id of ids)
        if (!mounted.has(id)) {
          mounted.add(id);
          remount(id);
        }
      for (const other of mounted) if (!ids.includes(other)) this.attach.exclude(STREAM_PROTOCOL, [other]);
      for (const id of ids) this.attach.include(STREAM_PROTOCOL, [id]);
      return {};
    },
    /** The caller has read stream `stream` up to message `id`: their marker moves there, never back. From a page they are at (contextChanged): one that is only a picture of the file reads nothing for them. */
    seen(stream: string, id: string) {
      if (!at.has(this.attach)) return reject("Only a page somebody is at has read something.", "not-here");
      const s = streamOf(stream);
      const m = typeof id === "string" ? file.store.message(id) : undefined;
      // A forum is read up to its newest post, whose first message is in the post; a thread with no reply yet, up to its root.
      const here = m && (m.thread ?? m.channel) === s.id;
      if (!m || !(here || m.id === s.thread?.root || (m.channel === s.id && m.id === m.thread))) return reject("No such message in this channel.", "not-found");
      const user = String(this.caller.auth);
      if ((state.reads[user]?.[s.id] ?? 0) < m.n) mark(user, s.id, m.id, m.n);
      return { n: state.reads[user]![s.id]! };
    },
    history(stream: string, before: string, limit = STREAM_SIZE) {
      const s = streamOf(stream);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > STREAM_SIZE) reject(`limit is 1 to ${STREAM_SIZE}.`, "bad-limit");
      return file.store.stream(s.channel, s.thread, orderOf(before, s.id, "before"), limit);
    },
    /** One message as it is now, or null once it is gone: for a page showing one from further back (`touched`). */
    message(id: string) {
      return (typeof id === "string" && file.store.message(id)) || null;
    },
    send(channel: string, id: string, raw: string, replyTo?: string | null, files?: string[], inThread?: string) {
      const me = writer(this, "write");
      const c = channelOf(channel);
      const thread = inThread == null ? undefined : threadOf(inThread);
      if (thread && thread.channel !== c.id) reject(`That thread isn't in #${c.name}.`, "not-found");
      within(this.caller, c.id, thread?.id);
      const stream = thread?.id ?? c.id;
      checkId(id, "message");
      const had = file.store.message(id);
      if (had) return (had.thread ?? had.channel) === stream && had.author === me.id ? { id } : reject("That id is another message's. Send a new one.", "taken");
      if (c.forum && !thread) reject(`#${c.name} is a forum: it takes posts, and messages in them (thread).`, "forum");
      if (thread?.locked && !isAdmin(this)) reject(c.forum ? "This post is locked." : "This thread is locked.", "locked");
      const user = me.id;
      poster(this, c, user);
      const attached = uploads(files, user);
      const kept = words(raw, attached.length > 0);
      const answered = replyTo == null ? undefined : file.store.message(replyTo);
      if (replyTo != null && (!answered || (answered.thread ?? answered.channel) !== stream)) reject("replyTo names a message of the same channel or thread.", "bad-reply-to");
      const mentions = mentioned(this, kept);
      const n = file.store.addMessage({ id, channel: c.id, ...(thread ? { thread: thread.id } : {}), authorKind: me.kind, author: user, text: kept, at: Date.now(), files: attached, mentions, ...(replyTo != null ? { replyTo } : {}) });
      posted(this, c, user);
      if (thread) recount(thread.id);
      else c.last = { id, n, author: user };
      // What they wrote, they have read.
      if (me.kind === "person") mark(user, stream, id, n);
      tell(mentions, id, user, stream, n);
      if (me.kind === "person") hear(mentions, id, c.id, thread?.id, "message");
      remount(stream);
      return { id };
    },
    /** An upload the caller took off before sending it. */
    discard(id: string) {
      writer(this, "add files");
      if (typeof id === "string" && file.store.file(id)?.author === this.caller.auth) {
        file.store.dropFile(id);
        void file.files.sweep();
      }
      return {};
    },
    edit(id: string, raw: string, saw?: Saw) {
      const me = writer(this, "edit");
      const m = messageOfId(id);
      within(this.caller, m.channel, m.thread);
      if (m.authorKind !== me.kind || m.author !== me.id) reject("Only its author edits a message.", "forbidden");
      reword(this, m, raw, saw);
      return { id };
    },
    delete(id: string, saw?: Saw) {
      const me = writer(this, "delete messages");
      const m = typeof id === "string" ? file.store.message(id) : undefined;
      // One already gone answers as deleted: a retry after a lost answer isn't an error.
      if (!m) return { deleted: String(id) };
      within(this.caller, m.channel, m.thread);
      if (!isAdmin(this) && (m.authorKind !== me.kind || m.author !== me.id)) reject("Only its author, the owner and admins delete a message.", "forbidden");
      const from = state.threads.find((t) => t.root === id);
      const c = channelOf(m.channel);
      // A post goes whole with its first message, unless others answered and it isn't an admin who deletes it. A thread
      // nobody wrote in goes with the message it started from.
      const whole = from && (from.count === 0 || (c.forum && isAdmin(this)));
      if (m.deleted && !whole) return { deleted: id };
      if (isLate(this, saw)) {
        if (whole && !from.count && !c.forum) unchanged(saw, `thread:${from.id}`, "Someone started a thread there since, so it stays.");
        if (whole && file.store.wroteSince("thread_id", from.id, saw)) reject("Someone wrote there since, so it stays.", "changed");
        if (file.store.editedSince(id, saw)) reject("That message was changed since, so it stays.", "changed");
      }
      if (whole) {
        file.store.removeThread(from.id);
        const gone = from.id;
        state.threads = state.threads.filter((t) => t.id !== gone);
        for (const marks of Object.values(state.reads)) delete marks[gone];
        unmount(gone);
      }
      file.store.delete(id);
      void file.files.sweep();
      state.pins = state.pins.filter((p) => p.message !== id);
      unreadGone();
      relast(c);
      if (whole && c.forum) return { deleted: id };
      if (m.thread) recount(m.thread);
      // A thread named by the message's first words doesn't keep them.
      const left = state.threads.find((t) => t.root === id);
      if (left?.suggested) {
        left.title = "Deleted message";
        delete left.suggested;
        file.store.setThread(left);
      }
      changed(m);
      return { deleted: id };
    },
    /** `title`: null for the suggested one, the message's first words. */
    threadNew(id: string, message: string, title: string | null, saw?: Saw) {
      const me = writer(this, "start threads");
      const m = messageOfId(message);
      const c = channelOf(m.channel);
      within(this.caller, m.channel, m.thread);
      mayPost(this, c);
      // Two people start one from the same message: it is the same thread.
      const had = state.threads.find((t) => t.root === m.id);
      if (had) return { id: had.id };
      if (m.thread || m.authorKind === "system") reject("A thread starts from a message in a channel.", "bad-root");
      // Outside its channels an agent reaches only a thread whose first message mentions it.
      if (me.kind === "agent" && !state.agents.some((a) => a.id === me.id && a.channels.includes(c.id)) && !file.store.isNamed(me.id, m.id)) reject("Outside your channels, start a thread only from a message that mentions you.", "out-of-reach");
      freshStream(checkId(id, "thread"));
      roomForThread();
      const user = me.id;
      const suggested = suggestedTitle(m);
      const named = text(title ?? suggested, LIMITS.title, "A thread's title", true);
      const t: Thread = { id, channel: c.id, root: m.id, title: named, ...(suggested.startsWith(named) ? { suggested: true as const } : {}), by: user, at: Date.now(), count: 0, locked: false, solved: false, tags: [] };
      file.store.addThread(t);
      state.threads.push(t);
      note(saw, `thread:${id}:title`);
      if (me.kind === "person") mark(user, id, m.id, m.n);
      return { id };
    },
    postNew(id: string, channel: string, title: string, tags: string[], raw: string, saw?: Saw) {
      const user = writer(this, "post").id;
      const c = channelOf(channel);
      checkId(id, "post");
      const had = state.threads.find((t) => t.id === id);
      if (had && had.channel === c.id && had.root === id && had.by === user) {
        // Sent again after its answer was lost, it is as it was sent last, unless somebody else changed it meanwhile.
        if (saw && (file.store.changedSince(`thread:${id}`, { v: 0, page: saw.page }) || file.store.editedSince(id, { v: 0, page: saw.page }))) return { id };
        const next = { title: text(title, LIMITS.title, "A post's title", true), tags: tagsOf(tags, c.tags) };
        reword(this, messageOfId(id), raw, saw);
        Object.assign(had, next);
        file.store.setThread(had);
        return { id };
      }
      if (!c.forum) reject(`#${c.name} takes messages, not posts.`, "not-forum");
      freshStream(id);
      if (file.store.message(id)) reject("That id is taken. Send a new one.", "taken");
      roomForThread();
      poster(this, c, user);
      const t: Thread = { id, channel: c.id, root: id, title: text(title, LIMITS.title, "A post's title", true), by: user, at: Date.now(), count: 0, locked: false, solved: false, tags: tagsOf(tags, c.tags) };
      const kept = words(raw, false);
      const mentions = mentioned(this, kept);
      const n = file.store.addMessage({ id, channel: c.id, thread: id, authorKind: "person", author: user, text: kept, at: t.at, mentions });
      file.store.addThread(t);
      posted(this, c, user);
      state.threads.push({ ...t, last: { id, n, at: t.at, author: user } });
      note(saw, `thread:${id}:title`);
      c.last = { id, n, author: user };
      mark(user, c.id, id, n);
      mark(user, id, id, n);
      tell(mentions, id, user, id, n);
      hear(mentions, id, c.id, id, "post");
      return { id };
    },
    threadEdit(id: string, changes: { title?: string; tags?: string[]; locked?: boolean; solved?: boolean }, saw?: Saw) {
      const me = writer(this, "change threads");
      const t = threadOf(id);
      const c = channelOf(t.channel);
      within(this.caller, t.channel, t.id);
      // An agent makes no posts: it solves one (post.solve) whose author asks it to.
      if (me.kind === "agent" && !file.store.isAskedIn(me.id, t.id, t.by)) reject("Only when the post's author asks you to, in a message there that mentions you.", "forbidden");
      if (me.kind === "person" && !isAdmin(this) && t.by !== me.id) reject("Only who started it, the owner and admins change it.", "forbidden");
      if (changes?.locked !== undefined) admin(this, "lock and unlock");
      const next = { title: t.title, tags: [...t.tags], locked: t.locked, solved: t.solved };
      if (changes?.title !== undefined) next.title = text(changes.title, LIMITS.title, "A title", true);
      if ((changes?.tags !== undefined || changes?.solved !== undefined) && !c.forum) reject("Only a forum's posts have tags and are solved.", "not-forum");
      if (changes?.tags !== undefined) next.tags = tagsOf(changes.tags, c.tags);
      if (changes?.locked !== undefined) next.locked = changes.locked === true;
      if (changes?.solved !== undefined) next.solved = changes.solved === true;
      const parts = (["title", "tags", "locked", "solved"] as const).filter((part) => JSON.stringify(next[part]) !== JSON.stringify(t[part]));
      unchangedParts(saw, `thread:${t.id}`, parts, { title: "title", tags: "tags", locked: "lock", solved: "solved mark" }, (part) => (part === "title" ? `Someone renamed it since, so it stays “${t.title}”.` : "Someone changed that since, so it stays."));
      // Cut shorter, they are the message's first words still; any other title is the person's own.
      if (!t.title.startsWith(next.title)) delete t.suggested;
      Object.assign(t, next);
      file.store.setThread(t);
      return { id: t.id };
    },
    react(id: string, raw: string, on: boolean) {
      const me = writer(this, "react");
      const m = messageOfId(id);
      within(this.caller, m.channel, m.thread);
      if (m.authorKind === "system") reject("Lines about who came and went take no reactions.", "system");
      // Typed without the mark that makes it a picture ("❤"), an emoji is still that emoji.
      const emoji = [raw, `${raw}\uFE0F`].find((e) => typeof raw === "string" && EMOJI.test(e)) ?? reject("A reaction is one emoji.", "bad-emoji");
      const has = m.reactions ?? [];
      if (on !== false && !has.some((r) => r.emoji === emoji) && has.length >= LIMITS.reactions) reject(`A message takes at most ${LIMITS.reactions} different emoji.`, "full");
      file.store.react(m.id, emoji, me.id, on !== false, Date.now());
      changed(m);
      return { id: m.id };
    },
    pin(id: string, on: boolean, saw?: Saw) {
      admin(this, "pin messages");
      const m = messageOfId(id);
      if (m.authorKind === "system") reject("Lines about who came and went can't be pinned.", "system");
      if (m.thread) reject("A channel pins its own messages, not a thread's.", "in-thread");
      if (state.pins.some((p) => p.message === m.id) === (on !== false)) return { id: m.id };
      unchanged(saw, `pin:${m.id}`, on === false ? "Someone pinned it again since, so it stays pinned." : "Someone unpinned it since, so it stays unpinned.");
      if (on === false) {
        note(saw, `pin:${m.id}`);
        file.store.unpin(m.id);
        state.pins = state.pins.filter((p) => p.message !== m.id);
        return { id: m.id };
      }
      if (state.pins.filter((p) => p.channel === m.channel).length >= LIMITS.pins) reject(`A channel has at most ${LIMITS.pins} pinned messages. Unpin one first.`, "full");
      const p: Pin = { channel: m.channel, message: m.id, by: String(this.caller.auth), at: Date.now() };
      file.store.pin(p);
      state.pins.push(p);
      note(saw, `pin:${m.id}`);
      return { id: m.id };
    },
    /** A channel's pinned messages, the newest pin first, for the bar's list. */
    pinned(channel: string) {
      return file.store.pinned(channelOf(channel).id);
    },
    communityEdit(changes: { name?: string; about?: string }, saw?: Saw) {
      admin(this, "change the community");
      const next = { ...state.community };
      if (changes?.name !== undefined) next.name = text(changes.name, LIMITS.communityName, "A community's name", true);
      if (changes?.about !== undefined) next.about = text(changes.about, LIMITS.about, "What it is about");
      const parts = (["name", "about"] as const).filter((part) => next[part] !== state.community[part]);
      unchangedParts(saw, "community", parts, { name: "name", about: "description" }, (part) => (part === "name" ? `Someone renamed it since, so it stays “${state.community.name}”.` : "Someone changed what it is about since, so that stays."));
      file.store.setCommunity(next);
      Object.assign(state.community, next);
      return {};
    },
    channelNew(id: string, name: string, category: string | null, forum = false, settings?: ChannelSettings, saw?: Saw) {
      admin(this, "make channels");
      checkId(id, "channel");
      forum = forum === true;
      const had = state.channels.find((c) => c.id === id);
      if (had) {
        // Sent again after its answer was lost, it is as it was sent last, unless somebody else changed it meanwhile.
        if (saw && file.store.changedSince(`channel:${id}`, { v: 0, page: saw.page })) return { id };
        if (category !== null) categoryOf(category);
        if (had.forum !== forum && had.last) reject(`#${had.name} was made, and someone wrote in it: what kind it is stays.`, "not-empty");
        const next = settingsOf({ ...had, forum, ...(!forum && { tags: [] }) }, { name, ...settings });
        Object.assign(had, { ...next, forum, ...(had.category !== category && { category, pos: siblings(category).length }) });
        file.store.setChannel(had);
        return { id };
      }
      freshStream(id);
      if (state.channels.length >= LIMITS.channels) reject(`A community has at most ${LIMITS.channels} channels.`, "full");
      if (category !== null) categoryOf(category);
      const c: Channel = { id, name: "", topic: "", forum, tags: [], category, pos: siblings(category).length, adminsOnly: false, slow: 0, at: Date.now() };
      Object.assign(c, settingsOf(c, { name, ...settings }));
      file.store.addChannel(c);
      state.channels.push(c);
      note(saw, `channel:${id}:name`);
      return { id };
    },
    channelEdit(id: string, changes: ChannelSettings & { name?: string }, saw?: Saw) {
      admin(this, "change channels");
      const c = channelOf(id);
      const next = settingsOf(c, changes);
      const parts = (Object.keys(next) as (keyof typeof next)[]).filter((part) => JSON.stringify(next[part]) !== JSON.stringify(c[part]));
      const names = { name: "name", topic: "topic", adminsOnly: "“Only admins post”", slow: "slow mode", tags: "tags" };
      unchangedParts(saw, `channel:${c.id}`, parts, names, (part) => (part === "name" ? `Someone renamed it since, so it stays #${c.name}.` : `Someone changed #${c.name}'s settings since, so they stay.`));
      Object.assign(c, next);
      file.store.setChannel(c);
      return { id: c.id };
    },
    channelMove(id: string, category: string | null, index: number, saw?: Saw & { after?: string | null }) {
      admin(this, "move channels");
      const c = channelOf(id);
      if (category !== null) categoryOf(category);
      if (!Number.isFinite(index)) reject("index is a number.", "bad-index");
      unchanged(saw, `channel:${c.id}:place`, `Someone moved #${c.name} since, so it stays where it is.`);
      note(saw, `channel:${c.id}:place`);
      moveChannel(state.channels, c, category, indexIn(siblings(category), c, index, saw?.after), (t) => file.store.setChannel(t));
      file.store.setChannel(c);
      return { id: c.id };
    },
    channelDelete(id: string, saw?: Saw) {
      admin(this, "delete channels");
      const c = state.channels.find((ch) => ch.id === id);
      if (!c) return { deleted: String(id) };
      if (c.id === state.community.welcome) reject(`#${c.name} is where new members land, so it stays.`, "welcome");
      unchanged(saw, `channel:${id}:name`, `Someone renamed it #${c.name} since, so it stays.`);
      if (isLate(this, saw)) {
        unchanged(saw, `channel:${id}`, `Someone changed #${c.name} since, so it stays.`);
        if (file.store.wroteSince("channel", id, saw)) reject(`Someone wrote in #${c.name} since, so it stays.`, "changed");
      }
      const { category } = c;
      const streams = [id, ...state.threads.filter((t) => t.channel === id).map((t) => t.id)];
      file.store.removeChannel(id);
      void file.files.sweep();
      state.channels = state.channels.filter((ch) => ch.id !== id);
      state.threads = state.threads.filter((t) => t.channel !== id);
      state.pins = state.pins.filter((p) => p.channel !== id);
      for (const marks of Object.values(state.reads)) for (const s of streams) delete marks[s];
      unreadGone();
      for (const a of state.agents.filter((x) => x.channels.includes(id))) {
        a.channels = a.channels.filter((ch) => ch !== id);
        file.store.setAgent(a);
      }
      siblings(category).forEach((t, i) => t.pos !== i && ((t.pos = i), file.store.setChannel(t)));
      for (const s of streams) unmount(s);
      return { deleted: id };
    },
    categoryNew(id: string, name: string, saw?: Saw) {
      admin(this, "make categories");
      checkId(id, "category");
      const had = state.categories.find((c) => c.id === id);
      if (had) {
        // Sent again, it may be named otherwise by now; not where somebody else changed it meanwhile.
        if (saw && file.store.changedSince(`category:${id}`, { v: 0, page: saw.page })) return { id };
        had.name = text(name, LIMITS.categoryName, "A category's name", true);
        file.store.setCategory(had);
        return { id };
      }
      if (state.categories.length >= LIMITS.categories) reject(`A community has at most ${LIMITS.categories} categories.`, "full");
      const c: Category = { id, name: text(name, LIMITS.categoryName, "A category's name", true), pos: state.categories.length };
      file.store.addCategory(c);
      state.categories.push(c);
      note(saw, `category:${id}:name`);
      return { id };
    },
    categoryRename(id: string, name: string, saw?: Saw) {
      admin(this, "rename categories");
      const c = categoryOf(id);
      const next = text(name, LIMITS.categoryName, "A category's name", true);
      if (next === c.name) return { id };
      unchanged(saw, `category:${id}:name`, `Someone renamed it since, so it stays “${c.name}”.`);
      note(saw, `category:${id}:name`);
      c.name = next;
      file.store.setCategory(c);
      return { id };
    },
    categoryMove(id: string, index: number, saw?: Saw & { after?: string | null }) {
      admin(this, "move categories");
      const c = categoryOf(id);
      if (!Number.isFinite(index)) reject("index is a number.", "bad-index");
      unchanged(saw, `category:${id}:place`, `Someone moved ${c.name} since, so it stays where it is.`);
      note(saw, `category:${id}:place`);
      const all = [...state.categories].sort((a, b) => a.pos - b.pos);
      place(all, c, indexIn(all, c, index, saw?.after), (t) => file.store.setCategory(t));
      return { id };
    },
    /** A category goes; its channels stay, above every category. */
    categoryDelete(id: string, saw?: Saw) {
      admin(this, "delete categories");
      const c = state.categories.find((x) => x.id === id);
      if (!c) return { deleted: String(id) };
      unchanged(saw, `category:${id}:name`, `Someone renamed it “${c.name}” since, so it stays.`);
      // Its channels stay, but whoever just put one there wanted it in there.
      for (const ch of siblings(id)) unchanged(saw, `channel:${ch.id}:place`, `Someone put #${ch.name} in ${c.name} since, so it stays.`);
      const top = siblings(null).length;
      siblings(id).forEach((ch, i) => {
        ch.category = null;
        ch.pos = top + i;
        note(saw, `channel:${ch.id}:place`);
        file.store.setChannel(ch);
      });
      file.store.removeCategory(id);
      state.categories = state.categories.filter((x) => x.id !== id);
      state.categories.forEach((x, i) => x.pos !== i && ((x.pos = i), file.store.setCategory(x)));
      return { deleted: id };
    },
    /** Part `at` of a copy the owner brings in (copy.ts), kept until importDone takes them all. */
    importPart(copy: string, at: number, part: CopyPart) {
      if (rankOf(this) !== "owner") reject("Only the owner brings a copy in.", "forbidden");
      checkId(copy, "copy");
      if (file.store.part(copy, -1) !== undefined) return {};
      onlyNew();
      if (!Number.isSafeInteger(at) || at < 0 || !Array.isArray(part?.items)) reject("That isn't a part of a copy.", "bad-part");
      if (file.store.addPart(copy, at, JSON.stringify({ of: part.of, items: part.items })) > PARTS_CHARS) {
        file.store.dropParts();
        reject("That copy is too large to bring in.", "too-big");
      }
      return {};
    },
    /** Every part of the copy is here: the community becomes what it says, all of it or nothing. */
    importDone(copy: string, parts: number) {
      if (rankOf(this) !== "owner") reject("Only the owner brings a copy in.", "forbidden");
      checkId(copy, "copy");
      // Sent again after it was done: it is.
      if (file.store.part(copy, -1) !== undefined) return {};
      onlyNew();
      const owner = String(this.caller.auth);
      try {
        file.atomic(() => {
          const into = new Import(file.store, Date.now());
          for (let at = 0; at < parts; at++) into.add(JSON.parse(file.store.part(copy, at) ?? reject("A part of the copy didn't arrive. Bring it in again.", "bad-part")) as CopyPart);
          into.done(owner);
          file.store.dropParts();
          file.store.addPart(copy, -1, "");
        });
      } catch (e) {
        file.store.dropParts();
        if (e instanceof BadCopy) reject(e.message, "bad-copy");
        throw e;
      }
      const { here: _, removed: __, touched: ___, members: ____, ...now } = file.store.state();
      Object.assign(state, now);
      for (const id of [...mounted]) if (state.channels.some((c) => c.id === id) || state.threads.some((t) => t.id === id)) remount(id);
        else unmount(id);
      void refresh();
      return {};
    },
    /** One of the caller's agent sessions (alto.agents, on their page) joins as an agent. */
    agentAdd(id: string, session: string, agent: { name: string; provider: string; channels: string[]; mode: Agent["mode"] }) {
      admin(this, "add agents");
      const by = writer(this, "add agents").id;
      if (typeof id !== "string" || !AGENT_ID.test(id)) reject("An agent's id is agent- and up to 34 letters, digits or dashes.", "bad-id");
      if (typeof session !== "string" || !/^as_[A-Za-z0-9_-]{22}$/.test(session)) reject("Send the session alto.agents gave.", "bad-session");
      const had = file.store.agentIn(session, by);
      if (had) return had === id ? { id } : reject(`That session is an agent here already: ${state.agents.find((a) => a.id === had)!.name}.`, "taken");
      if (state.agents.some((a) => a.id === id)) reject("That id is taken. Send a new one.", "taken");
      if (live().length >= LIMITS.agents) reject(`A community has at most ${LIMITS.agents} agents. Remove one first.`, "full");
      const name = agentName(text(agent?.name, LIMITS.agentName, "An agent's name", true)) || reject("An agent's name needs some words.", "empty");
      const taken = [EVERYONE_NAME, ...state.members.filter((m) => m.role).map((m) => m.name ?? m.id), ...live().map((a) => a.name)];
      if (taken.some((n) => n.toLowerCase() === name.toLowerCase())) reject(`Someone here is called ${name} already. Give the agent another name.`, "taken");
      const a: Agent = { id, name, provider: agentName(String(agent?.provider ?? "")).slice(0, 80), by, channels: channelsFor(agent?.channels), mode: modeFor(agent?.mode), at: Date.now() };
      file.store.addAgent(a, session);
      state.agents.push(a);
      const sessions = file.store.sessions();
      state.sessions[by] = sessions[by]!;
      sayBound(a);
      return { id };
    },
    /** Its channels and what it hears: whoever added it, as it is their computer that more would reach. */
    agentEdit(id: string, changes: { channels?: string[]; mode?: Agent["mode"] }, saw?: Saw) {
      admin(this, "change agents");
      const a = live().find((x) => x.id === id) ?? reject("That agent isn't here any more.", "not-found");
      if (a.by !== this.caller.auth) reject("Only who added an agent changes it.", "forbidden");
      const next = { channels: changes?.channels === undefined ? [...a.channels] : channelsFor(changes.channels), mode: changes?.mode === undefined ? a.mode : modeFor(changes.mode) };
      const parts = (["channels", "mode"] as const).filter((part) => JSON.stringify([next[part]].flat().sort()) !== JSON.stringify([a[part]].flat().sort()));
      for (const part of parts) unchanged(saw, `agent:${id}:${part}`, `You changed ${a.name} somewhere else since, so that stays.`);
      note(saw, ...parts.map((part) => `agent:${id}:${part}`));
      Object.assign(a, next);
      file.store.setAgent(a);
      sayBound(a);
      return { id };
    },
    /** An agent goes; the page of whoever added it ends its session, or closes the community there (`sessions`). */
    agentRemove(id: string) {
      const me = writer(this, "remove agents");
      const a = state.agents.find((x) => x.id === id) ?? reject("No such agent here.", "not-found");
      if (a.by !== me.id && rankOf(this) !== "owner") reject("Only the owner and who added an agent remove it.", "forbidden");
      endAgent(a);
      return { id };
    },
    /** These sessions of the caller's ended, or have the community open no longer: their page heard so from Alto. */
    agentsGone(sessions: string[]) {
      if (!Array.isArray(sessions)) reject("Send the sessions' ids.", "bad-session");
      const own = state.sessions[String(this.caller.auth)] ?? {};
      for (const a of state.agents.filter((x) => own[x.id] !== undefined && sessions.includes(own[x.id]!))) endAgent(a, true);
      return {};
    },
    /** A session ended, as Alto says (the host's own call). */
    sessionEnded(session: string) {
      if (this.caller !== commands.self) reject("Only the file itself hears that a session ended.", "forbidden");
      for (const a of state.agents.filter((x) => state.sessions[x.by]?.[x.id] === session)) endAgent(a, true);
      return {};
    },
    setAdmin(user: string, on: boolean, saw?: Saw) {
      if (rankOf(this) !== "owner") reject("Only the owner makes and unmakes admins.", "forbidden");
      const m = state.members.find((x) => x.id === user && x.role);
      if (!m) reject("They aren't in this community.", "not-found");
      if (m!.role !== "editor") reject(m!.role === "owner" ? "The owner is more than an admin already." : "Guests can't be admins. Make them an editor in Share first.", "not-editor");
      if (m!.admin === (on === true)) return { user: m!.id };
      unchanged(saw, `person:${m!.id}`, `${m!.name ?? "Their"}${m!.name ? "'s" : ""} role was changed since, so it stays.`);
      note(saw, `person:${m!.id}`);
      file.store.setAdmin(m!.id, on === true, Date.now());
      m!.admin = on === true;
      return { user: m!.id };
    },
    /** Someone goes: refused from now on, their pages ended. The owner's page takes them off the file (`removed`). */
    kick(user: string, saw?: Saw) {
      admin(this, "remove people");
      const m = state.members.find((x) => x.id === user && x.role);
      if (!m) return state.members.some((x) => x.id === user) ? { user } : reject("They aren't in this community.", "not-found");
      if (m.role === "owner") reject("The owner can't be removed.", "forbidden");
      if (m.admin && rankOf(this) !== "owner") reject("Only the owner removes an admin.", "forbidden");
      unchanged(saw, `person:${m.id}`, `${m.name ?? "They"} ${m.name ? "was" : "were"} let back in or given another role since, so they stay.`);
      note(saw, `person:${m.id}`);
      const at = Date.now();
      file.store.setRemoved(m.id, at);
      state.removed![m.id] = { ...(m.name ? { name: m.name } : {}), at, onFile: true };
      m.role = null;
      m.admin = false;
      line(m.id, "removed", at);
      file.store.dropUnsent(m.id);
      file.store.forgetUnread(m.id);
      delete state.mentions[m.id];
      for (const a of live().filter((x) => x.by === m.id)) endAgent(a);
      void file.files.sweep();
      for (const attach of open.get(m.id)?.values() ?? []) attach?.revoke();
      return { user };
    },
    unkick(user: string, saw?: Saw) {
      if (rankOf(this) !== "owner") reject("Only the owner lets someone back in.", "forbidden");
      if (!file.store.isRemoved(user)) return { user: String(user) };
      unchanged(saw, `person:${user}`, "They were removed again since, so they stay out.");
      note(saw, `person:${user}`);
      file.store.setRemoved(user, null);
      delete state.removed![user];
      void refresh();
      return { user };
    },
    /** Whether someone has the community open (the host's own call, as their pages come and go). */
    presence(user: string, on: boolean) {
      if (this.caller !== commands.self) reject("Only the file itself says who is here.", "forbidden");
      const i = state.here.indexOf(user);
      if (on && i < 0) state.here.push(user);
      if (!on && i >= 0) state.here.splice(i, 1);
      return {};
    },
    /** Alto's people now (the host's own call, after it asked): the member list. */
    people(people: Person[]) {
      if (this.caller !== commands.self) reject("Only the file itself says who is on it.", "forbidden");
      const now = Date.now();
      for (const p of people) if (p.role) file.store.joined(p.id, now);
      state.members = file.store.members(people);
      state.removed = file.store.removed(people);
      // An agent stays only while who added it may write here; in a copy of the file (a fork) most are nobody's.
      for (const a of live()) if (!canWrite([state.members.find((m) => m.id === a.by)?.role ?? "viewer"])) endAgent(a);
      return {};
    },
    /** Someone's access changed (Alto's onAccess, the host's own call): a join or a leave shows in the welcome channel. */
    access(event: AccessEvent) {
      if (this.caller !== commands.self) reject("Only the file itself hears who joins and leaves.", "forbidden");
      const at = Date.now();
      // Nobody comes as an admin (a copy of the file keeps the old one's list), stays one once gone, or stays one as a
      // guest or the owner, so being made an editor again doesn't make them one.
      note(undefined, `person:${event.user}`);
      if (event.type !== "role" || event.role !== "editor") file.store.setAdmin(event.user, false, at);
      // Someone removed: that was said as it happened, and being on the file again doesn't let them in.
      if (file.store.isRemoved(event.user)) return {};
      if (event.type === "granted") line(event.user, "joined", at);
      if (event.type === "revoked" || event.type === "left") {
        line(event.user, "left", at);
        file.store.dropUnsent(event.user);
        file.store.forgetUnread(event.user);
        delete state.mentions[event.user];
        void file.files.sweep();
      }
      return {};
    },
  });

  // After each change of the state, whatever made it: the page offers to bring a copy in only while onlyNew takes one.
  useEffect(() => {
    const isNew = file.store.isNew();
    if (state.isNew !== isNew) state.isNew = isNew;
  });
  // Who is on the file, once the host is up; and again as Alto says someone came, went or changed role.
  useEffect(() => void refresh(), [file]);
  useEffect(
    () =>
      file.access.listen(async (event) => {
        await commands.as(commands.self).access(event);
        await refresh();
      }),
    [file, commands],
  );
  useEffect(() => file.sessionEnds.listen((session) => commands.as(commands.self).sessionEnded(session)), [file, commands]);

  // Who is here: everyone at a page, from their first to their last.
  const contextChanged = (_protocol: string, said: Readonly<Record<string, unknown>>, attach: StatewireHost.Attach) => {
    if (said.here !== true || at.has(attach)) return;
    const user = String(attach.caller.auth);
    at.set(attach, user);
    void commands.as(commands.self).presence(user, true);
  };
  const detached = (attach: StatewireHost.Attach) => {
    const user = at.get(attach);
    if (user === undefined) return;
    at.delete(attach);
    if (![...at.values()].includes(user)) void commands.as(commands.self).presence(user, false);
  };
  useOnConnect(({ id, caller, endpoint }) => {
    if (endpoint !== "statewire") return;
    const user = String(caller.auth);
    const pages = open.get(user) ?? new Map<string, StatewireHost.Attach | undefined>();
    open.set(user, pages.has(id) ? pages : pages.set(id, undefined));
    since.set(id, Date.now());
    return () => {
      since.delete(id);
      pages.delete(id);
      if (!pages.size) open.delete(user);
    };
  });

  /** Each person's attaches receive only their own read markers, unread mentions and agent sessions, and only the owner's who was removed. */
  const filter: StatewireHost.FilterDecider = (_protocol, key, attach) => {
    if (key !== null) return null;
    const user = String(attach.caller.auth);
    const { connection } = attach.caller;
    if (connection) open.set(user, (open.get(user) ?? new Map<string, StatewireHost.Attach | undefined>()).set(connection.id, attach));
    const owner = (attach.caller.claims as AltoClaims).roles.includes("owner");
    const which = `${owner ? "owner" : "other"}:${user}`;
    let f = filters.get(which);
    if (!f) filters.set(which, (f = readFilter([{ path: ["reads"], rule: () => ({ pick: [user] }) }, { path: ["mentions"], rule: () => ({ pick: [user] }) }, { path: ["sessions"], rule: () => ({ pick: [user] }) }, ...(owner ? [] : [{ path: ["removed"], rule: () => null }])])));
    return f;
  };

  const nameOf = (id: string) => state.agents.find((a) => a.id === id)?.name ?? state.members.find((m) => m.id === id)?.name ?? id;
  /** A message as an agent reads it: who wrote it by name, what it answers, the thread from it, and its reactions with how many of each. */
  const forAgent = (m: Message) => ({
    id: m.id,
    author: m.authorKind === "system" ? "Community" : nameOf(m.author),
    authorId: m.author,
    ...(m.authorKind === "agent" ? { agent: true } : {}),
    text: m.deleted ? "(deleted)" : m.authorKind === "system" ? `${nameOf(m.author)} ${HAPPENED[m.text] ?? m.text}.` : m.text,
    at: m.at,
    ...(m.editedAt ? { editedAt: m.editedAt } : {}),
    ...(m.replyTo ? { replyTo: m.replyTo } : {}),
    ...(m.reactions ? { reactions: Object.fromEntries(m.reactions.map((r) => [r.emoji, r.users.length])) } : {}),
    ...(m.files ? { files: m.files } : {}),
    ...state.threads.filter((t) => t.root === m.id && !m.thread).map((t) => ({ thread: { id: t.id, title: t.title, replies: t.count } }))[0],
  });
  /** A forum's post as an agent reads it, without its messages (read with thread has them). */
  const postForAgent = (t: Thread) => ({ thread: t.id, title: t.title, author: nameOf(t.by), at: t.at, tags: [...t.tags], replies: t.count, lastAt: t.last?.at ?? t.at, solved: t.solved, locked: t.locked });

  /** Whether a subscriber is the live agent session an event is for. A person hears none: they are for agents. */
  const isFor = (session: string, who: { caller: unknown; claims: unknown }) => sessionOf(who) === session && file.store.agentIn(session, String(who.caller)) !== undefined;
  /** As isFor, for a message that is still there and that the agent still reaches. */
  const hears = (session: string, id: string, who: { caller: unknown; claims: unknown }) => {
    if (!isFor(session, who)) return false;
    const a = state.agents.find((x) => x.id === file.store.agentIn(session, String(who.caller)));
    const m = file.store.message(id);
    return !!a && !!m && !m.deleted && reaches(a, m.channel, m.thread);
  };
  const message = useMcpEvent({
    description: "Someone wrote where you hear it, or mentioned you. Its words aren't here: read { channel, thread, upTo: id, limit: 10 } has them and what came before. Answer with send, with the same channel and thread, and replyTo: id.",
    payload: { type: "object", properties: { ...PLACE, thread: { type: "string", description: "The thread's or post's id, for one in a thread." }, id: { type: "string", description: "The message's id." } }, required: ["session", "channel", "id", "at", "mentionsYou"] },
    filter: (_, { session, id }, who) => hears(session, id, who),
  });
  const post = useMcpEvent({
    description: "Someone made a post in a forum of yours, or one that mentions you. read { channel, thread } has it; answer with send { channel, thread, text }.",
    payload: { type: "object", properties: { ...PLACE, thread: { type: "string", description: "The post's id." } }, required: ["session", "channel", "thread", "at", "mentionsYou"] },
    // A post's first message has the post's id.
    filter: (_, { session, thread }, who) => hears(session, thread, who),
  });
  const bound = useMcpEvent({
    description: "You are an agent in this community now, or your channels changed: your name here, your channels, whether you hear only what mentions you or all that people write in them (hears), and the rules you keep.",
    payload: { type: "object", properties: { session: PLACE.session, name: { type: "string" }, channels: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } }, required: ["id", "name"] } }, hears: { type: "string", enum: ["mentions", "all"] }, rules: { type: "string" }, at: { type: "integer" } }, required: ["session", "name", "channels", "hears", "rules", "at"] },
    filter: (_, { session }, who) => isFor(session, who),
  });
  const [emitMessage, emitPost, emitBound] = [message.emit, post.emit, bound.emit];
  useEffect(() => file.events.attach({ message: emitMessage, post: emitPost, bound: emitBound }), [file, emitMessage, emitPost, emitBound]);

  const mcp = useMcpServer({
    name: "community",
    instructions:
      "A community, like a Discord server, in one file: channels of messages and the people in it. channels lists the channels, members the people, read a channel's or a thread's messages, or a forum's posts, file a file on one; send writes in a channel, a thread or a post, thread starts one from a message, edit and delete change your own messages, react puts an emoji on anyone's, and export answers the whole community as one document. Messages are Markdown; an @ and a member's whole name mentions them. An agent session is added by the community's owner or an admin, and then is a member of its own, with its own name: it reads and writes in its channels and where someone mentions it, and hears of that through the message and post events. " + AGENT_RULES,
    tools: {
      channels: tool({
        description: "The community's channels, in the sidebar's order: each one's id, name, kind (text, or forum: it holds posts), a forum's tags, topic, category, whether only admins post in it, and slowMode: the seconds one person waits between messages (0: none). An agent gets its own channels, and with mentionedIn those where someone mentions it: the channel's id, or the threads', which are all it reaches there; and you: its name here, what it hears, the messages that mention it and that it wrote nothing after (unanswered), and the rules it keeps.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: (_, { caller }) => {
          const a = agentOf(caller);
          const named = a ? file.store.named(a.id) : [];
          return {
            community: state.community.name,
            ...(a ? { you: { name: a.name, hears: a.mode, unanswered: file.store.unanswered(a.id, UNANSWERED), rules: AGENT_RULES } } : {}),
            channels: [null, ...[...state.categories].sort((a, b) => a.pos - b.pos).map((c) => c.id)].flatMap((cat) =>
              siblings(cat).filter((c) => !a || a.channels.includes(c.id) || named.some((n) => n.channel === c.id)).map((c) => ({ id: c.id, name: c.name, kind: c.forum ? "forum" : "text", ...(c.forum ? { tags: [...c.tags] } : {}), topic: c.topic, category: cat === null ? null : (state.categories.find((x) => x.id === cat)?.name ?? null), adminsOnly: c.adminsOnly, slowMode: c.slow, ...(a && !a.channels.includes(c.id) ? { mentionedIn: named.filter((n) => n.channel === c.id).map((n) => n.thread ?? c.id) } : {}) })),
            ),
          };
        },
      }),
      members: tool({
        description: "Who is in the community: each one's id, name, role (owner, admin, member, guest, who only reads, or agent) and, for people, whether they have it open now (here).",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: (_, { caller }) => {
          agentOf(caller);
          return {
            members: [
              ...state.members.filter((m) => m.role).map((m) => ({ id: m.id, name: m.name ?? m.id, role: m.role === "owner" ? "owner" : m.role === "viewer" ? "guest" : m.admin ? "admin" : "member", here: state.here.includes(m.id) })),
              ...live().map((a) => ({ id: a.id, name: a.name, role: "agent" })),
            ],
          };
        },
      }),
      read: tool({
        description: `A channel's messages, or with thread (a thread's or post's id) that one's, oldest first: the newest ${STREAM_SIZE}, or with before (a message's id) the ones before it, or with upTo that one and the ones before it, at most limit. more says whether older ones are kept. channel is its id or its name. A message's files are listed with their id, name, type and size; file reads one. A forum answers its posts instead, the most recently active first (at most limit), each with its thread's id.`,
        parameters: { type: "object", properties: { channel: { type: "string" }, thread: { type: "string" }, before: { type: "string" }, upTo: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: STREAM_SIZE } }, required: ["channel"] },
        annotations: { readOnlyHint: true },
        execute: ({ channel, thread, before, upTo, limit }, { caller }) => {
          const { name, id, forum } = channelOf(channel);
          within(caller, id, thread);
          const max = limit ?? STREAM_SIZE;
          // With whatever an agent reads: a session that joined while running may have missed `bound`, sent as its events start.
          const rules = agentOf(caller) && { rules: AGENT_RULES };
          if (thread === undefined && forum) {
            const posts = state.threads.filter((t) => t.channel === id).map(postForAgent).sort((a, b) => b.lastAt - a.lastAt);
            return { channel: name, ...rules, posts: posts.slice(0, max), more: posts.length > max };
          }
          const t = thread === undefined ? undefined : threadOf(thread);
          if (t && t.channel !== id) reject(`That thread isn't in #${name}.`, "not-found");
          const end = before !== undefined ? orderOf(before, t?.id ?? id, "before") : upTo !== undefined ? orderOf(upTo, t?.id ?? id, "upTo") + 1 : undefined;
          const got = file.store.stream(id, t, end, max);
          return { channel: name, ...(t ? { thread, title: t.title } : {}), ...rules, messages: [...(got.root ? [got.root] : []), ...got.messages].map(forAgent), more: got.more };
        },
      }),
      file: tool({
        description: `A file on a message, by its id (read lists them), with its bytes. type says what a picture's bytes are; any other file is application/octet-stream, and its name is only what its member called it.`,
        parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
        annotations: { readOnlyHint: true },
        execute: async ({ id }, { caller }) => {
          const got = (await file.files.read(id)) ?? reject("No such file on a message here.", "not-found");
          // Looked up after the read: the message may have gone meanwhile.
          const m = file.store.message(file.store.file(id)?.message ?? "") ?? reject("No such file on a message here.", "not-found");
          within(caller, m.channel, m.thread);
          const blob = base64(new Uint8Array(await new Response(got.blob.body).arrayBuffer()));
          return toolResult({ content: [{ type: "resource", resource: { uri: `community://files/${id}/${encodeURIComponent(got.file.name)}`, mimeType: got.file.type, blob } }] });
        },
      }),
      send: tool({
        description: `Writes a message in a channel (its id or name), or in a thread or post of it, in Markdown, up to ${LIMITS.chars.toLocaleString("en")} characters: { channel, thread?: the thread's or post's id (a forum needs one), text, replyTo?: the message it answers, id?: your own id for it, so a retry adds nothing }. Answers its id.`,
        parameters: { type: "object", properties: { channel: { type: "string" }, thread: { type: "string" }, text: { type: "string" }, replyTo: { type: "string" }, id: { type: "string" } }, required: ["channel", "text"] },
        execute: ({ channel, thread, text, replyTo, id }, { caller }) => commands.as(caller).send(channelOf(channel).id, id ?? crypto.randomUUID(), text, replyTo, undefined, thread),
      }),
      thread: tool({
        description: `Starts a thread from a channel's message: { message: its id, title: up to ${LIMITS.title} characters }. Answers the thread's id, for send and read; a message that has one already answers that one's.`,
        parameters: { type: "object", properties: { message: { type: "string" }, title: { type: "string" } }, required: ["message", "title"] },
        annotations: { idempotentHint: true },
        execute: ({ message, title }, { caller }) => commands.as(caller).threadNew(crypto.randomUUID(), message, title),
      }),
      "post.solve": tool({
        description: "Marks a forum's post solved: { thread: the post's id }. Only your own post, or as an agent one whose author asks you to, in a message there that mentions you.",
        parameters: { type: "object", properties: { thread: { type: "string" } }, required: ["thread"] },
        annotations: { idempotentHint: true },
        execute: ({ thread }, { caller }) => commands.as(caller).threadEdit(thread, { solved: true }),
      }),
      export: tool({
        description: `The whole community as one JSON document: its channels, threads, messages, pins and members, by id, and the names of the files on messages, not their bytes. Up to ${TOOL_CHARS >> 20} MB; a larger one is downloaded in Community (Download a copy). Not for agents.`,
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: async (_, { caller }) => {
          if (agentOf(caller)) reject("An agent takes no copy of the community. read has what is in your channels.", "forbidden");
          const people = await file.people();
          if (file.store.size() > TOOL_CHARS) reject(`This community is over ${TOOL_CHARS >> 20} MB, the most this tool answers. Its people can download it in Community.`, "too-big");
          return toolResult({ content: [{ type: "text", text: [...copyOf(file.store, people)].join("") }] });
        },
      }),
      edit: tool({
        description: "Gives one of your messages new words: { id, text }.",
        parameters: { type: "object", properties: { id: { type: "string" }, text: { type: "string" } }, required: ["id", "text"] },
        annotations: { idempotentHint: true },
        execute: ({ id, text }, { caller }) => commands.as(caller).edit(id, text),
      }),
      delete: tool({
        description: "Deletes one of your messages by its id. One a reply quotes shows as \"Message deleted\".",
        parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
        annotations: { destructiveHint: true, idempotentHint: true },
        execute: ({ id }, { caller }) => commands.as(caller).delete(id),
      }),
      react: tool({
        description: `Puts one emoji on a message, as you: { id: the message's, emoji }. on: false takes yours off again. A message takes at most ${LIMITS.reactions} different ones.`,
        parameters: { type: "object", properties: { id: { type: "string" }, emoji: { type: "string" }, on: { type: "boolean" } }, required: ["id", "emoji"] },
        annotations: { idempotentHint: true },
        execute: ({ id, emoji, on }, { caller }) => commands.as(caller).react(id, emoji, on ?? true),
      }),
    },
    events: { message, post, bound },
    eventStore: file.events.store,
  });
  return { state, commands, mcp, filter, contextChanged, detached };
});

/**
 * The file's Statewire host as one fetch handler (@alto-os/sdk/statewire's statewireFile): its state for the page at
 * /sw, and its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const communityHost = (file: CommunityFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => CommunityHost(file), env, sql);
