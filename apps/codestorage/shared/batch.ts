// Many small files in one request: each file's length (4 bytes, big-endian),
// then its bytes. An imported folder's thousands of files go up in a few
// hundred requests instead of one each (server.ts sends, backend/index.ts
// takes them at POST /api/blobs/batch).

/** `files` as runs whose framed size stays within `max` bytes, in order. A file larger than that is a run of its own. */
export function runs<T extends { byteLength: number }>(files: T[], max: number): T[][] {
  const out: T[][] = [];
  let size = 0;
  for (const f of files) {
    if (!out.length || size + 4 + f.byteLength > max) {
      out.push([]);
      size = 0;
    }
    out[out.length - 1].push(f);
    size += 4 + f.byteLength;
  }
  return out;
}

export function frameFiles(files: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(files.reduce((n, f) => n + 4 + f.byteLength, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const f of files) {
    view.setUint32(at, f.byteLength);
    out.set(f, at + 4);
    at += 4 + f.byteLength;
  }
  return out;
}

export function unframeFiles(body: Uint8Array): Uint8Array[] {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const out: Uint8Array[] = [];
  for (let at = 0; at < body.byteLength; ) {
    if (at + 4 > body.byteLength) throw new Error("A file's length is cut short.");
    const n = view.getUint32(at);
    if (at + 4 + n > body.byteLength) throw new Error("A file is cut short.");
    out.push(body.subarray(at + 4, at + 4 + n));
    at += 4 + n;
  }
  return out;
}
