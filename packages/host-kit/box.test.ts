// node --test packages/host-kit/box.test.ts
// A LiveWorker in a box (box.ts): boxModules run in a Node process of their own, started in the box's folder, as a
// sandbox starts them, boxedLiveWorker's calls into it, and boxPlatform's answers to its env.appos calls. The walls are
// the sandbox's, and its tests prove them.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

// What the kit's build does for box.ts and the modules it imports: a `?raw` import is the file's text, and an import
// with no extension is the TypeScript file.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && !/\.[cm]?[jt]s(\?|$)/.test(specifier)) {
      try {
        return next(specifier + ".ts", context);
      } catch {}
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.endsWith("?raw")) return next(url, context);
    const text = readFileSync(fileURLToPath(url.slice(0, -"?raw".length)), "utf8");
    return { format: "module", source: `export default ${JSON.stringify(text)};`, shortCircuit: true };
  },
});
const { BOX_PLATFORM, boxModules, boxPlatform, boxedLiveWorker } = await import("./box.ts");
type BoxAttach = import("./box.ts").BoxAttach;
type BoxCaller = import("./box.ts").BoxCaller;
const { PLATFORM_CALLS, fromWire, toWire } = await import("./box-wire.ts");
const { build } = await import("esbuild-wasm");

const root = mkdtempSync(join(tmpdir(), "box-test-"));
// Every box still running when the tests end, which a failed assertion leaves: killed, so the run can end.
const running = new Set<ReturnType<typeof spawn>>();
after(() => {
  for (const child of running) child.kill("SIGKILL");
  rmSync(root, { recursive: true, force: true });
});

const ATTACH = { app: "did:web:example.com:apps:markdown", owner: "simon", version: "1", instance: { className: "Doc", name: "Doc-abc", owner: "simon" }, origins: [] };
const OWNER = { user: "simon", roles: ["owner"] };

// Runs a box's main module and hands it requests as lines on stdin, and its bindings' requests to the host as lines on
// stdout: what a sandbox's runner does, without its walls.
const RUNNER = `import { createInterface } from "node:readline";
const [main, strings, names] = process.argv.slice(2);
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
const base64 = async (r) => (r.body === null ? null : Buffer.from(await r.arrayBuffer()).toString("base64"));
const answers = new Map();
let calls = 0;
const binding = (to) => ({
  async fetch(input, init) {
    const request = new Request(input, init);
    const body = await base64(request);
    const id = ++calls;
    send({ t: "call", id, to, url: request.url, method: request.method, headers: [...request.headers], body });
    return new Promise((ok) => answers.set(id, ok));
  },
});
const env = { ...JSON.parse(strings), ...Object.fromEntries(JSON.parse(names).map((name) => [name, binding(name)])) };
const { default: handler } = await import(main);
createInterface({ input: process.stdin }).on("line", async (line) => {
  const m = JSON.parse(line);
  if (m.t === "answer") {
    answers.get(m.id)(new Response(m.body === null ? null : Buffer.from(m.body, "base64"), { status: m.status, headers: m.headers }));
    return answers.delete(m.id);
  }
  const response = await handler.fetch(new Request(m.url, { method: m.method, headers: m.headers, body: m.body === null ? null : Buffer.from(m.body, "base64") }), env);
  send({ t: "response", id: m.id, status: response.status, headers: [...response.headers], body: await base64(response) });
});`;
const runner = join(root, "runner.mjs");
writeFileSync(runner, RUNNER);

