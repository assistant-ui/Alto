// CodeStorage's server side against a real repository, timed: a push (the
// pack stored and indexed), an upload of its files the way the app sends a
// picked folder, and the pages a person opens (home, a folder, a file, the
// history, insights). The LiveWorker's SQLite is node:sqlite here, counted
// per statement. The pages are asked on a LiveWorker that just started, again
// after it restarts, and for one more commit on top.
//
//   git clone https://github.com/assistant-ui/assistant-ui /tmp/aui
//   pnpm codestorage:bench /tmp/aui [--pushes 4] [--no-tags] [--skip-upload]
//
// The history goes up in --pushes parts (a push brings at most GIT_PUSH_MAX,
// backend/body.ts), then its tags, as `git push --tags` sends them.
import "../src/buffer";
import { execFileSync } from "node:child_process";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { GIT_PUSH_MAX } from "../backend/body";
import { FLUSH, advertise, concat, pkt, receivePack } from "../backend/smart-http";
import { SqlFs, type Sql } from "../backend/sqlfs";
import * as gitModule from "../src/git";
import { Repo, ZERO_OID, type Commit } from "../src/git";

const MB = 1024 * 1024;
const OPEN_WEB_MAX = 100 * MB;

interface Counts {
  statements: number;
  rowsRead: number;
  rowsWritten: number;
  bytesWritten: number;
  ms: number;
}
const counts: Counts = { statements: 0, rowsRead: 0, rowsWritten: 0, bytesWritten: 0, ms: 0 };
const zero = () => Object.assign(counts, { statements: 0, rowsRead: 0, rowsWritten: 0, bytesWritten: 0, ms: 0 });

