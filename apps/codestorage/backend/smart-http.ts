// Git's smart HTTP protocol for one repository (gitprotocol-http,
// gitprotocol-v2, gitprotocol-pack). Fetch and clone speak protocol v2
// (git 2.26+ by default, older with -c protocol.version=2): ls-refs, and
// fetch, which answers in one round once a want is reachable from a common
// commit, its pack made from the entries packs stored as it's sent
// (fetch.ts). Push speaks receive-pack (protocol v0, as every git does): the
// commands, then the pack, stored whole and indexed; refs move by
// compare-and-swap, all in one SQLite transaction, so a push that raced
// another is refused for the ref that moved. Git checks fast-forward itself
// and asks for a non-fast-forward update only with --force.
import { GITDIR, OID, ZERO_OID, type Repo } from "../src/git";
import { objectsToSend, packOf, TooManyObjects } from "./fetch";
import { ReadTooMuch, type PackObjects } from "./objects";
import type { Reach } from "./reach";
import type { SqlFs } from "./sqlfs";

const enc = new TextEncoder();
const dec = new TextDecoder();
const AGENT = "agent=codestorage/2";
/** The most a pkt-line carries; side-band data loses one byte to the band. */
const MAX_PKT_DATA = 65516;

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

/** One pkt-line: four hex digits of length (itself included), then the data. */
export function pkt(data: string | Uint8Array): Uint8Array {
  const body = typeof data === "string" ? enc.encode(data) : data;
  return concat([enc.encode((body.byteLength + 4).toString(16).padStart(4, "0")), body]);
}
export const FLUSH = enc.encode("0000");
export const DELIM = enc.encode("0001");

/** A data line's `text` is its bytes decoded (its newline off) when first asked for: a line nobody reads costs no string. */
export type Line = { kind: "data"; readonly text: string; bytes: Uint8Array } | { kind: "flush" } | { kind: "delim" };

/**
 * The most pkt-lines read of one fetch, flushes, delimiters and empty lines among them: each is an object while it's
 * read, so a body of nothing but `0004` (4 bytes a line) would make millions of them. git's fetch of every ref of
 * assistant-ui's mirror is some 11,700 wants. A push's commands are read in place instead (pushCommands).
 */
export const PKT_LINES_MAX = 100_000;
/** The most refs one push may update: each is a command, an object and a write while it's taken in. */
export const PUSH_REFS_MAX = 100_000;

/** A pkt-line's length (itself included) from its four hex digits at `at`; -1 when they aren't four hex digits. */
function pktLength(bytes: Uint8Array, at: number): number {
  let n = 0;
  for (let i = at; i < at + 4; i++) {
    const c = bytes[i]!;
    const d = c >= 48 && c <= 57 ? c - 48 : c >= 97 && c <= 102 ? c - 87 : c >= 65 && c <= 70 ? c - 55 : -1;
    if (d < 0) return -1;
    n = n * 16 + d;
  }
  return n;
}

function dataLine(bytes: Uint8Array): Line {
  let text: string | undefined;
  return {
    kind: "data",
    bytes,
    get text() {
      return (text ??= dec.decode(bytes).replace(/\n$/, ""));
    },
  };
}

/** The most of a push's body read for a refusal's report (its commands, as many as fit). */
const REPORT_HEAD = 64 * 1024;

/**
 * pkt-lines from `at` up to and including the first flush (or the end); where they stopped. GitError past `most` of
 * them (PKT_LINES_MAX), or for one that isn't a pkt-line.
 */
export function readLines(bytes: Uint8Array, at = 0, most = PKT_LINES_MAX): { lines: Line[]; end: number } {
  const lines: Line[] = [];
  while (at + 4 <= bytes.byteLength) {
    if (lines.length >= most) throw new GitError(`more than ${most} pkt-lines`);
    const len = pktLength(bytes, at);
    if (len === 0) return { lines: [...lines, { kind: "flush" }], end: at + 4 };
    if (len === 1) {
      lines.push({ kind: "delim" });
      at += 4;
      continue;
    }
    if (len < 4 || at + len > bytes.byteLength) throw new GitError("bad pkt-line");
    lines.push(dataLine(bytes.subarray(at + 4, at + len)));
    at += len;
  }
  return { lines, end: at };
}

