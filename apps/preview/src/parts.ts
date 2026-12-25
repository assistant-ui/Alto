// The original's bytes, to and from the file: parts of at most 1 MB (backend/src/store.ts), several at a time, each
// tried again when it doesn't get through.
import type { LiveWorker } from "@alto-os/sdk";
import { PART, partsOf, type Original } from "../backend/src/store";

type Worker = Pick<LiveWorker, "fetch">;

const AT_ONCE = 4;
/** Parts kept for a viewer that reads here and there. A PDF asks for the same part many times over. */
const KEPT = 48;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** One part's request, again after a failure that may pass. The file's own refusal is final, in its words. */
async function ask(worker: Worker, path: string, init: RequestInit): Promise<Response> {
  for (let tries = 0; ; tries++) {
    let problem: unknown;
    try {
      const res = await worker.fetch(path, init);
      if (res.ok) return res;
      const said = ((await res.json().catch(() => undefined)) as { message?: string } | undefined)?.message;
      problem = new Error(said ?? `The file's host answered ${res.status}.`);
      if (res.status < 500 || res.status === 507) throw Object.assign(problem as Error, { final: true });
    } catch (e) {
      if (init.signal?.aborted || (e as { final?: boolean }).final) throw e;
      problem = e;
    }
    if (tries === 3) throw problem;
    await wait(500 * 2 ** tries);
  }
}

/** Runs `work` for 0 up to `count`, a few at a time. */
async function each(count: number, work: (n: number) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, count) }, async () => {
    while (next < count) await work(next++);
  }));
}

/** Reads one original. Its bytes never change under its id, so what is read is kept. */
export class Reader {
  /** Without its name, which a rename changes. */
  readonly original: Omit<Original, "name">;
  readonly #worker: Worker;
  readonly #kept = new Map<number, Promise<Uint8Array>>();
  #whole: Promise<Blob> | undefined;
  #progress = new Set<(share: number) => void>();

  constructor(worker: Worker, original: Omit<Original, "name">) {
    this.#worker = worker;
    this.original = original;
  }

  #fetch = async (n: number) => (await ask(this.#worker, `/parts/${this.original.id}/${n}`, {})).arrayBuffer();

  #part(n: number): Promise<Uint8Array> {
    const kept = this.#kept.get(n) ?? this.#fetch(n).then((b) => new Uint8Array(b));
    this.#kept.delete(n);
    this.#kept.set(n, kept);
    kept.catch(() => this.#kept.delete(n));
    if (this.#kept.size > KEPT) this.#kept.delete(this.#kept.keys().next().value!);
    return kept;
  }

  /** The bytes from `from` up to `to`. */
  async range(from: number, to: number): Promise<Uint8Array> {
    const end = Math.min(to, this.original.size);
    const out = new Uint8Array(end - from);
    const first = Math.floor(from / PART);
    await each(Math.ceil(end / PART) - first, async (i) => {
      const start = (first + i) * PART;
      const part = await this.#part(first + i);
      out.set(part.subarray(Math.max(0, from - start), end - start), Math.max(0, start - from));
    });
    return out;
  }

  /** All of it, once however many ask. `onProgress` hears the share that is here, 0 to 1. */
  whole(onProgress?: (share: number) => void): Promise<Blob> {
    if (onProgress) this.#progress.add(onProgress);
    return (this.#whole ??= this.#all().catch((e: unknown) => {
      this.#whole = undefined;
      throw e;
    })).finally(() => onProgress && this.#progress.delete(onProgress));
  }

  async #all(): Promise<Blob> {
    const { size, type } = this.original;
    const parts: Blob[] = [];
    let here = 0;
    await each(partsOf(size), async (n) => {
      // Blobs, so the browser may keep a long video on disk rather than in memory.
      parts[n] = new Blob([await this.#fetch(n)]);
      here += parts[n].size;
      for (const hear of this.#progress) hear(here / size);
    });
    return new Blob(parts, { type });
  }
}

/** Sends `file`'s bytes as the original `id`, which the file has begun. */
export async function send(worker: Worker, id: string, file: File, onProgress: (share: number) => void, signal: AbortSignal): Promise<void> {
  let sent = 0;
  await each(partsOf(file.size), async (n) => {
    signal.throwIfAborted();
    const part = await file.slice(n * PART, (n + 1) * PART).arrayBuffer();
    await ask(worker, `/parts/${id}/${n}`, { method: "PUT", body: part, headers: { "content-type": "application/octet-stream" }, signal });
    sent += part.byteLength;
    onProgress(sent / file.size);
  });
}
