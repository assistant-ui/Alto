// appos-cli (packages/appos-cli, docs/cli.md): the package an app serves at its files' addresses, POST /cli's streamed
// answer, and the generic client end to end: installed with npm from the package, it signs in to the file with
// appOS's OAuth (a mock appOS here, with the app's fetch handler behind the file's address), sends its arguments,
// prints the lines as they come, exits with the app's code, and updates itself from the file.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cliFetch, cliInfo, cliPackage, cliResponse, clientVersion, type CliRun } from "../../packages/appos-cli/src/index";

const CLIENT = readFileSync(resolve(import.meta.dirname, "../../packages/appos-cli/src/client.mjs"), "utf8");
const work = mkdtempSync(join(tmpdir(), "appos-cli-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** The lines of an NDJSON answer. */
const lines = async (res: Response) => (await res.text()).trim().split("\n").map((l) => JSON.parse(l));
const post = (body: unknown) => new Request("https://appos.example/simon/Life.board/cli", { method: "POST", body: JSON.stringify(body) });

describe("the package", () => {
  const o = { name: "board", address: "https://appos.example/simon/Life.board/", client: CLIENT };

  it("cli.json says what to install and which version", () => {
    expect(cliInfo(o)).toEqual({ name: "@assistant-ui/appos-cli-board", version: clientVersion(CLIENT), bin: ["board"], address: "https://appos.example/simon/Life.board", tarball: "https://appos.example/simon/Life.board/cli.tgz" });
  });

  it("cli.tgz is an npm package: the client as the command, the address beside it", async () => {
    const file = join(work, "pkg.tgz");
    writeFileSync(file, await cliPackage(o));
    const dir = join(work, "pkg");
    mkdirSync(dir);
    execFileSync("tar", ["-xzf", file, "-C", dir]);
    expect(JSON.parse(readFileSync(join(dir, "package/package.json"), "utf8"))).toMatchObject({ name: "@assistant-ui/appos-cli-board", bin: { board: "cli.mjs" }, type: "module" });
    expect(readFileSync(join(dir, "package/cli.mjs"), "utf8")).toBe(CLIENT);
    expect(JSON.parse(readFileSync(join(dir, "package/appos-file.json"), "utf8"))).toEqual({ address: "https://appos.example/simon/Life.board", name: "board" });
  });

  it("refuses a name that can't be a command and an address that isn't a file's", () => {
    expect(() => cliInfo({ ...o, name: "Board!" })).toThrow();
    expect(() => cliInfo({ ...o, address: "https://appos.example/simon" })).toThrow();
    expect(() => cliInfo({ ...o, address: "https://appos.example/simon/Life?x=1" })).toThrow();
  });
});

describe("POST /cli", () => {
  it("streams the command's lines, then its exit code", async () => {
    const run: CliRun = (argv, io) => {
      io.out(`argv ${argv.join(" ")}`);
      io.err("careful");
      io.out("done");
      return 3;
    };
    const res = await cliResponse(post({ argv: ["tasks", "--mine"], cwd: "/tmp" }), run);
    expect(res.headers.get("content-type")).toBe("application/x-ndjson; charset=utf-8");
    expect(await lines(res)).toEqual([{ out: "argv tasks --mine" }, { err: "careful" }, { out: "done" }, { exit: 3 }]);
  });

  it("a command that throws says why and exits 1; one that returns nothing exits 0", async () => {
    expect(await lines(await cliResponse(post({ argv: [] }), () => { throw new Error("no such command"); }))).toEqual([{ err: "no such command" }, { exit: 1 }]);
    expect(await lines(await cliResponse(post({ argv: [] }), async () => {}))).toEqual([{ exit: 0 }]);
  });

  it("refuses a body that isn't { argv: [strings] }", async () => {
    for (const body of [null, {}, { argv: "x" }, { argv: [1] }, { argv: Array(300).fill("a") }]) expect((await cliResponse(post(body), () => 0)).status, JSON.stringify(body)).toBe(400);
  });

  it("cliFetch answers its three routes and leaves the app's others alone", async () => {
    const o = { name: "board", address: "https://appos.example/simon/Life.board", client: CLIENT, run: () => 0 };
    expect((await cliFetch(new Request("https://x/cli.json"), "/cli.json", o))!.status).toBe(200);
    expect((await cliFetch(new Request("https://x/cli.tgz"), "/cli.tgz", o))!.headers.get("content-type")).toBe("application/gzip");
    expect(await (await cliFetch(new Request("https://x/cli.tgz", { method: "HEAD" }), "/cli.tgz", o))!.text()).toBe("");
    expect((await cliFetch(new Request("https://x/cli", { method: "POST", body: '{"argv":[]}' }), "/cli", o))!.status).toBe(200);
    expect((await cliFetch(new Request("https://x/cli"), "/cli", o))!.status).toBe(405);
    expect(await cliFetch(new Request("https://x/api/board/tasks"), "/api/board/tasks", o)).toBeUndefined();
  });
});

describe("the client, installed with npm", () => {
  const FILE = "/ada/Team%20plan.board";
  let server: Server;
  let origin = "";
  let address = "";
  const seen = { authorizes: 0, refreshes: 0, registrations: [] as Record<string, unknown>[], cliJson: undefined as undefined | { version: string } };
  const codes = new Map<string, { challenge: string; resource: string; redirect: string }>();
  const access = new Set<string>();
  let refresh = "";
  let n = 0;
  let bin = "";
  const env = () => ({ ...process.env, APPOS_CLI_CONFIG_DIR: join(work, "config"), APPOS_NO_BROWSER: "1", APPOS_NO_UPDATE: "1", PATH: `${join(work, "fakebin")}:${process.env.PATH}` });
  const run: CliRun = async (argv, io) => {
    if (argv[0] === "fail") throw new Error("it failed");
    io.out(`args: ${JSON.stringify(argv)}`);
    io.err("a note");
    return argv[0] === "seven" ? 7 : 0;
  };

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://host");
      const json = (status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      const text = async () => new Response(Readable.toWeb(req) as ReadableStream).text();
      const issue = () => {
        const at = `at-${++n}`;
        access.add(at);
        refresh = `rt-${n}`;
        return { access_token: at, token_type: "Bearer", expires_in: 3600, refresh_token: refresh };
      };
      if (url.pathname === "/.well-known/oauth-authorization-server") {
        return json(200, { issuer: origin, authorization_endpoint: `${origin}/oauth/authorize`, token_endpoint: `${origin}/oauth/token`, registration_endpoint: `${origin}/oauth/register`, code_challenge_methods_supported: ["S256"] });
      }
      if (url.pathname === "/oauth/register") {
        seen.registrations.push(JSON.parse(await text()));
        return json(201, { client_id: "dcr_1" });
      }
      if (url.pathname === "/oauth/authorize") {
        seen.authorizes++;
        const q = url.searchParams;
        const code = `ac-${++n}`;
        codes.set(code, { challenge: q.get("code_challenge")!, resource: q.get("resource")!, redirect: q.get("redirect_uri")! });
        const back = new URL(q.get("redirect_uri")!);
        back.search = new URLSearchParams({ code, state: q.get("state")!, iss: origin }).toString();
        return res.writeHead(302, { location: back.href }).end();
      }
      if (url.pathname === "/oauth/token") {
        const f = new URLSearchParams(await text());
        if (f.get("grant_type") === "authorization_code") {
          const c = codes.get(f.get("code")!);
          const ok = c && c.redirect === f.get("redirect_uri") && c.resource === f.get("resource") && createHash("sha256").update(f.get("code_verifier")!).digest("base64url") === c.challenge;
          return ok ? json(200, issue()) : json(400, { error: "invalid_grant" });
        }
        seen.refreshes++;
        return f.get("refresh_token") === refresh ? json(200, issue()) : json(400, { error: "invalid_grant" });
      }
      if (url.pathname.startsWith(`${FILE}/`)) {
        // The agents' edge: a live access token for this file, then the app's fetch handler at the path inside it.
        if (!access.has((req.headers.authorization ?? "").replace(/^Bearer /, ""))) return json(401, { error: "invalid_token" });
        const path = url.pathname.slice(FILE.length);
        if (path === "/cli.json" && seen.cliJson) return json(200, { ...cliInfo({ name: "board", address, client: CLIENT }), ...seen.cliJson });
        const body = req.method === "POST" ? await text() : undefined;
        if (path === "/cli" && body?.includes('"cut"')) {
          // The app's answer ends before its exit line: a dropped connection.
          res.writeHead(200, { "content-type": "application/x-ndjson" });
          res.write(`${JSON.stringify({ out: "half" })}\n`);
          return void setTimeout(() => res.destroy(), 50);
        }
        const answer = (await cliFetch(new Request(`${origin}${url.pathname}`, { method: req.method, body }), path, { name: "board", address, client: CLIENT, run }))!;
        res.writeHead(answer.status, Object.fromEntries(answer.headers));
        return res.end(Buffer.from(await answer.arrayBuffer()));
      }
      json(404, { error: "not-found" });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    address = `${origin}${FILE}`;
    // Installed as a person would: the package from the file, with npm, into a prefix of its own.
    const tgz = join(work, "board.tgz");
    writeFileSync(tgz, await cliPackage({ name: "board", address, client: CLIENT }));
    const prefix = join(work, "global");
    execFileSync("npm", ["install", "-g", "--prefix", prefix, "--offline", "--no-audit", "--no-fund", "--loglevel=error", tgz], { stdio: "pipe" });
    bin = join(prefix, "bin/board");
    mkdirSync(join(work, "fakebin"));
    writeFileSync(join(work, "fakebin/npm"), `#!/bin/sh\necho "$@" > "${join(work, "npm-args")}"\ncp "$3" "${join(work, "installed.tgz")}"\n`, { mode: 0o755 });
  }, 60_000);
  afterAll(() => new Promise<void>((done) => server.close(() => done())));

  /** Runs the installed command; when it prints appOS's page, allows it there, as the person would. */
  const board = (...argv: string[]) =>
    new Promise<{ code: number; out: string; err: string }>((done) => {
      const child = spawn(bin, argv, { env: env() });
      let out = "";
      let err = "";
      let allowed = false;
      child.stdout.on("data", (c: Buffer) => (out += c));
      child.stderr.on("data", (c: Buffer) => {
        err += c;
        const page = /(http:\/\/127\.0\.0\.1:\d+\/oauth\/authorize\S+)/.exec(err)?.[1];
        if (page && !allowed) {
          allowed = true;
          void fetch(page, { redirect: "manual" }).then((r) => fetch(r.headers.get("location")!));
        }
      });
      child.on("close", (code) => done({ code: code ?? -1, out, err }));
    });

  it("signs in to the file on its first command, then sends its arguments and prints the app's lines and code", async () => {
    const first = await board("seven", "--mine", "a b");
    expect(first.err).toMatch(/^Allow board to use http:\/\/127\.0\.0\.1:\d+\/ada\/Team%20plan\.board on this page:\n/);
    expect(first.out).toBe('args: ["seven","--mine","a b"]\n');
    expect(first.err).toContain("a note\n");
    expect(first.code).toBe(7);
    expect(seen.registrations[0]).toMatchObject({ client_name: expect.stringMatching(/^board CLI/), appos_via: "cli", application_type: "native" });
    const again = await board("tasks");
    expect(again).toEqual({ code: 0, out: 'args: ["tasks"]\n', err: "a note\n" });
    expect(seen.authorizes).toBe(1);
  }, 30_000);

  it("a command that fails exits 1 with its reason; an answer cut off exits 75", async () => {
    expect(await board("fail")).toEqual({ code: 1, out: "", err: "it failed\n" });
    const cut = await board("cut");
    expect(cut.code).toBe(75);
    expect(cut.out).toBe("half\n");
    expect(cut.err).toBe("board: the answer was cut off. Run the command again.\n");
  }, 30_000);

  it("an access token appOS refuses is renewed with the refresh token, without asking the person again", async () => {
    access.clear();
    const before = seen.refreshes;
    expect((await board("tasks")).code).toBe(0);
    expect(seen.refreshes - before).toBe(1);
    expect(seen.authorizes).toBe(1);
  }, 30_000);

  it("updates itself: a newer cli.json, the package downloaded with its sign-in, installed from disk by npm", async () => {
    seen.cliJson = { version: "9.9.9" };
    const child = spawn(bin, [], { env: { ...env(), APPOS_CLI_UPDATE: "1" } });
    await new Promise((done) => child.on("close", done));
    expect(readFileSync(join(work, "npm-args"), "utf8").trim()).toMatch(/^install -g \S+\/board-9\.9\.9\.tgz$/);
    const got = join(work, "got");
    mkdirSync(got);
    execFileSync("tar", ["-xzf", join(work, "installed.tgz"), "-C", got]);
    expect(JSON.parse(readFileSync(join(got, "package/appos-file.json"), "utf8")).address).toBe(address);
  }, 30_000);
});
