// An npm package tarball, made from a few files (docs/cli.md: the CLI client an app serves at its files' addresses): a
// gzipped ustar archive under one top folder, `package/`, as `npm pack` makes it. Pure, with the platform's own gzip
// stream, so a LiveWorker and Node both run it.

const BLOCK = 512;
const encode = (s: string) => new TextEncoder().encode(s);

export interface TarFile {
  /** The path under `package/`, ASCII, at most 92 bytes ("cli.mjs"). */
  path: string;
  content: Uint8Array;
  /** 0o755 for a command, else 0o644. */
  mode?: number;
}

function header(path: string, size: number, mode: number): Uint8Array {
  const h = new Uint8Array(BLOCK);
  const name = encode(path);
  if (name.length > 100 || !/^[\x21-\x7e]+$/.test(path)) throw new Error(`A tarball path is ASCII, at most 100 bytes: ${path}`);
  const num = (at: number, width: number, n: number) => h.set(encode(`${n.toString(8).padStart(width - 1, "0")}\0`), at);
  h.set(name, 0);
  num(100, 8, mode);
  num(108, 8, 0);
  num(116, 8, 0);
  num(124, 12, size);
  // npm pack's fixed time (1985-10-26), so the bytes depend on the content alone.
  num(136, 12, 499162500);
  h[156] = "0".charCodeAt(0);
  h.set(encode("ustar\0"), 257);
  h.set(encode("00"), 263);
  h.fill(0x20, 148, 156);
  h.set(encode(`${h.reduce((a, b) => a + b, 0).toString(8).padStart(6, "0")}\0 `), 148);
  return h;
}

/** The files as a tar: each under `package/`, then the two zero blocks that end it. */
export function tar(files: readonly TarFile[]): Uint8Array {
  const size = files.reduce((n, f) => n + BLOCK + Math.ceil(f.content.length / BLOCK) * BLOCK, 0) + 2 * BLOCK;
  const out = new Uint8Array(size);
  let at = 0;
  for (const f of files) {
    out.set(header(`package/${f.path}`, f.content.length, f.mode ?? 0o644), at);
    out.set(f.content, at + BLOCK);
    at += BLOCK + Math.ceil(f.content.length / BLOCK) * BLOCK;
  }
  return out;
}

export async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
}

/** The npm package of these files: `package/…`, gzipped. */
export const npmPackage = (files: readonly TarFile[]) => gzip(tar(files));
