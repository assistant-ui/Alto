// Blob storage's shared rules (cloud/blobs.ts) over an index in SQLite and two object stores: memory, and plain
// files (the store of a host that keeps its data on its own disk).
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import { BLOB_LIMITS, BlobError, Blobs, memoryBlobObjects, type BlobExec, type BlobObjects } from "../../cloud/blobs";
import { fileBlobObjects } from "../../host/file-blobs";

const scratch = mkdtempSync(join(tmpdir(), "appos-blobs-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function sqlite(): BlobExec {
  const db = new DatabaseSync(":memory:");
  return (sql, ...params) => {
    const st = db.prepare(sql);
    if (/^\s*SELECT/i.test(sql)) return st.all(...params) as Record<string, unknown>[];
    st.run(...params);
    return [];
  };
}
const bytes = (n: number, fill: number) => new Uint8Array(n).fill(fill);
async function read(b: Blobs, key: string) {
  const info = b.head(key);
  if (!info) return null;
  const parts: number[] = [];
  for (let n = 0; n < info.parts; n++) parts.push(...(await b.part(key, n))!);
  return new Uint8Array(parts);
}

for (const [name, make] of [
  ["memory", () => memoryBlobObjects() as BlobObjects],
  ["files", () => fileBlobObjects(mkdtempSync(join(scratch, "t-")))],
] as const) {
  describe(`blobs over ${name}`, () => {
    it("writes parts in order, reads them back, replaces and deletes", async () => {
      const b = new Blobs({ exec: sqlite(), objects: make(), now: () => 1000 });
      expect(await b.put("att_1", bytes(3, 1), { type: "text/plain" })).toEqual({ key: "att_1", size: 3, type: "text/plain", parts: 1, at: 1000 });
      expect(await b.put("att_1", bytes(2, 2), { append: true })).toMatchObject({ size: 5, parts: 2, type: "text/plain" });
      expect(await read(b, "att_1")).toEqual(new Uint8Array([1, 1, 1, 2, 2]));
      expect(await b.part("att_1", 2)).toBeNull();
      expect(await b.part("nope", 0)).toBeNull();
      // Without append: a new blob under the same key; its old second part is gone.
      expect(await b.put("att_1", bytes(1, 7))).toMatchObject({ size: 1, parts: 1 });
      expect(await read(b, "att_1")).toEqual(new Uint8Array([7]));
      expect(b.list().map((x) => x.key)).toEqual(["att_1"]);
      expect(await b.delete("att_1")).toBe(true);
      expect(await b.delete("att_1")).toBe(false);
      expect(b.head("att_1")).toBeNull();
    });

    it("refuses bad keys, big parts, big blobs and an append to nothing; clear removes everything", async () => {
      const objects = make();
      const b = new Blobs({ exec: sqlite(), objects });
      for (const key of ["", "../x", "a/b", "a b", ".hidden", "x".repeat(129)]) await expect(b.put(key, bytes(1, 1))).rejects.toMatchObject({ code: "bad-key" });
      await expect(b.put("k", bytes(BLOB_LIMITS.partBytes + 1, 1))).rejects.toMatchObject({ code: "too-big" });
      await expect(b.put("k", bytes(1, 1), { append: true })).rejects.toBeInstanceOf(BlobError);
      // A blob is at most 1 GB, the most one file on a message may be: its 1,024 parts go to a store that keeps none.
      expect(BLOB_LIMITS.blobBytes).toBe(1024 ** 3);
      const big = new Blobs({ exec: sqlite(), objects: { put: async () => {}, get: async () => null, delete: async () => {} } });
      const part = bytes(BLOB_LIMITS.partBytes, 1);
      await big.put("k", part);
      for (let i = 1; i < BLOB_LIMITS.blobBytes / BLOB_LIMITS.partBytes; i++) await big.put("k", part, { append: true });
      await expect(big.put("k", bytes(1, 1), { append: true })).rejects.toMatchObject({ code: "too-big", message: "A blob is at most 1 GB." });
      expect(big.head("k")?.size).toBe(BLOB_LIMITS.blobBytes);
      // An odd type is not kept.
      expect((await b.put("t", bytes(1, 1), { type: "<script>" })).type).toBe("application/octet-stream");
      await b.clear();
      expect(b.list()).toEqual([]);
      expect(await objects.get("k/0")).toBeNull();
    });
  });
}

describe("list", () => {
  it("pages oldest first, 1,000 at most, with the last blob of a page as the cursor; ties in time go by key", async () => {
    let t = 0;
    const b = new Blobs({ exec: sqlite(), objects: memoryBlobObjects(), now: () => Math.floor(t++ / 2) });
    for (let i = 0; i < 1205; i++) await b.put(`k${String(i).padStart(4, "0")}`, bytes(1, 1));
    // The old call: the first page.
    const first = b.list();
    expect(first).toHaveLength(BLOB_LIMITS.page);
    expect(first[0]!.key).toBe("k0000");
    const rest = b.list({ after: first.at(-1) });
    expect(rest.map((x) => x.key)).toEqual(Array.from({ length: 205 }, (_, i) => `k${String(i + 1000).padStart(4, "0")}`));
    expect(b.list({ after: rest.at(-1) })).toEqual([]);
    // Small pages walk the same order; two blobs share each `at`.
    const walked: string[] = [];
    for (let page = b.list({ limit: 7 }); page.length; page = b.list({ after: page.at(-1), limit: 7 })) walked.push(...page.map((x) => x.key));
    expect(walked).toEqual([...first, ...rest].map((x) => x.key));
    // A cursor whose blob is gone still works: it names a place, not a row.
    await b.delete("k0003");
    expect(b.list({ after: { at: 1, key: "k0003" }, limit: 2 }).map((x) => x.key)).toEqual(["k0004", "k0005"]);
    // Nonsense limits and cursors read as none.
    expect(b.list({ limit: 0 })).toHaveLength(BLOB_LIMITS.page);
    expect(b.list({ limit: 5000, after: "k0001" })).toHaveLength(BLOB_LIMITS.page);
  });
});

describe("totals", () => {
  it("count what the index holds through puts, appends, replaces and deletes, and are counted once for blobs from before them", async () => {
    const exec = sqlite();
    const base = 4 * BLOB_LIMITS.partBytes;
    const b = new Blobs({ exec, objects: memoryBlobObjects(), base });
    const sum = () => exec(`SELECT coalesce(sum(size), 0) AS bytes, count(*) AS count FROM blobs`)[0];
    const totals = () => exec(`SELECT bytes, count FROM blob_totals`)[0];
    await b.put("a", bytes(10, 1));
    await b.put("a", bytes(5, 1), { append: true });
    await b.put("b", bytes(7, 1));
    await b.put("a", bytes(3, 1));
    expect(totals()).toEqual({ bytes: 10, count: 2 });
    await b.delete("b");
    await b.delete("nope");
    expect(totals()).toEqual(sum());
    // A LiveWorker whose blobs came before the totals: counted from the index once, then kept.
    exec(`DROP TABLE blob_totals`);
    const again = new Blobs({ exec, objects: memoryBlobObjects(), base });
    expect(totals()).toEqual({ bytes: 3, count: 1 });
    await again.put("c", bytes(BLOB_LIMITS.partBytes, 1));
    expect(totals()).toEqual(sum());
    // The room check reads them: three parts and a bit in a room for four.
    for (let i = 0; i < 2; i++) await again.put(`d${i}`, bytes(BLOB_LIMITS.partBytes, 1));
    await expect(again.put("e", bytes(BLOB_LIMITS.partBytes, 1))).rejects.toMatchObject({ code: "full" });
    // Replacing a blob counts only its new size.
    expect(await again.put("d0", bytes(BLOB_LIMITS.partBytes - 3, 1))).toMatchObject({ size: BLOB_LIMITS.partBytes - 3 });
    await again.clear();
    expect(totals()).toEqual({ bytes: 0, count: 0 });
  });
});

describe("room", () => {
  // A small base stands for the 1 GB every LiveWorker has, so filling it takes a few parts.
  const base = 4 * BLOB_LIMITS.partBytes;
  const part = bytes(BLOB_LIMITS.partBytes, 1);

  it("is 1 GB and 10,000 blobs on a host that gives none, and asking for more says host-limit", () => {
    const b = new Blobs({ exec: sqlite(), objects: memoryBlobObjects() });
    expect(b.room()).toEqual({ bytes: 1024 ** 3, blobs: 10_000, most: 1024 ** 3 });
    expect(() => b.setRoom(2 * 1024 ** 3)).toThrow(expect.objectContaining({ code: "host-limit", message: "This host gives a file at most 1 GB for its files." }));
    // Asking for what it has already is no change.
    expect(b.setRoom(1024 ** 3)).toEqual(b.room());
  });

  it("grows to the owner's grant, within what the host gives, with as many more blobs; a smaller host keeps the grant within its own", async () => {
    const exec = sqlite();
    const b = new Blobs({ exec, objects: memoryBlobObjects(), base, most: 5 * base });
    expect(b.room()).toEqual({ bytes: base, blobs: 10_000, most: 5 * base });
    for (let i = 0; i < 4; i++) await b.put(`k${i}`, part);
    await expect(b.put("k4", part)).rejects.toMatchObject({ code: "full" });
    expect(b.setRoom(2 * base)).toEqual({ bytes: 2 * base, blobs: 20_000, most: 5 * base });
    await b.put("k4", part);
    expect(() => b.setRoom(5 * base + 1)).toThrow(expect.objectContaining({ code: "host-limit" }));
    // The grant lives in the host's SQLite beside the index: the next Blobs over it reads it.
    expect(new Blobs({ exec, objects: memoryBlobObjects(), base, most: 5 * base }).room().bytes).toBe(2 * base);
    // A host that now gives less caps it there, and gives it back when it gives more again.
    expect(new Blobs({ exec, objects: memoryBlobObjects(), base, most: base + 1 }).room().bytes).toBe(base + 1);
    expect(new Blobs({ exec, objects: memoryBlobObjects(), base }).room().bytes).toBe(base);
    expect(new Blobs({ exec, objects: memoryBlobObjects(), base, most: 5 * base }).room().bytes).toBe(2 * base);
  });

  it("taken back, deletes nothing: what is over stays readable, puts fail full until the app deletes enough", async () => {
    const b = new Blobs({ exec: sqlite(), objects: memoryBlobObjects(), base, most: 5 * base });
    b.setRoom(3 * base);
    for (let i = 0; i < 6; i++) await b.put(`k${i}`, part);
    expect(b.setRoom(0)).toMatchObject({ bytes: base });
    expect(b.list()).toHaveLength(6);
    expect(await b.part("k5", 0)).toEqual(part);
    await expect(b.put("k6", bytes(1, 1))).rejects.toMatchObject({ code: "full" });
    await expect(b.put("k0", bytes(1, 1), { append: true })).rejects.toMatchObject({ code: "full" });
    for (let i = 0; i < 3; i++) await b.delete(`k${i}`);
    // Three parts left in room for four.
    expect(await b.put("k6", part)).toMatchObject({ size: part.byteLength });
    // Deleted for good: the grant goes with the blobs.
    b.setRoom(2 * base);
    await b.clear();
    expect(b.room().bytes).toBe(base);
  });
});

describe("file blob objects", () => {
  it("keeps each part as a file in the LiveWorker's folder and never leaves it", async () => {
    const dir = mkdtempSync(join(scratch, "t-"));
    const o = fileBlobObjects(dir);
    await o.put("att_1/0", bytes(4, 5));
    expect(readdirSync(join(dir, "att_1"))).toEqual(["0"]);
    expect(await o.get("att_1/0")).toEqual(bytes(4, 5));
    expect(await o.get("att_1/1")).toBeNull();
    await expect(o.put("../escape/0", bytes(1, 1))).rejects.toThrow(/inside its folder/);
    await o.delete(["att_1/0", "att_1/9"]);
    expect(await o.get("att_1/0")).toBeNull();
  });
});
