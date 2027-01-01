// Log line-boundary slicing, zstd frame compression, and whole-file SHA-256 cache for the tracelake CLI.
import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { constants, zstdCompressSync } from "node:zlib";
import type { LocalFile } from "./local-stores.ts";

/** The most raw bytes in one frame, and the most a frame may take compressed (Alto takes 1 MB a request). */
const FRAME_RAW = 8 * 1024 * 1024;
const FRAME_MAX = 1000 * 1024;
const TAIL = 4096;
const LEVEL = 9;

function read(abs: string, start: number, length: number): Buffer {
  const buf = Buffer.alloc(length);
  const fd = openSync(abs, "r");
  try {
    let n = 0;
    while (n < length) {
      const got = readSync(fd, buf, n, length - n, start + n);
      if (!got) break;
      n += got;
    }
    return n === length ? buf : buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

/** Where a log's last complete line ends: the bytes the importer may send of it now. */
function completeLength(abs: string, size: number): number {
  for (let end = size; end > 0; ) {
    const start = Math.max(0, end - 65536);
    const chunk = read(abs, start, end - start);
    const nl = chunk.lastIndexOf(10);
    if (nl !== -1) return start + nl + 1;
    end = start;
  }
  return 0;
}

/** The bytes of a file to send: a log up to its last complete line. `again` stats it anew first (it may have grown). */
export function limitOf(file: LocalFile, again = false): number {
  if (again) {
    try {
      const st = statSync(file.abs);
      file.size = st.size;
      file.mtime = st.mtimeMs;
    } catch {
      // Gone since the scan: what it was then.
    }
  }
  return file.log ? completeLength(file.abs, file.size) : file.size;
}

const tailHash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/**
 * What this machine last sent whole of each file that isn't a log (a SQLite store, rewritten in place), by
 * `<agent>\n<path>`: its upload id, length, modified time and SHA-256. Such a file is never appended to: an unchanged last page
 * doesn't say its earlier ones are unchanged, so it is sent again whole unless its bytes are the ones sent.
 */
export type Wholes = Record<string, { upload: string; size: number; mtime: number; hash: string }>;

/** Where Wholes are kept, for each Tracelake file and machine: ~/.cache/tracelake/sent.json (XDG_CACHE_HOME moves it). */
const wholesFile = () => join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "tracelake", "sent.json");

export function readWholes(place: string): Wholes {
  try {
    const all = JSON.parse(readFileSync(wholesFile(), "utf8")) as Record<string, Wholes>;
    return all[place] ?? {};
  } catch {
    return {};
  }
}

export function keepWholes(place: string, wholes: Wholes) {
  const path = wholesFile();
  let all: Record<string, Wholes> = {};
  try {
    all = JSON.parse(readFileSync(path, "utf8")) as Record<string, Wholes>;
  } catch {
    // None yet.
  }
  all[place] = wholes;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(all)}\n`, { mode: 0o600 });
  } catch {
    // Not kept: the next run sends such files again whole, which is only slower.
  }
}

/** The SHA-256 of a file's first `limit` bytes. */
export function wholeHash(abs: string, limit: number): string {
  const hash = createHash("sha256");
  for (let at = 0; at < limit; at += FRAME_RAW) hash.update(read(abs, at, Math.min(FRAME_RAW, limit - at)));
  return hash.digest("hex");
}

/** Where to start sending a file from, given what the Tracelake file holds of it: past what is held, or 0 to send it whole. */
export function startOf(file: LocalFile, limit: number, held: { size: number; tail: string } | undefined): number {
  if (!held || held.size === 0 || held.size > limit) return 0;
  const from = Math.max(0, held.size - TAIL);
  return tailHash(read(file.abs, from, held.size - from)) === held.tail ? held.size : 0;
}

/**
 * The next frame of [start, limit): raw bytes compressed under FRAME_MAX, and for a log, whole lines. The file
 * summarizes only the lines a frame holds whole, so a log's line is cut only when it alone doesn't fit in a frame
 * (over FRAME_RAW, or over FRAME_MAX compressed: tool results and pasted images, which give the summary nothing).
 */
export function nextFrame(file: LocalFile, start: number, limit: number): { raw: number; frame: Buffer; bytes: Uint8Array } {
  let want = Math.min(FRAME_RAW, limit - start);
  let lines = file.log;
  for (;;) {
    const raw = read(file.abs, start, want);
    let cut = raw.length;
    if (lines && start + raw.length < limit) {
      const nl = raw.lastIndexOf(10);
      if (nl !== -1) cut = nl + 1;
    }
    const frame = zstdCompressSync(raw.subarray(0, cut), { params: { [constants.ZSTD_c_compressionLevel]: LEVEL, [constants.ZSTD_c_contentSizeFlag]: 1 } });
    if (frame.length <= FRAME_MAX || cut <= 4096) return { raw: cut, frame, bytes: raw.subarray(0, cut) };
    // Fewer lines, never fewer than the first; when that one line is too big alone, it goes in pieces.
    const first = lines ? raw.indexOf(10) + 1 : 0;
    if (first > 0 && first < cut) want = Math.max(first, Math.floor(cut / 2));
    else {
      lines = false;
      want = Math.max(4096, Math.floor(cut / 2));
    }
  }
}
