// The tailer: sends a session's files to a trace host (host.ts) as they grow, read-only, from where the host is. It
// opens each file for reading only (no lock: the agent keeps writing it), reads with a position (pread) from the
// offset the host acked, and starts over if the file shrinks, is replaced, changes just before that offset or the
// host asks (409).
//
//   a log (.jsonl)            its new bytes up to the last complete line, at most CHUNK_MAX at a time (a line longer
//                             than that goes whole); Offset and Prefix-Digest (sha256 of the PREFIX bytes before it)
//   a tool output, a meta     whole, once its size held still between two looks (it is written once), with Complete:
//                             the files of the agent's `parts` folders beside the log (agents.ts)
//
// At most one chunk per file is in flight, and PARALLEL over all: bytes written meanwhile go in the next one, so a
// slow host gets fewer, bigger chunks. A file whose send failed waits before it tries again (BACKOFF, doubling). fs.watch tells it a file changed; a look every LOOK_MS catches what the watch misses and new files.
import { closeSync, fstatSync, openSync, readSync, readdirSync, statSync, watch, type FSWatcher } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import type { Part } from "./agents.ts";
import { PREFIX, prefixDigest } from "./ingest.ts";

const CHUNK_MAX = 1 << 20;
const LOOK_MS = 1500;
/** Requests in flight at once over all files, including those still reading the response body. */
const PARALLEL = 4;
/** A file whose send failed waits this long before the next try, doubling up to BACKOFF_MAX. */
const BACKOFF = 1000;
const BACKOFF_MAX = 60_000;

export interface TailerOptions {
  /** The host's URL, and its bearer token for POST /files. */
  url: string;
  token: string;
  /** The agent's store (~/.claude/projects, …): the files' paths are relative to it. */
  root: string;
  /** The session's log (absolute). */
  log: string;
  /** The folders of the session's other files it sends, and which (a .jsonl among them as a log, the rest whole). */
  parts: Part[];
  onError?: (error: unknown) => void;
  /** How it reaches the host: a server of many traces (serve.ts) hands it straight to the trace's handler. */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
}

interface LogPrefix {
  at: number;
  /** Digest of up to PREFIX bytes just before the acknowledged offset. */
  digest: string;
  /** How far we looked for a newline, including any unfinished line. */
  through: number;
  mtimeNs: bigint;
  ctimeNs: bigint;
}

interface Sending {
  /** What the host holds (undefined: not asked yet). */
  acked?: number;
  /** The last log opened at this path, even if it had no new lines. */
  logId?: { dev: bigint; ino: bigint };
  /** A log's size at the last look. */
  size?: number;
  prefix?: LogPrefix;
  restart?: boolean;
  busy: boolean;
  again: boolean;
  /** After a failure: no try before then, and how many failed in a row. */
  retryAt?: number;
  failures?: number;
  /** A whole file: its size at the last look, and whether it went. */
  seen?: number;
  sent?: number;
}

