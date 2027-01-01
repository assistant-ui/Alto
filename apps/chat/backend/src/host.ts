// Chat's Statewire host: the conversations' list for the page, live, and the commands that change them, served by
// @alto-os/sdk/statewire's statewireFile (chatHost). What was said is in the file's SQLite and not in the state: the
// page asks for a conversation when it opens it (index.ts's `messages`).
//
// The page answers, not this: it asks the person's model through Alto, whose question and limit are for the page. It
// writes an answer here as it goes, so a conversation outlasts the page, and is the same on every device.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import type { Originals } from "./originals";
import { markOf } from "alto-ui/as-seen";
import { DIFFERS, endOf, ID, marked, MAX_CHATS, MAX_MESSAGE, sawTurn, titleOf, withoutWriter, type Head, type Made, type Message, type Saw, type State, MAX_FAVORITES, sameFavorite, type Favorite } from "../../shared/chat";
import type { Atomic } from "../../../shared/statewire-app";
import { wholeCommands } from "../../../shared/whole-commands";

/** A conversation from elsewhere: named, and with the time it was last added to. */
export type Brought = Pick<Head, "id" | "title" | "at" | "made">;

export type Commands = {
  /**
   * Keeps a message: a new one at the conversation's end, or in place of the one with its id. The person's own starts a
   * conversation there is none of, unless it was `there` for them: then it was deleted since. `run`: who writes an answer,
   * from its beginning to its end. One that another run has written since stays; `over`: the one this run takes the place
   * of, as a mark of how the page had it.
   */
  write(chat: string, message: Message, how?: { there?: boolean; run?: string; over?: string }): { rev: number };
  /** The draft the conversation is about from now on. `saw`: the id of the one it was about for the page, null for none; another one since stays. */
  about(chat: string, made: Made, saw?: string | null): { rev: number };
  /** Names, pins or archives one, or takes that back. It is neither read again nor newer for it. */
  mark(chat: string, as: { title?: string; pinned?: boolean; archived?: boolean }): void;
  /** Stars a model with where it runs, or takes its star off: one of a place, provider and model, so a starred one gets the effort it is starred with now. */
  favor(what: Favorite, on: boolean): void;
  /** A copy of one as it is now, `as` its id, to go on another way from there. Both are about the same draft. Answers the newest turn it was copied with (Saw), null for none. */
  fork(chat: string, as: string): { turn: string | null };
  /** One that went on since it was seen stays. */
  remove(chat: string, saw?: Saw): void;
  /** Takes along a conversation from Alto's own chat, in as many calls as its messages need: it is there once `last` came. One that is there already gets the messages it doesn't have, at its end. */
  bring(chat: Brought, messages: Message[], last: boolean): { had: boolean };
  /** The original of `at` is here whole, by the sums of its lines: refused unless each is what the file worked out itself. */
  whole(chat: string, at: number, sums: string[]): void;
};

type Query = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** How much of a conversation one answer brings: a file's answer has room for a few pictures. */
const PAGE = 2_000_000;

/** What a conversation has or hasn't (chat.ts Marks), a column each. */
const MARKS = ["pinned", "archived", "named", "forked"] as const;

