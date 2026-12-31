// The request a route handler is answering, for `next/headers` (headers.ts).
//
// Where the runtime gives AsyncLocalStorage as a global (an app's server in the
// Alto cloud does), each handler runs in its own context, as in Next, and
// handlers run side by side. What a handler starts reads its own request, also
// after it returned: a stream's start(), a timer, after(). A stream's pull()
// and cancel() don't: the runtime calls them for whoever reads the stream,
// outside the handler's context, so there it throws (but in a pull() made as
// the handler builds the stream).
//
// A page has no AsyncLocalStorage. There, once a module has imported
// next/headers, handlers answer one at a time: while one runs, the request is
// its own. A handler waits for the one before it to return its Response, not
// for that Response's body. One that never returns, or that waits for another
// of the app's own routes, holds up the app's later requests in that page.
// What a handler leaves running after it returned (a stream's later parts,
// after(), a timer) has no request: it throws there, and while another handler
// runs it reads that one's request, which in a page is the same person's.
// An app that imports no next/headers runs its handlers side by side.

/** A header's `name=value` pairs, names as they were sent, as Next reads them: one that can't be decoded is left out. */
export function pairsOf(header: string): Map<string, string> {
  const pairs = new Map<string, string>();
  for (const pair of header.split(/; */)) {
    if (!pair) continue;
    const i = pair.indexOf("=");
    try {
      pairs.set(i < 0 ? pair : pair.slice(0, i), i < 0 ? "true" : decodeURIComponent(pair.slice(i + 1)));
    } catch {}
  }
  return pairs;
}

/** A request's cookies, read from its Cookie header. Changes stay here: Alto keeps no cookie an app's server sets. */
export class Cookies {
  #jar: Map<string, string>;
  constructor(header: string | null) {
    this.#jar = pairsOf(header ?? "");
  }
  get size(): number {
    return this.#jar.size;
  }
  get(name: string | { name: string }) {
    const key = typeof name === "string" ? name : name.name;
    return this.#jar.has(key) ? { name: key, value: this.#jar.get(key)! } : undefined;
  }
  getAll(name?: string | { name: string }) {
    const all = [...this.#jar].map(([name, value]) => ({ name, value }));
    if (name === undefined) return all;
    const key = typeof name === "string" ? name : name.name;
    return all.filter((c) => c.name === key);
  }
  has(name: string): boolean {
    return this.#jar.has(name);
  }
  set(name: string | { name: string; value: string }, value?: string): this {
    if (typeof name === "string") this.#jar.set(name, value ?? "");
    else this.#jar.set(name.name, name.value);
    return this;
  }
  /** Gives the cookies, as Next's cookies() does. `unknown`: on a NextRequest it says whether each was there (server.ts). */
  delete(name: string | string[] | { name: string }): unknown {
    for (const key of Array.isArray(name) ? name : [typeof name === "string" ? name : name.name]) this.#jar.delete(key);
    return this;
  }
  [Symbol.iterator]() {
    return [...this.#jar].map(([name, value]) => [name, { name, value }] as const)[Symbol.iterator]();
  }
  toString(): string {
    return [...this.#jar].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("; ");
  }
}

interface Answering {
  request: Request;
  headers?: Headers;
  cookies?: Cookies;
  /** Whether the handler has returned or thrown. */
  returned?: boolean;
  /** Made when after() asks for it as the handler runs, and settled once the response is over. */
  over?: { settled: Promise<void>; settle: () => void };
}

/** What this uses of AsyncLocalStorage. */
interface Storage {
  run<T>(store: Answering, fn: () => T): T;
  getStore(): Answering | undefined;
}

const AsyncLocalStorage = (globalThis as { AsyncLocalStorage?: new () => Storage }).AsyncLocalStorage;
/** Each handler's request, where the runtime has AsyncLocalStorage. */
const stored = AsyncLocalStorage && new AsyncLocalStorage();

/** Without AsyncLocalStorage: the request of the handler whose turn it is. */
let answering: Answering | undefined;
/** Whether handlers take turns there: from the moment a module imports next/headers. */
let turns = false;
/** Ends when the last handler that took a turn has returned. */
let last: Promise<unknown> = Promise.resolve();
/** Handlers that began before turns did. */
const before = new Set<Promise<unknown>>();

/** headers.ts calls this as it loads. */
export function takeTurns(): void {
  turns = true;
}

/** Runs a handler for `request`, the one next/headers reads in it. */
export async function answer<T>(request: Request, run: () => Promise<T>): Promise<T> {
  if (stored) {
    const now: Answering = { request };
    return stored.run(now, async () => {
      // In a timer's turn, so that work that computes for long doesn't hold back the response it follows.
      const over = () => now.over && setTimeout(now.over.settle);
      let answered: T;
      try {
        answered = await run();
      } catch (error) {
        now.returned = true;
        over();
        throw error;
      }
      now.returned = true;
      // Nothing to wait for, or a body that must go out as it is: one whose length the handler named, which the runtime
      // couldn't send any more from a stream of ours, and one the handler has read itself, which fails as it would anyway.
      if (!now.over || !(answered instanceof Response) || !answered.body || answered.headers.has("content-length") || answered.bodyUsed || answered.body.locked) {
        over();
        return answered;
      }
      // Over once its reader has read the body, given it up, or been told that it broke off.
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      answered.body.pipeTo(writable).then(over, over);
      return new Response(readable, answered) as T;
    });
  }
  if (!turns) {
    const running = run();
    const done = () => before.delete(running);
    before.add(running);
    running.then(done, done);
    return running;
  }
  const ahead = last;
  let end!: () => void;
  last = new Promise<void>((resolve) => (end = resolve));
  await ahead;
  await Promise.allSettled([...before]);
  answering = { request };
  try {
    return await run();
  } finally {
    answering = undefined;
    end();
  }
}

/**
 * For after(): settles once the response of the handler that calls this is over. Undefined where that isn't known: once
 * the handler has returned, in a stream's pull() or cancel(), and in a page.
 */
export function responseOver(): Promise<void> | undefined {
  const now = stored?.getStore();
  if (!now || now.returned) return undefined;
  if (!now.over) {
    let settle!: () => void;
    const settled = new Promise<void>((resolve) => (settle = resolve));
    now.over = { settled, settle };
  }
  return now.over.settled;
}

/** The request being answered, for next/headers' `what` ("cookies"). */
export function current(what: string): Answering {
  const now = stored ? stored.getStore() : answering;
  if (!now) {
    throw new Error(
      `${what}() from next/headers has no request to read here. Call it in a route handler, and use what it gave in a stream's pull() or cancel(): the runtime calls those for the stream's reader, without the request. A module has none as it loads. Where Alto runs the handler in a page, also call it before the handler returns (not in after(), a timer or a stream's start() once the Response is returned), and not in a handler that was already running when next/headers was first imported.`,
    );
  }
  return now;
}