export function tail(options: TailerOptions): { close(): void } {
  const { root, log, parts } = options;
  const fetch = options.fetch ?? globalThis.fetch;
  const files = new Map<string, Sending>();
  const watchers = new Set<FSWatcher>();
  let closed = false;
  let inFlight = 0;
  const queue: (() => void)[] = [];
  /** Runs `job` when fewer than PARALLEL run. */
  const limited = async <T,>(job: () => Promise<T>): Promise<T> => {
    const queued = inFlight >= PARALLEL;
    if (!closed && queued) await new Promise<void>((go) => queue.push(go));
    if (closed) throw new Error("tailer closed");
    if (!queued) inFlight++;
    try {
      return await job();
    } finally {
      // Hand the slot to the next waiter before another request can take it.
      const next = queue.shift();
      if (next) next();
      else inFlight--;
    }
  };

  const post = (path: string, offset: number, body: Uint8Array<ArrayBuffer>, headers: Record<string, string>) => limited(async () => {
    const res = await fetch(`${options.url}/files/${encodeURIComponent(path)}/chunks`, { method: "POST", body, headers: { authorization: `Bearer ${options.token}`, offset: String(offset), ...headers } });
    const answer = (await res.json()) as { acked?: number; expected?: number };
    if (res.status === 200) return answer.acked!;
    if (res.status === 409) {
      // A conflict at EOF does not acknowledge Complete, even for an empty file.
      if (headers.complete && answer.expected === offset + body.byteLength) throw new Error("host rejected file completion");
      return answer.expected!;
    }
    throw new Error(`host answered ${res.status} for a chunk`);
  });

  const readAt = (fd: number, at: number, length: number) => {
    const buf = Buffer.allocUnsafe(length);
    let got = 0;
    while (got < length) {
      const n = readSync(fd, buf, got, length - got, at + got);
      if (n === 0) break;
      got += n;
    }
    return buf.subarray(0, got);
  };

  /** Sends a log's bytes past what the host holds, until it holds all complete lines. */
  const sendLog = async (abs: string, path: string, s: Sending) => {
    s.acked ??= await limited(async () => {
      const res = await fetch(`${options.url}/files/${encodeURIComponent(path)}/chunks`);
      return ((await res.json()) as { acked: number }).acked;
    });
    while (!closed) {
      const fd = openSync(abs, "r");
      let at = s.acked!;
      let chunk: Buffer<ArrayBuffer>;
      let digest: string;
      let next: LogPrefix;
      try {
        const { dev, ino, size: bytes, mtimeNs, ctimeNs } = fstatSync(fd, { bigint: true });
        const size = Number(bytes);
        const replaced = s.logId && (s.logId.dev !== dev || s.logId.ino !== ino);
        if (!s.logId || replaced) s.logId = { dev, ino };
        // Keep the restart even if the log grows back before we retry a failed send.
        // During a replay the host's offset trails what it holds, so the size at the last look counts too.
        if (replaced || size < Math.max(at, s.size ?? 0)) s.restart = true;
        s.size = size;
        if (s.restart) at = 0;
        const last = !s.restart && s.prefix?.at === at ? s.prefix : undefined;
        if (last?.through === size && last.mtimeNs === mtimeNs && last.ctimeNs === ctimeNs) return;

        // Even at EOF or with only a partial line, a rewrite can change what the host holds.
        const prefix = readAt(fd, Math.max(0, at - PREFIX), Math.min(PREFIX, at));
        digest = prefixDigest(prefix);
        if (last && digest !== last.digest) {
          s.restart = true;
          continue;
        }
        let length = Math.min(CHUNK_MAX, size - at);
        chunk = readAt(fd, at, length);
        let end = chunk.lastIndexOf(0x0a) + 1;
        // A line longer than CHUNK_MAX goes whole, once it's complete.
        while (end === 0 && at + length < size) {
          length = Math.min(length * 2, size - at);
          chunk = readAt(fd, at, length);
          end = chunk.lastIndexOf(0x0a) + 1;
        }
        const checked = { through: at + chunk.length, mtimeNs, ctimeNs };
        // An empty restart clears the old transcript before the first new line is complete.
        if (end === 0 && !s.restart) {
          s.prefix = { at, digest, ...checked };
          return;
        }
        chunk = chunk.subarray(0, end);
        // Use the bytes we send. The file can change while the host answers.
        const tail =
          end >= PREFIX
            ? chunk.subarray(-PREFIX)
            : Buffer.concat([prefix.subarray(end - PREFIX), chunk]);
        next = { at: at + end, digest: prefixDigest(tail), ...checked };
      } finally {
        closeSync(fd);
      }
      s.acked = await post(path, at, chunk, {
        "prefix-digest": digest,
        ...(s.restart && { restart: "1" }),
      });
      s.prefix = s.acked === next.at ? next : undefined;
      // A replay request also means the host took the restart. Sending it again would reset the fold.
      s.restart = false;
    }
  };

  /** Sends a file that is written once, whole, when its size held still since the last look. */
  const sendWhole = async (abs: string, path: string, s: Sending) => {
    const size = statSync(abs).size;
    if (s.sent === size || s.seen !== size) {
      s.seen = size;
      return;
    }
    const fd = openSync(abs, "r");
    let bytes: Buffer<ArrayBuffer>;
    try {
      bytes = readAt(fd, 0, size);
    } finally {
      closeSync(fd);
    }
    if (bytes.length !== size) throw new Error("file shrank while reading");
    let retried = false;
    for (let at = 0; ; ) {
      const part = bytes.subarray(at, at + CHUNK_MAX);
      const last = at + part.length === size;
      const next = await post(path, at, part, last ? { complete: "1" } : {});
      if (last && next === size) break;
      if (!Number.isSafeInteger(next) || next < 0 || next >= size) throw new Error("host returned an invalid file offset");
      if (next <= at) {
        if (retried) throw new Error("host repeatedly requested a resend");
        retried = true;
      }
      at = next;
    }
    s.sent = size;
  };

  const send = (abs: string) => {
    if (closed) return;
    const path = relative(root, abs).split("\\").join("/");
    let s = files.get(path);
    if (!s) files.set(path, (s = { busy: false, again: false }));
    if (s.busy) {
      s.again = true;
      return;
    }
    if (s.retryAt && Date.now() < s.retryAt) return;
    s.busy = true;
    const whole = !abs.endsWith(".jsonl");
    (whole ? sendWhole(abs, path, s) : sendLog(abs, path, s))
      .then(() => {
        s.failures = 0;
        s.retryAt = undefined;
      })
      .catch((error) => {
        if (closed) return;
        s.acked = undefined;
        s.failures = (s.failures ?? 0) + 1;
        s.retryAt = Date.now() + Math.min(BACKOFF_MAX, BACKOFF * 2 ** (s.failures - 1));
        options.onError?.(error);
      })
      .finally(() => {
        s.busy = false;
        if (s.again) {
          s.again = false;
          send(abs);
        }
      });
  };

  /** Every file of the session the tailer sends. */
  const look = () => {
    send(log);
    for (const { dir, keep } of parts) {
      try {
        for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) if (e.isFile() && keep(e.name)) send(join(e.parentPath, e.name));
      } catch {
        // Not there (yet).
      }
    }
  };

  look();
  const timer = setInterval(look, LOOK_MS);
  const logName = basename(log);
  for (const target of [log, ...parts.map((p) => p.dir)]) {
    // Watch the parent so an atomic replacement doesn't leave us watching the old inode.
    const isLog = target === log;
    const dir = isLog ? dirname(log) : target;
    try {
      const watcher = watch(dir, { recursive: !isLog }, (_, name) => {
        if (isLog) {
          if (!name || name === logName) send(log);
        } else if (name && /\.(jsonl|txt|json)$/.test(name)) look();
      });
      watchers.add(watcher);
      watcher.on("error", () => {
        // The periodic look still covers this target.
        if (watchers.delete(watcher)) watcher.close();
      });
    } catch {
      // A part's folder comes with its first file; the look finds it.
    }
  }
  return {
    close() {
      closed = true;
      for (const go of queue.splice(0)) go();
      clearInterval(timer);
      for (const w of watchers) w.close();
      watchers.clear();
    },
  };
}
