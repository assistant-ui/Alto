// The messages of one stream as its view has them: its document (the newest, which the host keeps in step), and the older
// ones history answered as the person scrolled up. Older ones are kept only while each new document goes on from the last:
// then what slides out of it joins them, as it was there, and one that changes is read again (State's `touched`). After any
// break they are dropped, so scrolling up reads them as they are by then, and once the person is back at the newest all but
// the last go (letGo). After each reconnect there is no document until view answers: the last one stays in view till then.
// One message can be held (someone is changing it): it stays in the list when the rest around it goes, and is gone only
// when the host says so.
import { useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { quoteText, STREAM_PROTOCOL, STREAM_SIZE, type Message, type State, type Stream } from "../shared/community";
import type { Send } from "./main";

export type Documents = { get: (protocol: string, key?: readonly string[]) => unknown; subscribe: (listener: () => void) => () => void };

/** How often one read of older messages starts over because the oldest one shown went meanwhile. */
const TRIES = 3;

type Ask = { history: (before: string) => Promise<Stream>; message: (id: string) => Promise<Message | null> };

/** A stream's messages on the page. `ask`: the host's history and message for it. `draw` runs after each change. */
class Kept {
  doc?: Stream;
  older?: Stream;
  /** The last break: `after` is the newest message shown before it. */
  broke?: { after: number };
  /** The message held, as it was last heard of; `gone`: the host says that it is deleted. */
  held?: { id: string; message?: Message; gone?: true };
  #cut = false;
  /** How often the older ones were dropped: what was asked before a drop is no answer after it. */
  #drops = 0;
  readonly #ask: Ask;
  readonly #draw: () => void;

  constructor(ask: Ask, draw: () => void) {
    this.#ask = ask;
    this.#draw = draw;
  }

  /** Message `id` is held from now on, or none is. */
  hold(id: string | undefined, as?: Message): void {
    if (this.held?.id === id) return;
    this.held = id === undefined ? undefined : { id, message: this.#listed(id) ?? (as?.id === id ? as : undefined) };
  }

  #listed(id: string): Message | undefined {
    return [...(this.doc?.messages ?? []), ...(this.older?.messages ?? []), ...(this.doc?.root ? [this.doc.root] : [])].find((m) => m.id === id);
  }

  /** The held message as it is now: from the list, or, where that may not say so yet (`ask`), from the host. */
  async #look(ask: boolean): Promise<void> {
    const { held } = this;
    if (!held || held.gone || this.#cut) return;
    const listed = this.#listed(held.id);
    // The document has every message from its first on: one that belongs there and isn't in it was deleted.
    const { doc } = this;
    if (!listed && held.message && doc && (!doc.more || held.message.n >= (doc.messages[0]?.n ?? 0))) {
      held.gone = true;
      return this.#draw();
    }
    if (!listed && !ask) return;
    // Not answered, it is as it was: a save says what the file says.
    const now = ask ? await this.#ask.message(held.id).catch(() => held.message) : listed;
    if (this.held !== held || held.gone || (now === held.message && now && !now.deleted)) return;
    if (now && !now.deleted) held.message = now;
    else held.gone = true;
    this.#draw();
  }

  /** The stream's document as it is now, or none while the page is cut off. */
  follow(doc: Stream | undefined): void {
    if (!doc) return void (this.#cut = true);
    const before = this.doc?.messages ?? [];
    const from = doc.messages[0]?.n ?? 0;
    const goesOn = !this.#cut && (!before.length || before.at(-1)!.n >= from);
    this.doc = doc;
    this.#cut = false;
    if (!goesOn) this.#break(before.at(-1));
    // It holds the whole stream.
    else if (!doc.more) this.#forget();
    else if (this.older) this.older = { ...this.older, messages: [...this.older.messages.filter((m) => !before.length || m.n < before[0]!.n), ...before].filter((m) => m.n < from) };
    void this.#look(!goesOn);
    this.#draw();
  }

  /** `newest`: the newest message shown till now, if any was. */
  #break(newest: Message | undefined): void {
    this.#forget();
    if (newest) this.broke = { after: newest.n };
  }

  #forget(): void {
    this.older = undefined;
    this.#drops++;
  }

  /** What is older may not be so any more. */
  drop(): void {
    this.#break(this.doc?.messages.at(-1));
    void this.#look(true);
    this.#draw();
  }

  /** Message `id` changed or went. */
  async touch(id: string): Promise<void> {
    if (this.held?.id === id) void this.#look(true);
    // The document has it as it is.
    if (!this.older || this.doc?.messages.some((m) => m.id === id)) return;
    const drops = this.#drops;
    try {
      const now = await this.#ask.message(id);
      if (this.#drops !== drops) return;
      this.older = { ...this.older, messages: this.older.messages.flatMap((m) => (m.id === id ? (now ? [now] : []) : [requoted(m, id, now)])) };
      this.#draw();
    } catch {
      if (this.#drops === drops) this.drop();
    }
  }

  /** For who is back at the newest: of many older ones only the last stay, and scrolling up reads the others again. */
  letGo(): void {
    if (!this.older || this.held || this.older.messages.length < 2 * STREAM_SIZE) return;
    this.older = { messages: this.older.messages.slice(-STREAM_SIZE), more: true };
    this.#draw();
  }

  get #oldest(): Message | undefined {
    return this.older?.messages[0] ?? this.doc?.messages[0];
  }

  /** Reads the messages before the oldest shown; answers whether any came. Throws what the host said. */
  async readOlder(): Promise<boolean> {
    for (let tries = 0; tries < TRIES; tries++) {
      const first = this.#oldest;
      if (!first || !(this.older ?? this.doc)!.more) return false;
      // From here on what slides out of the document is kept, so new messages never make the answer miss.
      this.older ??= { messages: [], more: true };
      const drops = this.#drops;
      const got = await this.#ask.history(first.id).catch((e: unknown) => {
        // Deleted meanwhile: again, from the one that is oldest now.
        if (this.#oldest?.id === first.id) throw e;
      });
      if (!got || this.#drops !== drops || this.#oldest?.id !== first.id) continue;
      this.older = { messages: [...got.messages, ...(this.older?.messages ?? [])], more: got.more };
      this.#draw();
      return got.messages.length > 0;
    }
    return false;
  }
}

/** `held`: the message someone is changing, which `gone` says was deleted. Stream `id`'s messages, for its own view alone: made anew (keyed by it) each time the stream opens, so nothing kept from the last time is shown beside a newer document. */
export function useStream(id: string, documents: Documents | undefined, send: Send, touched: State["touched"], problem: (e: unknown) => void, hold: string | undefined, /** That message, where the list may not have it yet. */ as?: Message) {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const [kept] = useState(() => new Kept({ history: (before) => send.history(id, before, STREAM_SIZE), message: (m) => send.message(m) }, draw));
  const now = () => documents?.get(STREAM_PROTOCOL, [id]) as Stream | undefined;
  const doc = useSyncExternalStore((listen) => documents?.subscribe(listen) ?? (() => {}), now);
  useLayoutEffect(() => kept.follow(doc), [doc]);
  useLayoutEffect(() => kept.hold(hold, as), [hold]);

  const latest = touched.at(-1)?.v ?? 0;
  const seen = useRef(latest);
  useEffect(() => {
    // The changes are in the document by now, drawn yet or not.
    kept.follow(now());
    // More changed at once than the state names.
    if (touched[0] && touched[0].v > seen.current + 1 && (kept.older || kept.held)) kept.drop();
    for (const t of touched) if (t.v > seen.current && t.stream === id) void kept.touch(t.id);
    seen.current = latest;
  }, [latest]);

  /** Answers once what came is in the list. `before`: right before it is drawn there, which is long after it was asked for. */
  const readOlder = (before?: () => void) =>
    kept.readOlder().then(
      (came) => (before?.(), flushSync(draw), came),
      (e: unknown) => (problem(e), false),
    );
  return { stream: doc ?? kept.doc, older: kept.older, readOlder, letGo: () => kept.letGo(), broke: kept.broke, held: kept.held?.message, gone: !!kept.held?.gone };
}

/** A message whose reply quotes message `id`, with that one as it is now. */
function requoted(m: Message, id: string, now: Message | null): Message {
  if (m.reply?.id !== id) return m;
  const { author, authorKind } = m.reply;
  return { ...m, reply: !now || now.deleted ? { id, author, authorKind, text: "", deleted: true } : { id, author, authorKind, text: quoteText(now.text), ...(now.files ? { files: now.files.length } : {}) } };
}
