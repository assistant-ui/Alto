import { equal, sha256 } from "./digest.ts";
import type { FileEntry, RangeHead } from "./range-head.ts";
import { BundleRangeError, KeptSource, type RangeSource } from "./range-source.ts";

/**
 * Files of a bundle in one request (AUI-913), from a host that answers it: the store's
 * /api/cloud/bundles/<DID>/<hash>/files?at=<offset>,<offset>,…, which a Worker answers compressed. The files' bytes,
 * in the order asked, back to back; the offsets are the files' in the bundle's signed list. Trusted no more than a
 * range read: each file is checked against the list before it is used.
 */
export type BatchRead = (entries: FileEntry[], received?: (index: number, bytes: Uint8Array) => void) => Promise<Uint8Array[]>;

/** Most files in one batch request, and most bytes. */
const BATCH_FILES = 256;
const BATCH_BYTES = 16 * 1024 * 1024;
/** Files closer than this in the bundle are read in one range, gap and all. */
const PREFETCH_GAP = 64 * 1024;
/** The host assembles a whole answer before sending it. Keep shared requests small. */
const SHARED_BYTES = 1024 * 1024;
const STALL_MS = 60_000;

const fits = (count: number, bytes: number) => count <= BATCH_FILES && bytes <= SHARED_BYTES;

/** Collect concurrent misses for one bundle. Each file goes to its own check as soon as it is whole. */
export function batchMisses(read: BatchRead, pendingCacheReads?: () => boolean) {
  let group: { entries: FileEntry[]; bytes: number; ready: ((bytes: Uint8Array) => void)[]; result: Promise<Uint8Array[]> } | undefined;
  return async (entry: FileEntry) => {
    if (entry.length > BATCH_BYTES) throw new BundleRangeError(`${entry.path} is too big for one request.`, "fetch");
    if (entry.length >= SHARED_BYTES) return (await read([entry]))[0]!;
    if (!group || !fits(group.entries.length + 1, group.bytes + entry.length)) {
      const entries: FileEntry[] = [];
      const ready: ((bytes: Uint8Array) => void)[] = [];
      const result = Promise.resolve().then(async () => {
        // Concurrent Cache Storage lookups can finish in separate tasks. Wait one turn only while another could join.
        if (group?.entries === entries && pendingCacheReads?.() && fits(entries.length + 1, group.bytes + 1)) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        if (group?.entries === entries) group = undefined;
        return read(entries, (i, bytes) => ready[i]!(bytes));
      });
      group = { entries, bytes: 0, ready, result };
    }
    group.bytes += entry.length;
    const index = group.entries.push(entry) - 1;
    const { ready, result } = group;
    const early = new Promise<Uint8Array>((resolve) => ready.push(resolve));
    const bytes = await Promise.race([early, result.then((all) => all[index]!)]);
    // A small memoized file must not keep the whole batch's buffer alive.
    return bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
  };
}

/** A BatchRead from the batch URL of a bundle (`url`, then ?at=). */
export function batchRead(url: string, fetcher: typeof fetch = (input, init) => fetch(input, init)): BatchRead {
  return async (entries, received) => {
    const size = entries.reduce((total, e) => total + e.length, 0);
    const controller = new AbortController();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const stall = () => {
      controller.abort();
      void reader?.cancel().catch(() => {});
    };
    let timer = setTimeout(stall, STALL_MS);
    try {
      const res = await fetcher(`${url}?at=${entries.map((e) => e.offset).join(",")}`, { credentials: "omit", referrerPolicy: "no-referrer", signal: controller.signal });
      if (!res.ok || !res.body) {
        void res.body?.cancel().catch(() => {});
        throw new BundleRangeError(`${url} answered ${res.status}.`, "fetch");
      }
      reader = res.body.getReader();
      const body = new Uint8Array(size);
      let used = 0;
      let index = 0;
      let start = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value.length) continue;
        if (used + value.length > size) {
          void reader.cancel().catch(() => {});
          throw new BundleRangeError(`${url} answered more than ${size} bytes.`, "fetch");
        }
        body.set(value, used);
        used += value.length;
        // The last file waits for EOF so an overlong response still fails.
        while (received && index < entries.length - 1 && start + entries[index]!.length <= used) {
          const end = start + entries[index]!.length;
          received(index++, body.subarray(start, end));
          start = end;
        }
        clearTimeout(timer);
        timer = setTimeout(stall, STALL_MS);
      }
      controller.signal.throwIfAborted();
      if (used !== size) throw new BundleRangeError(`${url} answered ${used} bytes, not ${size}.`, "fetch");
      let at = 0;
      return entries.map((e) => body.subarray(at, (at += e.length)));
    } finally {
      clearTimeout(timer);
    }
  };
}

/**
 * The host's side of BatchRead: the files at `at` (offsets, as asked) of the bundle `source` holds, each checked
 * against its signed list, read in as few ranges as their places allow. Undefined when `at` names no file of it, more
 * than BATCH_FILES or more than BATCH_BYTES.
 */
export async function batchFiles(source: RangeSource, head: RangeHead, at: string): Promise<Uint8Array | undefined> {
  const byOffset = new Map([...head.list.files.values()].map((e) => [e.offset, e]));
  const parts = at.split(",");
  if (!at || parts.length > BATCH_FILES) return undefined;
  const entries: FileEntry[] = [];
  let total = 0;
  for (const p of parts) {
    const e = /^\d{1,15}$/.test(p) ? byOffset.get(Number(p)) : undefined;
    if (!e) return undefined;
    entries.push(e);
    total += e.length;
  }
  if (total > BATCH_BYTES) return undefined;
  const kept = new KeptSource(source);
  const base = head.base;
  const sorted = [...new Set(entries)].sort((a, b) => a.offset - b.offset);
  const spans: FileEntry[][] = [];
  for (const e of sorted) {
    const last = spans.at(-1)?.at(-1);
    if (last && e.offset - (last.offset + last.length) <= PREFETCH_GAP) spans.at(-1)!.push(e);
    else spans.push([e]);
  }
  await Promise.all(spans.map((s) => kept.read(base + s[0]!.offset, base + Math.max(...s.map((e) => e.offset + e.length)))));
  const out = new Uint8Array(total);
  let o = 0;
  for (const e of entries) {
    const body = await kept.read(base + e.offset, base + e.offset + e.length);
    if (body.length !== e.length || !equal(await sha256(body), e.sha256)) throw new BundleRangeError(`${e.path} does not match the bundle's signed file list.`, "mismatch");
    out.set(body, o);
    o += e.length;
  }
  return out;
}