/** The file's conversations, in its SQLite. */
export class Store {
  readonly #sql: Query;
  constructor(sql: Query) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, title TEXT NOT NULL, at INTEGER NOT NULL, rev INTEGER NOT NULL, made TEXT)`);
    if (!sql(`PRAGMA table_info(chats)`).some((c) => c.name === "original")) sql(`ALTER TABLE chats ADD COLUMN original INTEGER`);
    for (const mark of MARKS) if (!sql(`PRAGMA table_info(chats)`).some((c) => c.name === mark)) sql(`ALTER TABLE chats ADD COLUMN ${mark} INTEGER`);
    sql(`CREATE TABLE IF NOT EXISTS messages (n INTEGER PRIMARY KEY AUTOINCREMENT, chat TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, UNIQUE (chat, id))`);
    // Who wrote an answer, and the turns of a conversation in their order (chat.ts Saw).
    if (!sql(`PRAGMA table_info(messages)`).some((c) => c.name === "run")) sql(`ALTER TABLE messages ADD COLUMN run TEXT`);
    sql(`CREATE TABLE IF NOT EXISTS turns (n INTEGER PRIMARY KEY AUTOINCREMENT, chat TEXT NOT NULL, turn TEXT NOT NULL, UNIQUE (chat, turn))`);
    // The models the person starred (chat.ts Favorite), in the order they were starred.
    sql(`CREATE TABLE IF NOT EXISTS favorites (n INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL)`);
  }

  favorites(): Favorite[] {
    return this.#sql(`SELECT body FROM favorites ORDER BY n`).map((r) => JSON.parse(String(r.body)) as Favorite);
  }

  /** All of them, in place of those there were. */
  keepFavorites(all: Favorite[]) {
    this.#sql(`DELETE FROM favorites`);
    for (const one of all) this.#sql(`INSERT INTO favorites (body) VALUES (?)`, JSON.stringify(one));
  }

  heads(only?: string): Head[] {
    return this.#sql(`SELECT id, title, at, rev, made, original, pinned, archived, named, forked, (SELECT turn FROM turns WHERE chat = chats.id ORDER BY n DESC LIMIT 1) AS turn FROM chats WHERE id = coalesce(?, id) ORDER BY at DESC`, only ?? null).map((r) => ({
      id: String(r.id),
      title: String(r.title),
      at: Number(r.at),
      rev: Number(r.rev),
      ...(r.made ? { made: JSON.parse(String(r.made)) as Made } : {}),
      ...(r.original != null ? { original: Number(r.original) } : {}),
      ...(r.turn ? { turn: String(r.turn) } : {}),
      ...Object.fromEntries(MARKS.flatMap((mark) => (r[mark] ? [[mark, true as const]] : []))),
    }));
  }

  /** A conversation's messages after `after` (a message's `n`), as many as one answer takes, and where to go on. */
  messages(chat: string, after: number): { messages: Message[]; next?: number } {
    const messages: Message[] = [];
    let size = 0;
    let last = after;
    for (;;) {
      const [r] = this.#sql(`SELECT n, body FROM messages WHERE chat = ? AND n > ? ORDER BY n LIMIT 1`, chat, last);
      if (!r) return { messages };
      const body = String(r.body);
      if (messages.length && size + body.length > PAGE) return { messages, next: last };
      messages.push(JSON.parse(body) as Message);
      size += body.length;
      last = Number(r.n);
    }
  }

  /** Whether the message `id` is there with another body, and something was said after it. */
  wentOn(chat: string, id: string, body: string): boolean {
    return !!this.#sql(`SELECT 1 FROM messages m WHERE chat = ? AND id = ? AND body <> ? AND EXISTS (SELECT 1 FROM messages WHERE chat = m.chat AND n > m.n)`, chat, id, body).length;
  }

  ids(chat: string): Set<string> {
    return new Set(this.#sql(`SELECT id FROM messages WHERE chat = ?`, chat).map((r) => String(r.id)));
  }

  keep(head: Head) {
    this.#sql(
      `INSERT INTO chats (id, title, at, rev, made, original, pinned, archived, named, forked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET title = excluded.title, at = excluded.at, rev = excluded.rev, made = excluded.made, original = excluded.original, pinned = excluded.pinned, archived = excluded.archived, named = excluded.named, forked = excluded.forked`,
      head.id, head.title, head.at, head.rev, head.made ? JSON.stringify(head.made) : null, head.original ?? null, ...MARKS.map((mark) => (head[mark] ? 1 : null)),
    );
  }

  write(chat: string, id: string, body: string, run?: string) {
    this.#sql(`INSERT INTO messages (chat, id, body, run) VALUES (?, ?, ?, ?) ON CONFLICT (chat, id) DO UPDATE SET body = excluded.body, run = excluded.run`, chat, id, body, run ?? null);
  }

  /** The message `id` as it is, and the run that wrote it. */
  written(chat: string, id: string): { message: Message; run?: string } | undefined {
    const [r] = this.#sql(`SELECT body, run FROM messages WHERE chat = ? AND id = ?`, chat, id);
    return r && { message: JSON.parse(String(r.body)) as Message, ...(r.run ? { run: String(r.run) } : {}) };
  }

  /** The conversation took a turn. Whether it is a new one: each counts once. */
  turn(chat: string, turn: string): boolean {
    return !!this.#sql(`INSERT OR IGNORE INTO turns (chat, turn) VALUES (?, ?) RETURNING turn`, chat, turn).length;
  }

  /** The turns after `turn`, all of them where it isn't known. */
  turnsAfter(chat: string, turn: string | null): string[] {
    return this.#sql(`SELECT turn FROM turns WHERE chat = ? AND n > coalesce((SELECT n FROM turns WHERE chat = ? AND turn = ?), 0) ORDER BY n`, chat, chat, turn).map((r) => String(r.turn));
  }

  /** What was said in `chat`, and its turns, in `as` too. */
  copy(chat: string, as: string) {
    this.#sql(`INSERT INTO messages (chat, id, body) SELECT ?, id, body FROM messages WHERE chat = ? ORDER BY n`, as, chat);
    this.#sql(`INSERT INTO turns (chat, turn) SELECT ?, turn FROM turns WHERE chat = ? ORDER BY n`, as, chat);
    // Nobody writes in the copy: an answer still being written has ended there.
    const stop = { code: "closed", message: "The conversation was forked before this answer was finished." };
    for (const row of this.#sql(`SELECT body FROM messages WHERE chat = ? AND json_extract(body, '$.going') IS NOT NULL`, as)) {
      const message = JSON.parse(String(row.body)) as Message;
      if (message.from === "assistant") this.write(as, message.id, JSON.stringify(withoutWriter(message, stop)));
    }
  }

  remove(chat: string) {
    this.#sql(`DELETE FROM messages WHERE chat = ?`, chat);
    this.#sql(`DELETE FROM turns WHERE chat = ?`, chat);
    this.#sql(`DELETE FROM chats WHERE id = ?`, chat);
  }
}

const refuse = (code: string, message: string) => new StatewireReject(message, { code });
function writer(who: StatewireHost.Ctx) {
  if (!canWrite(who)) throw refuse("forbidden", "Only the file's owner and editors write here.");
}
/** Whether a conversation is still as it was seen. */
const sameChat = (store: Store, head: Head, saw: Saw) => (head.original ?? null) === (saw.original ?? null) && store.turnsAfter(head.id, saw.turn ?? null).every((turn) => sawTurn(turn, saw));
const isId = (v: unknown): v is string => typeof v === "string" && ID.test(v);

/** The file as the host reads and writes it. Chat (index.ts) gives it. */
interface ChatFile {
  store: Store;
  originals: Originals;
  atomic: Atomic;
}

const ChatHost = resource((file: ChatFile) => {
  const { store, originals } = file;
  const [state, ctl] = useStatewireState<State>(() => ({ chats: store.heads(), favorites: store.favorites() }));

  /** `id` with `change` made to it, first in the list. */
  const changed = (id: string, change: (head: Head) => void, turn?: string) => {
    const head: Head = { ...state.chats.find((c) => c.id === id)! };
    change(head);
    head.rev++;
    head.at = Date.now();
    if (turn && store.turn(id, turn)) head.turn = turn;
    store.keep(head);
    state.chats = [head, ...state.chats.filter((c) => c.id !== id)];
    return { rev: head.rev };
  };
  const there = (id: unknown) => {
    if (!state.chats.some((c) => c.id === id)) throw refuse("gone", "This conversation was deleted.");
  };

  const commands = useStatewireCommands(wholeCommands(file, ctl, {
    write(chat: string, message: Message, how: { there?: boolean; run?: string; over?: string } = {}) {
      writer(this);
      if (!isId(chat) || !isId(message?.id)) throw refuse("bad-id", "A conversation and a message have an id.");
      const body = JSON.stringify(message);
      if (body.length > MAX_MESSAGE) throw refuse("too-big", "This message is too big to keep. Attach less at once.");
      if (message.from === "person") {
        if (typeof message.text !== "string") throw refuse("bad-message", "A message has words.");
        if (!state.chats.some((c) => c.id === chat)) {
          if (how.there) there(chat);
          if (state.chats.length >= MAX_CHATS) throw refuse("full", `Chat keeps ${MAX_CHATS} conversations. Delete some to start another.`);
          state.chats = [{ id: chat, title: "", at: Date.now(), rev: 0 }, ...state.chats];
        }
        if (store.wentOn(chat, message.id, body)) throw refuse("went-on", "The conversation went on from this message, so it stays as it was.");
      } else if (message.from !== "assistant" || !Array.isArray(message.parts)) throw refuse("bad-message", "A message is the person's or the assistant's.");
      // An answer never brings back a conversation that was deleted while it was written.
      there(chat);
      const run = message.from === "assistant" && isId(how.run) ? how.run : undefined;
      const was = run ? store.written(chat, message.id) : undefined;
      if (was && was.run !== run && markOf(was.message) !== how.over) throw refuse("changed", "That answer was written again somewhere else since, so the newer one stays.");
      store.write(chat, message.id, body, run);
      const turn = message.from === "person" ? message.id : run && (message.going ? run : endOf(run));
      return changed(chat, (head) => {
        if (message.from === "person") delete head.archived;
        // Named by its first message, which may be sent again, worded otherwise, before anything else is said.
        if (message.from === "person" && !head.named && store.ids(chat).size === 1) head.title = titleOf(message.text);
      }, turn);
    },
    about(chat: string, made: Made, saw?: string | null) {
      writer(this);
      there(chat);
      if (saw !== undefined && (state.chats.find((c) => c.id === chat)!.made?.id ?? null) !== saw) throw refuse("changed", "This conversation is about another app since, so that stays.");
      if (typeof made?.id !== "string" || typeof made.name !== "string") throw refuse("bad-draft", "A draft has an id and a name.");
      return changed(chat, (head) => (head.made = { id: made.id.slice(0, 100), name: made.name.slice(0, 200) }));
    },
    bring(chat: Brought, messages: Message[], last: boolean) {
      writer(this);
      if (!isId(chat?.id) || !Array.isArray(messages) || !messages.every((m) => isId(m?.id))) throw refuse("bad-id", "A conversation and a message have an id.");
      const bodies = messages.map((m) => JSON.stringify(m));
      if (bodies.some((b) => b.length > MAX_MESSAGE)) throw refuse("too-big", "A message is too big to keep.");
      const known = state.chats.find((c) => c.id === chat.id);
      if (known) {
        // It went on in that browser after it moved: what is new comes along, and nothing here is written over.
        const has = store.ids(chat.id);
        const more = messages.filter((m) => !has.has(m.id));
        for (const m of more) {
          store.write(chat.id, m.id, JSON.stringify(m));
          store.turn(chat.id, m.id);
        }
        if (more.length) {
          const head: Head = { ...known, turn: more.at(-1)!.id, rev: known.rev + 1, at: Math.max(known.at, Math.min(Number(chat.at) || 0, Date.now())) };
          store.keep(head);
          state.chats = [head, ...state.chats.filter((c) => c.id !== chat.id)].sort((a, b) => b.at - a.at);
        }
        return { had: true };
      }
      if (state.chats.length >= MAX_CHATS) throw refuse("full", `Chat keeps ${MAX_CHATS} conversations. Delete some to move more here.`);
      messages.forEach((m, i) => store.write(chat.id, m.id, bodies[i]!));
      if (!last) return { had: false };
      const { made } = chat;
      const head: Head = { id: chat.id, title: titleOf(String(chat.title)), at: Math.min(Number(chat.at) || 0, Date.now()), rev: 1, ...(made && { made: { id: String(made.id).slice(0, 100), name: String(made.name).slice(0, 200) } }) };
      store.keep(head);
      state.chats = [...state.chats, head].sort((a, b) => b.at - a.at);
      return { had: false };
    },
    whole(chat: string, at: number, sums: string[]) {
      writer(this);
      there(chat);
      if (!Number.isSafeInteger(at) || !Array.isArray(sums)) throw refuse("bad-line", "An original has a time and its sums.");
      const kept = originals.keep(chat, at, sums);
      if (kept === "missing") throw refuse("not-whole", "The original of this conversation isn't here whole.");
      if (kept === "differs") throw refuse("differs", DIFFERS);
      // Neither read again nor newer for it.
      const head: Head = { ...state.chats.find((c) => c.id === chat)!, original: at };
      store.keep(head);
      state.chats = state.chats.map((c) => (c.id === chat ? head : c));
    },
    favor(what: Favorite, on: boolean) {
      writer(this);
      const word = (v: unknown, most = 200): v is string => typeof v === "string" && v.length > 0 && v.length <= most;
      const { place, provider, model, effort, names } = what ?? ({} as Partial<Favorite>);
      if (![place, provider, model, names?.place, names?.provider, names?.model].every((v) => word(v)) || (effort !== undefined && !(word(effort, 40) && word(names?.effort, 40)))) throw refuse("bad-favorite", "A favorite names a place, a provider and a model.");
      const one: Favorite = { place: place!, provider: provider!, model: model!, ...(effort !== undefined && { effort }), names: { place: names!.place, provider: names!.provider, model: names!.model, ...(effort !== undefined && { effort: names!.effort }) } };
      const rest = (state.favorites ?? []).filter((f) => !sameFavorite(f, one));
      if (on && rest.length >= MAX_FAVORITES) throw refuse("full", `Chat keeps ${MAX_FAVORITES} favorites. Take the star off one to add another.`);
      const all = on ? [...rest, one] : rest;
      store.keepFavorites(all);
      state.favorites = all;
    },
    mark(chat: string, { title, pinned, archived }: { title?: string; pinned?: boolean; archived?: boolean }) {
      writer(this);
      there(chat);
      const head: Head = marked(state.chats.find((c) => c.id === chat)!, { title, pinned, archived });
      store.keep(head);
      state.chats = state.chats.map((c) => (c.id === chat ? head : c));
    },
    fork(chat: string, as: string) {
      writer(this);
      there(chat);
      if (!isId(as)) throw refuse("bad-id", "A conversation has an id.");
      // Asked again, as its answer was lost: what the two have in common. One may have gone on since.
      if (state.chats.some((c) => c.id === as)) {
        const there = new Set(store.turnsAfter(chat, null));
        return { turn: store.turnsAfter(as, null).findLast((t) => there.has(t)) ?? null };
      }
      if (state.chats.length >= MAX_CHATS) throw refuse("full", `Chat keeps ${MAX_CHATS} conversations. Delete some to start another.`);
      const { title, made, turn } = state.chats.find((c) => c.id === chat)!;
      const head: Head = { id: as, title, at: Date.now(), rev: 1, named: true, forked: true, ...(made && { made: { ...made } }), ...(turn && { turn }) };
      store.copy(chat, as);
      store.keep(head);
      state.chats = [head, ...state.chats];
      return { turn: turn ?? null };
    },
    remove(chat: string, saw?: Saw) {
      writer(this);
      const head = state.chats.find((c) => c.id === chat);
      if (head && saw && !sameChat(store, head, saw)) throw refuse("changed", "That conversation has changed somewhere else since, so it stays.");
      store.remove(chat);
      originals.remove(chat);
      state.chats = state.chats.filter((c) => c.id !== chat);
    },
  }));
  return { state, commands };
});

/** The file's Statewire host as one fetch handler. Built once per LiveWorker, on its first request; `env` is the LiveWorker's. */
export const chatHost = (file: ChatFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => ChatHost(file), env, sql);
