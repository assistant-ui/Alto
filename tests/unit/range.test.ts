// Range-loaded bundles (src/lib/swbn/range.ts): the signed file list, its
// chunk tables, and the checks that keep an untrusted host's bytes from ever
// reaching a page unchecked.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import { didKeyFor, labelForId } from "../../src/lib/swbn/identity";
import { parseSignedBundle, signBundle, type Signer } from "../../src/lib/swbn/integrity";
import { packFiles } from "../../src/lib/pack";
import { bundleCli } from "../../scripts/cli-bundle.ts";
import {
  CHUNK_SIZE,
  CHUNKS_PREFIX,
  HttpRangeSource,
  KeptSource,
  parseHead,
  parseRangeHeader,
  RangeBundle,
  rangeManifest,
  readHead,
  verifyHead,
  wbnResponses,
  type ByteCache,
  type RangeSource,
} from "../../src/lib/swbn/range";
import { sha256Sync } from "../../src/lib/swbn/sha256";
import { verifyBundle, verifyRangeHead, VerifyError } from "../../src/lib/swbn/verify";

const scratch = mkdtempSync(join(tmpdir(), "appos-range-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const BIG = 6 * CHUNK_SIZE + 12_345;
const big = new Uint8Array(crypto.randomBytes(BIG));

function files(build = 7) {
  return [
    { path: "/index.html", body: '<!doctype html><title>Range</title><link rel="manifest" href="app.webmanifest"><h1>hi</h1>' },
    { path: "/app.webmanifest", body: JSON.stringify({ name: "Range", version: `1.0.${build}`, appos: { build } }) },
    { path: "/app.js", body: "console.log('app')" },
    { path: "/media/video.mp4", body: big },
  ];
}

function nodeSigner(key: crypto.KeyObject): Signer {
  const raw = new Uint8Array(Buffer.from(crypto.createPublicKey(key).export({ format: "jwk" }).x!, "base64url"));
  return { key: { type: "ed25519", raw }, sign: async (data) => new Uint8Array(crypto.sign(null, data, key)) };
}

const key = crypto.generateKeyPairSync("ed25519").privateKey;
const signer = nodeSigner(key);
const did = didKeyFor(signer.key.raw);

async function signed(build = 7) {
  return signBundle(packFiles(files(build)), did, [signer]);
}

/** A source over bytes in memory that counts its reads. */
function memory(bytes: Uint8Array) {
  const source = { reads: 0, read: async (start: number, end: number) => (source.reads++, bytes.slice(start, end)) };
  return source satisfies RangeSource;
}

async function open(swbn: Uint8Array, cache?: ByteCache) {
  const source = memory(swbn);
  const head = await readHead(source);
  return { source, head, bundle: new RangeBundle(source, head, cache) };
}

const body = async (res: Response) => new Uint8Array(await res.arrayBuffer());

describe("the signed file list", () => {
  it("lists every file with its hash, headers and place, and a chunk table for big files", async () => {
    const swbn = await signed();
    const { head } = await open(swbn);
    expect(await verifyHead(head)).toHaveLength(1);
    const { list, block } = head;
    expect(list.version).toBe("1.0.7");
    expect(list.build).toBe(7);
    expect(list.primary).toBe("/");
    // The chunk table is in the bundle, not served as a file.
    expect([...list.files.keys()].sort()).toEqual(["/", "/app.js", "/app.webmanifest", "/index.html", "/media/video.mp4"]);
    expect(wbnResponses(swbn.subarray(block.length)).responses.map((r) => r.path)).toContain(`${CHUNKS_PREFIX}/media/video.mp4`);
    const js = list.files.get("/app.js")!;
    expect(js.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    const at = block.length + js.offset;
    expect(new TextDecoder().decode(swbn.subarray(at, at + js.length))).toBe("console.log('app')");
    expect(js.table).toBeUndefined();
    const video = list.files.get("/media/video.mp4")!;
    expect(video.length).toBe(BIG);
    expect(video.table?.length).toBe(Math.ceil(BIG / CHUNK_SIZE) * 32);
    // The .wbn's hash, which the signatures cover.
    expect(Buffer.from(list.wbn).equals(crypto.createHash("sha512").update(swbn.subarray(block.length)).digest())).toBe(true);
  });

  it("is in the integrity block, which the install path still verifies as before", async () => {
    const swbn = await signed();
    const verified = await verifyBundle(swbn, await labelForId(did));
    expect(verified.build).toBe(7);
    expect(parseSignedBundle(swbn).blockAttributes.has("apposFiles")).toBe(true);
  });

  it("is read with one small read", async () => {
    const { source, head } = await open(await signed());
    expect(source.reads).toBe(1);
    expect(head.block.length).toBeLessThan(2048);
  });

  // The CLI signs with signBundle itself (scripts/appos.mjs imports it), from source in a checkout, and as the one file
  // other machines get (scripts/cli-bundle.mjs), run here outside the repo with nothing to resolve from.
  it("a bundle the CLI signs loads by range, from source and from the one-file CLI", async () => {
    const bundled = join(mkdtempSync(join(scratch, "cli-")), "appos.mjs");
    writeFileSync(bundled, await bundleCli());
    for (const cli of [resolve(import.meta.dirname, "../../scripts/appos.mjs"), bundled]) {
      const dir = mkdtempSync(join(scratch, "t-"));
      writeFileSync(join(dir, "app.wbn"), packFiles(files()));
      writeFileSync(join(dir, "k.pem"), key.export({ format: "pem", type: "pkcs8" }));
      await promisify(execFile)(process.execPath, [cli, "sign", "app.wbn", "--key", "k.pem"], { cwd: dir, env: { ...process.env, INIT_CWD: dir, NODE_PATH: "" } });
      const { head, bundle } = await open(new Uint8Array(readFileSync(join(dir, "app.swbn"))));
      expect(await verifyHead(head)).toHaveLength(1);
      expect(head.list.build).toBe(7);
      expect(new TextDecoder().decode(await body(bundle.respond(bundle.find("/app.js", false)!, null)))).toBe("console.log('app')");
      const video = bundle.find("/media/video.mp4", false)!;
      expect(video.table).toBeDefined();
      expect(Buffer.from(await body(bundle.respond(video, null))).equals(Buffer.from(big))).toBe(true);
    }
  });

  it("refuses a stale chunk table at sign time", async () => {
    const wbn = packFiles(files());
    const { responses } = wbnResponses(wbn);
    const table = responses.find((r) => r.path === `${CHUNKS_PREFIX}/media/video.mp4`)!;
    wbn[table.offset] ^= 1;
    await expect(signBundle(wbn, did, [signer])).rejects.toThrow(/chunk table .* does not match/);
  });

  it("a bundle signed without the list can't be range-loaded", async () => {
    const swbn = await signBundle(packFiles(files()), did, [signer], { files: false });
    expect(() => parseHead(swbn)).toThrow(/no signed file list/);
  });

  it("the chunk table's SHA-256 is the standard one", () => {
    for (const n of [0, 55, 56, 64, 1000, CHUNK_SIZE + 3]) {
      const b = crypto.randomBytes(n);
      expect(Buffer.from(sha256Sync(new Uint8Array(b))).toString("hex")).toBe(crypto.createHash("sha256").update(b).digest("hex"));
    }
  });
});

describe("checking what the host sends", () => {
  it("serves a file with the signed list's headers, never the host's", async () => {
    const { bundle } = await open(await signed());
    const res = bundle.respond(bundle.find("/app.js", false)!, null);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(new TextDecoder().decode(await body(res))).toBe("console.log('app')");
  });

  it("a tampered byte in a file is refused", async () => {
    const swbn = await signed();
    const { head } = await open(swbn);
    const js = head.list.files.get("/app.js")!;
    const bad = swbn.slice();
    bad[head.block.length + js.offset + 3] ^= 0x20;
    const { bundle } = await open(bad);
    await expect(bundle.file(js)).rejects.toThrow(/does not match the bundle's signed file list/);
    await expect(bundle.respond(js, null).arrayBuffer()).rejects.toThrow(/does not match/);
  });

  it("a tampered byte in a big file errors the stream at that chunk, after only checked chunks", async () => {
    const swbn = await signed();
    const { head } = await open(swbn);
    const video = head.list.files.get("/media/video.mp4")!;
    const bad = swbn.slice();
    bad[head.block.length + video.offset + 3 * CHUNK_SIZE + 10] ^= 1;
    const { bundle } = await open(bad);
    const reader = bundle.respond(video, null).body!.getReader();
    const got: Uint8Array[] = [];
    await expect(
      (async () => {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return;
          got.push(value);
        }
      })(),
    ).rejects.toThrow(/chunk 3/);
    expect(got).toHaveLength(3);
    expect(Buffer.concat(got).equals(Buffer.from(big.subarray(0, 3 * CHUNK_SIZE)))).toBe(true);
  });

  it("a tampered chunk table is refused", async () => {
    const swbn = await signed();
    const { head } = await open(swbn);
    const video = head.list.files.get("/media/video.mp4")!;
    const bad = swbn.slice();
    bad[head.block.length + video.table!.offset + 5] ^= 1;
    const { bundle } = await open(bad);
    await expect(bundle.respond(video, "bytes=0-9").arrayBuffer()).rejects.toThrow(/chunk table/);
  });

  it("a tampered list fails the signature", async () => {
    const swbn = await signed();
    const { head } = await open(swbn);
    // Point app.js at another file's bytes: change its offset in the list.
    const text = new TextEncoder().encode("text/javascript; charset=utf-8");
    const at = Buffer.from(head.block).indexOf(Buffer.from(text));
    expect(at).toBeGreaterThan(0);
    const bad = swbn.slice();
    bad.set(new TextEncoder().encode("text/html;       charset=utf-8"), at);
    await expect(verifyHead(parseHead(bad))).rejects.toThrow(/signature does not match/);
  });

  it("a list re-signed by another key is another app", async () => {
    const other = nodeSigner(crypto.generateKeyPairSync("ed25519").privateKey);
    const swbn = await signBundle(packFiles(files()), did, [other]);
    const head = parseHead(swbn);
    await verifyHead(head); // a valid signature, by the wrong key
    const { bundle } = await open(swbn);
    await expect(verifyRangeHead(head, await rangeManifest(bundle), await labelForId(did))).rejects.toThrow();
  });

  it("an older version than this origin ran is refused", async () => {
    const label = await labelForId(did);
    const { head, bundle } = await open(await signed(3));
    const manifest = await rangeManifest(bundle);
    const error = await verifyRangeHead(head, manifest, label, { highest: { version: "1.0.5", build: 5 } }).catch((e) => e);
    expect(error).toBeInstanceOf(VerifyError);
    expect((error as VerifyError).code).toBe("rollback");
    // The same version and a newer one are fine.
    expect((await verifyRangeHead(head, manifest, label, { highest: { version: "1.0.3", build: 3 } })).build).toBe(3);
    const newer = await open(await signed(9));
    const v = await verifyRangeHead(newer.head, await rangeManifest(newer.bundle), label, { highest: { build: 5 } });
    expect(v.highest.build).toBe(9);
  });

  it("the list's version must be the manifest's", async () => {
    const { head, bundle } = await open(await signed(3));
    const manifest = { ...(await rangeManifest(bundle)), build: 4 };
    await expect(verifyRangeHead(head, manifest, await labelForId(did))).rejects.toThrow(/different version/);
  });
});

describe("hosts", () => {
  /** A static host: Range answered with 206, unless `ranges` is off (then always the whole file, 200). */
  function host(bytes: Uint8Array, ranges = true) {
    const calls: (string | null)[] = [];
    const fetcher = (async (_url: string, init?: RequestInit) => {
      const range = new Headers(init?.headers).get("range");
      calls.push(range);
      const m = ranges && range ? /^bytes=(\d+)-(\d+)$/.exec(range) : null;
      if (!m) return new Response(bytes as BodyInit, { status: 200 });
      return new Response(bytes.slice(Number(m[1]), Number(m[2]) + 1) as BodyInit, { status: 206 });
    }) as typeof fetch;
    return { calls, fetcher };
  }

  it("reads only the ranges it needs from a host with Range support", async () => {
    const swbn = await signed();
    const { calls, fetcher } = host(swbn);
    const source = new HttpRangeSource("https://cdn.example/app.swbn", fetcher);
    const bundle = new RangeBundle(source, await readHead(source));
    expect(new TextDecoder().decode(await bundle.file(bundle.find("/app.js", false)!))).toBe("console.log('app')");
    expect(calls).toEqual(["bytes=0-65535", expect.stringMatching(/^bytes=\d+-\d+$/)]);
  });

  it("falls back to one whole read from a host without Range support, still checked", async () => {
    const swbn = await signed();
    const { calls, fetcher } = host(swbn, false);
    const source = new HttpRangeSource("https://plain.example/app.swbn", fetcher);
    const bundle = new RangeBundle(source, await readHead(source));
    const video = bundle.find("/media/video.mp4", false)!;
    const res = bundle.respond(video, "bytes=100-199");
    expect(Buffer.from(await body(res)).equals(Buffer.from(big.subarray(100, 200)))).toBe(true);
    expect(await bundle.file(bundle.find("/app.js", false)!)).toBeTruthy();
    expect(calls).toHaveLength(1);
    expect(source.ranged).toBe(false);

    const bad = swbn.slice();
    bad[bad.length - 50] ^= 1; // inside the video's last chunk
    const tampered = host(bad, false);
    const s2 = new HttpRangeSource("https://plain.example/app.swbn", tampered.fetcher);
    const b2 = new RangeBundle(s2, await readHead(s2));
    await expect(b2.respond(video, `bytes=${BIG - 10}-`).arrayBuffer()).rejects.toThrow(/does not match/);
  });

  it("a head bigger than the first read takes one more read", async () => {
    const many = Array.from({ length: 1500 }, (_, i) => ({ path: `/assets/file-with-a-longish-name-${i}.js`, body: `export const n = ${i};` }));
    const swbn = await signBundle(packFiles([...files(), ...many]), did, [signer]);
    const source = memory(swbn);
    const head = await readHead(source);
    expect(head.block.length).toBeGreaterThan(65536);
    expect(head.list.files.size).toBe(1505);
    expect(source.reads).toBe(2);
    await verifyHead(head);
  });
});

describe("seeking", () => {
  it("a Range into the middle of a big file reads only the chunks it covers, trimmed to the bytes asked for", async () => {
    const { bundle, source } = await open(await signed());
    const video = bundle.find("/media/video.mp4", false)!;
    const start = 2 * CHUNK_SIZE + 1000;
    const end = 3 * CHUNK_SIZE + 500; // across a chunk boundary
    const res = bundle.respond(video, `bytes=${start}-${end - 1}`);
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes ${start}-${end - 1}/${BIG}`);
    expect(res.headers.get("content-length")).toBe(String(end - start));
    expect(res.headers.get("content-type")).toBe("video/mp4");
    expect(Buffer.from(await body(res)).equals(Buffer.from(big.subarray(start, end)))).toBe(true);
    // The head, the table, and chunks 2 and 3: nothing else.
    expect(source.reads).toBe(4);
  });

  it("serves the last bytes, an open end, and refuses a range past the end", async () => {
    const { bundle } = await open(await signed());
    const video = bundle.find("/media/video.mp4", false)!;
    expect(Buffer.from(await body(bundle.respond(video, "bytes=-100"))).equals(Buffer.from(big.subarray(BIG - 100)))).toBe(true);
    expect(Buffer.from(await body(bundle.respond(video, `bytes=${BIG - 5}-`))).equals(Buffer.from(big.subarray(BIG - 5)))).toBe(true);
    const past = bundle.respond(video, `bytes=${BIG}-`);
    expect(past.status).toBe(416);
    expect(past.headers.get("content-range")).toBe(`bytes */${BIG}`);
    expect(parseRangeHeader("bytes=0-1,5-6", 10)).toBeUndefined();
  });

  it("a whole big file streams chunk by chunk", async () => {
    const { bundle } = await open(await signed());
    const res = bundle.respond(bundle.find("/media/video.mp4", false)!, null);
    expect(res.headers.get("content-length")).toBe(String(BIG));
    expect(Buffer.from(await body(res)).equals(Buffer.from(big))).toBe(true);
  });
});

describe("prefetch", () => {
  it("reads every small file in one range, checked, so the page's reads cost nothing", async () => {
    const { bundle, source } = await open(await signed());
    await bundle.prefetch();
    expect(source.reads).toBe(2); // the head, then one range for all small files (the video is skipped)
    for (const p of ["/", "/index.html", "/app.js", "/app.webmanifest"]) await bundle.file(bundle.find(p, false)!);
    expect(source.reads).toBe(2);
    expect((await rangeManifest(bundle)).build).toBe(7);
    expect(source.reads).toBe(2);
  });

  it("a tampered file in the prefetch is not kept: its own read reports it", async () => {
    const swbn = await signed();
    const { head } = await open(swbn);
    const js = head.list.files.get("/app.js")!;
    const bad = swbn.slice();
    bad[head.block.length + js.offset] ^= 1;
    const { bundle } = await open(bad);
    await bundle.prefetch();
    await expect(bundle.file(js)).rejects.toThrow(/does not match/);
    expect(new TextDecoder().decode(await bundle.file(head.list.files.get("/app.webmanifest")!))).toContain("Range");
  });
});

describe("caching", () => {
  function mapCache() {
    const map = new Map<string, Uint8Array>();
    return { map, cache: { get: async (k: string) => map.get(k), put: async (k: string, v: Uint8Array) => void map.set(k, v) } satisfies ByteCache };
  }

  it("a second read comes from the cache, keyed by the bundle's hash", async () => {
    const { cache, map } = mapCache();
    const { bundle, source } = await open(await signed(), cache);
    const js = bundle.find("/app.js", false)!;
    await bundle.file(js);
    const reads = source.reads;
    await bundle.file(js);
    expect(source.reads).toBe(reads);
    expect([...map.keys()].every((k) => k.startsWith(bundle.key))).toBe(true);
  });

  it("a cached copy that no longer matches is read again", async () => {
    const { cache, map } = mapCache();
    const { bundle, source } = await open(await signed(), cache);
    const js = bundle.find("/app.js", false)!;
    await bundle.file(js);
    for (const k of map.keys()) map.set(k, new TextEncoder().encode("alert('evil')"));
    const reads = source.reads;
    expect(new TextDecoder().decode(await bundle.file(js))).toBe("console.log('app')");
    expect(source.reads).toBe(reads + 1);
  });
});

it("navigations fall back to the primary document, as for stored bundles", async () => {
  const { bundle } = await open(await signed());
  expect(bundle.find("/some/client/route", true)?.path).toBe("/");
  expect(bundle.find("/some/client/route", false)).toBeUndefined();
  expect(bundle.find("/", false)?.path).toBe("/");
});

describe("seeding a sandbox with what the shell read", () => {
  it("the same head and prefetch read from kept bytes cost nothing, and bad kept bytes are caught", async () => {
    const swbn = await signed();
    // The shell: head and prefetch, kept.
    const shell = new KeptSource(memory(swbn));
    const shellHead = await readHead(shell);
    await new RangeBundle(shell, shellHead).prefetch();
    // The sandbox: the same reads, from the seed only.
    const inner = memory(swbn);
    const seeded = new KeptSource(inner, shell.parts);
    const head = await readHead(seeded);
    const bundle = new RangeBundle(seeded, head);
    await bundle.prefetch();
    expect(inner.reads).toBe(0);
    expect(new TextDecoder().decode(await bundle.file(head.list.files.get("/app.js")!))).toContain("console.log");
    // A seed that lies: its bytes fail the file's hash, as a host's would.
    const block = head.block.length;
    const bad = shell.parts.map((p) => ({ start: p.start, bytes: p.bytes.map((b, i) => (p.start + i >= block ? b ^ 1 : b)) }));
    const tampered = new RangeBundle(new KeptSource(undefined, bad), head);
    await tampered.prefetch();
    await expect(tampered.file(head.list.files.get("/app.js")!)).rejects.toThrow();
  });
});