export interface Command {
  old: string;
  new: string;
  ref: string;
}

/** Whether a pkt-line's data starts as a command does: 40 hex digits, a space, 40 more and a space. */
function commandShaped(bytes: Uint8Array, at: number, end: number): boolean {
  if (end - at < 83 || bytes[at + 40] !== 32 || bytes[at + 81] !== 32) return false;
  for (let i = at; i < at + 81; i++) {
    const c = bytes[i]!;
    if (i !== at + 40 && !((c >= 48 && c <= 57) || (c >= 97 && c <= 102))) return false;
  }
  return true;
}

/**
 * A push's commands (`<old> <new> <ref>`, the first with the capabilities after a NUL) and where its pack starts,
 * read in place up to the first flush. Only a line shaped like a command is decoded: lines of anything else (shallow,
 * empty, not text at all) make no string and no object, and only commands count toward PUSH_REFS_MAX. `end` is null
 * when the body stops before a flush. GitError for a line that isn't a pkt-line, past PUSH_REFS_MAX commands, and for
 * no flush when `whole`. Not `whole` (the start of a body, for a refusal's report): what came before a line cut off or
 * not a pkt-line, never an error.
 */
export function pushCommands(body: Uint8Array, whole = true): { commands: Command[]; caps: string[]; end: number | null } {
  const commands: Command[] = [];
  let caps: string[] = [];
  const stop = (why: string) => {
    if (whole) throw new GitError(why);
    return { commands, caps, end: null };
  };
  for (let at = 0; ; ) {
    if (at + 4 > body.byteLength) return stop("bad pkt-line: no flush after the commands");
    const len = pktLength(body, at);
    if (len === 0) return { commands, caps, end: at + 4 };
    if (len === 1) {
      at += 4;
      continue;
    }
    if (len < 4 || at + len > body.byteLength) return stop("bad pkt-line");
    if (commandShaped(body, at + 4, at + len)) {
      if (commands.length >= PUSH_REFS_MAX) throw new GitError(`more than ${PUSH_REFS_MAX} refs in one push`);
      const [line, capText] = dec.decode(body.subarray(at + 4, at + len)).replace(/\n$/, "").split("\0");
      if (capText !== undefined && commands.length === 0) caps = capText.trim().split(" ");
      const m = /^([0-9a-f]{40}) ([0-9a-f]{40}) (.+)$/.exec(line);
      if (m) commands.push({ old: m[1], new: m[2], ref: m[3] });
    }
    at += len;
  }
}

/** `data` on side-band channel `band` (1 the pack or report, 2 progress, 3 an error). */
export function sideband(data: Uint8Array, band = 1): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let at = 0; at < data.byteLength; at += MAX_PKT_DATA - 1) out.push(pkt(concat([new Uint8Array([band]), data.subarray(at, at + MAX_PKT_DATA - 1)])));
  return out;
}

export class GitError extends Error {}

