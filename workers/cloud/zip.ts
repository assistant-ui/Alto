// A .zip written as it is sent, never held whole: each entry's sizes and checksum follow its bytes (a data descriptor).
// Under 4 GB in all: past it, it throws.

export interface ZipEntry {
  name: string;
  bytes: AsyncIterable<Uint8Array>;
  /** Stored as it is, not compressed: pictures and the like are already. */
  stored?: boolean;
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(crc: number, bytes: Uint8Array): number {
  crc = ~crc;
  for (let i = 0; i < bytes.length; i++) crc = CRC[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  return ~crc >>> 0;
}

/** Little-endian fields: [value, bytes]. */
function fields(...all: [number, 2 | 4][]): Uint8Array {
  const out = new DataView(new ArrayBuffer(all.reduce((n, [, size]) => n + size, 0)));
  let at = 0;
  for (const [value, size] of all) {
    if (value >= 2 ** (8 * size)) throw new Error("This copy is too big for a .zip.");
    if (size === 2) out.setUint16(at, value, true);
    else out.setUint32(at, value, true);
    at += size;
  }
  return new Uint8Array(out.buffer);
}

/** A stream that asks `from` for more only as it is read, and ends it when the reader goes. */
export function streamOf(from: AsyncGenerator<Uint8Array>): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      const { value, done } = await from.next();
      if (done) c.close();
      else c.enqueue(value);
    },
    async cancel() {
      await from.return(undefined);
    },
  });
}

export async function* zip(entries: AsyncIterable<ZipEntry>, made: Date): AsyncGenerator<Uint8Array> {
  // Sizes come after the bytes, and names are UTF-8.
  const FLAGS = 0x0808;
  const time = (made.getUTCHours() << 11) | (made.getUTCMinutes() << 5) | (made.getUTCSeconds() >> 1);
  const date = ((made.getUTCFullYear() - 1980) << 9) | ((made.getUTCMonth() + 1) << 5) | made.getUTCDate();
  const directory: Uint8Array[] = [];
  let offset = 0;
  let count = 0;
  for await (const e of entries) {
    const name = new TextEncoder().encode(e.name);
    const method = e.stored ? 0 : 8;
    const start = offset;
    const header = fields([0x04034b50, 4], [20, 2], [FLAGS, 2], [method, 2], [time, 2], [date, 2], [0, 4], [0, 4], [0, 4], [name.length, 2], [0, 2]);
    yield header;
    yield name;
    let crc = 0;
    let size = 0;
    let packed = 0;
    const counted = (async function* () {
      for await (const bytes of e.bytes) {
        crc = crc32(crc, bytes);
        size += bytes.length;
        yield bytes;
      }
    })();
    const body = e.stored ? counted : (streamOf(counted).pipeThrough(new CompressionStream("deflate-raw") as ReadableWritablePair<Uint8Array, Uint8Array>) as unknown as AsyncIterable<Uint8Array>);
    for await (const bytes of body) {
      packed += bytes.length;
      yield bytes;
    }
    const sums: [number, 4][] = [[crc, 4], [packed, 4], [size, 4]];
    const after = fields([0x08074b50, 4], ...sums);
    yield after;
    offset += header.length + name.length + packed + after.length;
    directory.push(fields([0x02014b50, 4], [20, 2], [20, 2], [FLAGS, 2], [method, 2], [time, 2], [date, 2], ...sums, [name.length, 2], [0, 2], [0, 2], [0, 2], [0, 2], [0, 4], [start, 4]), name);
    count++;
  }
  yield* directory;
  yield fields([0x06054b50, 4], [0, 2], [0, 2], [count, 2], [count, 2], [directory.reduce((n, b) => n + b.length, 0), 4], [offset, 4], [0, 2]);
}