/** A Durable Object's SQLite, as far as CodeStorage uses it, counting what each statement does. */
function sqlite(): { sql: Sql; transaction<T>(fn: () => T): T } {
  const db = new DatabaseSync(":memory:");
  const prepared = new Map<string, StatementSync>();
  const sql: Sql = {
    exec(query: string, ...bindings: unknown[]) {
      const t = performance.now();
      let st = prepared.get(query);
      if (!st) prepared.set(query, (st = db.prepare(query)));
      let rows: Record<string, unknown>[] = [];
      if (st.columns().length) {
        rows = st.all(...(bindings as never[])) as Record<string, unknown>[];
        counts.rowsRead += rows.length;
      } else {
        const r = st.run(...(bindings as never[]));
        if (/^\s*(INSERT|UPDATE|REPLACE)/i.test(query)) {
          counts.rowsWritten += Number(r.changes);
          for (const b of bindings) if (b instanceof Uint8Array) counts.bytesWritten += b.byteLength;
        }
      }
      counts.statements++;
      counts.ms += performance.now() - t;
      // node:sqlite hands back Uint8Array; a Durable Object hands back ArrayBuffer.
      for (const row of rows) for (const k in row) if (row[k] instanceof Uint8Array) row[k] = (row[k] as Uint8Array).slice().buffer;
      return { toArray: () => rows };
    },
  };
  return {
    sql,
    transaction<T>(fn: () => T): T {
      db.exec("BEGIN");
      try {
        const out = fn();
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

const gitOut = (dir: string, args: string[], input?: string) =>
  execFileSync("git", ["-C", dir, ...args], { input, maxBuffer: 2 ** 31 - 1, stdio: ["pipe", "pipe", "ignore"] });
const text = (dir: string, ...args: string[]) => gitOut(dir, args).toString().trim();
const fmt = (n: number) => n.toLocaleString("en");
const ms = (n: number) => `${fmt(Math.round(n))} ms`;
const mb = (n: number) => `${(n / MB).toFixed(1)} MB`;

interface Row {
  step: string;
  ms: number;
  statements: number;
  rowsRead: number;
  rowsWritten: number;
  mbWritten: string;
  out?: string;
}
const rows: Row[] = [];

async function timed<T>(step: string, fn: () => Promise<T>, size?: (v: T) => string): Promise<T> {
  zero();
  const t = performance.now();
  const v = await fn();
  const took = performance.now() - t;
  rows.push({ step, ms: Math.round(took), statements: counts.statements, rowsRead: counts.rowsRead, rowsWritten: counts.rowsWritten, mbWritten: (counts.bytesWritten / MB).toFixed(1), out: size?.(v) });
  console.error(`  ${step}: ${ms(took)}`);
  return v;
}

const jsonSize = (v: unknown) => `${(JSON.stringify(v).length / 1024).toFixed(1)} KB JSON`;

/** A push's request body: the commands (old, new, ref), then the pack. */
function pushBody(commands: [string, string, string][], pack: Uint8Array) {
  const lines = commands.map(([from, to, ref], i) => pkt(`${from} ${to} ${ref}${i ? "" : "\0report-status side-band-64k agent=git/2.50"}\n`));
  return concat([...lines, FLUSH, pack]);
}

/** Parts of the app an older checkout lacks (run.mjs loads them when they're there). */
interface Optional {
  answers?: typeof import("../backend/answers");
  batch?: typeof import("../src/batch");
  objects?: typeof import("../backend/objects");
}

async function main(argv: string[], optional: Optional = {}) {
  const src = argv.find((a, i) => !a.startsWith("--") && argv[i - 1] !== "--pushes");
  if (!src) throw new Error("Name a git repository: pnpm codestorage:bench <dir>.");
  const flag = (name: string) => argv[argv.indexOf(name) + 1];
  const pushes = Number(argv.includes("--pushes") ? flag("--pushes") : 4);
  const tip = text(src, "rev-parse", "HEAD");
  const firstParent = text(src, "rev-list", "--first-parent", "--reverse", tip).split("\n");
  const commits = Number(text(src, "rev-list", "--count", tip));
  const files = text(src, "ls-tree", "-r", "-l", tip)
    .split("\n")
    .map((l) => {
      const [meta, path] = l.split("\t");
      const [mode, type, oid, size] = meta.split(/\s+/);
      return { mode, type, oid, size: Number(size), path };
    })
    .filter((f) => f.type === "blob");
  const treeBytes = files.reduce((n, f) => n + f.size, 0);
  console.log(`# CodeStorage bench: ${src.split("/").pop()} at ${tip.slice(0, 7)}`);
  console.log(`${fmt(commits)} commits, ${fmt(files.length)} files (${mb(treeBytes)}) at HEAD\n`);

  // --- Push: the history in `pushes` parts (one push of all of it is over the push limit).
  const { sql, transaction } = sqlite();
  const fs = new SqlFs(sql);
  // The server's object store, where the checkout has one (it reads every pack as a file without).
  const store = (f: SqlFs) => (optional.objects ? new optional.objects.PackObjects(sql, f, transaction) : undefined);
  const objects = store(fs)!;
  const repo = await Repo.open(fs, undefined, objects);
  let from = ZERO_OID;
  let packTotal = 0;
  for (let i = 1; i <= pushes; i++) {
    const to = firstParent[Math.round((firstParent.length - 1) * (i / pushes))];
    const pack = new Uint8Array(gitOut(src, ["pack-objects", "--revs", "--stdout", "--delta-base-offset", "-q"], `${to}\n${from === ZERO_OID ? "" : `^${from}\n`}`));
    packTotal += pack.byteLength;
    const objects = new DataView(pack.buffer, pack.byteOffset + 8, 4).getUint32(0);
    const res = await timed(`push ${i}/${pushes}: ${mb(pack.byteLength)} pack, ${fmt(objects)} objects${pack.byteLength > GIT_PUSH_MAX ? ` (over the ${mb(GIT_PUSH_MAX)} push limit)` : ""}`, () =>
      receivePack({ repo, fs, objects, transaction }, pushBody([[from, to, "refs/heads/main"]], pack)).then((r) => r.text()),
    );
    if (!res.includes("ok refs/heads/main")) throw new Error(`push ${i} failed: ${res}`);
    from = to;
  }
  // Then its tags, as `git push --tags` sends them.
  const tags = text(src, "for-each-ref", "refs/tags", "--format=%(objectname) %(refname)")
    .split("\n")
    .filter(Boolean)
    .map((l) => l.split(" ") as [string, string]);
  if (tags.length && !argv.includes("--no-tags")) {
    const pack = new Uint8Array(gitOut(src, ["pack-objects", "--revs", "--stdout", "--delta-base-offset", "-q"], `${tags.map(([oid]) => oid).join("\n")}\n^${from}\n`));
    packTotal += pack.byteLength;
    const res = await timed(`push tags: ${fmt(tags.length)} refs, ${mb(pack.byteLength)} pack`, () =>
      receivePack({ repo, fs, objects, transaction }, pushBody(tags.map(([oid, ref]) => [ZERO_OID, oid, ref]), pack)).then((r) => r.text()),
    );
    if (!res.includes("ok refs/tags/")) throw new Error(`tags push failed: ${res.slice(0, 300)}`);
    await timed(`git info/refs for a push (advertises ${fmt(tags.length + 1)} refs)`, () => advertise({ repo, fs, objects, transaction }, "receive-pack", "").then((r) => r.arrayBuffer()), (b) => `${(b.byteLength / 1024).toFixed(1)} KB`);
  }
  console.log(`Pushed ${mb(packTotal)} of packs; the repository holds ${mb(fs.size)}.\n`);

  // --- The pages. "first visit": a LiveWorker that just started, nothing worked out yet. "restarted": started
  // again (no parsed packs, nothing in memory), after that visit. "next commit": one more commit on top, then its pages.
  const answers = optional.answers?.sqlAnswers(sql);
  const lean = (gitModule as { leanCommit?: (c: Commit) => Commit }).leanCommit ?? ((c: Commit) => c);
  const dir = files.map((f) => f.path.split("/").slice(0, -1).join("/")).filter((d) => d.split("/").length === 3)[0] ?? "";
  const readme = files.find((f) => /^readme\.md$/i.test(f.path))?.path ?? files[0].path;
  const pages = async (label: string, r: Repo, at: string) => {
    console.error(`${label}:`);
    await timed(`${label} · refs + newest commit (reads a pack)`, () => r.log("main", 1), jsonSize);
    await timed(`${label} · home: root folder`, () => r.list(at, ""), jsonSize);
    await timed(`${label} · home: last commit per row`, () => r.lastCommits(at, ""), jsonSize);
    await timed(`${label} · home: commit count + contributors`, () => r.activity(at), jsonSize);
    await timed(`${label} · home: languages`, () => r.languages(at), jsonSize);
    await timed(`${label} · home: README`, () => r.read(at, readme), (b) => `${((b?.byteLength ?? 0) / 1024).toFixed(1)} KB`);
    await timed(`${label} · folder ${dir}: last commit per row`, () => r.lastCommits(at, dir), jsonSize);
    await timed(`${label} · file ${readme}: its history`, () => r.log("main", 300, readme), jsonSize);
    await timed(`${label} · Commits: 300 newest`, () => r.log("main", 300).then((l) => l.map(lean)), jsonSize);
    await timed(`${label} · a commit's changes`, () => r.changesIn(at), jsonSize);
  };
  const opened = () => {
    const f = new SqlFs(sql);
    return Repo.open(f, answers, store(f));
  };
  await pages("first visit", await opened(), tip);
  const again = await opened();
  await pages("restarted", again, tip);
  const next = await again.commit({
    branch: "main",
    message: "One more",
    author: { name: "Bench", email: "bench@example.com" },
    changes: new Map([[readme, new TextEncoder().encode("# One more\n")], [`${dir}/bench.ts`, new TextEncoder().encode("export {};\n")]]),
    expect: tip,
  });
  await pages("next commit", again, next);

  // --- Upload: the files at HEAD as a picked folder (under the importer's 100 MB), one request per file, then the commit.
  if (!argv.includes("--skip-upload")) {
    const { sql: sql2 } = sqlite();
    const up = await Repo.open(new SqlFs(sql2));
    const picked: typeof files = [];
    let bytes = 0;
    for (const f of [...files].sort((a, b) => a.size - b.size)) {
      if (f.mode === "120000" || f.mode === "160000" || bytes + f.size > OPEN_WEB_MAX) continue;
      picked.push(f);
      bytes += f.size;
    }
    const blobs = new Map<string, Uint8Array>();
    const all = gitOut(src, ["cat-file", "--batch"], picked.map((f) => f.oid).join("\n") + "\n");
    for (let at = 0, i = 0; i < picked.length; i++) {
      const nl = all.indexOf(10, at);
      const size = Number(all.subarray(at, nl).toString().split(" ")[2]);
      blobs.set(picked[i].path, new Uint8Array(all.subarray(nl + 1, nl + 1 + size)));
      at = nl + 1 + size + 1;
    }
    // As the app sends them: one request each, or (with src/batch.ts) small files many to a request.
    const batch = optional.batch;
    const requests = batch ? batch.runs([...blobs.values()], 900 * 1024).length : blobs.size;
    const oids = new Map<string, string>();
    await timed(`upload: ${fmt(picked.length)} files (${mb(bytes)}) in ${fmt(requests)} requests`, async () => {
      for (const [p, data] of blobs) oids.set(p, await up.writeBlob(data));
    });
    await timed(`upload: the commit of ${fmt(picked.length)} files`, () =>
      up.commit({ branch: "main", message: "Import", author: { name: "Bench", email: "bench@example.com" }, changes: new Map([...oids].map(([p, oid]) => [p, { oid }])), expect: null }),
    );
  }

  console.log("| step | ms | SQL statements | rows read | rows written | MB written | answer |");
  console.log("|---|---:|---:|---:|---:|---:|---|");
  for (const r of rows) console.log(`| ${r.step} | ${fmt(r.ms)} | ${fmt(r.statements)} | ${fmt(r.rowsRead)} | ${fmt(r.rowsWritten)} | ${r.mbWritten} | ${r.out ?? ""} |`);
}

export default main;