/** git check-ref-format, for the refs a push may write: refs/heads/* and refs/tags/*. */
export function validRef(ref: string): boolean {
  if (!/^refs\/(heads|tags)\/./.test(ref) || ref.length > 255) return false;
  if (/[\x00-\x20\x7f~^:?*[\\]|\.\.|@\{|\/\/|\/\.|\.lock(\/|$)|^\/|\/$|\.$/.test(ref)) return false;
  return ref !== "@";
}

export interface Server {
  repo: Repo<SqlFs>;
  fs: SqlFs;
  /** Where the repository's packed objects are (the repo reads them from it too). */
  objects: PackObjects;
  /** What its refs reach (reach.ts): a push brings it up to date, a fetch of a commit that's no ref's tip asks it. Without it, only tips may be wanted. */
  reach?: Reach;
  /** Runs `fn` in one SQLite transaction. */
  transaction<T>(fn: () => T): T;
}

const result = (service: string, parts: Uint8Array[]) =>
  new Response(concat(parts) as BodyInit, { headers: { "content-type": `application/x-git-${service}-result`, "cache-control": "no-cache" } });

/** GET info/refs?service=… refused with a message: git stops and prints "remote error: <message>". */
export function refuseService(service: "upload-pack" | "receive-pack", message: string): Response {
  const headers = { "content-type": `application/x-git-${service}-advertisement`, "cache-control": "no-cache" };
  return new Response(concat([pkt(`# service=git-${service}\n`), FLUSH, pkt(`ERR ${message}\n`), FLUSH]) as BodyInit, { headers });
}

/** GET info/refs?service=…: the advertisement (protocol v2's capabilities for upload-pack). */
export async function advertise(s: Server, service: "upload-pack" | "receive-pack", gitProtocol: string): Promise<Response> {
  const headers = { "content-type": `application/x-git-${service}-advertisement`, "cache-control": "no-cache" };
  if (service === "upload-pack") {
    if (!/(^|:)version=2(:|$)/.test(gitProtocol)) return refuseService("upload-pack", "This server speaks git protocol v2: use git 2.26 or newer, or git -c protocol.version=2.");
    const caps = ["version 2", AGENT, "ls-refs=unborn", "fetch", "server-option", "object-format=sha1"];
    return new Response(concat([...caps.map((c) => pkt(`${c}\n`)), FLUSH]) as BodyInit, { headers });
  }
  const caps = `report-status delete-refs side-band-64k quiet atomic ofs-delta no-thin object-format=sha1 ${AGENT}`;
  const refs = (await s.repo.refs()).filter(([, name]) => name !== "HEAD");
  const lines = refs.length
    ? refs.map(([oid, name], i) => pkt(i === 0 ? `${oid} ${name}\0${caps}\n` : `${oid} ${name}\n`))
    : [pkt(`${ZERO_OID} capabilities^{}\0${caps}\n`)];
  return new Response(concat([pkt("# service=git-receive-pack\n"), FLUSH, ...lines, FLUSH]) as BodyInit, { headers });
}

/** Whether a POST git-upload-pack asks for a pack (protocol v2's fetch), not only refs. */
export function asksForPack(body: Uint8Array): boolean {
  try {
    return readLines(body).lines.some((l) => l.kind === "data" && l.text === "command=fetch");
  } catch {
    return false;
  }
}

/** POST git-upload-pack refused with a message: git stops and prints "remote error: <message>". */
export function refuseFetch(message: string): Response {
  return result("upload-pack", [pkt(`ERR ${message}\n`), FLUSH]);
}

/** Whether `head`, the start of a POST git-receive-pack, holds all its commands (they end at a flush). */
export function hasCommands(head: Uint8Array): boolean {
  try {
    return pushCommands(head, false).end !== null;
  } catch {
    return false;
  }
}

/**
 * POST git-receive-pack refused before its pack is read, from its commands (in its body's first 64 KB, `body` whole
 * or its start): git's report with `message` as the unpack line and `reason` for each ref ("! [remote rejected] main
 * -> main (<reason>)"), on side-band if the push asked for it.
 */
export function refusePush(body: Uint8Array, message: string, reason: string): Response {
  // Its start only: a refusal may be of a whole body. Its commands may run past it (a push of thousands of refs, as
  // --mirror's): those in it, the first with the capabilities, so git reads the report on the side-band it asked for.
  const { commands, caps } = pushCommands(body.subarray(0, REPORT_HEAD), false);
  const refs = commands.map((c) => c.ref);
  const report = [pkt(`unpack ${message}\n`), ...refs.map((ref) => pkt(`ng ${ref} ${reason}\n`)), FLUSH];
  return result("receive-pack", caps.includes("side-band-64k") ? [...sideband(concat(report), 1), FLUSH] : report);
}

/** POST git-upload-pack, protocol v2: ls-refs or fetch. */
export async function uploadPack(s: Server, body: Uint8Array): Promise<Response> {
  let lines: Line[];
  try {
    lines = readLines(body).lines;
  } catch (e) {
    return refuseFetch(e instanceof Error ? e.message : String(e));
  }
  const command = lines.find((l): l is Extract<Line, { kind: "data" }> => l.kind === "data" && l.text.startsWith("command="))?.text.slice(8);
  const delim = lines.findIndex((l) => l.kind === "delim");
  const args = (delim < 0 ? [] : lines.slice(delim + 1)).flatMap((l) => (l.kind === "data" ? [l.text] : []));
  if (command === "ls-refs") return result("upload-pack", await lsRefs(s, args));
  if (command === "fetch") return fetchPack(s, args);
  return result("upload-pack", [pkt(`ERR unknown command ${command ?? ""}\n`), FLUSH]);
}

async function lsRefs(s: Server, args: string[]): Promise<Uint8Array[]> {
  const prefixes = args.filter((a) => a.startsWith("ref-prefix ")).map((a) => a.slice(11));
  const wanted = (name: string) => !prefixes.length || prefixes.some((p) => name.startsWith(p));
  const symrefs = args.includes("symrefs");
  const peel = args.includes("peel");
  const out: Uint8Array[] = [];
  const target = `refs/heads/${await s.repo.defaultBranch()}`;
  const refs = await s.repo.refs();
  if (wanted("HEAD")) {
    const head = refs.find(([, n]) => n === "HEAD")?.[0];
    if (head) out.push(pkt(`${head} HEAD${symrefs ? ` symref-target:${target}` : ""}\n`));
    else if (args.includes("unborn")) out.push(pkt(`unborn HEAD${symrefs ? ` symref-target:${target}` : ""}\n`));
  }
  for (const [oid, name] of refs) {
    if (name === "HEAD" || !wanted(name)) continue;
    let line = `${oid} ${name}`;
    if (peel && name.startsWith("refs/tags/") && (await s.repo.typeOf(oid)) === "tag") line += ` peeled:${await peeled(s, oid)}`;
    out.push(pkt(`${line}\n`));
  }
  return [...out, FLUSH];
}

async function peeled(s: Server, oid: string): Promise<string> {
  let at = oid;
  for (let i = 0; i < 8 && (await s.repo.typeOf(at)) === "tag"; i++) {
    const text = dec.decode((await s.repo.readObject(at)).bytes);
    at = /^object ([0-9a-f]{40})/m.exec(text)?.[1] ?? at;
  }
  return at;
}

async function fetchPack(s: Server, args: string[]): Promise<Response> {
  const wants = args.filter((a) => a.startsWith("want ")).map((a) => a.slice(5));
  const haves = args.filter((a) => a.startsWith("have ")).map((a) => a.slice(5));
  const done = args.includes("done");
  const answer = (parts: Uint8Array[]) => result("upload-pack", parts);
  const refused = (e: unknown) => {
    // git prints "remote error: …".
    const why = e instanceof ReadTooMuch && !(e instanceof TooManyObjects) ? `${e.message}: fetch a branch at a time` : e instanceof Error ? e.message : String(e);
    return answer([pkt(`ERR ${why.replace(/\n/g, " ").slice(0, 300)}\n`), FLUSH]);
  };
  // Only what a ref reaches, as git upload-pack has it: a ref's own object (or a tag's, peeled), else a commit one
  // reaches. A deleted branch's commits and blobs aren't anyone's to fetch, even by id.
  const notOurs = (w: string) => answer([pkt(`ERR upload-pack: not our ref ${w}\n`), FLUSH]);
  for (const w of wants) if (!OID.test(w) || !(await s.repo.typeOf(w))) return notOurs(w);
  const refs = await s.repo.refs();
  const tips = new Set(refs.map(([oid]) => oid));
  for (const [oid, name] of refs) if (name.startsWith("refs/tags/") && (await s.repo.typeOf(oid)) === "tag") tips.add(await peeled(s, oid));
  // Else a row of what the refs reach, kept as they move (reach.ts); this runs in a turn already.
  for (const w of wants) {
    if (tips.has(w)) continue;
    try {
      if (!s.reach || !(await s.reach.reached(s.repo, w, (fn) => fn()))) return notOurs(w);
    } catch (e) {
      return refused(e);
    }
  }
  const common: string[] = [];
  for (const h of haves) if (OID.test(h) && (await s.repo.typeOf(h)) === "commit") common.push(h);
  const out: Uint8Array[] = [];
  if (!done) {
    // Nothing in common yet, and the client has more to tell: ask for more haves.
    if (!common.length && haves.length) return answer([pkt("acknowledgments\n"), pkt("NAK\n"), FLUSH]);
    out.push(pkt("acknowledgments\n"), ...(common.length ? common.map((c) => pkt(`ACK ${c}\n`)) : [pkt("NAK\n")]), pkt("ready\n"), DELIM);
  }
  let made: ReturnType<typeof packOf>;
  try {
    const plan = await objectsToSend(s.repo, s.objects, wants, common);
    if (args.includes("include-tag")) {
      for (const [oid, name] of refs) {
        if (name.startsWith("refs/tags/") && !plan.has(oid) && (await s.repo.typeOf(oid)) === "tag" && plan.has(await peeled(s, oid))) plan.add(oid);
      }
    }
    made = packOf(s.repo, s.objects, plan, args.includes("thin-pack"));
  } catch (e) {
    return refused(e);
  }
  const { count, stream } = made;
  out.push(pkt("packfile\n"));
  if (!args.includes("no-progress")) out.push(...sideband(enc.encode(`codestorage: ${count} objects\n`), 2));
  // The pack on side-band 1 as it's made, after what's above; if it can't be made, why, on side-band 3 (git prints
  // "remote error: …").
  const reader = stream.getReader();
  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        controller.enqueue(concat(out));
      },
      async pull(controller) {
        let got: ReadableStreamReadResult<Uint8Array>;
        try {
          got = await reader.read();
        } catch (e) {
          controller.enqueue(concat([...sideband(enc.encode(e instanceof Error ? e.message : String(e)), 3), FLUSH]));
          controller.close();
          return;
        }
        if (got.done) {
          controller.enqueue(FLUSH);
          controller.close();
        } else controller.enqueue(concat(sideband(got.value, 1)));
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    },
    { highWaterMark: 0 },
  );
  return new Response(body, { headers: { "content-type": "application/x-git-upload-pack-result", "cache-control": "no-cache" } });
}

