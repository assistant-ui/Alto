#!/usr/bin/env node
// tracelake: imports this machine's coding-agent sessions into a Tracelake file (apps/tracelake), raw, byte for byte.
//
//   tracelake login <link>                the Tracelake file to import into (its address, as its page shows it), signed in
//   tracelake import [--since <14d|date>] [--agent claude-code|antigravity-cli] [--machine <name>]
//                                         every session's new bytes; prints what it sent
//
// It finds the agents' stores (Claude Code: $CLAUDE_CONFIG_DIR/projects or ~/.claude/projects; Antigravity CLI:
// ~/.gemini/antigravity-cli), groups their files into sessions as @assistant-ui/trajectory's converters do, newest activity first
// (--since: only sessions active since then), and for each file asks what the Tracelake file holds of it. A file that
// grew from what is held (the same last 4 KB at the held length) sends only the bytes past it; one that changed
// otherwise is sent again whole. A file that isn't a log (a SQLite store, rewritten in place) is sent again whole
// whenever its bytes aren't the ones this machine last sent (~/.cache/tracelake/sent.json). The bytes go as zstd frames of up to 8 MB, each one
// request under Alto's 1 MB cap, cut at line ends where the file is a log (a line is cut only when it alone doesn't
// fit in a frame), and only up to its last complete line, so a line the agent is still writing waits for the next run. The file refuses a frame at any offset but the end of
// what it holds, so a run that stopped partway resumes where it stopped, and running it again sends nothing new: it
// is safe to run on a schedule; a session deleted on the page is skipped. It parses nothing: converting is the app's
// (@assistant-ui/trajectory), so a converter fix needs no reimport. Antigravity's files are skipped while the conversation is
// active (changed in the last 2 minutes).
//
// The sign-in is for this one file wherever its host offers that (the Alto cloud: file-grant.ts
// and workers/cloud/identity/oauth/oauth.ts): `tracelake login <address>` asks for the file's /api, prints the link and the
// code to approve, and waits; the person approves on Alto's page from any device. Nothing else of theirs is reached:
// no other file, and in this one only its /api. So an agent can sign in for its owner with no terminal and no browser.
// It is kept in ~/.config/alto/files/, and the file is in ~/.config/tracelake/config.json ({ file, grant: "file" }:
// the resource, `<address>/api`). On another host (a personal one), it is the Alto CLI's sign-in
// (packages/cli/src/auth.ts): a device login with the host for this app, and an app token for the file at its
// CLI URL ({ file }). Either way only `tracelake login` starts a sign-in; `tracelake import` never waits on a person.
// The routes are the LiveWorker's (backend/src/index.ts).
//
// Built into one file with `pnpm exec vite build -c apps/tracelake/cli/vite.config.ts`: dist/tracelake.mjs, which runs from anywhere. The app
// publishes it beside its DID document (manifest alto.cli, scripts/app-publish.mjs), and its page shows the one line
// that installs it and signs in (alto.cliLine).
import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { constants, zstdCompressSync } from "node:zlib";
import { agentFiles, type AgentFiles } from "@assistant-ui/trajectory/convert";
import { SignedOut, auth, bearer, forgetToken, hostOf, signIn, signInAt, userName } from "../../../packages/cli/src/auth.ts";
import { FileSignedOut, fileFetch, fileHost, signInToFile, signedInToFile } from "./file-grant.ts";
import { lookupFile } from "../../../packages/cli/src/surface.ts";

const USAGE = `usage:
  tracelake login <address>   sign in to a Tracelake file (Tracelake's page shows the command)
  tracelake import [options]  send this machine's new session data, newest first
    --since <14d|12h|date>    only sessions active since then
    --agent <name>            claude-code or antigravity-cli (default: both)
    --machine <name>          import under this machine name (default: the hostname)`;

/** The most raw bytes in one frame, and the most a frame may take compressed (Alto takes 1 MB a request). */
const FRAME_RAW = 8 * 1024 * 1024;
const FRAME_MAX = 1000 * 1024;
const TAIL = 4096;
const LEVEL = 9;
/** An Antigravity conversation changed this recently is still running: its store waits for the next run. */
const SETTLE_MS = 2 * 60_000;

