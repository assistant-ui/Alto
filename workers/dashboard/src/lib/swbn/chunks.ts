// Chunk tables for big files in a bundle (range.ts has the format). Kept free
// of other imports so pack.ts (and @assistant-ui/appos/pack with it) writes
// them without range.ts's reader and signature checks.
import { sha256Sync } from "./sha256.ts";

/** Chunks of a big file: 1 MiB each. */
export const CHUNK_SIZE = 1024 * 1024;
/** Files this big or bigger get a chunk table. */
export const CHUNK_CUTOFF = 4 * 1024 * 1024;
/** Where a file's chunk table sits in the bundle: this, then the file's path. */
export const CHUNKS_PREFIX = "/__appos/chunks";
/** Empty exchange after the startup files. The signer records its position and omits the exchange. */
export const STARTUP_MARKER = "/__appos/startup";

/** The chunk table of `body`: SHA-256 of each CHUNK_SIZE piece, back to back. */
export function chunkTable(body: Uint8Array): Uint8Array {
  const count = Math.ceil(body.length / CHUNK_SIZE);
  const out = new Uint8Array(count * 32);
  for (let i = 0; i < count; i++) out.set(sha256Sync(body.subarray(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE)), i * 32);
  return out;
}