type Binding = (request: Request) => Promise<Response>;
let boxes = 0;
/** boxModules for className out of code, started in files (a folder of its own unless given), with env and bindings. */
function start(
  code: string,
  className: string,
  { files = join(root, `files-${++boxes}`), env = {}, bindings = {} }: { files?: string; env?: Record<string, string>; bindings?: Record<string, Binding> } = {},
) {
  const { modules, mainModule } = boxModules(code, className);
  const dir = join(root, `code-${++boxes}`);
  for (const [path, source] of Object.entries(modules)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), source);
  }
  mkdirSync(files, { recursive: true });
  const child = spawn(process.execPath, [runner, pathToFileURL(join(dir, mainModule)).href, JSON.stringify(env), JSON.stringify(Object.keys(bindings))], {
    cwd: files,
    stdio: ["pipe", "pipe", "pipe"],
  });
  running.add(child);
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (s: string) => (stderr += s));
  const waiting = new Map<number, { ok: (r: Response) => void; no: (e: Error) => void }>();
  child.on("exit", () => {
    running.delete(child);
    for (const w of waiting.values()) w.no(new Error(`the box exited: ${stderr}`));
    waiting.clear();
  });
  type Line = { t: "response" | "call"; id: number; to: string; url: string; method: string; status: number; headers: [string, string][]; body: string | null };
  const bytes = (body: string | null) => (body === null ? null : Buffer.from(body, "base64"));
  createInterface({ input: child.stdout }).on("line", async (line) => {
    const m = JSON.parse(line) as Line;
    if (m.t === "call") {
      const response = await bindings[m.to]!(new Request(m.url, { method: m.method, headers: m.headers, body: bytes(m.body) }));
      const body = response.body === null ? null : Buffer.from(await response.arrayBuffer()).toString("base64");
      child.stdin.write(JSON.stringify({ t: "answer", id: m.id, status: response.status, headers: [...response.headers], body }) + "\n");
      return;
    }
    waiting.get(m.id)?.ok(new Response(m.status === 204 ? null : bytes(m.body), { status: m.status, headers: m.headers }));
    waiting.delete(m.id);
  });
  let ids = 0;
  const fetch = async (request: Request) => {
    const id = ++ids;
    const body = request.body === null ? null : Buffer.from(await request.arrayBuffer()).toString("base64");
    const answer = new Promise<Response>((ok, no) => waiting.set(id, { ok, no }));
    child.stdin.write(JSON.stringify({ t: "fetch", id, url: request.url, method: request.method, headers: [...request.headers], body }) + "\n");
    return answer;
  };
  const stop = async () => {
    child.stdin.end();
    if (child.exitCode === null) await once(child, "exit");
  };
  return { fetch, stop, files };
}

/** A backend's module, as its build makes it: bundled, with `cloudflare:workers` left to the host. */
async function bundle(entry: string): Promise<string> {
  const out = await build({ entryPoints: [entry], bundle: true, write: false, format: "esm", platform: "neutral", external: ["cloudflare:workers"], logLevel: "error" });
  return out.outputFiles[0]!.text;
}
const markdown = await bundle(fileURLToPath(new URL("../../apps/markdown/backend/index.ts", import.meta.url)));
const backend = (source: string) => {
  const file = join(root, `backend-${++boxes}.ts`);
  writeFileSync(file, source);
  return bundle(file);
};

test("Markdown's Doc runs unchanged: what its owner writes is read back, and kept when the box starts again", async () => {
  const first = start(markdown, "Doc");
  try {
    const doc = boxedLiveWorker(first.fetch, ATTACH);
    assert.deepEqual(await doc.rpc("write", ["# Groceries\n\neggs"], OWNER), { rev: 1 });
    assert.deepEqual(await doc.rpc("read", [], OWNER), { text: "# Groceries\n\neggs", rev: 1 });
  } finally {
    await first.stop();
  }

  const again = start(markdown, "Doc", { files: first.files });
  try {
    const doc = boxedLiveWorker(again.fetch, ATTACH);
    assert.deepEqual(await doc.rpc("read", [], OWNER), { text: "# Groceries\n\neggs", rev: 1 });
    assert.equal(await doc.rpc("title", [], OWNER), "Groceries");
  } finally {
    await again.stop();
  }
});

test("the caller the host verified is the one the class sees: a viewer can't write", async () => {
  const box = start(markdown, "Doc");
  try {
    const doc = boxedLiveWorker(box.fetch, ATTACH);
    await assert.rejects(doc.rpc("write", ["mine now"], { user: "eve", roles: ["viewer"] }), { message: "Only the document's owner and editors change it." });
    assert.deepEqual(await doc.rpc("read", [], OWNER), { text: "", rev: 0 });
  } finally {
    await box.stop();
  }
});