/** One file of an agent's store, as the importer sees it. */
interface LocalFile {
  agent: string;
  /** Its path in the agent's store, "/"-separated: what the file and the converters know it by. */
  path: string;
  abs: string;
  size: number;
  mtime: number;
  session: string;
  /** A log: sent only up to its last complete line, and cut into frames at line ends. */
  log: boolean;
  main: boolean;
}

interface Store {
  agent: string;
  root: string;
}

/** The agents' stores on this machine. */
function stores(): Store[] {
  const home = homedir();
  return [
    { agent: "claude-code", root: join(process.env.CLAUDE_CONFIG_DIR || join(home, ".claude"), "projects") },
    { agent: "antigravity-cli", root: join(home, ".gemini", "antigravity-cli") },
  ];
}

function walk(dir: string, out: string[], depth = 0): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory() && depth < 12) walk(p, out, depth + 1);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

/** The session files in a store, by its converter. Antigravity keeps more than sessions; only its sessions' folders are walked. */
function find(store: Store): LocalFile[] {
  const converter: AgentFiles = agentFiles[store.agent]!;
  const top = store.agent === "antigravity-cli" ? ["conversations", "brain"].map((d) => join(store.root, d)) : [store.root];
  const out: LocalFile[] = [];
  for (const abs of top.flatMap((d) => walk(d, []))) {
    const path = relative(store.root, abs).split(sep).join("/");
    const role = converter.roleOf(path);
    if (!role) continue;
    let st;
    try {
      st = statSync(abs);
    } catch {
      continue;
    }
    out.push({ agent: store.agent, path, abs, size: st.size, mtime: st.mtimeMs, session: role.session, log: path.endsWith(".jsonl"), main: role.role === "main" });
  }
  return out;
}

/** Sessions newest first (by their files' latest change), each its main file first; only those active since `since`. */
function sessionsOf(files: LocalFile[], since = 0): LocalFile[][] {
  const by = new Map<string, LocalFile[]>();
  for (const f of files) {
    const k = `${f.agent}\n${f.session}`;
    by.set(k, [...(by.get(k) ?? []), f]);
  }
  const latest = (fs: LocalFile[]) => Math.max(...fs.map((f) => f.mtime));
  return [...by.values()]
    .filter((fs) => latest(fs) >= since)
    .sort((a, b) => latest(b) - latest(a))
    .map((fs) => fs.sort((a, b) => Number(b.main) - Number(a.main) || a.path.localeCompare(b.path)));
}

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
function limitOf(file: LocalFile, again = false): number {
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
 * `<agent>\n<path>`: its length, modified time and SHA-256. Such a file is never appended to: an unchanged last page
 * doesn't say its earlier ones are unchanged, so it is sent again whole unless its bytes are the ones sent.
 */
type Wholes = Record<string, { size: number; mtime: number; hash: string }>;

/** Where Wholes are kept, for each Tracelake file and machine: ~/.cache/tracelake/sent.json (XDG_CACHE_HOME moves it). */
const wholesFile = () => join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "tracelake", "sent.json");

function readWholes(place: string): Wholes {
  try {
    const all = JSON.parse(readFileSync(wholesFile(), "utf8")) as Record<string, Wholes>;
    return all[place] ?? {};
  } catch {
    return {};
  }
}

