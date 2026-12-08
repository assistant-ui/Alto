// CodeStorage (apps/codestorage): each file is one bare git repository kept
// as files in IndexedDB. These check the git layer on its own, then that
// stock git reads what it writes and writes what it reads.
import "fake-indexeddb/auto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { zipSync } from "fflate";
import git from "isomorphic-git";
import { afterAll, describe, expect, it } from "vitest";
import { buildBundle, parseBundle } from "../../apps/codestorage/src/bundle";
import { lineDiff } from "appos-ui/diff";
import { collapsedBecause, DIFF_MAX } from "appos-ui/diff-counts";
import { asText } from "../../apps/codestorage/src/content";
import { RepoFs } from "../../apps/codestorage/src/fs";
import { cleanPath, GITDIR, Repo, type Changes, type FileChange } from "../../apps/codestorage/src/git";
import { filesFromZip, nameFrom } from "../../apps/codestorage/src/importer";
import { deleteRepo, loadFiles, openFs, putMeta } from "../../apps/codestorage/src/store";
import { keysFromDidDocument, updateFeedsFromDidDocument } from "../../src/lib/swbn/identity";
import { parseSignedBundle, verifySignatures } from "../../src/lib/swbn/integrity";
import { readManifest } from "../../src/lib/swbn/manifest";

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b?: Uint8Array) => (b ? new TextDecoder().decode(b) : undefined);
const ada = { name: "Ada Lovelace", email: "ada@example.com" };
const T0 = Date.UTC(2026, 10, 25, 12, 0, 0);

/** A repository in memory; `saved` is what it handed to its store. */
async function memRepo(files: [string, Uint8Array][] = []) {
  const saved = new Map<string, Uint8Array>(files);
  const fs = new RepoFs(async (puts, dels) => {
    for (const p of dels) saved.delete(p);
    for (const [p, d] of puts) saved.set(p, d);
  }, files);
  return { repo: await Repo.open(fs), fs, saved };
}

const changes = (o: Record<string, string | null>): Changes => new Map(Object.entries(o).map(([p, t]) => [p, t === null ? null : enc(t)]));

const tmp: string[] = [];
const tmpDir = () => {
  const d = mkdtempSync(join(tmpdir(), "codestorage-"));
  tmp.push(d);
  return d;
};
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));

// Git as Grace (vitest.config.ts keeps it from the machine's own config).
const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: "Grace", GIT_AUTHOR_EMAIL: "grace@example.com", GIT_COMMITTER_NAME: "Grace", GIT_COMMITTER_EMAIL: "grace@example.com" };
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8" });
let hasGit = true;
try {
  execFileSync("git", ["--version"]);
} catch {
  hasGit = false;
}

/** The repository's files as a bare repo on disk. */
function toDisk(fs: RepoFs): string {
  const dir = tmpDir();
  for (const [path, data] of fs.entries()) {
    const file = join(dir, path.slice(GITDIR.length + 1));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data);
  }
  return dir;
}

describe("cleanPath", () => {
  it("keeps tree paths, drops empty and . segments, refuses .. and .git", () => {
    expect(cleanPath("/src//a.ts")).toBe("src/a.ts");
    expect(cleanPath("./docs/./x.md")).toBe("docs/x.md");
    expect(cleanPath("win\\path.txt")).toBe("win/path.txt");
    expect(cleanPath("../etc/passwd")).toBeUndefined();
    expect(cleanPath("a/.git/config")).toBeUndefined();
    expect(cleanPath("a/.GIT")).toBeUndefined();
    expect(cleanPath("///")).toBeUndefined();
  });
});

