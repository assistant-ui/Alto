// CodeStorage's server side (apps/codestorage/backend): the repository's files
// in SQLite (sqlfs.ts, here on node:sqlite in place of the Durable Object's),
// what a fetch sends, and the pkt-line pieces of git's protocol. Stock git
// against the real thing: tests/cloud/codestorage-git.spec.ts.
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { concat, pkt, pushCommands, readLines, sideband, validRef, FLUSH, DELIM, PUSH_REFS_MAX } from "../../apps/codestorage/backend/smart-http";
import { DO_MAX_BINDINGS, durableSql } from "./durable-sql";
import { sqlAnswers } from "../../apps/codestorage/backend/answers";
import { frameFiles, runs, unframeFiles } from "../../apps/codestorage/src/batch";
import { SqlFs, type Sql } from "../../apps/codestorage/backend/sqlfs";
import { RepoFs } from "../../apps/codestorage/src/fs";
import { GITDIR, MovedError, Repo, type Changes } from "../../apps/codestorage/src/git";
import { oidsOf } from "../../apps/codestorage/src/pack";

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b?: Uint8Array) => (b ? new TextDecoder().decode(b) : undefined);
const ada = { name: "Ada", email: "ada@example.com" };
const changes = (o: Record<string, string | null>): Changes => new Map(Object.entries(o).map(([p, t]) => [p, t === null ? null : enc(t)]));

/** A Durable Object's SQLite (./durable-sql). */
const sqlite = (): Sql => durableSql(new DatabaseSync(":memory:"));

