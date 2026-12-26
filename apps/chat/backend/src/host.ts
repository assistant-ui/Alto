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
import { DIFFERS, ID, MAX_CHATS, MAX_MESSAGE, titleOf, type Head, type Made, type Message, type State } from "./chat";

/** A conversation from elsewhere: named, and with the time it was last added to. */
export type Brought = Pick<Head, "id" | "title" | "at" | "made">;

export type Commands = {
  /** Keeps a message: a new one at the conversation's end, or in place of the one with its id. The person's own starts a conversation there is none of. */
  write(chat: string, message: Message): { rev: number };
  /** The draft the conversation is about from now on. */
  about(chat: string, made: Made): { rev: number };
  remove(chat: string): void;
  /** Takes along a conversation from Alto's own chat, in as many calls as its messages need: it is there once `last` came. One that is there already gets the messages it doesn't have, at its end. */
  bring(chat: Brought, messages: Message[], last: boolean): { had: boolean };
  /** The original of `at` is here whole, by the sums of its lines: refused unless each is what the file worked out itself. */
  whole(chat: string, at: number, sums: string[]): void;
};

type Query = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** How much of a conversation one answer brings: a file's answer has room for a few pictures. */
const PAGE = 2_000_000;

/** The file's conversations, in its SQLite. */
export class Store {
  readonly #sql: Query;
  constructor(sql: Query) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, title TEXT NOT NULL, at INTEGER NOT NULL, rev INTEGER NOT NULL, made TEXT)`);
    if (!sql(`PRAGMA table_info(chats)`).some((c) => c.name === "original")) sql(`ALTER TABLE chats ADD COLUMN original INTEGER`);
    sql(`CREATE TABLE IF NOT EXISTS messages (n INTEGER PRIMARY KEY AUTOINCREMENT, chat TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, UNIQUE (chat, id))`);
  }

  heads(): Head[] {
    return this.#sql(`SELECT id, title, at, rev, made, original FROM chats ORDER BY at DESC`).map((r) => ({
      id: String(r.id),
      title: String(r.title),
      at: Number(r.at),
      rev: Number(r.rev),
      ...(r.made ? { made: JSON.parse(String(r.made)) as Made } : {}),
      ...(r.original != null ? { original: Number(r.original) } : {}),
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

  ids(chat: string): Set<string> {
    return new Set(this.#sql(`SELECT id FROM messages WHERE chat = ?`, chat).map((r) => String(r.id)));
  }

  keep(head: Head) {
    this.#sql(
      `INSERT INTO chats (id, title, at, rev, made, original) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET title = excluded.title, at = excluded.at, rev = excluded.rev, made = excluded.made, original = excluded.original`,
      head.id, head.title, head.at, head.rev, head.made ? JSON.stringify(head.made) : null, head.original ?? null,
    );
  }

  write(chat: string, id: string, body: string) {
    this.#sql(`INSERT INTO messages (chat, id, body) VALUES (?, ?, ?) ON CONFLICT (chat, id) DO UPDATE SET body = excluded.body`, chat, id, body);
  }

  remove(chat: string) {
    this.#sql(`DELETE FROM messages WHERE chat = ?`, chat);
    this.#sql(`DELETE FROM chats WHERE id = ?`, chat);
  }
}

const refuse = (code: string, message: string) => new StatewireReject(message, { code });
function writer(who: StatewireHost.Ctx) {
  if (!canWrite(who)) throw refuse("forbidden", "Only the file's owner and editors write here.");
}
const isId = (v: unknown): v is string => typeof v === "string" && ID.test(v);

const ChatHost = resource(({ store, originals }: { store: Store; originals: Originals }) => {
  const [state] = useStatewireState<State>(() => ({ chats: store.heads() }));

  /** `id` with `change` made to it, first in the list. */
  const changed = (id: string, change: (head: Head) => void) => {
    const head: Head = { ...state.chats.find((c) => c.id === id)! };
    change(head);
    head.rev++;
    head.at = Date.now();
    store.keep(head);
    state.chats = [head, ...state.chats.filter((c) => c.id !== id)];
    return { rev: head.rev };
  };
  const there = (id: unknown) => {
    if (!state.chats.some((c) => c.id === id)) throw refuse("gone", "This conversation was deleted.");
  };

  const commands = useStatewireCommands({
    write(chat: string, message: Message) {
      writer(this);
      if (!isId(chat) || !isId(message?.id)) throw refuse("bad-id", "A conversation and a message have an id.");
      const body = JSON.stringify(message);
      if (body.length > MAX_MESSAGE) throw refuse("too-big", "This message is too big to keep. Attach less at once.");
      if (message.from === "person") {
        if (typeof message.text !== "string") throw refuse("bad-message", "A message has words.");
        if (!state.chats.some((c) => c.id === chat)) {
          if (state.chats.length >= MAX_CHATS) throw refuse("full", `Chat keeps ${MAX_CHATS} conversations. Delete some to start another.`);
          state.chats = [{ id: chat, title: titleOf(message.text), at: Date.now(), rev: 0 }, ...state.chats];
        }
      } else if (message.from !== "assistant" || !Array.isArray(message.parts)) throw refuse("bad-message", "A message is the person's or the assistant's.");
      // An answer never brings back a conversation that was deleted while it was written.
      there(chat);
      store.write(chat, message.id, body);
      return changed(chat, () => {});
    },
    about(chat: string, made: Made) {
      writer(this);
      there(chat);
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
        for (const m of more) store.write(chat.id, m.id, JSON.stringify(m));
        if (more.length) {
          const head: Head = { ...known, rev: known.rev + 1, at: Math.max(known.at, Math.min(Number(chat.at) || 0, Date.now())) };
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
    remove(chat: string) {
      writer(this);
      store.remove(chat);
      originals.remove(chat);
      state.chats = state.chats.filter((c) => c.id !== chat);
    },
  });
  return { state, commands };
});

/** The file's Statewire host as one fetch handler. Built once per LiveWorker, on its first request; `env` is the LiveWorker's. */
export const chatHost = (store: Store, originals: Originals, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => ChatHost({ store, originals }), env, sql);
