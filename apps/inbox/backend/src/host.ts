// Inbox's Statewire host: the person's threads for the page, their commands, and the MCP server their agents answer
// through, all one instance, served by @alto-os/sdk/statewire's statewireFile (inboxHost). Threads and messages live
// in the file's SQLite (Store); the state is what the page shows, read from there when the host is built and kept in
// step by each command.
//
//   State   { threads: [{ id, title, at, lastAt, session?, archived?, endedSession? }], messages: [{ id, thread, at, from, by?, text, replyTo? }] }
//           (the page sorts the threads by lastAt; by: the agent, as its session names it)
//   Tools   threads {}                          the threads not archived, newest first: a session's own only (see below)
//           thread { id, since? }               one thread and its messages, oldest first (since: after that message)
//           reply { thread, text, replyTo?, id? }   the agent's answer in a thread bound to its session
//           wait_for_events { names?, cursor? } statewire's: waits for `message`
//   Events  message { thread, id, text, at }    the person's words in a thread, for the session bound to it
//           thread.bound { thread, title, at, session }  a thread handed to a session (bind), for that session alone:
//                                       read its history with thread
//
// A thread talks to one agent session (thread.session), which the page starts with alto.agents and binds. A call that
// an agent session relays (this.caller.claims.session, Alto's caller().session) reads and answers only the threads bound
// to that session, and every event it reads (a stream, a poll, wait_for_events) is only theirs (each event's filter):
// an agent in one session never reads another's threads. The person's own calls (the page, a CLI) see every thread; only the person
// writes in one (say), and only the bound session's agent answers (reply).
//
// Ids come from whoever writes, so a command sent twice adds nothing. Events live in the file's SQLite
// (@alto-os/sdk/statewire's fileEvents), so a cursor resumes after a restart. Hooks come from "react", which this
// package's build (apps/static-app.vite.ts) and scripts/app-stub.mjs read as tap's react-shim.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type AltoClaims, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { useEffect } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { asSeen } from "alto-ui/as-seen";
import { ID, MAX_CHARS, MAX_MESSAGES, MAX_THREADS, MAX_TITLE, allSeen, titleFrom, type Message, type State, type Thread, type ThreadSession } from "../../shared/inbox";