describe("a repository", () => {
  it("starts as an empty bare repository on main", async () => {
    const { repo, saved } = await memRepo();
    expect(await repo.branches()).toEqual([]);
    expect(await repo.defaultBranch()).toBe("main");
    expect(await repo.log("main")).toEqual([]);
    expect(dec(saved.get(`${GITDIR}/HEAD`))).toBe("ref: refs/heads/main\n");
  });

  it("commits changes, lists folders first, reads files and history", async () => {
    const { repo } = await memRepo();
    const first = await repo.commit({ branch: "main", message: "First", author: ada, changes: changes({ "README.md": "# Hi\n", "src/a.ts": "export const a = 1;\n" }), now: T0 });
    const second = await repo.commit({
      branch: "main",
      message: "  Second\n\nWith a body.  ",
      author: ada,
      changes: changes({ "src/a.ts": "export const a = 2;\n", "README.md": null, "docs/guide/x.md": "x\n" }),
      now: T0 + 60_000,
    });
    expect(await repo.branches()).toEqual(["main"]);
    expect(await repo.head("main")).toBe(second);
    expect((await repo.list(second)).map((e) => [e.name, e.type])).toEqual([
      ["docs", "tree"],
      ["src", "tree"],
    ]);
    expect((await repo.list(second, "docs/guide")).map((e) => e.path)).toEqual(["docs/guide/x.md"]);
    expect(dec(await repo.read(second, "src/a.ts"))).toBe("export const a = 2;\n");
    expect(dec(await repo.read(first, "src/a.ts"))).toBe("export const a = 1;\n");
    expect(await repo.read(second, "README.md")).toBeUndefined();

    const log = await repo.log("main");
    expect(log.map((c) => c.commit.message)).toEqual(["Second\n\nWith a body.\n", "First\n"]);
    expect(log[0].commit.author).toMatchObject({ name: "Ada Lovelace", email: "ada@example.com", timestamp: T0 / 1000 + 60 });
    expect(log[0].commit.parent).toEqual([first]);

    expect(await repo.changesIn(second)).toEqual([
      { path: "README.md", status: "deleted", before: expect.any(String), add: 0, del: 1 },
      { path: "docs/guide/x.md", status: "added", after: expect.any(String), add: 1, del: 0 },
      { path: "src/a.ts", status: "modified", before: expect.any(String), after: expect.any(String), add: 1, del: 1 },
    ]);
    expect((await repo.changesIn(first)).map((c) => [c.path, c.status])).toEqual([
      ["README.md", "added"],
      ["src/a.ts", "added"],
    ]);
  });

  it("counts each changed text file's lines with the commit's changes, one past DIFF_MAX too, and marks one it couldn't", async () => {
    // AUI-766: a commit's page says every file's lines and the totals at once, before it diffs any file.
    const { repo, fs } = await memRepo();
    const lines = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word} ${i}\n`).join("");
    const big = "x".repeat(DIFF_MAX / 2);
    await repo.commit({ branch: "main", message: "a", author: ada, changes: changes({ "a.ts": lines(10, "same"), "big.txt": big, "gen.ts": "// @generated by a tool\nold\n" }) });
    const second = await repo.commit({
      branch: "main",
      message: "b",
      author: ada,
      changes: new Map([
        ["a.ts", enc(`${lines(10, "same")}${lines(3, "new")}`.replace("same 0\n", ""))],
        ["big.txt", enc(`${big}y`)],
        ["gen.ts", enc("// @generated by a tool\nnew\n")],
        ["logo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2])],
      ]),
    });
    const fields = ({ path, add, del, binary, generated, tooLarge }: FileChange) => ({ path, add, del, binary, generated, tooLarge });
    // A file past DIFF_MAX is counted (one pass, whatever its size) and marked too large to diff; a binary one isn't
    // text, so it has no lines, as Bakeoff counts one: 0 and 0, and its box opens like any counted file's.
    const counted = await repo.changesIn(second);
    expect(counted.map(fields)).toEqual([
      { path: "a.ts", add: 3, del: 1, binary: undefined, generated: undefined, tooLarge: undefined },
      { path: "big.txt", add: 1, del: 1, binary: undefined, generated: undefined, tooLarge: true },
      { path: "gen.ts", add: 1, del: 1, binary: undefined, generated: true, tooLarge: undefined },
      { path: "logo.png", add: 0, del: 0, binary: true, generated: undefined, tooLarge: undefined },
    ]);
    expect(counted.map(collapsedBecause)).toEqual([undefined, "too large", "generated", undefined]);
    // A submodule (a commit in the tree, not a blob) has no lines either.
    const { commit } = await repo.readCommit(second);
    const tree = await git.writeTree({ fs, gitdir: GITDIR, tree: [...(await git.readTree({ fs, gitdir: GITDIR, oid: commit.tree })).tree, { mode: "160000", path: "lib", oid: second, type: "commit" }] });
    const sub = await git.writeCommit({ fs, gitdir: GITDIR, commit: { ...commit, tree, parent: [second] } });
    expect((await repo.changesIn(sub)).map(fields)).toEqual([{ path: "lib", add: 0, del: 0, binary: undefined, generated: undefined, tooLarge: undefined }]);

    // One file that can't be read (its object gone) has no count, so the page says not every file was counted rather
    // than totals that leave it out; the rest are counted.
    const third = await repo.commit({ branch: "main", message: "c", author: ada, changes: changes({ "a.ts": lines(2, "x"), "gone.ts": "one\ntwo\n" }) });
    const gone = (await repo.changesIn(third)).find((f) => f.path === "gone.ts")!.after!;
    await fs.promises.unlink(`${GITDIR}/objects/${gone.slice(0, 2)}/${gone.slice(2)}`);
    expect((await repo.changesIn(third)).map(fields)).toEqual([
      { path: "a.ts", add: 2, del: 12, binary: undefined, generated: undefined, tooLarge: undefined },
      { path: "gone.ts", add: undefined, del: undefined, binary: undefined, generated: undefined, tooLarge: undefined },
    ]);
  });

  it("on this device, counts the file that crosses COUNT_MAX (it's read whole already), then leaves the rest uncounted", async () => {
    const { repo } = await memRepo();
    // 15 files of 2 MB, then one of 4 MB that crosses COUNT_MAX (32 MB) mid-file, then a small one.
    const fill = (i: number, mb: number) => enc(`${`line of ${i}\n`.repeat(Math.ceil((mb * 1024 * 1024) / 11))}`);
    const many = new Map<string, Uint8Array>(Array.from({ length: 15 }, (_, i) => [`f${String(i).padStart(2, "0")}.txt`, fill(i, 2)]));
    many.set("g.txt", fill(99, 4));
    many.set("h.txt", enc("one\n"));
    const c = await repo.commit({ branch: "main", message: "c", author: ada, changes: many });
    const counted = await repo.changesIn(c);
    expect(counted.filter((f) => f.path.startsWith("f")).every((f) => f.add! > 0)).toBe(true);
    expect(counted.find((f) => f.path === "g.txt")).toMatchObject({ add: expect.any(Number), del: 0 });
    expect(counted.find((f) => f.path === "h.txt")!.add).toBeUndefined();
  });

  it("drops a folder with its last file, and can delete everything", async () => {
    const { repo } = await memRepo();
    await repo.commit({ branch: "main", message: "a", author: ada, changes: changes({ "x/y/z.txt": "z", "top.txt": "t" }) });
    const c = await repo.commit({ branch: "main", message: "b", author: ada, changes: changes({ "x/y/z.txt": null }) });
    expect((await repo.list(c)).map((e) => e.name)).toEqual(["top.txt"]);
    const empty = await repo.commit({ branch: "main", message: "c", author: ada, changes: changes({ "top.txt": null }) });
    expect(await repo.list(empty)).toEqual([]);
    expect((await repo.readCommit(empty)).commit.tree).toBe("4b825dc642cb6eb9a060e54bf8d69288fbee4904");
  });

  it("refuses a commit without a message or with a path git refuses", async () => {
    const { repo } = await memRepo();
    await expect(repo.commit({ branch: "main", message: "  ", author: ada, changes: changes({ a: "a" }) })).rejects.toThrow("message");
    await expect(repo.commit({ branch: "main", message: "m", author: ada, changes: changes({ ".git/config": "x" }) })).rejects.toThrow("can't be a file name");
    expect(await repo.branches()).toEqual([]);
  });

  it("branches off, commits there, switches the default and deletes branches", async () => {
    const { repo } = await memRepo();
    const base = await repo.commit({ branch: "main", message: "base", author: ada, changes: changes({ "a.txt": "a" }) });
    await repo.createBranch("feature/x", base);
    await repo.commit({ branch: "feature/x", message: "on x", author: ada, changes: changes({ "b.txt": "b" }) });
    expect(await repo.branches()).toEqual(["feature/x", "main"]);
    expect(await repo.head("main")).toBe(base);
    expect((await repo.log("feature/x")).map((c) => c.commit.message)).toEqual(["on x\n", "base\n"]);
    await expect(repo.createBranch("bad name", base)).rejects.toThrow();
    await repo.setDefaultBranch("feature/x");
    expect(await repo.defaultBranch()).toBe("feature/x");
    await repo.setDefaultBranch("main");
    await repo.deleteBranch("feature/x");
    expect(await repo.branches()).toEqual(["main"]);
  });

  it("answers what its pages show: each row's last commit, a path's history, activity, languages, the description", async () => {
    const { repo } = await memRepo();
    const grace = { name: "Grace Hopper", email: "Grace@example.com" };
    const day = 86_400_000;
    const c1 = await repo.commit({ branch: "main", message: "First\n\nWith a body.", author: ada, changes: changes({ "README.md": "# Hi\n", "src/a.ts": "export const a = 1;\n", "src/b.css": "a{}\n" }), now: T0 });
    const c2 = await repo.commit({ branch: "main", message: "Edit a", author: grace, changes: changes({ "src/a.ts": "export const a = 2;\n" }), now: T0 + day });
    const c3 = await repo.commit({ branch: "main", message: "Docs", author: { ...grace, email: "grace@example.com" }, changes: changes({ "README.md": "# Hi there\n", "node_modules/x/i.js": "x".repeat(900) }), now: T0 + 2 * day });
    const subjects = (o: Record<string, { subject: string }>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.subject]));
    expect(subjects(await repo.lastCommits(c3))).toEqual({ "README.md": "Docs", src: "Edit a", node_modules: "Docs" });
    expect(Object.fromEntries(Object.entries(await repo.lastCommits(c3, "src")).map(([k, v]) => [k, v.oid]))).toEqual({ "a.ts": c2, "b.css": c1 });
    expect((await repo.lastCommits(c3, "src"))["a.ts"]).toMatchObject({ author: "Grace Hopper", time: T0 + day });
    expect((await repo.log("main", 10, "src/a.ts")).map((c) => c.oid)).toEqual([c2, c1]);
    expect((await repo.log("main", 10, "src")).map((c) => c.oid)).toEqual([c2, c1]);
    expect((await repo.log("main", 1, "src/a.ts")).map((c) => c.oid)).toEqual([c2]);
    expect(await repo.log("main", 10, "nope.txt")).toEqual([]);

    const act = await repo.activity(c3);
    expect(act).toMatchObject({ commits: 3, more: false });
    // One person by email, whatever its case.
    expect(act.contributors.map((p) => [p.name, p.commits])).toEqual([["Grace Hopper", 2], ["Ada Lovelace", 1]]);
    expect(act.days).toEqual([0, 1, 2].map((d) => [Math.floor(T0 / day) + d, 1]));
    // Code and markup count; prose, data and dependencies don't.
    expect(await repo.languages(c3)).toEqual([{ name: "TypeScript", bytes: 20 }, { name: "CSS", bytes: 4 }]);

    expect(await repo.description()).toBe("");
    expect(await repo.setDescription("  A  small\nrepository ")).toBe("A small repository");
    expect(await repo.description()).toBe("A small repository");
    await repo.setDescription("");
    expect(await repo.description()).toBe("");
  });

  it("reopens from what it saved", async () => {
    const { repo, saved } = await memRepo();
    const oid = await repo.commit({ branch: "main", message: "kept", author: ada, changes: changes({ "k.txt": "k" }) });
    const again = await memRepo([...saved]);
    expect(await again.repo.head("main")).toBe(oid);
    expect(dec(await again.repo.read(oid, "k.txt"))).toBe("k");
  });
});

describe.skipIf(!hasGit)("stock git", () => {
  it("reads what CodeStorage writes (fsck --strict, log, show)", async () => {
    const { repo, fs } = await memRepo();
    await repo.commit({ branch: "main", message: "One", author: ada, changes: changes({ "b.txt": "b\n", "a/z.txt": "z\n", "a.txt": "a\n", "a-b/c.txt": "c\n" }), now: T0 });
    await repo.commit({ branch: "main", message: "Two", author: ada, changes: changes({ "a/z.txt": "zz\n", "b.txt": null }), now: T0 + 1000 });
    const dir = toDisk(fs);
    sh(dir, "fsck", "--strict", "--no-dangling");
    expect(sh(dir, "log", "--format=%s|%an <%ae>|%at", "main").trim().split("\n")).toEqual([`Two|Ada Lovelace <ada@example.com>|${T0 / 1000 + 1}`, `One|Ada Lovelace <ada@example.com>|${T0 / 1000}`]);
    expect(sh(dir, "show", "main:a/z.txt")).toBe("zz\n");
    expect(sh(dir, "ls-tree", "-r", "--name-only", "main").trim().split("\n")).toEqual(["a-b/c.txt", "a.txt", "a/z.txt"]);
  });

  it("clones the bundle CodeStorage exports", async () => {
    const { repo } = await memRepo();
    expect(await repo.exportBundle()).toBeUndefined();
    const base = await repo.commit({ branch: "main", message: "base", author: ada, changes: changes({ "src/app.ts": "app\n" }) });
    await repo.createBranch("dev", base);
    await repo.commit({ branch: "dev", message: "dev work", author: ada, changes: changes({ "dev.txt": "dev\n" }) });
    const dir = tmpDir();
    writeFileSync(join(dir, "repo.bundle"), (await repo.exportBundle())!);
    sh(dir, "clone", "--quiet", "repo.bundle", "out");
    const out = join(dir, "out");
    expect(readFileSync(join(out, "src/app.ts"), "utf8")).toBe("app\n");
    expect(sh(out, "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe("main");
    expect(sh(out, "log", "--format=%s", "origin/dev").trim().split("\n")).toEqual(["dev work", "base"]);
    sh(out, "fsck", "--strict", "--no-dangling");
  });

  it("credits a file to the commit that changed it, not the merge that brought it in", async () => {
    const src = tmpDir();
    sh(src, "init", "--quiet", "-b", "main");
    writeFileSync(join(src, "a.txt"), "a\n");
    writeFileSync(join(src, "b.txt"), "b\n");
    sh(src, "add", ".");
    sh(src, "commit", "--quiet", "-m", "base");
    sh(src, "checkout", "--quiet", "-b", "side");
    writeFileSync(join(src, "b.txt"), "b2\n");
    sh(src, "commit", "--quiet", "-am", "side edit");
    sh(src, "checkout", "--quiet", "main");
    writeFileSync(join(src, "a.txt"), "a2\n");
    sh(src, "commit", "--quiet", "-am", "main edit");
    sh(src, "merge", "--quiet", "--no-ff", "-m", "merge side", "side");
    sh(src, "bundle", "create", "--quiet", "all.bundle", "--all");
    const { repo } = await memRepo();
    await repo.importBundle(new Uint8Array(readFileSync(join(src, "all.bundle"))));
    const head = (await repo.head("main"))!;
    const last = await repo.lastCommits(head);
    expect(Object.fromEntries(Object.entries(last).map(([k, v]) => [k, v.subject]))).toEqual({ "a.txt": "main edit", "b.txt": "side edit" });
    expect((await repo.log("main", 10, "b.txt")).map((c) => c.commit.message.trim())).toEqual(sh(src, "log", "--format=%s", "main", "--", "b.txt").trim().split("\n"));
    expect((await repo.activity(head)).commits).toBe(4);
  });

  it("imports a bundle stock git made: branches, tags and history", async () => {
    const src = tmpDir();
    sh(src, "init", "--quiet", "-b", "trunk");
    writeFileSync(join(src, "a.txt"), "one\n");
    sh(src, "add", ".");
    sh(src, "commit", "--quiet", "-m", "one");
    sh(src, "tag", "-a", "v1", "-m", "v1");
    writeFileSync(join(src, "a.txt"), "two\n");
    mkdirSync(join(src, "lib"));
    writeFileSync(join(src, "lib/x.js"), "x\n");
    sh(src, "add", ".");
    sh(src, "commit", "--quiet", "-m", "two");
    sh(src, "branch", "side", "HEAD~1");
    sh(src, "bundle", "create", "--quiet", "all.bundle", "--all");
    const bytes = new Uint8Array(readFileSync(join(src, "all.bundle")));

    const { repo, fs } = await memRepo();
    await repo.importBundle(bytes);
    expect(await repo.branches()).toEqual(["side", "trunk"]);
    expect(await repo.defaultBranch()).toBe("trunk");
    const head = (await repo.head("trunk"))!;
    expect(head).toBe(sh(src, "rev-parse", "trunk").trim());
    expect(dec(await repo.read(head, "lib/x.js"))).toBe("x\n");
    expect((await repo.log("trunk")).map((c) => c.commit.message)).toEqual(["two\n", "one\n"]);
    expect((await repo.changesIn(head)).map((c) => [c.path, c.status])).toEqual([
      ["a.txt", "modified"],
      ["lib/x.js", "added"],
    ]);

    // New commits on top of the imported pack, and the whole thing out again.
    await repo.commit({ branch: "trunk", message: "three", author: ada, changes: changes({ "a.txt": "three\n" }) });
    sh(toDisk(fs), "fsck", "--strict", "--no-dangling");
    const dir = tmpDir();
    writeFileSync(join(dir, "again.bundle"), (await repo.exportBundle())!);
    sh(dir, "clone", "--quiet", "again.bundle", "out");
    expect(sh(join(dir, "out"), "tag").trim()).toBe("v1");
    expect(readFileSync(join(dir, "out/a.txt"), "utf8")).toBe("three\n");

    // Only into an empty repository.
    await expect(repo.importBundle(bytes)).rejects.toThrow("empty repository");
  });
});

describe("bundles", () => {
  const pack = new Uint8Array([...enc("PACK"), ...new Uint8Array(28)]);
  const oid = "a".repeat(40);

  it("round-trips refs and the pack", () => {
    const b = parseBundle(buildBundle([[oid, "HEAD"], [oid, "refs/heads/main"]], pack));
    expect(b.refs).toEqual([[oid, "HEAD"], [oid, "refs/heads/main"]]);
    expect(b.pack).toEqual(pack);
  });

  it("reads v3 headers, refuses other files, sha256 and partial bundles", () => {
    const v3 = new Uint8Array([...enc(`# v3 git bundle\n@object-format=sha1\n${oid} refs/heads/main\n\n`), ...pack]);
    expect(parseBundle(v3).refs).toEqual([[oid, "refs/heads/main"]]);
    expect(() => parseBundle(enc("hello\n\n"))).toThrow("isn't a git bundle");
    expect(() => parseBundle(new Uint8Array([...enc(`# v3 git bundle\n@object-format=sha256\n\n`), ...pack]))).toThrow("sha256");
    expect(() => parseBundle(new Uint8Array([...enc(`# v2 git bundle\n-${oid} base\n${oid} refs/heads/main\n\n`), ...pack]))).toThrow("--all");
  });
});

