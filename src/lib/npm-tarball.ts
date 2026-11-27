// An npm package tarball, as an app's `appos.cli` ships it (docs/cli.md): a gzipped tar with one top folder holding
// `package.json`. Reads its package facts and writes one more file into it. Pure, with the platform's own gzip
// streams, so the dashboard worker and Node share it.

const BLOCK = 512;
/** The most an app's CLI package may weigh, packed. */
export const MAX_CLI_BYTES = 4 * 1024 * 1024;
/** The most it may weigh unpacked: a package that inflates past this is refused. */
const MAX_TAR_BYTES = 32 * 1024 * 1024;

export class TarballError extends Error {}

async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream, limit = Infinity): Promise<Uint8Array> {
  const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(stream).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new TarballError("The package unpacks to more than 32 MB.");
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  try {
    return await through(bytes, new DecompressionStream("gzip"), MAX_TAR_BYTES);
  } catch (e) {
    if (e instanceof TarballError) throw e;
    throw new TarballError("The package isn't gzipped.");
  }
}

export const gzip = (bytes: Uint8Array) => through(bytes, new CompressionStream("gzip"));

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes.subarray(0, bytes.indexOf(0) < 0 ? bytes.length : bytes.indexOf(0)));

function octal(field: Uint8Array): number {
  // Base-256 (GNU) for sizes past 8 GB never fits under MAX_TAR_BYTES: refused below as too big.
  if (field[0]! & 0x80) return Infinity;
  const s = text(field).trim();
  return s === "" ? 0 : /^[0-7]+$/.test(s) ? parseInt(s, 8) : NaN;
}

/** One entry: where its header starts, where its data ends (block-aligned), its path and type. */
interface Entry {
  start: number;
  end: number;
  path: string;
  type: string;
  data: Uint8Array;
}

/**
 * The tar's entries, up to its end (two zero blocks, or the bytes running out). A pax extended header ('x') or a GNU
 * long name ('L') goes with the entry after it, whose path it may set; a global pax header ('g') stands alone.
 */
function entries(tar: Uint8Array): { list: Entry[]; end: number } {
  const list: Entry[] = [];
  let at = 0;
  let paxStart: number | undefined;
  let paxPath: string | undefined;
  while (at + BLOCK <= tar.length) {
    const header = tar.subarray(at, at + BLOCK);
    if (header.every((b) => b === 0)) break;
    const size = octal(header.subarray(124, 136));
    if (!Number.isFinite(size)) throw new TarballError("The package isn't a tar.");
    const dataEnd = at + BLOCK + size;
    if (dataEnd > tar.length) throw new TarballError("The package's tar is cut short.");
    const end = at + BLOCK + Math.ceil(size / BLOCK) * BLOCK;
    const type = String.fromCharCode(header[156]!) || "0";
    const data = tar.subarray(at + BLOCK, dataEnd);
    if (type === "x" || type === "L") {
      // A pax header's path, or a GNU long name: both name the entry after it.
      paxStart ??= at;
      const said = new TextDecoder().decode(data);
      paxPath = (type === "L" ? said.replace(/\0+$/, "") : /(?:^|\n)\d+ path=([^\n]*)\n/.exec(said)?.[1]) ?? paxPath;
      at = end;
      continue;
    }
    const name = text(header.subarray(0, 100));
    const prefix = text(header.subarray(345, 500));
    const path = paxPath ?? (prefix ? `${prefix}/${name}` : name);
    list.push({ start: paxStart ?? at, end, path, type, data });
    paxStart = undefined;
    paxPath = undefined;
    at = end;
  }
  return { list, end: at };
}

const clean = (path: string) => path.replace(/^\.\//, "");

export interface PackageInfo {
  /** The package's top folder ("package" from npm pack). */
  top: string;
  name: string;
  version: string;
  /** Its commands: package.json `bin`'s names (a string `bin` is the package's own name, unscoped). */
  bin: string[];
}

/** The package's facts from its `<top>/package.json`; throws a TarballError when it isn't such a package. */
export function readPackage(tar: Uint8Array): PackageInfo {
  const files = entries(tar).list.filter((e) => e.type === "0" || e.type === "\0");
  const json = files.find((e) => /^[^/]+\/package\.json$/.test(clean(e.path)));
  if (!json) throw new TarballError("The package has no package.json in its top folder.");
  const top = clean(json.path).split("/")[0]!;
  let pkg: { name?: unknown; version?: unknown; bin?: unknown };
  try {
    pkg = JSON.parse(new TextDecoder().decode(json.data));
  } catch {
    throw new TarballError("The package's package.json isn't JSON.");
  }
  if (typeof pkg?.name !== "string" || !/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/.test(pkg.name) || pkg.name.length > 214) {
    throw new TarballError("The package's package.json has no valid name.");
  }
  if (typeof pkg.version !== "string" || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pkg.version) || pkg.version.length > 64) {
    throw new TarballError("The package's package.json has no valid version.");
  }
  const bin =
    typeof pkg.bin === "string"
      ? [pkg.name.replace(/^@[^/]+\//, "")]
      : pkg.bin && typeof pkg.bin === "object"
        ? Object.keys(pkg.bin).filter((k) => /^[\w.-]{1,64}$/.test(k))
        : [];
  if (!bin.length) throw new TarballError("The package's package.json has no bin: a CLI has a command.");
  return { top, name: pkg.name, version: pkg.version, bin };
}

function header(path: string, size: number): Uint8Array {
  const h = new Uint8Array(BLOCK);
  const put = (at: number, s: string) => h.set(new TextEncoder().encode(s), at);
  const num = (at: number, width: number, n: number) => put(at, `${n.toString(8).padStart(width - 1, "0")}\0`);
  if (new TextEncoder().encode(path).length > 100) throw new TarballError("The added file's path is too long.");
  put(0, path);
  num(100, 8, 0o644);
  num(108, 8, 0);
  num(116, 8, 0);
  num(124, 12, size);
  // npm pack's fixed time (1985-10-26), so the bytes depend on the content alone.
  num(136, 12, 499162500);
  h[156] = "0".charCodeAt(0);
  put(257, "ustar\0");
  put(263, "00");
  h.fill(0x20, 148, 156);
  const sum = h.reduce((a, b) => a + b, 0);
  put(148, `${sum.toString(8).padStart(6, "0")}\0 `);
  return h;
}

/**
 * The tar with `<top>/<name>` set to `content`: an entry of that path already there goes (with its pax header), and
 * the new one comes last, before the tar's end.
 */
export function withFile(tar: Uint8Array, top: string, name: string, content: Uint8Array): Uint8Array {
  const path = `${top}/${name}`;
  const { list } = entries(tar);
  const keep = list.filter((e) => clean(e.path) !== path);
  const padded = Math.ceil(content.length / BLOCK) * BLOCK;
  const size = keep.reduce((n, e) => n + (e.end - e.start), 0) + BLOCK + padded + 2 * BLOCK;
  const out = new Uint8Array(size);
  let at = 0;
  for (const e of keep) {
    out.set(tar.subarray(e.start, e.end), at);
    at += e.end - e.start;
  }
  out.set(header(path, content.length), at);
  out.set(content, at + BLOCK);
  return out;
}
