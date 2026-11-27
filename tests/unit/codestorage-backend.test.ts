// CodeStorage's LiveWorker (apps/codestorage/backend/index.ts) through its own fetch, on node:sqlite in place of the
// Durable Object's: an upload it can't take in whole is refused with nothing written, and the packs isomorphic-git
// reads for a request are let go once it's done, so reading a repository doesn't fill the Worker's 128 MB. Stock git
// against the real platform: tests/cloud/codestorage-git.spec.ts.
import "../../apps/codestorage/src/buffer";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import v8 from "node:v8";
import vm from "node:vm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { GIT_PUSH_MAX } from "../../apps/codestorage/backend/body";
import { concat, FLUSH, pkt } from "../../apps/codestorage/backend/smart-http";
import { OBJECT_MAX, ZERO_OID } from "../../apps/codestorage/src/git";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));
const { Repo } = await import("../../apps/codestorage/backend/index");

const MB = 1024 * 1024;
const tmp: string[] = [];
const tmpDir = () => {
  const d = mkdtempSync(join(tmpdir(), "codestorage-backend-"));
  tmp.push(d);
  return d;
};
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Ada", GIT_AUTHOR_EMAIL: "ada@example.com", GIT_COMMITTER_NAME: "Ada", GIT_COMMITTER_EMAIL: "ada@example.com" };
const sh = (cwd: string, args: string[], input?: string) => execFileSync("git", args, { cwd, env: GIT_ENV, input, maxBuffer: 64 * MB });