describe("imports", () => {
  it("unzips a project folder: drops the top folder, .git/, __MACOSX/ and .DS_Store", () => {
    const zip = zipSync({
      "proj/README.md": enc("hi"),
      "proj/src/a.ts": enc("a"),
      "proj/.git/HEAD": enc("ref"),
      "proj/.DS_Store": enc("x"),
      "__MACOSX/proj/._a.ts": enc("x"),
    });
    expect([...filesFromZip(zip).keys()].sort()).toEqual(["README.md", "src/a.ts"]);
    expect([...filesFromZip(zipSync({ "a.txt": enc("a"), "b/c.txt": enc("c") })).keys()].sort()).toEqual(["a.txt", "b/c.txt"]);
    expect(nameFrom("My project.zip")).toBe("My project");
    expect(nameFrom("repo.bundle")).toBe("repo");
  });

  it("tells text from binary and diffs lines", () => {
    expect(asText(enc("héllo"))).toBe("héllo");
    expect(asText(new Uint8Array([0x89, 0x50, 0x00, 0x01]))).toBeUndefined();
    expect(asText(new Uint8Array([0xff, 0xfe, 0x41]))).toBeUndefined();
    expect(lineDiff("a\nb\nc\n", "a\nB\nc\nd\n")!.map((l) => `${l.kind}:${l.text}`)).toEqual(["hunk:@@ -1,3 +1,4 @@", "same:a", "del:b", "add:B", "same:c", "add:d"]);
  });
});

