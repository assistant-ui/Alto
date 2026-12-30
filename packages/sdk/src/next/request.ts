// The request a route handler is answering, for `next/headers` (headers.ts).
// Next keeps it in AsyncLocalStorage, which a page doesn't have and an app's
// server in the Alto cloud isn't given. So once a module has imported
// next/headers, handlers answer one at a time: while one runs, the request is
// its own, and two requests never read each other's headers or cookies. A
// handler waits for the one before it to return its Response, not for that
// Response's body. One that never returns, or that waits for another of the
// app's own routes, holds up the app's later requests in this Worker or page.
// An app that imports no next/headers runs its handlers side by side, as
// before.

/** A request's cookies, read from its Cookie header. Changes stay here: Alto keeps no cookie an app's server sets. */
export class Cookies {
  #jar = new Map<string, string>();
  constructor(header: string | null) {
    for (const pair of (header ?? "").split(/; */)) {
      const i = pair.indexOf("=");
      if (i > 0) this.#jar.set(pair.slice(0, i), decodeURIComponent(pair.slice(i + 1)));
    }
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
  delete(name: string | string[] | { name: string }): this {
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
}

let answering: Answering | undefined;
/** Whether handlers take turns: from the moment a module imports next/headers. */
let turns = false;
/** Ends when the last handler that took a turn has returned. */
let last: Promise<unknown> = Promise.resolve();
/** Handlers that began before turns did. */
const before = new Set<Promise<unknown>>();

/** headers.ts calls this as it loads. */
export function takeTurns(): void {
  turns = true;
}

/** Runs a handler for `request`. With turns, it is the request next/headers reads until `run` settles. */
export async function answer<T>(request: Request, run: () => Promise<T>): Promise<T> {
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

/** The request being answered, for next/headers' `what` ("cookies"). */
export function current(what: string): Answering {
  if (!answering) {
    throw new Error(
      `${what}() from next/headers has no request to read here. In Alto it reads the request from when a route handler starts until it returns: call it in the handler, not as a module loads, in after(), in a stream once the Response is returned, or in a handler that was already running when next/headers was first imported.`,
    );
  }
  return answering;
}