/** A repository's LiveWorker on an in-memory SQLite (or `db`, as after a restart), its owner calling; what's in its tables. */
function liveWorker(db = new DatabaseSync(":memory:")) {
  const sql = {
    exec(query: string, ...bindings: unknown[]) {
      const st = db.prepare(query);
      const rows = st.columns().length ? (st.all(...(bindings as never[])) as Record<string, unknown>[]) : (st.run(...(bindings as never[])), []);
      // A Durable Object hands back an ArrayBuffer where node:sqlite hands back a Uint8Array.
      for (const row of rows) for (const k in row) if (row[k] instanceof Uint8Array) row[k] = (row[k] as Uint8Array).slice().buffer;
      return { toArray: () => rows };
    },
  };
  const kv = new Map<string, unknown>();
  const storage = {
    sql,
    kv: { get: (k: string) => kv.get(k), put: (k: string, v: unknown) => void kv.set(k, v) },
    transactionSync<T>(fn: () => T): T {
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
  const env = { appos: { caller: () => ({ user: "ada", roles: ["owner"] }), members: async () => ({ owner: "ada", members: [], roles: {} }) } };
  const worker = new Repo({ storage } as never, env as never);
  const call = (path: string, init?: RequestInit) => worker.fetch(new Request(`https://repo.local${path}`, init));
  const rows = (query: string) => db.prepare(query).all() as Record<string, unknown>[];
  const gitFiles = () => rows(`SELECT path FROM git_files ORDER BY path`).map((r) => r.path as string);
  /** Parts kept, and the uploads they're of. */
  const uploads = () => rows(`SELECT n FROM uploads`).length;
  const uploadIds = () => rows(`SELECT DISTINCT id FROM uploads ORDER BY id`).map((r) => r.id as string);
  return { db, call, gitFiles, uploads, uploadIds };
}

/** Sends `bytes` up in parts of 1 MB under `id`, as the app does; each part's status. */
async function upload(call: ReturnType<typeof liveWorker>["call"], id: string, bytes: Uint8Array): Promise<number[]> {
  const statuses: number[] = [];
  for (let at = 0, n = 0; at < bytes.byteLength; at += MB, n++) statuses.push((await call(`/api/upload/${id}/${n}`, { method: "POST", body: bytes.slice(at, at + MB) })).status);
  return statuses;
}

/** A git repository whose one commit holds a file of `size` random bytes (so it doesn't compress), as a bundle. */
function bundleOf(size: number): Uint8Array {
  const dir = tmpDir();
  sh(dir, ["init", "-q", "-b", "main"]);
  writeFileSync(join(dir, "data.bin"), randomBytes(size));
  sh(dir, ["add", "."]);
  sh(dir, ["commit", "-qm", "Data"]);
  sh(dir, ["bundle", "create", "-q", "repo.bundle", "--all"]);
  return new Uint8Array(readFileSync(join(dir, "repo.bundle")));
}

describe("an upload it can't take in whole", () => {
  it("a bundle past the push limit: refused, its parts gone, nothing written; one under it fills the repository", async () => {
    const { call, gitFiles, uploads } = liveWorker();
    expect(await (await call("/api/refs")).json()).toMatchObject({ head: "main", branches: {} });
    const empty = gitFiles();
    // Its parts go up (each is 1 MB); the bundle is refused when it's to be taken in, before its parts are joined.
    const big = bundleOf(GIT_PUSH_MAX + 64 * 1024);
    expect(big.byteLength).toBeGreaterThan(GIT_PUSH_MAX);
    expect((await upload(call, "bundle-big", big)).every((s) => s === 200)).toBe(true);
    const refused = await call("/api/upload/bundle-big/bundle", { method: "POST" });
    expect(refused.status).toBe(413);
    expect(await refused.json()).toEqual({ error: "too-big", message: "A bundle is at most 12 MB here, as a push is. Clone it and push its history with git, a part at a time." });
    expect(uploads()).toBe(0);
    expect(gitFiles()).toEqual(empty);
    expect(await (await call("/api/refs")).json()).toMatchObject({ branches: {} });

    // Up to the limit, the parts flow takes it in as before.
    const small = bundleOf(2 * MB);
    await upload(call, "bundle-ok", small);
    expect(await (await call("/api/upload/bundle-ok/bundle", { method: "POST" })).json()).toEqual({ branches: ["main"], head: "main" });
    expect(gitFiles().filter((f) => f.endsWith(".pack"))).toHaveLength(1);
  });

  it("parts past what one object may be: refused at the part that passes it, and the upload's parts go", async () => {
    const { call, uploads } = liveWorker();
    const statuses = await upload(call, "file-big", new Uint8Array(OBJECT_MAX + 1));
    // 16 parts of 1 MB go up; the 17th (one byte) would pass 16 MB. Kept, those 16 MB stayed a day.
    expect(statuses).toEqual([...new Array(16).fill(200), 413]);
    expect(uploads()).toBe(0);
    // A part over 1 MB too.
    await upload(call, "file-two", new Uint8Array(2 * MB));
    expect(uploads()).toBe(2);
    const res = await call("/api/upload/file-two/2", { method: "POST", body: new Uint8Array(MB + 1) });
    expect(await res.json()).toEqual({ error: "too-big", message: "Upload parts are at most 1 MB." });
    expect(uploads()).toBe(0);
  });
});

describe("uploads nobody finished", () => {
  it("at most 4 are kept: a fifth drops the one written to longest ago, which is then refused, not taken in short", async () => {
    const { call, uploadIds } = liveWorker();
    for (const id of ["upload-1", "upload-2", "upload-3", "upload-4"]) {
      await upload(call, id, new Uint8Array(MB));
      await new Promise((r) => setTimeout(r, 2));
    }
    // upload-1 goes on: now written to last.
    expect((await call("/api/upload/upload-1/1", { method: "POST", body: new Uint8Array(10) })).status).toBe(200);
    await upload(call, "upload-5", new Uint8Array(MB));
    expect(uploadIds()).toEqual(["upload-1", "upload-3", "upload-4", "upload-5"]);
    const res = await call("/api/upload/upload-2/blob", { method: "POST" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("missing-parts");
    expect(await (await call("/api/upload/upload-1/blob", { method: "POST" })).json()).toMatchObject({ oid: expect.stringMatching(/^[0-9a-f]{40}$/) });
  });

  it("one whose parts aren't all there is refused (a gap would make another file), and its parts go", async () => {
    const { call, uploads } = liveWorker();
    for (const n of [0, 2]) expect((await call(`/api/upload/gappy-01/${n}`, { method: "POST", body: new Uint8Array(100) })).status).toBe(200);
    const res = await call("/api/upload/gappy-01/blob", { method: "POST" });
    expect(await res.json()).toEqual({ error: "missing-parts", message: "This upload's parts aren't all here (an upload is kept an hour, and at most 4 at once): send it again." });
    expect(uploads()).toBe(0);
  });

  it("go an hour after their last part, on any request, a GET too: over its storage quota the platform lets only GETs in", async () => {
    const { db, call, uploads } = liveWorker();
    await upload(call, "stale-01", new Uint8Array(2 * MB));
    await upload(call, "fresh-01", new Uint8Array(MB));
    db.prepare(`UPDATE uploads SET at = at - 3600001 WHERE id = 'stale-01'`).run();
    expect(uploads()).toBe(3);
    expect((await call("/api/refs")).status).toBe(200);
    expect(uploads()).toBe(1);
  });
});

describe("what isomorphic-git reads for a request", () => {
  it("is let go when the request is done: reading every pack of a repository, one request at a time, holds none of them after", async () => {
    v8.setFlagsFromString("--expose-gc");
    const gc = vm.runInNewContext("gc") as () => void;
    /** What's alive after a full GC (array buffers' memory freed too). */
    const live = async () => {
      for (let i = 0; i < 3; i++) {
        gc();
        await new Promise((r) => setTimeout(r, 20));
      }
      const m = process.memoryUsage();
      return m.heapUsed + m.arrayBuffers;
    };
    // Six pushes, each a pack of one 4 MB file of random bytes (so it doesn't compress).
    const { db, call, gitFiles } = liveWorker();
    const dir = tmpDir();
    sh(dir, ["init", "-q", "-b", "main"]);
    let head = ZERO_OID;
    const files: string[] = [];
    for (let i = 0; i < 6; i++) {
      writeFileSync(join(dir, `file${i}.bin`), randomBytes(4 * MB));
      sh(dir, ["add", "."]);
      sh(dir, ["commit", "-qm", `File ${i}`]);
      const next = sh(dir, ["rev-parse", "HEAD"]).toString().trim();
      const pack = new Uint8Array(sh(dir, ["pack-objects", "--revs", "--stdout", "-q"], `${next}\n${head === ZERO_OID ? "" : `^${head}\n`}`));
      const body = concat([pkt(`${head} ${next} refs/heads/main\0report-status\n`), FLUSH, pack]);
      const res = await call("/git-receive-pack", { method: "POST", headers: { "content-type": "application/x-git-receive-pack-request" }, body: body as BodyInit });
      expect(await res.text()).toContain("ok refs/heads/main");
      head = next;
      files.push(`file${i}.bin`);
    }
    expect(gitFiles().filter((f) => f.endsWith(".pack"))).toHaveLength(6);
    // Then each file read, a request each, from the LiveWorker started again. Kept across requests, the packs come to
    // 24 MB more, each held whole once a request read it (28 MB measured); let go, about one response's worth stays (4 MB,
    // which node holds on to a while).
    const again = liveWorker(db);
    expect((await again.call("/api/refs")).status).toBe(200);
    const before = await live();
    for (const f of files) {
      const res = await again.call(`/api/file?commit=${head}&path=${f}`);
      expect((await res.arrayBuffer()).byteLength).toBe(4 * MB);
    }
    const grew = (await live()) - before;
    console.log(`after reading 6 files of 4 MB, each in its own pack, a request each: ${(grew / MB).toFixed(1)} MB more alive`);
    expect(grew).toBeLessThan(8 * MB);
  });
});