function keepWholes(place: string, wholes: Wholes) {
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
function wholeHash(abs: string, limit: number): string {
  const hash = createHash("sha256");
  for (let at = 0; at < limit; at += FRAME_RAW) hash.update(read(abs, at, Math.min(FRAME_RAW, limit - at)));
  return hash.digest("hex");
}

/** Where to start sending a file from, given what the Tracelake file holds of it: past what is held, or 0 to send it whole. */
function startOf(file: LocalFile, limit: number, held: { size: number; tail: string } | undefined): number {
  if (!held || held.size === 0 || held.size > limit) return 0;
  const from = Math.max(0, held.size - TAIL);
  return tailHash(read(file.abs, from, held.size - from)) === held.tail ? held.size : 0;
}

/**
 * The next frame of [start, limit): raw bytes compressed under FRAME_MAX, and for a log, whole lines. The file
 * summarizes only the lines a frame holds whole, so a log's line is cut only when it alone doesn't fit in a frame
 * (over FRAME_RAW, or over FRAME_MAX compressed: tool results and pasted images, which give the summary nothing).
 */
function nextFrame(file: LocalFile, start: number, limit: number): { raw: number; frame: Buffer; bytes: Uint8Array } {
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

/** What the importer asks of the Tracelake file: its routes (backend/src/index.ts). */
interface Remote {
  held(machine: string): Promise<{ files: { agent: string; path: string; size: number; tail: string }[]; dropped?: { agent: string; session: string }[]; stored: number; blobs: number }>;
  /**
   * Answers the size held after the frame, { offset: size held } when the file refused the offset, or { dropped } when
   * its session was deleted from the file.
   */
  append(machine: string, file: LocalFile, offset: number, frame: Buffer): Promise<{ size: number } | { offset: number } | { dropped: true }>;
}

class Full extends Error {}

interface Report {
  sessions: number;
  files: number;
  changed: number;
  raw: number;
  sent: number;
  frames: number;
  skipped: number;
  full?: string;
  /** When the file was full: about how many raw bytes this machine still had to send (from sizes, before compressing). */
  left?: number;
}

/** The raw bytes past what the file holds, over every session since `since`: what a full file still lacks room for. */
function pendingRaw(files: LocalFile[], held: Map<string, { size: number }>, since?: number): number {
  let n = 0;
  for (const session of sessionsOf(files, since)) for (const f of session) n += Math.max(0, f.size - (held.get(`${f.agent}\n${f.path}`)?.size ?? 0));
  return n;
}

/**
 * Sends every file's new bytes, sessions newest first. Stops at the first refusal that says the Tracelake file is full
 * (Report.full); any other failure throws, and a rerun resumes.
 */
async function importAll(remote: Remote, local: LocalFile[], options: { machine: string; since?: number; say?: (line: string) => void; wholes?: Wholes }): Promise<Report> {
  const wholes = options.wholes ?? {};
  const say = options.say ?? (() => {});
  const now = Date.now();
  const { files: heldList, dropped = [] } = await remote.held(options.machine);
  // Sessions deleted on the page: nothing of them is sent, nor counted as still to send.
  const deleted = new Set(dropped.map((d) => `${d.agent}\n${d.session}`));
  const files = local.filter((f) => !deleted.has(`${f.agent}\n${f.session}`));
  const held = new Map(heldList.map((h) => [`${h.agent}\n${h.path}`, h]));
  const report: Report = { sessions: 0, files: 0, changed: 0, raw: 0, sent: 0, frames: 0, skipped: 0 };
  for (const session of sessionsOf(files, options.since)) {
    report.sessions++;
    let sessionRaw = 0;
    for (const file of session) {
      report.files++;
      if (file.agent === "antigravity-cli" && now - Math.max(...session.map((f) => f.mtime)) < SETTLE_MS) {
        report.skipped++;
        continue;
      }
      let limit = limitOf(file);
      const was = held.get(`${file.agent}\n${file.path}`);
      // The file holds more than this scan saw: another run sent what the file has grown by since. Look again before
      // sending it whole, which would put the older bytes back.
      if (was && was.size > limit) limit = limitOf(file, true);
      let start = startOf(file, limit, was);
      const key = `${file.agent}\n${file.path}`;
      if (!file.log && start > 0) {
        // Held whole and as sent (its time, else its bytes, the same): nothing to send. Otherwise all of it again.
        const sent = wholes[key];
        const same = start === limit && sent?.size === limit && (sent.mtime === file.mtime || sent.hash === wholeHash(file.abs, limit));
        if (same && sent.mtime !== file.mtime) wholes[key] = { ...sent, mtime: file.mtime };
        start = same ? limit : 0;
      }
      if (start >= limit) continue;
      report.changed++;
      // The bytes of a file sent whole, as sent.
      let whole = start === 0 && !file.log ? createHash("sha256") : undefined;
      for (let guard = 0; start < limit && guard < 100_000; guard++) {
        const { raw, frame, bytes } = nextFrame(file, start, limit);
        let answer;
        try {
          answer = await remote.append(options.machine, file, start, frame);
        } catch (error) {
          if (error instanceof Full) {
            report.full = error.message;
            report.left = pendingRaw(files, held, options.since);
            return report;
          }
          throw error;
        }
        if ("dropped" in answer) {
          // Deleted on the page since this run read what the file holds: skipped, and not counted as changed.
          report.changed--;
          break;
        }
        if ("offset" in answer) {
          // The file holds another length than asked after (another run, or a frame it lost): go from what it holds.
          if (answer.offset > limit) limit = limitOf(file, true);
          // A file that isn't a log goes again whole.
          start = file.log && answer.offset ? startOf(file, limit, { size: answer.offset, tail: await heldTail(remote, options.machine, file) }) : 0;
          if (!file.log) whole = createHash("sha256");
          continue;
        }
        start += raw;
        whole?.update(bytes);
        if (whole && start >= limit) {
          wholes[key] = { size: limit, mtime: file.mtime, hash: whole.digest("hex") };
          whole = undefined;
        }
        // What the file holds now, so what is still to send (pendingRaw) counts from it, a file sent again from 0 too.
        held.set(key, { agent: file.agent, path: file.path, tail: "", ...held.get(key), size: start });
        report.frames++;
        report.raw += raw;
        report.sent += frame.length;
        sessionRaw += raw;
      }
    }
    if (sessionRaw) say(`${session[0]!.agent} ${session[0]!.session.slice(0, 8)} ${projectOf(session[0]!)}: +${mb(sessionRaw)}`);
  }
  return report;
}

/** The tail hash the file holds for one file, asked again after it refused an offset. */
async function heldTail(remote: Remote, machine: string, file: LocalFile): Promise<string> {
  const { files } = await remote.held(machine);
  return files.find((h) => h.agent === file.agent && h.path === file.path)?.tail ?? "";
}

const projectOf = (f: LocalFile) => (f.agent === "claude-code" ? f.path.split("/")[0]!.replace(/^-+/, "").split("-").slice(-2).join("-") : "antigravity");
const mb = (n: number) => `${(n / 1e6).toFixed(n < 1e7 ? 2 : 0)} MB`;

/** The Tracelake file at its CLI URL, signed in as the Alto CLI is: its routes over HTTP. */
function remoteAt(url: string): Remote {
  const entry = { url, name: "tracelake" };
  return remoteOver(async (path, init = {}) => {
    for (let attempt = 0; ; attempt++) {
      const token = await bearer(entry, fetch);
      const res = await fetch(`${url}${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${token}` } });
      if (res.status === 401 && attempt === 0) {
        forgetToken(entry);
        continue;
      }
      return res;
    }
  });
}