describe("the IndexedDB store", () => {
  it("saves a repository per file id, reopens it, and deletes it", async () => {
    await putMeta({ id: "f1", name: "One", createdAt: 1, updatedAt: 1 });
    const repo = await Repo.open(await openFs("f1"));
    const oid = await repo.commit({ branch: "main", message: "saved", author: ada, changes: changes({ "s.txt": "s" }) });
    const other = await Repo.open(await openFs("f2"));
    expect(await other.branches()).toEqual([]);

    const again = await Repo.open(await openFs("f1"));
    expect(await again.head("main")).toBe(oid);
    expect(dec(await again.read(oid, "s.txt"))).toBe("s");

    await deleteRepo("f1");
    expect(await loadFiles("f1")).toEqual([]);
    expect((await loadFiles("f2")).length).toBeGreaterThan(0);
  });
});

describe("the published app (public/apps/codestorage)", () => {
  const DID = "did:web:appos.assistant-ui.workers.dev:apps:codestorage";
  const FEED = "https://appos.assistant-ui.workers.dev/apps/codestorage/updates.json";
  const dir = join(import.meta.dirname, "../../public/apps/codestorage");
  const doc = JSON.parse(readFileSync(join(dir, "did.json"), "utf8"));

  it("its DID document lists one key and the feed", () => {
    expect(doc.id).toBe(DID);
    expect(keysFromDidDocument(doc, DID)).toHaveLength(1);
    expect(updateFeedsFromDidDocument(doc, DID)).toEqual([FEED]);
  });

  it("every build is signed as its DID by that key", async () => {
    const feed = JSON.parse(readFileSync(join(dir, "updates.json"), "utf8")) as { versions: { version: string; build: number; src: string }[] };
    expect(feed.versions.length).toBeGreaterThan(0);
    for (const { version, build, src } of feed.versions) {
      const signed = parseSignedBundle(new Uint8Array(readFileSync(join(dir, src))));
      expect(signed.webBundleId).toBe(DID);
      expect(await verifySignatures(signed)).toEqual(keysFromDidDocument(doc, DID));
      expect(readManifest(signed.bundle)).toMatchObject({ version, build, did: DID, update: FEED });
    }
  });
});
