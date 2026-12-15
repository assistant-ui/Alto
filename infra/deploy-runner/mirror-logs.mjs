// The deploy runner's logs, mirrored to the Mac (compose.yaml, service logs). The runner writes them in the
// appos-deploy-runner-logs volume, whose files keep their owners and modes (root's, 0644): builder (uid 1001) can
// neither write a line nor plant a link there. OrbStack's bind mount of a Mac folder ignores both, so only this
// container, which runs no build, has the Mac's ~/.appos-deploy-runner/logs/runner, where nomOS's error sources read
// runner.log.
//
// Each second, what each log that changed gained is appended to its copy, which nothing else writes: the copy's size is how far it
// was copied, so a restart goes on from there. Appended in place, never swapped by a rename: nomOS's tailer follows
// each file by its inode. A log started fresh (a run's log, run again: it shrank, or its first bytes changed) is copied
// anew.
import { closeSync, constants, fstatSync, ftruncateSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, writeSync } from "node:fs";
import { join } from "node:path";

const SRC = process.env.SRC_DIR ?? "/src";
const DST = process.env.LOG_DIR ?? "/logs";
const CHUNK = 1 << 20;
const { O_CREAT, O_NOFOLLOW, O_RDONLY, O_RDWR } = constants;

/** Each log's size and mtime when it was last copied, so an unchanged one is skipped. */
const copied = new Map();

/** The logs in SRC, by their path in it (its regular files and runs/'s), each with its stat. */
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
        const st = lstatSync(join(SRC, rel));
        if (st.isFile()) out.push([rel, `${st.size} ${st.mtimeMs}`]);
      } catch {}
    }
  }
  return out;
}

/** A file's first `n` bytes. */
function head(fd, n) {
  const buf = Buffer.alloc(n);
  return buf.subarray(0, n ? readSync(fd, buf, 0, n, 0) : 0);
}

function copy(rel) {
  const src = openSync(join(SRC, rel), O_RDONLY | O_NOFOLLOW);
  try {
    const dst = openSync(join(DST, rel), O_RDWR | O_CREAT | O_NOFOLLOW, 0o644);
    try {
      const size = fstatSync(src).size;
      let at = fstatSync(dst).size;
      const n = Math.min(64, at);
      if (size < at || !head(src, n).equals(head(dst, n))) {
        ftruncateSync(dst, 0);
        at = 0;
      }
      const buf = Buffer.alloc(Math.min(CHUNK, size - at));
      while (at < size) {
        const got = readSync(src, buf, 0, Math.min(buf.length, size - at), at);
        if (got <= 0) break;
        writeSync(dst, buf, 0, got, at);
        at += got;
      }
    } finally {
      closeSync(dst);
    }
  } finally {
    closeSync(src);
  }
}

function pass() {
  for (const [rel, stamp] of logs()) {
    if (copied.get(rel) === stamp) continue;
    try {
      copy(rel);
      copied.set(rel, stamp);
    } catch (e) {
      console.error(`${rel}: ${e.code ?? e.message}`);
    }
  }
}

mkdirSync(join(DST, "runs"), { recursive: true });
pass();
setInterval(pass, 1000);
