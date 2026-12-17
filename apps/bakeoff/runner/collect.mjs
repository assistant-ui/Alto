// What a run has built, and its trace, read inside a container of its own (runner.ts starts it as `node`, with no
// network and no token, in the run's folder, with the trace's folder read-only at /trace). argv[1] is JSON: { files,
// fileText, runText, traceText } (the limits), `final` and `start`. With
// `start`, a folder that isn't a repository yet (a craft run's app/: Craft Anything keeps no git there) becomes one
// with one empty commit, so everything in it is what came after. stdin is
// JSON: { tree, trace }, what the run's file holds now: the tree, { <path>: [<blob id>, <characters kept>, <git mode>] }, and of
// each trace file, { <path>: [<bytes read>, <its sha1, or "" for a log>] }. It prints one JSON line:
//
//   { files, removed, tree, commits, more, trace }
//
// `files` are the files that are new or changed since that tree (their text when it is text and fits), `removed` the
// paths gone from it, `tree` the new one, and `more` how many files were past the limit. `trace` is what is new of the
// trace files, each { path, from, to, hash, text }: the text of bytes from..to (from 0: the file starts over).
//
// The trace is the agent's own session files (sandbox.sh points the agent's store at /trace). A log (.jsonl) only
// grows: what was appended goes, up to its last whole line while the agent works, so a part never splits a line. Any
// other file goes whole whenever it changes. Only regular files are read (no link is followed); databases and files
// that aren't UTF-8 text are left out.
//
//   While the agent works (final false): the working tree as it is now, staged into an index of the runner's own
//     (.git/bakeoff-index), so the agent's own index and commits are never touched. The run's file shows these as the
//     files so far.
//   At the end (final true): whatever the agent left uncommitted is committed, as "Bakeoff runner", and the tree is
//     HEAD's. `commits` are the commits after the start (the first commit, which the run started from), oldest first.
//
// The run started from its first commit, so for a run from an empty repository these files are its whole diff.
// The boundary is this container: no network, no token, user node, and only /work (and the trace, read-only), which
// the agent already controls. git runs no hook from the hooks folder (core.hooksPath) and no fsmonitor, but the
// repository's config can still run commands in here: a filter's clean command on `git add`, or a hook the config
// names (git 2.54 and later). Those run under this container's limits, and root's timer in it kills them after 5 minutes
// (runner.ts's script). The runner's commit is never signed, so a signing setting can't stop the final collect.
//
// What a .gitignore would leave out is never read, staged or committed: the run's own .gitignore files, and under them
// IGNORED, the dependencies, build output and caches an agent makes without always ignoring them. IGNORED is git's
// excludes file, the lowest of its ignore rules, so a run's .gitignore can take a path back (`!dist`). A path the agent
// committed itself that these rules ignore is left out too. Nothing says so: it isn't part of what the agent built.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const IGNORED = ["node_modules/", ".pnpm-store/", "dist/", "build/", ".next/", ".turbo/", ".cache/", ".venv/", "__pycache__/", "target/", "*.log", ".DS_Store"];
const scratch = mkdtempSync(join(tmpdir(), "bakeoff-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
const excludes = join(scratch, "ignore");
writeFileSync(excludes, `${IGNORED.join("\n")}\n`);

const { final, start, ...limits } = JSON.parse(process.argv[1]);
const input = JSON.parse(readFileSync(0, "utf8") || "{}");
const known = new Map(Object.entries(input.tree ?? {}));
// git's stderr is collect's own: a process a filter leaves running holds the runner's pipe, which the runner cuts once
// collect exits, not a pipe of collect's that it would wait on.
const git = (args, options = {}) =>
  execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", `core.excludesFile=${excludes}`, ...args], { maxBuffer: 1 << 30, stdio: ["pipe", "pipe", "inherit"], ...options });

/** How many bytes of blobs one `git cat-file --batch` reads at most (one larger blob is read alone). */
const BATCH = 32 << 20;
/**
 * Reads these blobs ({ oid, size }), asked for in about this order (paths with the same blob ask for it again), with
 * one git process per BATCH bytes of them rather than one per blob; only one batch is held at a time. A blob not held
 * starts the next batch, and one git doesn't answer is an error: a file is never taken for binary for want of its bytes.
 */
const blobReader = (wanted) => {
  const order = [...new Map(wanted.map((w) => [w.oid, w])).values()];
  const at = new Map(order.map((w, i) => [w.oid, i]));
  let held = new Map();
  return (oid) => {
    if (!held.has(oid)) {
      const ids = [];
      let next = at.get(oid);
      if (next === undefined) throw new Error(`collect: blob ${oid} wasn't asked for`);
      for (let bytes = 0; next < order.length && (!ids.length || bytes + order[next].size <= BATCH); next++) {
        ids.push(order[next].oid);
        bytes += order[next].size;
      }
      const out = git(["cat-file", "--batch"], { input: ids.map((id) => `${id}\n`).join("") });
      held = new Map();
      for (let at = 0; at < out.length; ) {
        const eol = out.indexOf(10, at);
        const [id, type, size] = out.toString("latin1", at, eol).split(" ");
        if (type !== "blob") throw new Error(`git cat-file --batch: ${id} is ${type}`);
        held.set(id, out.subarray(eol + 1, eol + 1 + Number(size)));
        at = eol + 1 + Number(size) + 1;
      }
    }
    const bytes = held.get(oid);
    if (!bytes) throw new Error(`git cat-file --batch: no ${oid}`);
    return bytes;
  };
};

if (start && !existsSync(".git")) {
  git(["init", "-q"]);
  git(["-c", "user.name=Bakeoff runner", "-c", "user.email=runner@bakeoff.invalid", "commit", "-q", "--allow-empty", "--no-verify", "--no-gpg-sign", "-m", "Empty start"]);
}
let tree = "HEAD";
let commits = [];
if (final) {
  git(["add", "-A"]);
  if (git(["status", "--porcelain"], { encoding: "utf8" }).trim()) {
    git(["-c", "user.name=Bakeoff runner", "-c", "user.email=runner@bakeoff.invalid", "commit", "-q", "--no-verify", "--no-gpg-sign", "-m", "What the agent left uncommitted"]);
  }
  commits = git(["log", "--reverse", "--format=%H%x09%an%x09%P%x09%s", "HEAD"], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"))
    .filter(([, , parents]) => parents) // not the start
    .map(([sha, author, , subject]) => ({ sha, subject: subject.slice(0, 300), by: author === "Bakeoff runner" ? "runner" : "agent" }));
} else {
  const env = { ...process.env, GIT_INDEX_FILE: ".git/bakeoff-index" };
  git(["add", "-A"], { env });
  tree = git(["write-tree"], { env, encoding: "utf8" }).trim();
}

// A byte order mark stays the text's: the file is written back as it was (seed.mjs).
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const files = [];
const now = new Map();
let more = 0;
let chars = 0;
const listed = git(["ls-tree", "-r", "-z", "--long", tree], { encoding: "utf8" })
  .split("\0")
  .filter(Boolean)
  .map((entry) => [entry.slice(0, entry.indexOf("\t")), entry.slice(entry.indexOf("\t") + 1)]);
// What the agent committed that the ignore rules leave out (check-ignore answers 1 when that's nothing).
let ignored = "";
try {
  ignored = git(["check-ignore", "--no-index", "-z", "--stdin"], { input: listed.map(([, path]) => `${path}\0`).join(""), encoding: "utf8" });
} catch (error) {
  if (error.status !== 1) throw error;
}
const left = new Set(ignored.split("\0").filter(Boolean));
const blobs = [];
for (const [meta, path] of listed) {
  const [mode, type, oid, size] = meta.split(/\s+/);
  if (type !== "blob" || left.has(path)) continue; // a submodule, or ignored
  blobs.push({ path, oid, size: Number(size), mode });
}
// Past the limit, the files the run's file holds already stay before new ones: a file added never pushes out one
// that is still there, which would read as removed.
if (blobs.length > limits.files) blobs.sort((a, b) => Number(!known.has(a.path)) - Number(!known.has(b.path)));
const taken = blobs.slice(0, limits.files);
more = blobs.length - taken.length;
/** A file's git mode when it isn't a plain file's (100644): an executable's 100755, a link's 120000 (its text, the target). */
const modeOf = (mode) => (mode === "100755" || mode === "120000" ? { mode } : {});
/** The most UTF-8 bytes of one file's text, as JSON, that a send can carry under the request cap (runner.ts BATCH_BYTES). */
const sendable = (text) => Buffer.byteLength(JSON.stringify(text)) <= limits.fileBytes;
/** A blob's text, undefined when it isn't UTF-8 text, and its lines. */
const read = (bytes) => {
  let text;
  try {
    text = bytes.includes(0) ? undefined : decoder.decode(bytes);
  } catch {
    text = undefined;
  }
  return { text, lines: text === undefined || !text ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0) };
};
// A file is read again when it changed (its bytes, or only its mode), or when it was left out for the run's room before
// (kept -1): it may fit now.
const stale = (path, oid, mode) => known.get(path)?.[0] !== oid || known.get(path)[1] < 0 || (known.get(path)[2] ?? "100644") !== mode;
const changed = blobReader(taken.filter(({ path, oid, mode }) => stale(path, oid, mode)));
// Unchanged files kept before that no longer fit the run's room: too large now, their lines read after.
const unfit = [];
for (const { path, oid, size, mode } of taken) {
  const was = known.get(path);
  if (!stale(path, oid, mode)) {
    if (chars + was[1] <= limits.runText) {
      // Unchanged, and kept as it was.
      now.set(path, was);
      chars += was[1];
    } else {
      // Its text is the was[1] characters kept before, so it doesn't fit now either.
      const file = { path, size, lines: 0, skipped: "too-large", oid, ...modeOf(mode) };
      files.push(file);
      unfit.push({ file, oid, size });
      now.set(path, [oid, -1]);
    }
    continue;
  }
  const { text, lines } = read(changed(oid));
  let kept = 0;
  const as = { path, size, lines, oid, ...modeOf(mode) };
  if (text === undefined) files.push({ ...as, skipped: "binary" });
  else if (text.length > limits.fileText || !sendable(text)) files.push({ ...as, skipped: "too-large" });
  else if (chars + text.length > limits.runText) {
    files.push({ ...as, skipped: "too-large" });
    kept = -1;
  } else {
    kept = text.length;
    chars += kept;
    files.push({ ...as, text });
  }
  now.set(path, [oid, kept, mode]);
}
const unchanged = blobReader(unfit);
for (const { file, oid } of unfit) file.lines = read(unchanged(oid)).lines;
const removed = [...known.keys()].filter((path) => !now.has(path));

const TRACE = "/trace";
const traced = new Map(Object.entries(input.trace ?? {}));
const trace = [];
// Two rooms: the agent's own files', and Bakeoff's record of its commands' (bakeoff/, commands.bash), which never
// takes the agent's.
const RECORD = "bakeoff/";
const isRecord = (path) => path.startsWith(RECORD);
let traceBytes = [...traced.entries()].reduce((n, [path, [bytes]]) => n + (isRecord(path) ? 0 : bytes), 0);
let recordBytes = [...traced.entries()].reduce((n, [path, [bytes]]) => n + (isRecord(path) ? bytes : 0), 0);
const walk = (dir, at) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(`${dir}/${d.name}`, `${at}${d.name}/`) : d.isFile() ? [`${at}${d.name}`] : []));
for (const path of existsSync(TRACE) ? walk(TRACE, "").sort() : []) {
  if (/\.db(-wal|-shm|-journal)?$/.test(path)) continue;
  const [had = 0, hadHash] = traced.get(path) ?? [];
  if (hadHash === "binary") continue;
  const size = statSync(`${TRACE}/${path}`).size;
  const log = path.endsWith(".jsonl");
  let from = log && size >= had ? had : 0;
  let bytes;
  let hash = "";
  if (log) {
    if (size === had) continue;
    const fd = openSync(`${TRACE}/${path}`, "r");
    bytes = Buffer.alloc(size - from);
    readSync(fd, bytes, 0, bytes.length, from);
    closeSync(fd);
    if (!final) bytes = bytes.subarray(0, bytes.lastIndexOf(10) + 1);
  } else {
    bytes = readFileSync(`${TRACE}/${path}`);
    hash = createHash("sha1").update(bytes).digest("hex");
    if (hash === hadHash) continue;
  }
  if (!bytes.length) continue;
  const grows = bytes.length - (from === 0 ? had : 0);
  const record = isRecord(path);
  // The record's room: what doesn't fit is left out (it waits, and may fit no more). The command log keeps a quarter
  // of it from the output copies, so a run's later commands are still listed once their output no longer fits.
  if (record && recordBytes + grows > (path.startsWith(`${RECORD}out/`) ? limits.traceRecord * 0.75 : limits.traceRecord)) continue;
  // The agent's room: a file that would pass it waits, and the rest of the agent's files with it.
  if (!record && traceBytes + grows > limits.traceText) break;
  let text;
  try {
    text = decoder.decode(bytes);
  } catch {
    trace.push({ path, from: 0, to: size, hash: "binary" });
    continue;
  }
  if (record) recordBytes += grows;
  else traceBytes += grows;
  trace.push({ path, from, to: from + bytes.length, hash, text });
}
process.stdout.write(`${JSON.stringify({ files, removed, tree: Object.fromEntries(now), commits, more, trace })}\n`);