const ECHO = `import { DurableObject } from "cloudflare:workers";
export class Echo extends DurableObject {
  fetch(request) {
    return Response.json({ path: new URL(request.url).pathname, identity: this.env.appos.identity });
  }
  secret() {
    return this.env.SECRET;
  }
  profiles() {
    return this.env.appos.profiles();
  }
}`;

test("a client's x-appos-call can't make the host's calls: its request reaches the class's fetch()", async () => {
  const box = start(await backend(ECHO), "Echo");
  try {
    const echo = boxedLiveWorker(box.fetch, { ...ATTACH, instance: { ...ATTACH.instance, className: "Echo" } });
    // As an RPC from the owner, were the header kept.
    const forged = new Request("https://host.example/x", {
      method: "POST",
      headers: { "x-appos-call": "rpc", "x-appos-user": "eve", "x-appos-roles": "viewer" },
      body: JSON.stringify(["secret", [], OWNER]),
    });
    const answer = await echo.fetch(forged);
    assert.equal(answer.status, 200);
    assert.deepEqual(await answer.json(), { path: "/x", identity: { app: ATTACH.app, user: "eve", roles: ["viewer"] } });
  } finally {
    await box.stop();
  }
});

const PLATFORM_APP = `import { DurableObject } from "cloudflare:workers";
export class Files extends DurableObject {
  envKeys() {
    return Object.keys(this.env).sort();
  }
  profiles() {
    return this.env.appos.profiles();
  }
  members() {
    return this.env.appos.members();
  }
  caught() {
    return this.env.appos.members().catch((e) => "caught: " + e.message);
  }
  hostCall() {
    return this.env.appos.host?.call("records", { a: 1 }) ?? "no host";
  }
  absent() {
    return { blobs: this.env.appos.blobs === undefined, host: this.env.appos.host === undefined };
  }
  async keep(text) {
    await this.env.appos.blobs.put("note", new TextEncoder().encode(text), { type: "text/plain" });
    const got = await this.env.appos.blobs.get("note");
    return { size: got.size, type: got.type, text: await new Response(got.body).text() };
  }
}`;
const FILES = { ...ATTACH, instance: { ...ATTACH.instance, className: "Files", name: "Files-abc" } };

test("env.appos's calls reach the host's platform for this LiveWorker, and the class's env is the app's own", async () => {
  const asked: string[] = [];
  const kept = new Map<string, { bytes: Uint8Array; type: string }>();
  const platform = boxPlatform({
    profiles: () => (asked.push("profiles"), [{ id: "simon", role: "owner", name: "Simon" }]),
    blobPut: (key: string, bytes: ArrayBuffer, options: { type?: string }) => {
      asked.push(`blobPut ${key} ${bytes.constructor.name}`);
      kept.set(key, { bytes: new Uint8Array(bytes), type: options.type ?? "" });
      return { key, size: bytes.byteLength };
    },
    blobHead: (key: string) => {
      const blob = kept.get(key);
      return blob ? { key, size: blob.bytes.byteLength, type: blob.type, parts: 1, at: new Date(0) } : null;
    },
    blobPart: (key: string, n: number) => (n === 0 ? kept.get(key)!.bytes : null),
  });
  const box = start(await backend(PLATFORM_APP), "Files", { env: { SECRET: "the app's own" }, bindings: { [BOX_PLATFORM]: platform } });
  try {
    const files = boxedLiveWorker(box.fetch, FILES);
    assert.deepEqual(await files.rpc("envKeys", [], OWNER), ["SECRET", "appos"]);
    assert.deepEqual(await files.rpc("profiles", [], OWNER), [{ id: "simon", role: "owner", name: "Simon" }]);
    assert.deepEqual(await files.rpc("keep", ["eggs, milk"], OWNER), { size: 10, type: "text/plain", text: "eggs, milk" });
    assert.deepEqual(asked, ["profiles", "blobPut note ArrayBuffer"]);
    await assert.rejects(files.rpc("members", [], OWNER), { message: "unsupported: this host doesn't give a LiveWorker the platform's members yet." });
    // A rejection, as a call that failed: the app's .catch() sees it.
    assert.equal(await files.rpc("caught", [], OWNER), "caught: unsupported: this host doesn't give a LiveWorker the platform's members yet.");
    assert.deepEqual(await files.rpc("absent", [], OWNER), { blobs: false, host: true });
  } finally {
    await box.stop();
  }
});

