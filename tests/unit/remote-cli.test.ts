// An app's CLI at its files' addresses (dashboard/cli.ts, docs/cli.md): `<address>/cli.tgz` with the address baked in,
// `<address>/cli.json`, decided by the URL alone. The served package installs with npm and knows its address.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { BundleBuilder } from "wbn";
import { cliAnswer, forgetCliCache, parseCliPath, type Assets } from "../../dashboard/cli";
import { gunzip, readPackage } from "../../src/lib/npm-tarball";

const ORIGIN = "https://appos.example";
const DID = "did:web:example.com:apps:board";
const work = mkdtempSync(join(tmpdir(), "remote-cli-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** The CLI package: one command that prints the address appOS baked into it. */
function cliPackage(version = "0.1.0-1764000000"): Uint8Array {
  const dir = join(work, `pkg-${version}`, "package");
  mkdirSync(join(dir, "bin"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "@acme/board", version, type: "module", bin: { board: "bin/board.js" } }));
  writeFileSync(
    join(dir, "bin/board.js"),
    `#!/usr/bin/env node\nimport { readFileSync } from "node:fs";\nconsole.log(JSON.parse(readFileSync(new URL("../appos-file.json", import.meta.url), "utf8")).address);\n`,
    { mode: 0o755 },
  );
  const out = join(work, `cli-${version}.tgz`);
  execFileSync("tar", ["-czf", out, "-C", join(dir, ".."), "package"], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
  return new Uint8Array(readFileSync(out));
}

function bundle(appos: Record<string, unknown>, files: Record<string, Uint8Array> = {}): Uint8Array {
  const b = new BundleBuilder("b2");
  b.setPrimaryURL("/index.html");
  const add = (path: string, type: string, body: Uint8Array) => b.addExchange(path, 200, { "Content-Type": type }, body);
  add("/index.html", "text/html", new TextEncoder().encode('<link rel="manifest" href="/manifest.webmanifest">'));
  add("/manifest.webmanifest", "application/manifest+json", new TextEncoder().encode(JSON.stringify({ name: "Board", version: "0.0.9", appos: { did: DID, ...appos } })));
  for (const [path, body] of Object.entries(files)) add(path, "application/gzip", body);
  return b.createBundle();
}

/** The dashboard's static files: the catalog and the store's bundles. */
function assets(files: Record<string, Uint8Array | object>): Assets & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    async fetch(request: Request) {
      const path = new URL(request.url).pathname;
      reads.push(path);
      const file = files[path];
      if (!file) return new Response("<!doctype html>", { headers: { "content-type": "text/html" } });
      return file instanceof Uint8Array ? new Response(file as BodyInit) : Response.json(file);
    },
  };
}

const catalog = (extension = "board") => ({ apps: [{ id: DID, name: "Board", bundle: "board/board.swbn", extension }] });
const store = (wbn: Uint8Array, extension = "board") => assets({ "/apps/catalog.json": catalog(extension), "/apps/board/board.swbn": wbn });
const get = (path: string, init?: RequestInit) => new Request(`${ORIGIN}${path}`, init);

beforeEach(() => forgetCliCache());

describe("parseCliPath", () => {
  it("takes an address with an extension, then cli.tgz or cli.json", () => {
    expect(parseCliPath("/simon/Work/Q4%20plan.board/cli.tgz")).toEqual({ address: "/simon/Work/Q4%20plan.board", extension: "board", file: "cli.tgz" });
    expect(parseCliPath("/simon/Life.Board/cli.json")).toEqual({ address: "/simon/Life.Board", extension: "board", file: "cli.json" });
  });

  it("refuses anything else", () => {
    for (const p of ["/simon/Life/cli.tgz", "/simon/cli.tgz", "/simon/Life.board/cli.zip", "/simon/Life.board/x/cli.txt", "/api/x.board/cli.tgz", "/Simon/Life.board/cli.tgz", "/simon/../x.board/cli.tgz", "/simon/Life.board/"]) {
      expect(parseCliPath(p), p).toBeUndefined();
    }
  });
});