export type { State };
export type Commands = {
  newThread(id: string): { id: string };
  /** `saw`, here and in archive: what the page showed of the thread (seenIn); one with a message nobody saw there stays. */
  remove(id: string, saw?: string[]): { removed: string };
  archive(id: string, saw?: string[]): { id: string };
  unarchive(id: string): { id: string };
  /** `saw`, here and in unbind: the id of the session the thread had on the page, "" for none; it keeps another one it got since. */
  bind(thread: string, session: ThreadSession, saw?: string): { id: string };
  unbind(thread: string, saw?: string): { id: string };
  settle(live: string[]): { unbound: string[] };
  ended(session: string): { unbound: string[] };
  say(thread: string, id: string, text: string): { id: string };
  reply(thread: string, id: string, text: string, replyTo?: string): { id: string };
};

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The inbox's threads and messages, in its SQLite. */
export class Store {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS threads (id TEXT PRIMARY KEY, title TEXT NOT NULL, at INTEGER NOT NULL, last_at INTEGER NOT NULL, session TEXT)`);
    // archived came after the first files: theirs gains it, empty.
    if (!sql(`PRAGMA table_info(threads)`).some((c) => c.name === "archived")) sql(`ALTER TABLE threads ADD COLUMN archived INTEGER`);
    // So did ended (a thread's session that ended, endedSession).
    if (!sql(`PRAGMA table_info(threads)`).some((c) => c.name === "ended")) sql(`ALTER TABLE threads ADD COLUMN ended TEXT`);
    sql(`CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, thread TEXT NOT NULL, at INTEGER NOT NULL, from_ TEXT NOT NULL, by_ TEXT, text TEXT NOT NULL, reply_to TEXT)`);
    sql(`CREATE TABLE IF NOT EXISTS ending (id TEXT PRIMARY KEY, session TEXT NOT NULL)`);
  }

  state(): State {
    const threads = this.#sql(`SELECT id, title, at, last_at, session, archived, ended FROM threads ORDER BY at DESC, rowid DESC`).map((r) => ({
      id: String(r.id),
      title: String(r.title),
      at: Number(r.at),
      lastAt: Number(r.last_at),
      ...(r.session !== null ? { session: JSON.parse(String(r.session)) as ThreadSession } : {}),
      ...(r.archived !== null ? { archived: Number(r.archived) } : {}),
      ...(r.ended !== null && r.ended !== undefined ? { endedSession: JSON.parse(String(r.ended)) as ThreadSession } : {}),
    }));
    const messages = this.#sql(`SELECT id, thread, at, from_, by_, text, reply_to FROM messages ORDER BY at, rowid`).map((r) => ({
      id: String(r.id),
      thread: String(r.thread),
      at: Number(r.at),
      from: r.from_ === "agent" ? ("agent" as const) : ("person" as const),
      ...(r.by_ !== null ? { by: String(r.by_) } : {}),
      text: String(r.text),
      ...(r.reply_to !== null ? { replyTo: String(r.reply_to) } : {}),
    }));
    const ending = this.#sql(`SELECT session FROM ending ORDER BY rowid`).map((r) => JSON.parse(String(r.session)) as ThreadSession);
    return { threads, messages, ending };
  }

  addEnding(s: ThreadSession): void {
    this.#sql(`INSERT OR IGNORE INTO ending (id, session) VALUES (?, ?)`, s.id, JSON.stringify(s));
  }

  removeEnding(id: string): void {
    this.#sql(`DELETE FROM ending WHERE id = ?`, id);
  }

  /** The session a thread is bound to, read straight from the file (the message event's filter checks it). */
  sessionOf(thread: string): string | undefined {
    const [r] = this.#sql(`SELECT session FROM threads WHERE id = ?`, thread);
    return r?.session ? (JSON.parse(String(r.session)) as ThreadSession).id : undefined;
  }

  addThread(t: Thread): void {
    this.#sql(`INSERT INTO threads (id, title, at, last_at, session) VALUES (?, ?, ?, ?, NULL)`, t.id, t.title, t.at, t.lastAt);
  }

  setThread(t: Thread): void {
    this.#sql(`UPDATE threads SET title = ?, last_at = ?, session = ?, archived = ?, ended = ? WHERE id = ?`, t.title, t.lastAt, t.session ? JSON.stringify(t.session) : null, t.archived ?? null, t.endedSession ? JSON.stringify(t.endedSession) : null, t.id);
  }

  removeThread(id: string): void {
    this.#sql(`DELETE FROM messages WHERE thread = ?`, id);
    this.#sql(`DELETE FROM threads WHERE id = ?`, id);
  }

  addMessage(m: Message): void {
    this.#sql(`INSERT INTO messages (id, thread, at, from_, by_, text, reply_to) VALUES (?, ?, ?, ?, ?, ?, ?)`, m.id, m.thread, m.at, m.from, m.by ?? null, m.text, m.replyTo ?? null);
  }
}

/** The file as the host reads and writes it. Inbox (index.ts) gives it. */
interface InboxFile {
  store: Store;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
  /** The platform's word that a session ended (Inbox's onSessionEnded), which the host acts on. */
  sessionEnds: SessionEnds;
}

/**
 * Sessions the platform says ended (index.ts onSessionEnded), handed to the host: each waits until the host listens,
 * and tell() settles once the host acted on it (or failed to: the platform then tells it again).
 */
export class SessionEnds {
  #listener?: (id: string) => unknown;
  #waiting: { id: string; done: () => void; fail: (e: unknown) => void }[] = [];

  tell(id: string): Promise<void> {
    return new Promise((done, fail) => {
      this.#waiting.push({ id, done, fail });
      this.#flush();
    });
  }

  listen(fn: (id: string) => unknown): () => void {
    this.#listener = fn;
    this.#flush();
    return () => {
      if (this.#listener === fn) this.#listener = undefined;
    };
  }

  #flush() {
    const fn = this.#listener;
    if (!fn) return;
    for (const w of this.#waiting.splice(0)) Promise.resolve().then(() => fn(w.id)).then(() => w.done(), w.fail);
  }
}


/** How new a bind settle leaves alone: the page's list of live sessions may be older. */
const SETTLE_MS = 60_000;

const MESSAGE_EVENT = {
  type: "object",
  properties: {
    thread: { type: "string", description: "The thread's id: answer with reply { thread }." },
    id: { type: "string", description: "The message's id: reply's replyTo." },
    text: { type: "string" },
    at: { type: "integer", description: "When it was written (ms)." },
  },
  required: ["thread", "id", "text", "at"],
} as const;

const BOUND_EVENT = {
  type: "object",
  properties: {
    thread: { type: "string", description: "The thread's id: read it with thread { id }, answer with reply { thread }." },
    title: { type: "string" },
    at: { type: "integer", description: "When it was handed to you (ms)." },
    session: { type: "string", description: "Your session's id." },
  },
  required: ["thread", "title", "at", "session"],
} as const;

/** The agent session that relayed a call, or opened a subscription, if one did (Alto's caller().session): its id. */
const sessionOf = (who: { claims: unknown }): string | undefined => (who.claims as AltoClaims | undefined)?.session?.id;

const InboxHost = resource((file: InboxFile) => {
  const [state] = useStatewireState<State>(() => file.store.state());
  const message = useMcpEvent({
    description: "The person's words in one of your threads. Answer with reply { thread, text }.",
    payload: MESSAGE_EVENT,
    // An agent session hears only the threads bound to it, by every path (stream, poll, wait_for_events); the person hears all.
    filter: (_, { thread }, subscriber) => {
      const session = sessionOf(subscriber);
      return !session || file.store.sessionOf(thread) === session;
    },
  });
  const bound = useMcpEvent({
    description: "A thread the person handed to your session, maybe with messages already in it: read it with thread { id }, and answer what has no reply yet with reply { thread, text }.",
    payload: BOUND_EVENT,
    // Only the session it was handed to, even once the thread moves on to another.
    filter: (_, { session }, subscriber) => {
      const own = sessionOf(subscriber);
      return !own || own === session;
    },
  });
  const { emit } = message;
  const { emit: emitBound } = bound;
  useEffect(() => file.events.attach({ message: emit, "thread.bound": emitBound }), [file, emit, emitBound]);

  /** The thread a call names, or its refusal: for a session's call, only a thread bound to that session. */
  const find = (id: unknown, session?: string): Thread => {
    const thread = typeof id === "string" ? state.threads.find((t) => t.id === id) : undefined;
    if (!thread || (session && thread.session?.id !== session)) throw new StatewireReject("No such thread here. threads lists yours.", { code: "not-found" });
    return thread;
  };
  /** A thread that isn't archived, or the refusal. */
  const live = (thread: Thread): Thread => {
    if (thread.archived) throw new StatewireReject("This thread is archived. Unarchive it first.", { code: "archived" });
    return thread;
  };
  /** A message's words as they are kept, or their refusal. */
  const words = (text: unknown): string => {
    if (typeof text !== "string" || !text.trim()) throw new StatewireReject("Send some text.", { code: "empty" });
    if ([...text].length > MAX_CHARS) throw new StatewireReject(`A message is at most ${MAX_CHARS} characters.`, { code: "too-long" });
    return text;
  };
  const checkId = (id: unknown, what: string): string => {
    if (typeof id !== "string" || !ID.test(id)) throw new StatewireReject(`A ${what}'s id is 1 to 40 letters, digits, dashes or underscores.`, { code: "bad-id" });
    return id;
  };
  /** Keeps a new message, at the end of its thread, which is now its thread's newest. */
  const add = (thread: Thread, m: Message) => {
    if (state.messages.length >= MAX_MESSAGES) throw new StatewireReject(`An inbox keeps at most ${MAX_MESSAGES} messages. Delete some threads first.`, { code: "full" });
    file.store.addMessage(m);
    state.messages.push(m);
    thread.lastAt = m.at;
    file.store.setThread(thread);
  };
  /** A thread lets go of its session, which ended: endedSession keeps it, for the page to say so. */
  const letGo = (thread: Thread) => {
    thread.endedSession = thread.session;
    delete thread.session;
    file.store.setThread(thread);
  };
  /** Refuses what was pressed before somebody wrote in the thread: a delete or an archive goes by what was seen (alto-ui/as-seen). */
  const unchanged = (id: string, saw?: string[]) => {
    if (!allSeen(state, id, saw)) throw new StatewireReject("Something new came in that thread since, so it stays.", { code: "changed" });
  };
  /** The same for a thread's session: it keeps one it got since. */
  const sameSession = (thread: Thread, saw?: string) => {
    if (thread.session && !asSeen(thread.session.id, saw)) throw new StatewireReject("That thread got another session since, so it keeps it.", { code: "changed" });
  };
  /** A thread goes, or is archived: its session is to end, unless another thread uses it. */
  const leave = ({ id, session }: Thread) => {
    if (!session || state.ending.some((s) => s.id === session.id) || state.threads.some((t) => t.id !== id && t.session?.id === session.id)) return;
    const s = { ...session };
    file.store.addEnding(s);
    state.ending.push(s);
  };
  /** One of those has ended, or is let go. */
  const left = (id: string) => {
    if (!state.ending.some((s) => s.id === id)) return;
    file.store.removeEnding(id);
    state.ending = state.ending.filter((s) => s.id !== id);
  };
  /** The person's own call: the page or a CLI, never an agent session. */
  const person = (ctx: StatewireHost.Ctx, what: string) => {
    if (!canWrite(ctx) || sessionOf(ctx.caller)) throw new StatewireReject(`Only the inbox's person ${what}.`, { code: "forbidden" });
  };

  const commands = useStatewireCommands({
    newThread(id: string) {
      person(this, "starts a thread");
      checkId(id, "thread");
      // One already there answers as made: a retry after a lost answer adds nothing.
      if (state.threads.some((t) => t.id === id)) return { id };
      if (state.threads.length >= MAX_THREADS) throw new StatewireReject(`An inbox keeps at most ${MAX_THREADS} threads. Delete some first.`, { code: "full" });
      const now = Date.now();
      const thread: Thread = { id, title: "", at: now, lastAt: now };
      file.store.addThread(thread);
      state.threads.unshift(thread);
      return { id };
    },
    remove(id: string, saw?: string[]) {
      person(this, "deletes a thread");
      // A thread already gone answers as removed.
      const thread = state.threads.find((t) => t.id === id);
      if (!thread) return { removed: String(id) };
      unchanged(id, saw);
      leave(thread);
      file.store.removeThread(id);
      state.threads = state.threads.filter((t) => t.id !== id);
      state.messages = state.messages.filter((m) => m.thread !== id);
      return { removed: id };
    },
    archive(threadId: string, saw?: string[]) {
      person(this, "archives a thread");
      const thread = find(threadId);
      if (thread.archived) return { id: thread.id };
      unchanged(thread.id, saw);
      // An archived thread has no session.
      leave(thread);
      thread.archived = Date.now();
      delete thread.session;
      delete thread.endedSession;
      file.store.setThread(thread);
      return { id: thread.id };
    },
    unarchive(threadId: string) {
      person(this, "unarchives a thread");
      const thread = find(threadId);
      if (!thread.archived) return { id: thread.id };
      delete thread.archived;
      file.store.setThread(thread);
      return { id: thread.id };
    },
    bind(threadId: string, session: ThreadSession, saw?: string) {
      person(this, "picks a thread's session");
      const thread = live(find(threadId));
      const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
      if (!session || typeof session.id !== "string" || !/^as_[A-Za-z0-9_-]{22}$/.test(session.id)) throw new StatewireReject("Send the session alto.agents gave.", { code: "bad-session" });
      if (state.ending.some((s) => s.id === session.id)) throw new StatewireReject("That session is ending. Pick another one, or start a new one.", { code: "ending" });
      const handed = thread.session?.id !== session.id;
      if (handed) sameSession(thread, saw);
      thread.session = { id: session.id, name: str(session.name, 80), host: str(session.host, 80), provider: str(session.provider, 80), by: String(this.caller.auth), at: Date.now() };
      delete thread.endedSession;
      file.store.setThread(thread);
      // Its agent hears that the thread is its own now, and reads what was said before it came.
      if (handed) file.events.emit("thread.bound", { thread: thread.id, title: thread.title, at: Date.now(), session: session.id }, this.caller);
      return { id: thread.id };
    },
    unbind(threadId: string, saw?: string) {
      person(this, "unbinds a thread");
      const thread = find(threadId);
      if (!thread.session) return { id: thread.id };
      sameSession(thread, saw);
      delete thread.session;
      file.store.setThread(thread);
      return { id: thread.id };
    },
    /**
     * The caller's own sessions that ended while no page of theirs looked: each thread they bound (or, bound before
     * binds were recorded, any for the file's owner) whose session isn't among `live`, the ids their alto.agents.list()
     * gave, lets go of it. alto.agents lists only the caller's own sessions, so another person's are never touched, and
     * one bound in the last SETTLE_MS may be newer than that list.
     */
    settle(live: string[]) {
      person(this, "settles threads' sessions");
      if (!Array.isArray(live) || live.length > MAX_THREADS || !live.every((id) => typeof id === "string")) throw new StatewireReject("Send the ids alto.agents.list() gave.", { code: "bad-request" });
      const me = String(this.caller.auth);
      const owner = (this.caller.claims as AltoClaims).roles.includes("owner");
      const unbound: string[] = [];
      const over = (s: ThreadSession) => !live.includes(s.id) && (s.by !== undefined ? s.by === me : owner) && (s.at ?? 0) <= Date.now() - SETTLE_MS;
      for (const s of [...state.ending]) if (over(s)) left(s.id);
      for (const thread of state.threads) {
        if (!thread.session || !over(thread.session)) continue;
        letGo(thread);
        unbound.push(thread.id);
      }
      return { unbound };
    },
    /**
     * Session `id` ended: each thread bound to it lets go of it and keeps it as endedSession, which the page shows. From
     * the platform (Inbox's onSessionEnded, as Alto ends a session: the host's own call), and from a page that heard the
     * end (alto.agents.watch). Ending is final, so anyone who may write says so.
     */
    ended(id: string) {
      if (this.caller !== commands.self) person(this, "says a session ended");
      left(id);
      const unbound: string[] = [];
      for (const thread of state.threads) {
        if (thread.session?.id !== id) continue;
        letGo(thread);
        unbound.push(thread.id);
      }
      return { unbound };
    },
    say(threadId: string, id: string, text: string) {
      person(this, "writes in a thread");
      const thread = live(find(threadId));
      checkId(id, "message");
      const had = state.messages.find((m) => m.id === id);
      if (had && had.text !== text) throw new StatewireReject("Your message was sent after all, as you wrote it first. Send this one again to have both.", { code: "already" });
      if (had) return { id };
      const kept = words(text);
      if (!thread.title) thread.title = titleFrom(kept).slice(0, MAX_TITLE);
      const m: Message = { id, thread: thread.id, at: Date.now(), from: "person", text: kept };
      add(thread, m);
      file.events.emit("message", { thread: thread.id, id, text: kept, at: m.at }, this.caller);
      return { id };
    },
    reply(threadId: string, id: string, text: string, replyTo?: string) {
      const session = sessionOf(this.caller);
      if (!canWrite(this) || !session) throw new StatewireReject("Only the agent of a thread's session answers in it.", { code: "forbidden" });
      const thread = find(threadId, session);
      checkId(id, "message");
      if (state.messages.some((m) => m.id === id)) return { id };
      const kept = words(text);
      if (replyTo !== undefined && !state.messages.some((m) => m.id === replyTo && m.thread === thread.id)) throw new StatewireReject("replyTo names a message of this thread.", { code: "bad-reply-to" });
      add(thread, { id, thread: thread.id, at: Date.now(), from: "agent", by: thread.session!.provider || thread.session!.name, text: kept, ...(replyTo ? { replyTo } : {}) });
      return { id };
    },
  });

  // A session that ended, as the platform says (onSessionEnded): its threads let go of it at once.
  useEffect(() => file.sessionEnds.listen((id) => commands.as(commands.self).ended(id)), [file, commands]);

  /** The threads a caller may read: a session's own, or every one for the person. */
  const readable = (caller: StatewireHost.Caller) => {
    const session = sessionOf(caller);
    return session ? state.threads.filter((t) => t.session?.id === session) : state.threads;
  };

  const mcp = useMcpServer({
    name: "inbox",
    instructions:
      "The person's Inbox: threads, each a conversation between them and one agent session. A thread handed to your session arrives as the thread.bound event (read it with thread { id }), and their words in it as the message event; answer with reply { thread, text }. threads lists your threads, thread { id } reads one. Only your session's threads are yours to read and answer.",
    tools: {
      threads: tool({
        description: "Your threads that aren't archived, newest first: each one's id, title, when it last changed, and its last message (from the person or an agent).",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: (_, { caller }) => {
          const lastByThread = new Map<string, Message>();
          for (const m of state.messages) lastByThread.set(m.thread, m);
          const threads = readable(caller).filter((t) => !t.archived).sort((a, b) => b.lastAt - a.lastAt).map((t) => {
            const last = lastByThread.get(t.id);
            return { id: t.id, title: t.title, lastAt: t.lastAt, ...(last ? { last: { id: last.id, from: last.from, text: last.text } } : {}) };
          });
          return { threads };
        },
      }),
      thread: tool({
        description: "One of your threads, by its id, and its messages oldest first; with since (a message's id), only the ones after it.",
        parameters: { type: "object", properties: { id: { type: "string" }, since: { type: "string" } }, required: ["id"] },
        annotations: { readOnlyHint: true },
        execute: ({ id, since }, { caller }) => {
          const thread = find(id, sessionOf(caller));
          const all = state.messages.filter((m) => m.thread === thread.id);
          const from = since ? all.findIndex((m) => m.id === since) + 1 : 0;
          return { id: thread.id, title: thread.title, messages: all.slice(from).map(({ thread: _thread, ...m }) => m) };
        },
      }),
      reply: tool({
        description: `Answers in one of your threads, up to ${MAX_CHARS} characters: { thread, text, replyTo?: the message you answer, id?: your own id for it, so a retry adds nothing }. Answers its id.`,
        parameters: { type: "object", properties: { thread: { type: "string" }, text: { type: "string" }, replyTo: { type: "string" }, id: { type: "string" } }, required: ["thread", "text"] },
        execute: ({ thread, text, replyTo, id }, { caller }) => commands.as(caller).reply(thread, id ?? crypto.randomUUID(), text, replyTo),
      }),
    },
    events: { message, "thread.bound": bound },
    eventStore: file.events.store,
  });
  return { state, commands, mcp };
});

/**
 * The file's Statewire host as one fetch handler (@alto-os/sdk/statewire's statewireFile): its state for the page at
 * /sw, and its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const inboxHost = (file: InboxFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => InboxHost(file), env, sql);
