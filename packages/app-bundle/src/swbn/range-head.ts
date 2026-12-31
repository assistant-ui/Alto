import { equal, sha256, sha256Hex } from "./digest.ts";
import { FormatError, isWebBundle, parseSignedBundle, verifySignatures, type SignedBundle } from "./integrity.ts";
import { bootManifestInfo } from "./boot-manifest.ts";
import { releaseError } from "./release.ts";
import { pathOfUrl } from "./wbn.ts";
import { BundleRangeError, HEAD_READ, KeptSource, MAX_HEAD, type RangeSource } from "./range-source.ts";

/**
 * A file of the bundle: offset, length and sha256 are its response's ([headers, body]), and status and headers are
 * known once it is read (RangeBundle.file fills them in; until then those the head read, or 200 and none).
 */
export interface FileEntry {
  path: string;
  status: number;
  headers: Record<string, string>;
  offset: number;
  length: number;
  sha256: Uint8Array;
}

interface FileList {
  /** The build's hash (sections.ts): what its signatures sign. */
  hash: Uint8Array;
  version: string;
  build?: number;
  primary: string;
  files: Map<string, FileEntry>;
}

/** A range-loaded build's name, the shell's and the sandbox's alike: "range:" and the SHA-256 of its head (RangeHead.block), hex. */
export const rangeHash = async (block: Uint8Array): Promise<string> => `range:${await sha256Hex(block)}`;

export interface RangeHead {
  signed: SignedBundle;
  list: FileList;
  /** What is kept to check the build again: the head with its primary page and manifest (parseHead reads it back alone). */
  block: Uint8Array;
  /** Where the list's offsets count from: the responses section's start. */
  base: number;
}

/** Whether a head failed to parse because the read stopped short of its end: as it says itself, or readHead's outage. */
export function truncated(error: unknown) {
  const why = error instanceof BundleRangeError ? error.cause : error;
  return why instanceof FormatError && why.truncated;
}

/** The list of a bundle, from its head: every response but the sandbox's own (/__alto/), and the release. */
function appFileList(signed: SignedBundle): FileList {
  const app = signed.app!;
  const manifest = bootManifestInfo(app.manifest);
  if (manifest.buildError) throw new BundleRangeError(manifest.buildError);
  const files = new Map<string, FileEntry>();
  app.index.forEach((e, i) => {
    const path = pathOfUrl(e.url);
    if (path.startsWith("/__alto/") || files.has(path)) return;
    const read = app.read.get(i);
    files.set(path, { path, status: read?.status ?? 200, headers: read?.headers ?? {}, offset: e.offset, length: e.length, sha256: e.sha256 });
  });
  const list: FileList = { hash: app.buildHash, version: manifest.version ?? "0", primary: app.primaryPath, files };
  if (manifest.build !== undefined) list.build = manifest.build;
  const problem = releaseError({ version: list.version, build: list.build });
  if (problem) throw new BundleRangeError(problem);
  return list;
}

/** Parses a signed bundle's head. Signatures are not checked here. */
export function parseHead(bytes: Uint8Array): RangeHead {
  const signed = parseSignedBundle(bytes);
  return { signed, list: appFileList(signed), block: bytes.slice(0, signed.app.end), base: signed.app.base };
}

/**
 * Reads the head with as few reads as it takes: HEAD_READ bytes, then more if the head is bigger. An answer that is no
 * Web Bundle at all (a maintenance page, a proxy's or a hotel network's sign-in), or ends inside the head, is an
 * `outage`: nothing was checked.
 */