/** The file's routes over any way of calling them (`call` sends a request to one of its paths): what each answer means. */
function remoteOver(call: (path: string, init?: RequestInit) => Promise<Response>): Remote {
  const fail = async (res: Response) => {
    const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    return new Error(`Tracelake answered ${res.status}${body.message ? `: ${body.message}` : ""}`);
  };
  return {
    async held(machine) {
      const res = await call(`/api/files?machine=${encodeURIComponent(machine)}`);
      if (!res.ok) throw await fail(res);
      return (await res.json()) as Awaited<ReturnType<Remote["held"]>>;
    },
    async append(machine, file, offset, frame) {
      const q = new URLSearchParams({ machine, agent: file.agent, path: file.path, offset: String(offset) });
      const res = await call(`/api/append?${q}`, { method: "POST", headers: { "content-type": "application/zstd" }, body: new Uint8Array(frame) });
      if (res.status === 409) return { offset: Number(((await res.json()) as { size?: number }).size ?? 0) };
      if (res.status === 410) return { dropped: true };
      if (res.status === 507) throw new Full(((await res.json().catch(() => ({}))) as { message?: string }).message ?? "The Tracelake file is full.");
      if (!res.ok) throw await fail(res);
      return (await res.json()) as { size: number };
    },
  };
}