// --- Push

/** A ref as stored: its loose file, else packed-refs. */
function readRef(fs: SqlFs, ref: string): string | undefined {
  const loose = fs.readSync(`${GITDIR}/${ref}`);
  if (loose) return dec.decode(loose).trim();
  const packed = fs.readSync(`${GITDIR}/packed-refs`);
  if (!packed) return undefined;
  for (const line of dec.decode(packed).split("\n")) {
    const [oid, name] = line.split(" ");
    if (name === ref && OID.test(oid)) return oid;
  }
  return undefined;
}

function writeRef(fs: SqlFs, ref: string, oid: string | null) {
  if (oid) return fs.writeSync(`${GITDIR}/${ref}`, `${oid}\n`);
  fs.deleteSync(`${GITDIR}/${ref}`);
  const packed = fs.readSync(`${GITDIR}/packed-refs`);
  if (packed) {
    const lines = dec.decode(packed).split("\n");
    // A ref's packed line, and the peeled ^ line under an annotated tag.
    const kept = lines.filter((l, i) => l.split(" ")[1] !== ref && !(l.startsWith("^") && lines[i - 1]?.split(" ")[1] === ref));
    fs.writeSync(`${GITDIR}/packed-refs`, kept.join("\n"));
  }
}

/** POST git-receive-pack: the commands, the pack, and the report. */
export async function receivePack(s: Server, body: Uint8Array): Promise<Response> {
  let parsed: ReturnType<typeof pushCommands>;
  try {
    parsed = pushCommands(body);
  } catch (e) {
    return refusePush(body, e instanceof Error ? e.message : String(e), "bad request");
  }
  const { commands, caps } = parsed;
  const results = new Map<string, string>();
  let unpack = "ok";
  const pack = body.subarray(parsed.end!);
  if (commands.some((c) => c.new !== ZERO_OID)) {
    try {
      await storePack(s, pack);
    } catch (e) {
      unpack = e instanceof Error ? e.message.replace(/\n/g, " ").slice(0, 200) : "unpack failed";
    }
  }
  const defaultRef = `refs/heads/${await s.repo.defaultBranch()}`;
  // What each update needs that only the object store can say, before the transaction (which can't wait).
  for (const c of commands) {
    if (unpack !== "ok") results.set(c.ref, "unpacker error");
    else if (!validRef(c.ref)) results.set(c.ref, "funny refname");
    else if (c.new !== ZERO_OID) {
      const type = await s.repo.typeOf(c.new);
      if (!type) results.set(c.ref, "missing necessary objects");
      else if (c.ref.startsWith("refs/heads/") && type !== "commit") results.set(c.ref, "not a commit");
    } else if (c.ref === defaultRef && commands.every((o) => o.ref !== c.ref || o.new === ZERO_OID)) {
      results.set(c.ref, "deleting the default branch is not allowed; make another branch the default first");
    }
  }
  const atomic = caps.includes("atomic");
  s.transaction(() => {
    // Compare and swap: each ref must still be what the client saw.
    for (const c of commands) {
      if (results.has(c.ref)) continue;
      if ((readRef(s.fs, c.ref) ?? ZERO_OID) !== c.old) results.set(c.ref, "stale info: the ref moved since you fetched");
    }
    if (atomic && commands.some((c) => results.has(c.ref))) {
      for (const c of commands) if (!results.has(c.ref)) results.set(c.ref, "atomic push failed");
      return;
    }
    for (const c of commands) {
      if (results.has(c.ref)) continue;
      writeRef(s.fs, c.ref, c.new === ZERO_OID ? null : c.new);
      results.set(c.ref, "ok");
    }
  });
  await keepHeadBorn(s);
  // What the refs reach brought up to date in this push's turn, charged to it: its new commits walked down to the set,
  // or (a ref deleted or moved back) the set found again. Cut short, the next question goes on with it in a turn.
  if (s.reach && [...results.values()].includes("ok")) await s.reach.update(s.repo).catch(() => undefined);
  const report = [pkt(`unpack ${unpack}\n`), ...commands.map((c) => pkt(results.get(c.ref) === "ok" ? `ok ${c.ref}\n` : `ng ${c.ref} ${results.get(c.ref)}\n`)), FLUSH];
  const parts = caps.includes("side-band-64k") ? [...sideband(concat(report), 1), FLUSH] : report;
  return result("receive-pack", parts);
}

