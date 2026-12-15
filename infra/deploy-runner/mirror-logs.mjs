// The deploy runner's logs, mirrored to the Mac (compose.yaml, service logs). The runner writes them in the
// appos-deploy-runner-logs volume, whose files keep their owners and modes (root's, 0644): builder (uid 1001) can
// neither write a line nor plant a link there. OrbStack's bind mount of a Mac folder ignores both, so only this
// container, which runs no build, has the Mac's ~/.appos-deploy-runner/logs, where nomOS's error sources and
// watch.mjs read runner.log, runs.jsonl and runs/<sha>.log.
//
// Each second, what each log gained is appended to its copy, in whole lines (watch.mjs appends its own to the Mac's
// runner.log), except a last line with no end that has stood QUIET_MS: a run that timed out or crashed mid-line
// ends that way, and that line is the one wanted. A log started fresh (a run's log, run again: it shrank, or its first bytes are others) is copied anew.
// How far each was copied, and its first bytes, are kept in
// .mirror-offsets.json there, so a restart copies on from where it was; with none kept, from each log's end.
import { closeSync, constants, existsSync, fstatSync, ftruncateSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";

const SRC = process.env.SRC_DIR ?? "/src";
const DST = process.env.LOG_DIR ?? "/logs";
const STATE = join(DST, ".mirror-offsets.json");
const CHUNK = 1 << 20;
const QUIET_MS = Number(process.env.QUIET_MS ?? 5000);
/** When each log last grew, by this process's clock. */
const grew = new Map();
const { O_APPEND, O_CREAT, O_NOFOLLOW, O_RDONLY, O_WRONLY } = constants;

/** The logs in SRC, by their path in it: its regular files and runs/'s. */
function logs() {
  const out = [];
  for (const dir of ["", "runs"]) {
    let names = [];
    try {
      names = readdirSync(join(SRC, dir));
    } catch {}
    for (const n of names) {
      const rel = dir ? `${dir}/${n}` : n;
      try {
        if (lstatSync(join(SRC, rel)).isFile()) out.push(rel);
      } catch {}
    }
  }
  return out;
}

let offsets;
try {
  offsets = JSON.parse(readFileSync(STATE, "utf8"));
} catch {
  offsets = {};
  for (const rel of logs()) {
    const fd = openSync(join(SRC, rel), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      offsets[rel] = { at: fstatSync(fd).size, head: headOf(fd, fstatSync(fd).size) };
    } finally {
      closeSync(fd);
    }
  }
}
mkdirSync(join(DST, "runs"), { recursive: true });

/** A log's first bytes (up to 64, and no further than `at`), to tell it from one started fresh since. */
function headOf(fd, at) {
  const buf = Buffer.alloc(Math.min(64, at));
  const n = buf.length ? readSync(fd, buf, 0, buf.length, 0) : 0;
  return buf.subarray(0, n).toString("base64");
}

function copy(rel) {
  const src = openSync(join(SRC, rel), O_RDONLY | O_NOFOLLOW);
  try {
    const size = fstatSync(src).size;
    const kept = offsets[rel] ?? { at: 0, head: "" };
    let at = kept.at;
    const fresh = size < at || headOf(src, Math.min(at, 64)) !== kept.head;
    if (fresh) at = 0;
    if (size === at && !fresh) return false;
    const seen = grew.get(rel);
    if (!seen || seen.size !== size) grew.set(rel, { size, at: Date.now() });
    const quiet = Date.now() - grew.get(rel).at >= QUIET_MS;
    const dst = openSync(join(DST, rel), O_WRONLY | O_CREAT | O_APPEND | O_NOFOLLOW, 0o644);
    try {
      if (fresh) ftruncateSync(dst, 0);
      const buf = Buffer.alloc(CHUNK);
      while (at < size) {
        const n = readSync(src, buf, 0, Math.min(CHUNK, size - at), at);
        if (n <= 0) break;
        const end = buf.subarray(0, n).lastIndexOf(10) + 1;
        // A line still being written waits for its end (unless it alone fills a chunk).
        const take = end > 0 ? end : n === CHUNK || quiet ? n : 0;
        if (!take) break;
        writeSync(dst, buf, 0, take);
        at += take;
      }
    } finally {
      closeSync(dst);
    }
    offsets[rel] = { at, head: headOf(src, Math.min(at, 64)) };
    return true;
  } finally {
    closeSync(src);
  }
}

function pass() {
  let moved = false;
  for (const rel of logs()) {
    try {
      moved = copy(rel) || moved;
    } catch (e) {
      console.error(`${rel}: ${e.code ?? e.message}`);
    }
  }
  if (moved || !existsSync(STATE)) {
    writeFileSync(`${STATE}.tmp`, JSON.stringify(offsets));
    renameSync(`${STATE}.tmp`, STATE);
  }
}

pass();
setInterval(pass, 1000);