describe("SqlFs", () => {
  it("runs on SQLite as a Durable Object's: more than 100 bound parameters a statement is refused, BLOBs come back as ArrayBuffer", () => {
    const sql = sqlite();
    sql.exec(`CREATE TABLE t (b BLOB)`);
    sql.exec(`INSERT INTO t VALUES (?)`, new Uint8Array([1, 2]));
    expect(sql.exec(`SELECT b FROM t`).toArray()[0]!.b).toBeInstanceOf(ArrayBuffer);
    const marks = (n: number) => Array.from({ length: n }, () => "?").join(", ");
    expect(sql.exec(`SELECT count(*) AS n FROM t WHERE b NOT IN (${marks(DO_MAX_BINDINGS)})`, ...Array.from({ length: DO_MAX_BINDINGS }, (_, i) => i)).toArray()).toEqual([{ n: 1 }]);
    expect(() => sql.exec(`SELECT count(*) FROM t WHERE b NOT IN (${marks(DO_MAX_BINDINGS + 1)})`, ...Array.from({ length: DO_MAX_BINDINGS + 1 }, (_, i) => i))).toThrow("too many SQL variables");
  });

  it("keeps files, in parts past 1 MB, with folders implied by them", async () => {
    const fs = new SqlFs(sqlite());
    const big = new Uint8Array(2.5 * 1024 * 1024).map((_, i) => i % 255);
    await fs.promises.writeFile("/git/objects/pack/pack-1.pack", big);
    await fs.promises.writeFile("/git/HEAD", "ref: refs/heads/main\n");
    await fs.promises.writeFile("/git/refs/heads/main", "a".repeat(40));
    expect(await fs.promises.readFile("/git/objects/pack/pack-1.pack")).toEqual(big);
    expect(await fs.promises.readFile("/git/HEAD", "utf8")).toBe("ref: refs/heads/main\n");
    expect((await fs.promises.readdir("/git")).sort()).toEqual(["HEAD", "objects", "refs"]);
    expect(await fs.promises.readdir("/git/refs/heads")).toEqual(["main"]);
    expect((await fs.promises.stat("/git/refs")).isDirectory()).toBe(true);
    await expect(fs.promises.readFile("/git/nope")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(fs.promises.readFile("/git/refs")).rejects.toMatchObject({ code: "EISDIR" });
    await expect(fs.promises.readdir("/git/HEAD")).rejects.toMatchObject({ code: "ENOTDIR" });
    // A sibling that sorts right after the folder isn't in it.
    await fs.promises.writeFile("/git/refs0", "x");
    expect(await fs.promises.readdir("/git/refs")).toEqual(["heads"]);
    await fs.promises.unlink("/git/refs/heads/main");
    await expect(fs.promises.stat("/git/refs/heads")).rejects.toMatchObject({ code: "ENOENT" });
    expect(fs.size).toBe(big.byteLength + 21 + 1);
  });

  it("holds a repository: commits, trees, history, and a branch that moved refuses a commit made on its old head", async () => {
    const repo = await Repo.open(new SqlFs(sqlite()));
    const first = await repo.commit({ branch: "main", message: "First", author: ada, changes: changes({ "a.txt": "a\n", "src/b.ts": "b\n" }), expect: null });
    expect((await repo.list(first)).map((e) => e.name)).toEqual(["src", "a.txt"]);
    await expect(repo.commit({ branch: "main", message: "Stale", author: ada, changes: changes({ "c.txt": "c" }), expect: null })).rejects.toBeInstanceOf(MovedError);
    // A blob uploaded first, then committed by its id.
    const oid = await repo.writeBlob(enc("uploaded\n"));
    const second = await repo.commit({ branch: "main", message: "Second", author: ada, changes: new Map([["up.txt", { oid }]]), expect: first });
    expect(dec(await repo.read(second, "up.txt"))).toBe("uploaded\n");
    await expect(repo.commit({ branch: "main", message: "Bad", author: ada, changes: new Map([["x", { oid: "f".repeat(40) }]]) })).rejects.toThrow("No uploaded file");
    expect((await repo.log("main")).map((c) => c.commit.message)).toEqual(["Second\n", "First\n"]);
    expect(await repo.typeOf(first)).toBe("commit");
    expect(await repo.typeOf(oid)).toBe("blob");
    expect(await repo.typeOf("0".repeat(40))).toBeUndefined();
  });

  it("knows which files it has without asking SQLite each time, and asks again after a rollback", async () => {
    const db = sqlite();
    let statements = 0;
    const fs = new SqlFs({ exec: (q, ...b) => (statements++, db.exec(q, ...b)) });
    for (let i = 0; i < 50; i++) await fs.promises.writeFile(`/git/refs/tags/v${i}`, "x\n");
    statements = 0;
    // What isomorphic-git asks on every call: the git folder, a loose object that isn't there, the packs.
    expect((await fs.promises.stat("/git")).isDirectory()).toBe(true);
    await expect(fs.promises.readFile("/git/objects/ab/cdef")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(fs.promises.readdir("/git/objects/pack")).rejects.toMatchObject({ code: "ENOENT" });
    expect((await fs.promises.readdir("/git/refs/tags")).length).toBe(50);
    expect(statements).toBe(0);
    // SQLite changed under it, as a transaction that rolled back leaves it: forget() reads the files again.
    db.exec(`DELETE FROM git_files WHERE path = ?`, "/git/refs/tags/v0");
    fs.forget();
    expect((await fs.promises.readdir("/git/refs/tags")).length).toBe(49);
  });

  it("keeps its answers about commits across restarts, and works a new commit's out from an earlier one's", async () => {
    const db = sqlite();
    let reads = 0;
    const sql: Sql = { exec: (q, ...b) => (q.includes("git_parts") && reads++, db.exec(q, ...b)) };
    const answers = sqlAnswers(sql);
    const repo = await Repo.open(new SqlFs(sql), answers);
    const grace = { name: "Grace", email: "grace@example.com" };
    const at = (i: number) => Date.UTC(2026, 10, 1 + i);
    const c1 = await repo.commit({ branch: "main", message: "one", author: ada, changes: changes({ "README.md": "1", "src/a.ts": "a", "src/b.ts": "b", "lib/x.ts": "x" }), now: at(1) });
    const c2 = await repo.commit({ branch: "main", message: "two", author: grace, changes: changes({ "src/a.ts": "a2" }), now: at(2) });
    for (const dir of ["", "src", "lib"]) await repo.lastCommits(c2, dir);
    await repo.activity(c2);
    // On top: a file deleted, a folder gone and back, a new name for a person, a commit on an older day.
    const c3 = await repo.commit({ branch: "main", message: "three", author: { ...grace, name: "Grace H." }, changes: changes({ "src/b.ts": null, "lib/x.ts": null }), now: at(3) });
    const c4 = await repo.commit({ branch: "main", message: "four", author: ada, changes: changes({ "lib/y.ts": "y", "README.md": "4" }), now: at(0) });
    const walked = await Repo.open(new SqlFs(sql));
    for (const dir of ["", "src", "lib"]) expect(await repo.lastCommits(c4, dir), dir).toEqual(await walked.lastCommits(c4, dir));
    expect(await repo.activity(c4)).toEqual(await walked.activity(c4));
    expect((await repo.activity(c4)).contributors.map((p) => [p.name, p.commits])).toEqual([["Grace H.", 2], ["Ada", 2]]);
    expect(Object.keys(await repo.lastCommits(c4, "src"))).toEqual(["a.ts"]);
    expect((await repo.lastCommits(c3, "lib"))).toEqual({});
    // Started again: the answers come from SQLite, with no object read.
    const again = await Repo.open(new SqlFs(sql), answers);
    reads = 0;
    expect(await again.activity(c4)).toEqual(await walked.activity(c4));
    expect(await again.lastCommits(c4, "src")).toEqual(await walked.lastCommits(c4, "src"));
    expect(reads).toBe(0);
  });

  it("takes in a pack from another repository, and a fetch sends only what the other side lacks", async () => {
    const src = await Repo.open(new RepoFs(async () => {}));
    const c1 = await src.commit({ branch: "main", message: "one", author: ada, changes: changes({ "keep.txt": "same\n", "edit.txt": "v1\n" }) });
    const c2 = await src.commit({ branch: "main", message: "two", author: ada, changes: changes({ "edit.txt": "v2\n" }) });
    const all = await src.objectsFor([c2], []);
    expect(all).toContain(c1);
    const delta = await src.objectsFor([c2], [c1]);
    const c2tree = (await src.readCommit(c2)).commit.tree;
    const edited = (await src.list(c2)).find((e) => e.name === "edit.txt")!.oid;
    const kept = (await src.list(c2)).find((e) => e.name === "keep.txt")!.oid;
    expect(delta.sort()).toEqual([c2, c2tree, edited].sort());
    expect(delta).not.toContain(kept);

    const dst = await Repo.open(new SqlFs(sqlite()));
    expect(oidsOf(await dst.storePack(await src.pack(all)))).toEqual([...all].sort());
    expect(dec(await dst.read(c2, "edit.txt"))).toBe("v2\n");
    expect((await dst.readCommit(c2)).commit.parent).toEqual([c1]);
    expect((await dst.fs.promises.readdir(`${GITDIR}/objects/pack`)).length).toBe(2);
  });
});

describe("small files many to a request", () => {
  it("frame files by length, in runs that fit a request, and read them back", () => {
    const files = [enc("a"), new Uint8Array(0), enc("ccc"), new Uint8Array(20), enc("dd")];
    expect(runs(files, 12).map((r) => r.map((f) => f.byteLength))).toEqual([[1, 0], [3], [20], [2]]);
    expect(unframeFiles(frameFiles(files)).map((f) => dec(f))).toEqual(files.map((f) => dec(f)));
    expect(() => unframeFiles(frameFiles([enc("abc")]).subarray(0, 6))).toThrow("cut short");
  });
});

describe("git's pkt-lines", () => {
  it("frame lines, flushes and delimiters, and read them back to the first flush", () => {
    expect(dec(pkt("want abc\n"))).toBe("000dwant abc\n");
    const body = concat([pkt("command=fetch\n"), pkt("agent=git/2.54\n"), DELIM, pkt("want x\n"), pkt("done\n"), FLUSH, enc("PACK...")]);
    const { lines, end } = readLines(body);
    expect(lines.map((l) => (l.kind === "data" ? l.text : l.kind))).toEqual(["command=fetch", "agent=git/2.54", "delim", "want x", "done", "flush"]);
    expect(dec(body.subarray(end))).toBe("PACK...");
    expect(() => readLines(enc("zzzz"))).toThrow("bad pkt-line");
  });

  it("a push's commands are read in place: only lines shaped like commands are decoded, the caps from the first", () => {
    const [a, b, z] = ["a".repeat(40), "b".repeat(40), "0".repeat(40)];
    const junk = new Uint8Array(1000).fill(0xff);
    const body = concat([pkt(`shallow ${a}\n`), pkt(junk), pkt(`${z} ${a} refs/heads/main\0report-status side-band-64k\n`), enc("0004"), DELIM, pkt(`${a} ${b} refs/tags/v1\0ignored\n`), FLUSH, enc("PACK...")]);
    const got = pushCommands(body);
    expect(got.commands).toEqual([
      { old: z, new: a, ref: "refs/heads/main" },
      { old: a, new: b, ref: "refs/tags/v1" },
    ]);
    expect(got.caps).toEqual(["report-status", "side-band-64k"]);
    expect(dec(body.subarray(got.end!))).toBe("PACK...");
    // No flush: refused whole; its start (a refusal's report) is what came before, never an error.
    const open = concat([pkt(`${z} ${a} refs/heads/main\0report-status\n`), pkt(`${z} ${b} refs/heads/next\n`).subarray(0, 50)]);
    expect(() => pushCommands(open)).toThrow("bad pkt-line");
    expect(pushCommands(open, false)).toEqual({ commands: [{ old: z, new: a, ref: "refs/heads/main" }], caps: ["report-status"], end: null });
    expect(pushCommands(enc("zzzz"), false).end).toBeNull();
    expect(() => pushCommands(enc("0004".repeat(10)))).toThrow("no flush after the commands");
  });

  it(`a push of more than PUSH_REFS_MAX refs is refused; lines that aren't commands don't count`, () => {
    const line = pkt(`${"0".repeat(40)} ${"a".repeat(40)} refs/heads/b\n`);
    const many = new Uint8Array(line.byteLength * (PUSH_REFS_MAX + 1) + 4);
    for (let i = 0; i <= PUSH_REFS_MAX; i++) many.set(line, i * line.byteLength);
    many.set(FLUSH, many.byteLength - 4);
    expect(() => pushCommands(many)).toThrow(`more than ${PUSH_REFS_MAX} refs in one push`);
    expect(pushCommands(concat([enc("0004".repeat(PUSH_REFS_MAX * 2)), line, FLUSH])).commands).toHaveLength(1);
  });

  it("split side-band data into lines of at most 65520 bytes, the band first", () => {
    const parts = sideband(new Uint8Array(150_000), 1);
    expect(parts.map((p) => p.byteLength)).toEqual([65520, 65520, 150_000 - 2 * 65515 + 5]);
    expect(parts.every((p) => p[4] === 1)).toBe(true);
  });

  it("accept only well-formed branch and tag names", () => {
    for (const ok of ["refs/heads/main", "refs/heads/feature/x", "refs/tags/v1.0"]) expect(validRef(ok), ok).toBe(true);
    for (const bad of ["HEAD", "refs/remotes/x", "refs/heads/a..b", "refs/heads/a b", "refs/heads/x.lock", "refs/heads/x/", "refs/heads/.x", "refs/heads/a@{1}", "refs/heads/a~1", "refs/notes/x", "refs/heads/"]) {
      expect(validRef(bad), bad).toBe(false);
    }
  });
});