export async function readHead(source: RangeSource, first = HEAD_READ): Promise<RangeHead> {
  let want = first;
  // A complete small bundle handed over by the parent can be shorter than HEAD_READ. Do not seek past EOF.
  const seed = source instanceof KeptSource && source.parts.find((p) => p.start === 0);
  if (seed && seed.bytes.length < want) {
    try { return parseHead(seed.bytes); } catch { /* A partial seed still needs the rest of the head. */ }
  }
  for (;;) {
    const bytes = await source.read(0, want);
    if (!isWebBundle(bytes)) throw new BundleRangeError("What its host answered isn't an app bundle.", "fetch");
    try {
      return parseHead(bytes);
    } catch (error) {
      if (!truncated(error)) throw error;
      if (bytes.length < want) throw new BundleRangeError("Its host answered only part of the bundle.", "fetch", { cause: error });
      if (want >= MAX_HEAD) throw error;
      want = Math.min(Math.max(want * 4, (error as FormatError).need ?? 0), MAX_HEAD);
    }
  }
}

/** Checks every signature on the head against the build's hash the list carries. Returns the signing keys. */
export function verifyHead(head: RangeHead): Promise<string[]> {
  return verifySignatures(head.signed);
}

/** The most of a bundle checkAllFiles reads at once. */
const CHECK_READ = 16 * 1024 * 1024;

/**
 * Reads every file of a bundle's head from `source` and checks each against its hash, and that nothing follows
 * but the bundle's length (as verifyBundle checks a whole one): what a store that never holds the bundle whole checks
 * before it keeps it (deploy.ts verifyDeployRange). Files close together are read in one
 * range; one bigger than CHECK_READ is hashed as a stream (DigestStream, in Workers), or whole where there is none (a page,
 * which has the whole bundle in hand).
 */
export async function checkAllFiles(source: RangeSource, head: Pick<RangeHead, "signed" | "base">): Promise<void> {
  const index = head.signed.app.index;
  const entries = [...index].sort((a, b) => a.offset - b.offset);
  const mismatch = (url: string) => new BundleRangeError(`${url} does not match the bundle's signed hashes.`, "mismatch");
  // parseAppBundle checked the responses fill their section after their count. The file ends with its length, right
  // after them: no byte the build hash doesn't name is kept.
  const end = head.signed.app.sections.get("responses")!.end;
  const tail = await source.read(end, end + 10);
  if (tail.length !== 9 || tail[0] !== 0x48 || new DataView(tail.buffer, tail.byteOffset, 9).getBigUint64(1) !== BigInt(end + 9)) {
    throw new BundleRangeError("The bundle's length doesn't match its sections.", "mismatch");
  }
  for (let i = 0; i < entries.length; ) {
    const first = entries[i]!;
    if (first.length > CHECK_READ) {
      const Digest = (crypto as unknown as { DigestStream?: new (alg: string) => WritableStream<Uint8Array> & { digest: Promise<ArrayBuffer> } }).DigestStream;
      if (!Digest) {
        const whole = await source.read(head.base + first.offset, head.base + first.offset + first.length);
        if (whole.length !== first.length || !equal(await sha256(whole), first.sha256)) throw mismatch(first.url);
        i++;
        continue;
      }
      const digest = new Digest("SHA-256");
      const writer = digest.getWriter();
      for (let at = 0; at < first.length; at += CHECK_READ) {
        const want = Math.min(CHECK_READ, first.length - at);
        const bytes = await source.read(head.base + first.offset + at, head.base + first.offset + at + want);
        if (bytes.length !== want) throw mismatch(first.url);
        await writer.write(bytes);
      }
      await writer.close();
      if (!equal(new Uint8Array(await digest.digest), first.sha256)) throw mismatch(first.url);
      i++;
      continue;
    }
    let j = i;
    let end = first.offset;
    while (j < entries.length && entries[j]!.length <= CHECK_READ && Math.max(end, entries[j]!.offset + entries[j]!.length) - first.offset <= CHECK_READ) {
      end = Math.max(end, entries[j]!.offset + entries[j]!.length);
      j++;
    }
    const bytes = await source.read(head.base + first.offset, head.base + end);
    for (const e of entries.slice(i, j)) {
      const raw = bytes.subarray(e.offset - first.offset, e.offset - first.offset + e.length);
      if (raw.length !== e.length || !equal(await sha256(raw), e.sha256)) throw mismatch(e.url);
    }
    i = j;
  }
}