test("a host that offers no platform, or leaves calls out, leaves those features absent or unsupported, as env.appos says", async () => {
  for (const bindings of [{}, { [BOX_PLATFORM]: boxPlatform({}) }] as Record<string, Binding>[]) {
    const box = start(await backend(PLATFORM_APP), "Files", { bindings });
    try {
      const files = boxedLiveWorker(box.fetch, FILES);
      assert.deepEqual(await files.rpc("absent", [], OWNER), { blobs: true, host: true });
      await assert.rejects(files.rpc("profiles", [], OWNER), { message: "unsupported: this host doesn't give a LiveWorker the platform's profiles yet." });
    } finally {
      await box.stop();
    }
  }
});

test("env.appos.host is there once the host attaches with hostCalls, and its calls carry the caller's ticket", async () => {
  const TICKET = "ticket_for-simon-0001";
  const offers = {
    plain: boxPlatform({ hostCall: (name: string, payload: unknown, ticket: string | null) => ({ name, payload, ticket }) }),
    answers: boxPlatform({ hostCall: (name: string) => (name === "records" ? { refused: { code: "denied", message: "Not your records." } } : { ok: 1 }) }),
  };
  const run = async (platform: Binding, attach: Partial<BoxAttach>, caller: BoxCaller) => {
    const box = start(await backend(PLATFORM_APP), "Files", { bindings: { [BOX_PLATFORM]: platform } });
    try {
      return await boxedLiveWorker(box.fetch, { ...FILES, ...attach }).rpc("hostCall", [], caller);
    } finally {
      await box.stop();
    }
  };
  assert.equal(await run(offers.plain, {}, { ...OWNER, ticket: TICKET }), "no host");
  assert.deepEqual(await run(offers.plain, { hostCalls: true }, { ...OWNER, ticket: TICKET }), { name: "records", payload: { a: 1 }, ticket: TICKET });
  // A ticket that isn't one (too short) never reaches the host.
  assert.deepEqual(await run(offers.plain, { hostCalls: true }, { ...OWNER, ticket: "short" }), { name: "records", payload: { a: 1 }, ticket: null });
  await assert.rejects(run(offers.answers, { hostCalls: "answers" }, OWNER), { message: "Not your records." });
});

test("what the host's platform throws reaches the app with its message", async () => {
  const platform = boxPlatform({
    blobPut: () => {
      throw new Error("too-big: This file's blobs are past 1 GB.");
    },
  });
  const box = start(await backend(PLATFORM_APP), "Files", { bindings: { [BOX_PLATFORM]: platform } });
  try {
    await assert.rejects(boxedLiveWorker(box.fetch, FILES).rpc("keep", ["x"], OWNER), { message: "too-big: This file's blobs are past 1 GB." });
  } finally {
    await box.stop();
  }
});

test("boxPlatform takes the box's calls as untrusted: only the calls it has, with JSON, bytes and dates", async () => {
  let reached = 0;
  const platform = boxPlatform({ profiles: () => (reached++, []), blobPut: (_key: string, bytes: ArrayBuffer) => bytes.byteLength, notACall: () => reached++ } as never);
  const post = async (path: string, body: string, method = "POST") => (await platform(new Request(`http://appos.invalid/${path}`, { method, body: method === "GET" ? null : body }))).json();
  assert.deepEqual(await post("", "", "GET"), { methods: ["profiles", "blobPut"] });
  for (const path of ["notACall", "constructor", "__proto__", "toString", "profiles/x"]) {
    assert.match((await post(path, "[]")).error, /^unsupported: /, path);
  }
  assert.deepEqual(await post("profiles", JSON.stringify(toWire([]))), { result: [] });
  assert.deepEqual(await post("profiles", "{}"), { error: "A platform call's arguments are a list." });
  for (const body of ['[{"$appos":"Function"}]', "not json", '[{"$appos":"object","entries":[[1,2]]}]']) {
    assert.ok("error" in (await post("profiles", body)), body);
  }
  assert.equal(reached, 1);
  // A blob's part (1 MB) goes; arguments past 4 MiB aren't read, let alone parsed.
  assert.deepEqual(await post("blobPut", JSON.stringify(toWire(["note", new Uint8Array(1024 * 1024).buffer, {}]))), { result: 1024 * 1024 });
  const big = await platform(new Request("http://appos.invalid/profiles", { method: "POST", body: `["${"x".repeat(4 * 1024 * 1024)}"]` }));
  assert.equal(big.status, 413);
  assert.deepEqual(await big.json(), { error: "A platform call's arguments are at most 4 MiB; put a blob in parts." });
  assert.equal(reached, 1);
});