describe("cliAnswer", () => {
  const wbn = bundle({ extension: "board", cli: "cli.tgz" }, { "/cli.tgz": cliPackage() });

  it("cli.json says what the package is and where it is", async () => {
    const res = (await cliAnswer(get("/simon/Work/Q4%20plan.board/cli.json"), store(wbn)))!;
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(await res.json()).toEqual({
      name: "@acme/board",
      version: "0.1.0-1764000000",
      bin: ["board"],
      address: `${ORIGIN}/simon/Work/Q4%20plan.board`,
      tarball: `${ORIGIN}/simon/Work/Q4%20plan.board/cli.tgz`,
    });
  });

  it("cli.tgz carries the address and the app, and installs with npm as a command that knows them", async () => {
    const res = (await cliAnswer(get("/simon/Life.board/cli.tgz"), store(wbn)))!;
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/gzip");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="board-0.1.0-1764000000.tgz"');
    const tgz = new Uint8Array(await res.arrayBuffer());
    expect(readPackage(await gunzip(tgz)).name).toBe("@acme/board");
    const file = join(work, "served.tgz");
    writeFileSync(file, tgz);
    const prefix = join(work, "global");
    execFileSync("npm", ["install", "-g", "--prefix", prefix, "--offline", "--no-audit", "--no-fund", "--loglevel=error", file], { stdio: "pipe" });
    const installed = join(prefix, "lib/node_modules/@acme/board");
    expect(JSON.parse(readFileSync(join(installed, "appos-file.json"), "utf8"))).toEqual({ address: `${ORIGIN}/simon/Life.board`, app: DID });
    expect(execFileSync(join(prefix, "bin/board"), { encoding: "utf8" }).trim()).toBe(`${ORIGIN}/simon/Life.board`);
  }, 60_000);

  it("answers HEAD without a body, and refuses other methods", async () => {
    const head = (await cliAnswer(get("/simon/Life.board/cli.tgz", { method: "HEAD" }), store(wbn)))!;
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    const post = (await cliAnswer(get("/simon/Life.board/cli.json", { method: "POST" }), store(wbn)))!;
    expect(post.status).toBe(405);
  });

  it("depends on the URL alone: any address with the extension gets the CLI, and no file is looked up", async () => {
    const files = store(wbn);
    const a = await (await cliAnswer(get("/nobody/No%20such%20file.board/cli.json"), files))!.json();
    expect(a.address).toBe(`${ORIGIN}/nobody/No%20such%20file.board`);
    expect(files.reads.every((p) => p === "/apps/catalog.json" || p === "/apps/board/board.swbn")).toBe(true);
  });

  it("leaves the address alone when no store app has its extension", async () => {
    expect(await cliAnswer(get("/simon/Notes.md/cli.tgz"), store(wbn))).toBeNull();
    expect(await cliAnswer(get("/simon/Life/cli.tgz"), store(wbn))).toBeNull();
    expect(await cliAnswer(get("/simon/Life.board/mcp"), store(wbn))).toBeNull();
  });

  it("answers 404 no-cli for an app whose newest build ships none, or whose manifest has another extension", async () => {
    const none = (await cliAnswer(get("/simon/Life.board/cli.tgz"), store(bundle({ extension: "board" }))))!;
    expect(none.status).toBe(404);
    expect(none.headers.get("access-control-allow-origin")).toBe("*");
    expect(none.headers.get("cache-control")).toBe("no-cache");
    expect((await none.json()).error).toBe("no-cli");
    forgetCliCache();
    const other = (await cliAnswer(get("/simon/Life.board/cli.tgz"), store(bundle({ extension: "task", cli: "cli.tgz" }, { "/cli.tgz": cliPackage() }))))!;
    expect(other.status).toBe(404);
  });

  it("answers 500 bad-cli for a package that isn't a CLI", async () => {
    const res = (await cliAnswer(get("/simon/Life.board/cli.json"), store(bundle({ extension: "board", cli: "cli.tgz" }, { "/cli.tgz": new TextEncoder().encode("nope") }))))!;
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("bad-cli");
  });
});