const configFile = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "tracelake", "config.json");

/** The file tracelake imports into, as login keeps it (owner-only: it names where this machine's sessions go). */
function saveConfig(config: { file: string; grant?: "file" }) {
  const path = configFile();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
}

function die(message: string, code = 1): never {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

const signInFirst = (url: string) => `Not signed in to this Tracelake file. Sign in again: tracelake login ${url}`;

/** The Tracelake file at `resource` (`<address>/api`), signed in to that file alone (file-grant.ts). */
const remoteOfFile = (resource: string): Remote => {
  const call = fileFetch(resource);
  return remoteOver((path, init) => call(path.replace(/^\/api/, ""), init));
};

/** A file's address on its host: a path of a handle and a name at least, outside /api/ and the page's /a/ and /apps/. */
const addressIn = (url: URL) => {
  const parts = url.pathname.split("/").filter(Boolean);
  return parts.length >= 2 && !["api", "a", "apps"].includes(parts[0]!) && !url.search && !url.hash ? `${url.origin}/${parts.join("/")}` : undefined;
};

/** `--since 14d` (days or hours ago) or a date: the time in ms. */
function sinceOf(text: string): number {
  const m = /^(\d+)([dh])$/.exec(text);
  if (m) return Date.now() - Number(m[1]) * (m[2] === "d" ? 86_400_000 : 3_600_000);
  const t = Date.parse(text);
  if (!Number.isFinite(t)) die(`--since is like 14d, 12h or 2026-11-20, not ${JSON.stringify(text)}.`, 2);
  return t;
}

/** `tracelake login <link>`: the file at the link, signed in to as the Alto CLI signs in, saved as the one to import into. */
async function login(raw: string) {
  if (!URL.canParse(raw)) die("That isn't a link: tracelake login <the file's address> (Tracelake's page shows the whole command).", 2);
  const say = (line: string) => process.stdout.write(`${line}\n`);
  const url = new URL(raw);
  // Alto's tab link (/apps/<id>) names the file only in that browser.
  if (/^\/apps\/[^/]+\/?$/.test(url.pathname)) die("That is Alto's link to an open tab, which only your browser knows. Copy the command from Tracelake's page instead: it names the file by its address.", 2);
  const address = addressIn(url);
  if (address && (await fileHost(address))) return loginToFile(address, say);
  const signingIn = async <T>(at: string, work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof SignedOut)) throw error;
      // The host's own sign-in: its link and code, then it waits, at a terminal or not (an agent asks its owner).
      await signIn(at, say);
      return work();
    }
  };
  let found: { url: string };
  try {
    found = await signingIn(hostOf(raw), () => lookupFile(raw));
  } catch (error) {
    die(error instanceof Error ? error.message : String(error), error instanceof SignedOut ? 1 : 2);
  }
  const remote = remoteAt(found.url);
  await signingIn(signInAt(found.url), () => remote.held(machineName())).catch((error: unknown) => die(`That file didn't answer as a Tracelake: ${error instanceof Error ? error.message : String(error)}`));
  saveConfig({ file: found.url });
  const user = await (await auth(found.url)).whoami();
  say(`Signed in${user ? ` as ${userName(user)}` : ""}: tracelake imports into ${found.url}.`);
}

/**
 * `tracelake login <address>` on a host that signs a CLI in to one file (the Alto cloud): the device grant for the
 * file's /api (file-grant.ts), unless this machine holds one that still works; then the file is checked as a Tracelake
 * and kept as the one to import into.
 */