test("the wire between a box and its host keeps bytes, dates, undefined and odd numbers, and refuses what it can't carry", () => {
  const value = { bytes: new Uint8Array([0, 1, 255]), buffer: new Uint8Array([7]).buffer, at: new Date(5), none: undefined, nan: NaN, list: [1, "two", null], nested: { $appos: "a key of the app's own" } };
  const back = fromWire(JSON.parse(JSON.stringify(toWire(value)))) as typeof value;
  assert.deepEqual(back, value);
  assert.ok(back.buffer instanceof ArrayBuffer);
  // A date that isn't one stays one; a view of bytes that isn't a Uint8Array comes back as one, with its bytes.
  const odd = fromWire(JSON.parse(JSON.stringify(toWire([new Date(NaN), new DataView(new Uint8Array([1, 2, 3]).buffer, 1)])))) as [Date, Uint8Array];
  assert.ok(odd[0] instanceof Date && Number.isNaN(odd[0].getTime()));
  assert.deepEqual(toWire(new Date(NaN)), { $appos: "Date", time: null });
  assert.deepEqual(odd[1], new Uint8Array([2, 3]));
  for (const bad of [new Map(), () => {}, Symbol("x"), 1n, new (class Key {})()]) assert.throws(() => toWire([bad]), TypeError);
  const cycle: unknown[] = [];
  cycle.push(cycle);
  assert.throws(() => toWire(cycle), /nested past 64 levels/);
});

test("a backend that imports more of cloudflare:workers than the class fails to load, naming what it asked for", async () => {
  const code = await backend(`import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";\nexport class Doc extends DurableObject {}\nexport class Api extends WorkerEntrypoint {}`);
  const box = start(code, "Doc");
  try {
    await assert.rejects(boxedLiveWorker(box.fetch, ATTACH).rpc("read", [], OWNER), /does not provide an export named 'WorkerEntrypoint'/);
  } finally {
    await box.stop();
  }
});

test("a `$` in the class name is the name's own: the box runs that class, not one named like it", async () => {
  const code = await backend(`import { DurableObject } from "cloudflare:workers";
export class A$$B extends DurableObject { who() { return "A$$B"; } }
export class A$B extends DurableObject { who() { return "A$B"; } }`);
  const box = start(code, "A$$B");
  try {
    assert.equal(await boxedLiveWorker(box.fetch, ATTACH).rpc("who", [], OWNER), "A$$B");
  } finally {
    await box.stop();
  }
});

test("boxModules refuses a class name that would be code", () => {
  assert.throws(() => boxModules(markdown, "Doc = globalThis; export const x"), TypeError);
});

test("a box asks its host for every platform call env.appos makes, and no other", () => {
  // env.appos is source in a string (workers/cloud/runtime.ts RUNTIME: makeAppos and what it uses), so read what that
  // calls on the platform, p.<name>, leaving out a promise's or a list's own names: the same letter stands for those too.
  const runtime = readFileSync(fileURLToPath(new URL("../../workers/cloud/runtime.ts", import.meta.url)), "utf8");
  const source = runtime.slice(runtime.indexOf("const RUNTIME = String.raw`"), runtime.indexOf("const PRIMS = String.raw`"));
  const made = new Set([...source.matchAll(/\bp\.([A-Za-z_$][\w$]*)/g)].map(([, name]) => name).filter((name) => !(name in Promise.prototype) && !(name in Array.prototype)));
  assert.ok(made.size > 10, "makeAppos's platform calls weren't found: has runtime.ts moved RUNTIME?");
  assert.deepEqual([...PLATFORM_CALLS].sort(), [...made].sort());
});
