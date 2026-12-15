// node --test packages/host-kit/box.test.ts
// A LiveWorker in a box (box.ts): boxModules run in a Node process of their own, started in the box's folder, as a
// sandbox starts them, and boxedLiveWorker's calls into it. The walls are the sandbox's, and its tests prove them.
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
const { boxModules, boxedLiveWorker } = await import("./box.ts");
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

// Runs a box's main module and hands it requests, one at a time, as lines on stdin: what a sandbox's runner does,
// without its walls.
const RUNNER = `import { createInterface } from "node:readline";
const [main, env] = process.argv.slice(2);
const { default: handler } = await import(main);
for await (const line of createInterface({ input: process.stdin })) {
  const m = JSON.parse(line);
  const response = await handler.fetch(new Request(m.url, { method: m.method, headers: m.headers, body: m.body === null ? null : Buffer.from(m.body, "base64") }), JSON.parse(env));
  const body = Buffer.from(await response.arrayBuffer()).toString("base64");
  process.stdout.write(JSON.stringify({ id: m.id, status: response.status, headers: [...response.headers], body }) + "\\n");
}`;
const runner = join(root, "runner.mjs");
writeFileSync(runner, RUNNER);

let boxes = 0;
/** boxModules for className out of code, started in files (a folder of its own unless given). */
function start(code: string, className: string, { files = join(root, `files-${++boxes}`), env = {} }: { files?: string; env?: Record<string, string> } = {}) {
  const { modules, mainModule } = boxModules(code, className);
  const dir = join(root, `code-${++boxes}`);
  for (const [path, source] of Object.entries(modules)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), source);
  }
  mkdirSync(files, { recursive: true });
  const child = spawn(process.execPath, [runner, pathToFileURL(join(dir, mainModule)).href, JSON.stringify(env)], { cwd: files, stdio: ["pipe", "pipe", "pipe"] });
  running.add(child);
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (s: string) => (stderr += s));
  const waiting = new Map<number, { ok: (r: Response) => void; no: (e: Error) => void }>();
  child.on("exit", () => {
    running.delete(child);
    for (const w of waiting.values()) w.no(new Error(`the box exited: ${stderr}`));
    waiting.clear();
  });
  createInterface({ input: child.stdout }).on("line", (line) => {
    const m = JSON.parse(line) as { id: number; status: number; headers: [string, string][]; body: string };
    const body = Buffer.from(m.body, "base64");
    waiting.get(m.id)?.ok(new Response(m.status === 204 ? null : body, { status: m.status, headers: m.headers }));
    waiting.delete(m.id);
  });
  let ids = 0;
  const fetch = async (request: Request) => {
    const id = ++ids;
    const body = request.body === null ? null : Buffer.from(await request.arrayBuffer()).toString("base64");
    const answer = new Promise<Response>((ok, no) => waiting.set(id, { ok, no }));
    child.stdin.write(JSON.stringify({ id, url: request.url, method: request.method, headers: [...request.headers], body }) + "\n");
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

test("the class's env is the env the host gave the box, and env.appos's platform calls say they aren't here yet", async () => {
  const box = start(await backend(ECHO), "Echo", { env: { SECRET: "the app's own" } });
  try {
    const echo = boxedLiveWorker(box.fetch, { ...ATTACH, instance: { ...ATTACH.instance, className: "Echo" } });
    assert.equal(await echo.rpc("secret", [], OWNER), "the app's own");
    await assert.rejects(echo.rpc("profiles", [], OWNER), { message: "unsupported: this host doesn't give a LiveWorker the platform's profiles yet." });
  } finally {
    await box.stop();
  }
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