/**
 * Stores a pushed pack as it came (a thin one made whole: src/pack.ts), after checking its trailing SHA-1. An empty
 * pack (refs moved to known commits) stores nothing.
 */
async function storePack(s: Server, pack: Uint8Array) {
  if (pack.byteLength < 32 || dec.decode(pack.subarray(0, 4)) !== "PACK") throw new GitError("missing or bad pack");
  const sum = new Uint8Array(await crypto.subtle.digest("SHA-1", pack.subarray(0, pack.byteLength - 20) as BufferSource));
  if (sum.some((b, i) => b !== pack[pack.byteLength - 20 + i])) throw new GitError("pack checksum mismatch");
  const count = new DataView(pack.buffer, pack.byteOffset + 8, 4).getUint32(0);
  if (count === 0) return;
  // As it came, the request's own bytes, indexed and stored without a copy of them (SqlFs writes views of it): a push is
  // held once while it's taken in, so its limit (GIT_PUSH_MAX) is what fits 128 MB.
  await s.repo.storePack(pack);
}

/** A first push to a branch other than the default: HEAD names a branch there is, so a clone checks one out. */
async function keepHeadBorn(s: Server) {
  const branches = await s.repo.branches();
  if (!branches.length || branches.includes(await s.repo.defaultBranch())) return;
  await s.repo.setDefaultBranch(branches.find((b) => b === "main" || b === "master") ?? branches[0]);
}
