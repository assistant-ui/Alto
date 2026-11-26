// CodeStorage's server side (apps/codestorage/backend): the repository's files
// in SQLite (sqlfs.ts, here on node:sqlite in place of the Durable Object's),
// what a fetch sends, and the pkt-line pieces of git's protocol. Stock git
// against the real thing: tests/cloud/codestorage-git.spec.ts.
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { concat, pkt, readLines, sideband, validRef, FLUSH, DELIM } from "../../apps/codestorage/backend/smart-http";
import { SqlFs, type Sql } from "../../apps/codestorage/backend/sqlfs";
import { RepoFs } from "../../apps/codestorage/src/fs";
import { GITDIR, MovedError, Repo, type Changes } from "../../apps/codestorage/src/git";

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b?: Uint8Array) => (b ? new TextDecoder().decode(b) : undefined);
const ada = { name: "Ada", email: "ada@example.com" };
const changes = (o: Record<string, string | null>): Changes => new Map(Object.entries(o).map(([p, t]) => [p, t === null ? null : enc(t)]));

/** A Durable Object's SQLite, as far as SqlFs uses it. */
function sqlite(): Sql {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...bindings: unknown[]) {
      const st = db.prepare(query);
      const rows = st.columns().length ? (st.all(...(bindings as never[])) as Record<string, unknown>[]) : (st.run(...(bindings as never[])), []);
      return { toArray: () => rows };
    },
  };
}

describe("SqlFs", () => {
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
    expect((await dst.storePack(await src.pack(all))).sort()).toEqual([...all].sort());
    expect(dec(await dst.read(c2, "edit.txt"))).toBe("v2\n");
    expect((await dst.readCommit(c2)).commit.parent).toEqual([c1]);
    expect((await dst.fs.promises.readdir(`${GITDIR}/objects/pack`)).length).toBe(2);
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