async function loginToFile(address: string, say: (line: string) => void) {
  const resource = `${address}/api`;
  const remote = remoteOfFile(resource);
  const works = signedInToFile(resource) && (await remote.held(machineName()).then(() => true, () => false));
  if (!works) {
    try {
      await signInToFile(resource, { name: "tracelake", say });
    } catch (error) {
      die(error instanceof Error ? error.message : String(error));
    }
  }
  await remote.held(machineName()).catch((error: unknown) => die(`That file didn't answer as a Tracelake: ${error instanceof Error ? error.message : String(error)}`));
  saveConfig({ file: resource, grant: "file" });
  say(`Signed in to this file only: tracelake imports into ${address}. Run: tracelake import`);
}

/** `n` and its noun, singular for one (src/words.ts count, which the CLI can't import: it takes the backend's types along). */
const count = (n: number, noun: string) => `${n} ${n === 1 ? noun : `${noun}s`}`;

const machineName = () => hostname().split(".")[0]!.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 64) || "machine";

async function run(flags: Record<string, string>) {
  let file: unknown;
  let grant: unknown;
  try {
    ({ file, grant } = JSON.parse(readFileSync(configFile(), "utf8")) as { file?: unknown; grant?: unknown });
  } catch {
    file = undefined;
  }
  if (typeof file !== "string" || !file) die("tracelake needs the file to import into first: tracelake login <its address> (Tracelake's page shows the command).");
  const own = grant === "file";
  const again = own ? file.replace(/\/api$/, "") : file;
  const machine = flags.machine ?? machineName();
  const agents = flags.agent ? [flags.agent] : Object.keys(agentFiles);
  for (const a of agents) if (!agentFiles[a]) die(`--agent is one of ${Object.keys(agentFiles).join(", ")}.`, 2);
  const local = stores().filter((s) => agents.includes(s.agent)).flatMap(find);
  const started = Date.now();
  const say = (line: string) => process.stdout.write(`${line}\n`);
  const remote = own ? remoteOfFile(file) : remoteAt(file);
  const place = `${file}\n${machine}`;
  const wholes = readWholes(place);
  let report: Report;
  try {
    report = await importAll(remote, local, { machine, ...(flags.since && { since: sinceOf(flags.since) }), say, wholes });
  } catch (error) {
    keepWholes(place, wholes);
    if (error instanceof SignedOut || error instanceof FileSignedOut) die(signInFirst(again));
    die(`Import stopped (run it again to resume): ${error instanceof Error ? error.message : String(error)}`);
  }
  keepWholes(place, wholes);
  const { stored, blobs } = await remote.held(machine);
  say(
    `${count(report.sessions, "session")}, ${count(report.files, "file")} on ${machine}: ${report.changed} had new bytes, ${mb(report.raw)} raw sent as ${mb(report.sent)} in ${count(report.frames, "frame")}, ${Math.round((Date.now() - started) / 1000)} s.` +
      `${report.skipped ? ` ${count(report.skipped, "file")} of active Antigravity conversations wait for the next run.` : ""} The Tracelake file holds ${mb(stored)} in ${count(blobs, "file")}.`,
  );
  if (report.full) {
    const left = report.left ? ` About ${mb(report.left)} raw (roughly ${mb(report.left / 5)} stored) is still to send.` : "";
    die(`Stopped: ${report.full}${left} It stays on this machine; the file's owner can give the file more room on its page in Alto (Make room), and the next run goes on from here.`);
  }
}

async function main(argv: string[]) {
  const words: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "-h" || a === "--help" || a === "help") return void process.stdout.write(`${USAGE}\n`);
    const [flag, inline] = a.startsWith("--") ? a.slice(2).split(/=(.*)/s) : [];
    if (flag && ["since", "agent", "machine"].includes(flag)) flags[flag] = inline ?? argv[++i] ?? die(USAGE, 2);
    else if (a.startsWith("--")) die(`tracelake doesn't take ${a}.\n${USAGE}`, 2);
    else words.push(a);
  }
  if (words[0] === "login" && words.length === 2 && !Object.keys(flags).length) return login(words[1]!);
  if (words[0] === "import" && words.length === 1) return run(flags);
  die(USAGE, 2);
}

process.stdout.on("error", (e: NodeJS.ErrnoException) => process.exit(e.code === "EPIPE" || e.code === "ENOTCONN" ? 0 : 1));
await main(process.argv.slice(2));
