// `appos git-credential`, git's credential helper for files' repositories (docs/oauth.md, "git"), against a mock
// appOS OAuth server: the sign-in (PKCE, loopback redirect, state and iss), the cache (0600), refresh (one at a time),
// erase, and the URLs it never sends a token to. tests/cloud/git-credential.spec.ts runs it with real git against
// the real server.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const CLI = resolve(import.meta.dirname, "../../scripts/appos.mjs");
const b64url = (b: Buffer) => b.toString("base64url");

/** The mock appOS: its OAuth endpoints, and what it was asked. */
const as = {
  issuer: "",
  registrations: [] as Record<string, unknown>[],
  authorizations: [] as URLSearchParams[],
  codes: new Map<string, { challenge: string; redirect: string; client: string; resource: string }>(),
  refresh: new Map<string, { client: string; resource: string }>(),
  tokens: 0,
  refreshes: 0,
  /** Every refresh request, refused or not: a refresh token spent twice shows here. */
  refreshAttempts: 0,
  revoked: [] as string[],
  refreshDelayMs: 0,
  /** Runs as a refresh request arrives; with refuseRefresh, appOS then refuses it. */
  onRefresh: undefined as (() => void) | undefined,
  refuseRefresh: false,
};
let server: Server;
let home: string;

function issue(client: string, resource: string) {
  const n = ++as.tokens;
  const refresh = `rt.${n}.${Math.random().toString(36).slice(2)}`;
  as.refresh.set(refresh, { client, resource });
  return { access_token: `at.${n}.${Math.random().toString(36).slice(2)}`, token_type: "Bearer", expires_in: 3600, refresh_token: refresh };
}

beforeAll(async () => {
  server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const json = (status: number, v: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(v));
    };
    const url = new URL(req.url!, as.issuer);
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return json(200, {
        issuer: as.issuer,
        authorization_endpoint: `${as.issuer}/oauth/authorize`,
        token_endpoint: `${as.issuer}/oauth/token`,
        registration_endpoint: `${as.issuer}/oauth/register`,
        revocation_endpoint: `${as.issuer}/oauth/revoke`,
        code_challenge_methods_supported: ["S256"],
      });
    }
    if (url.pathname === "/oauth/register") {
      as.registrations.push(JSON.parse(body));
      return json(201, { client_id: `dcr_${as.registrations.length}` });
    }
    const f = new URLSearchParams(body);
    if (url.pathname === "/oauth/token" && f.get("grant_type") === "authorization_code") {
      const c = as.codes.get(f.get("code")!);
      as.codes.delete(f.get("code")!);
      const verified = c && b64url(createHash("sha256").update(f.get("code_verifier") ?? "").digest()) === c.challenge;
      if (!c || !verified || c.redirect !== f.get("redirect_uri") || c.client !== f.get("client_id") || c.resource !== f.get("resource")) {
        return json(400, { error: "invalid_grant", error_description: "bad code" });
      }
      return json(200, issue(c.client, c.resource));
    }
    if (url.pathname === "/oauth/token" && f.get("grant_type") === "refresh_token") {
      as.refreshAttempts++;
      as.onRefresh?.();
      await new Promise((r) => setTimeout(r, as.refreshDelayMs));
      const r = as.refresh.get(f.get("refresh_token")!);
      if (as.refuseRefresh || !r || r.client !== f.get("client_id") || r.resource !== f.get("resource")) return json(400, { error: "invalid_grant", error_description: "This refresh token is not valid." });
      as.refresh.delete(f.get("refresh_token")!);
      as.refreshes++;
      return json(200, issue(r.client, r.resource));
    }
    if (url.pathname === "/oauth/revoke") {
      as.revoked.push(f.get("token")!);
      as.refresh.delete(f.get("token")!);
      res.writeHead(200).end();
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  as.issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "appos-git-"));
});

const host = () => new URL(as.issuer).host;
const REPO = "ada/Work stuff/engine.git";
const RESOURCE = () => `${as.issuer}/ada/Work%20stuff/engine.git`;

/** Runs the helper as git does: attributes on stdin, then a blank line. Pinned to the mock appOS unless `origin` says otherwise. */
function helper(action: string, input: Record<string, string>, env: Record<string, string> = {}, origin: string | null = as.issuer) {
  const child = spawn(process.execPath, [CLI, "git-credential", ...(origin === null ? [] : ["--origin", origin]), action], {
    env: { PATH: process.env.PATH, HOME: home, APPOS_NO_BROWSER: "1", ...env },
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d) => (stdout += d));
  child.stderr.on("data", (d) => (stderr += d));
  child.stdin.end(`${Object.entries(input).map(([k, v]) => `${k}=${v}\n`).join("")}\n`);
  const done = new Promise<{ code: number | null; stdout: string; stderr: string; out: Record<string, string> }>((r) =>
    child.on("close", (code) => r({ code, stdout, stderr, out: Object.fromEntries(stdout.trim().split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])) })),
  );
  /** The consent page's URL, once the helper prints it. */
  const page = async () => {
    for (let i = 0; i < 200; i++) {
      const m = /(http:\/\/\S+\/oauth\/authorize\?\S+)/.exec(stderr);
      if (m) return new URL(m[1]!);
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`no consent URL: ${stderr}`);
  };
  return { done, page };
}

/** The person allows it: the mock remembers a code for the request; where it sends the browser back. */
function allowed(page: URL, extra: Record<string, string> = {}) {
  const q = page.searchParams;
  as.authorizations.push(q);
  const code = `ac.${Math.random().toString(36).slice(2)}`;
  as.codes.set(code, { challenge: q.get("code_challenge")!, redirect: q.get("redirect_uri")!, client: q.get("client_id")!, resource: q.get("resource")! });
  const back = new URL(q.get("redirect_uri")!);
  for (const [k, v] of Object.entries({ code, state: q.get("state")!, iss: as.issuer, ...extra })) back.searchParams.set(k, v);
  return back;
}

/** The person allows it, and the browser lands on the redirect URI. */
const allow = (page: URL, extra: Record<string, string> = {}) => fetch(allowed(page, extra));

/**
 * The helper as git runs it over SSH: no browser, and a terminal of its own (a pseudo-terminal python3 opens, made its
 * controlling terminal), apart from the stdin and stdout git holds. `paste(text)` types a line there.
 */
function helperOnTty(action: string, input: Record<string, string>) {
  const bridge = [
    "import os, sys, fcntl, termios, select, subprocess",
    "m, s = os.openpty()",
    "def ctty():",
    "    os.setsid()",
    "    fcntl.ioctl(s, termios.TIOCSCTTY, 0)",
    "p = subprocess.Popen(sys.argv[1:], preexec_fn=ctty, pass_fds=(s,))",
    "os.close(s)",
    "while p.poll() is None:",
    "    r, _, _ = select.select([3, m], [], [], 0.05)",
    "    if 3 in r:",
    "        d = os.read(3, 4096)",
    "        if d: os.write(m, d)",
    "    if m in r:",
    "        try: os.read(m, 4096)",
    "        except OSError: pass",
    "sys.exit(p.returncode)",
  ].join("\n");
  const child = spawn("python3", ["-c", bridge, process.execPath, CLI, "git-credential", "--origin", as.issuer, action], {
    env: { PATH: process.env.PATH, HOME: home, APPOS_NO_BROWSER: "1" },
    stdio: ["pipe", "pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout!.on("data", (d) => (stdout += d));
  child.stderr!.on("data", (d) => (stderr += d));
  child.stdin!.end(`${Object.entries(input).map(([k, v]) => `${k}=${v}\n`).join("")}\n`);
  const done = new Promise<{ code: number | null; stdout: string; stderr: string }>((r) => child.on("close", (code) => r({ code, stdout, stderr })));
  const said = async (text: string) => {
    for (let i = 0; i < 200 && !stderr.includes(text); i++) await new Promise((r) => setTimeout(r, 25));
    if (!stderr.includes(text)) throw new Error(`never said ${JSON.stringify(text)}: ${stderr}`);
  };
  const page = async () => {
    await said("/oauth/authorize?");
    return new URL(/(http:\/\/\S+\/oauth\/authorize\?\S+)/.exec(stderr)![1]!);
  };
  const paste = (text: string) => (child.stdio[3] as NodeJS.WritableStream).write(`${text}\n`);
  return { done, page, paste, said, stderr: () => stderr };
}

async function signIn(path = REPO) {
  const run = helper("get", { protocol: "http", host: host(), path });
  const res = await allow(await run.page());
  expect(res.status).toBe(200);
  return run.done;
}

const cacheFiles = () => readdirSync(join(home, ".config/appos/git")).filter((f) => f.endsWith(".json") && f !== "clients.json");
const cacheEntry = () => JSON.parse(readFileSync(join(home, ".config/appos/git", cacheFiles()[0]!), "utf8"));

describe("get", () => {
  it("signs in to the one file: PKCE S256, a loopback redirect, the repository as resource; git gets the token as the password", async () => {
    const got = await signIn();
    expect(got.code).toBe(0);
    expect(got.out.username).toBe("appos");
    expect(got.out.password).toMatch(/^at\./);
    expect(Number(got.out.password_expiry_utc)).toBeGreaterThan(Date.now() / 1000 + 3500);
    const q = as.authorizations.at(-1)!;
    expect(Object.fromEntries(q)).toMatchObject({ response_type: "code", code_challenge_method: "S256", resource: RESOURCE(), client_id: `dcr_${as.registrations.length}` });
    expect(q.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    // It registered itself as git: native, loopback, public.
    expect(as.registrations.at(-1)).toMatchObject({ appos_via: "git", application_type: "native", redirect_uris: ["http://127.0.0.1/callback"], token_endpoint_auth_method: "none" });
    expect(as.registrations.at(-1)!.client_name).toMatch(/^git/);
    // Tokens are its own to read, and never printed.
    const dir = join(home, ".config/appos/git");
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    for (const f of readdirSync(dir)) expect(statSync(join(dir, f)).mode & 0o777, f).toBe(0o600);
    expect(got.stderr).not.toContain(got.out.password);
    expect(got.stderr).not.toContain(cacheEntry().refresh_token);
    expect(cacheEntry()).toMatchObject({ resource: RESOURCE(), issuer: as.issuer, access_token: got.out.password });
  });

  it("answers from its cache, registers once per appOS, and keeps one file's tokens apart from another's", async () => {
    const first = await signIn();
    const registered = as.registrations.length;
    const tokens = as.tokens;
    const again = await helper("get", { protocol: "http", host: host(), path: REPO }).done;
    expect(again.out.password).toBe(first.out.password);
    expect(as.tokens).toBe(tokens);
    const other = await signIn("ada/other.git");
    expect(other.out.password).not.toBe(first.out.password);
    expect(as.registrations.length).toBe(registered);
    expect(cacheFiles()).toHaveLength(2);
  });

  it("refreshes a token about to run out, rotating the refresh token; two gits at once refresh once", async () => {
    const first = await signIn();
    const soon = (left: number) => writeFileSync(join(home, ".config/appos/git", cacheFiles()[0]!), JSON.stringify({ ...cacheEntry(), expires_at: Date.now() + left }));
    soon(60_000);
    const before = cacheEntry().refresh_token;
    const refreshes = as.refreshes;
    const got = await helper("get", { protocol: "http", host: host(), path: REPO }).done;
    expect(got.out.password).not.toBe(first.out.password);
    expect(got.stderr).toBe("");
    expect(as.refreshes).toBe(refreshes + 1);
    expect(cacheEntry().refresh_token).not.toBe(before);
    // appOS takes a refresh token once, and a second use ends the grant: the lock keeps it to one.
    soon(0);
    as.refreshDelayMs = 300;
    const runs = await Promise.all([1, 2, 3].map(() => helper("get", { protocol: "http", host: host(), path: REPO }).done));
    as.refreshDelayMs = 0;
    expect(as.refreshes).toBe(refreshes + 2);
    expect(new Set(runs.map((r) => r.out.password)).size).toBe(1);
    expect(runs.every((r) => r.code === 0)).toBe(true);
  });

  it("a refresh appOS refuses (the grant ended) signs in again", async () => {
    await signIn();
    const e = cacheEntry();
    as.refresh.delete(e.refresh_token);
    writeFileSync(join(home, ".config/appos/git", cacheFiles()[0]!), JSON.stringify({ ...e, expires_at: 0 }));
    const run = helper("get", { protocol: "http", host: host(), path: REPO });
    await allow(await run.page());
    const got = await run.done;
    expect(got.code).toBe(0);
    expect(got.stderr).toContain("has ended (This refresh token is not valid.)");
    expect(got.out.password).not.toBe(e.access_token);
  });
});

describe("the lock", () => {
  const store = () => join(home, ".config/appos/git");
  const lockOf = () => join(store(), `${cacheFiles()[0]}.lock`);
  const expire = () => writeFileSync(join(store(), cacheFiles()[0]!), JSON.stringify({ ...cacheEntry(), expires_at: 0 }));
  const exited = (child: ReturnType<typeof spawn>) => new Promise<void>((r) => (child.exitCode !== null ? r() : child.once("exit", () => r())));
  const get = () => helper("get", { protocol: "http", host: host(), path: REPO });

  it("a live holder is never taken over, however long it holds the lock; once it's gone, one git takes over", async () => {
    await signIn();
    expire();
    const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"]);
    try {
      writeFileSync(lockOf(), `${holder.pid} held\n`);
      // Half an hour old: far past any sign-in, but its process is alive.
      const old = (Date.now() - 30 * 60_000) / 1000;
      utimesSync(lockOf(), old, old);
      const attempts = as.refreshAttempts;
      const run = get();
      await new Promise((r) => setTimeout(r, 1500));
      expect(readFileSync(lockOf(), "utf8")).toBe(`${holder.pid} held\n`);
      expect(as.refreshAttempts).toBe(attempts);
      holder.kill("SIGKILL");
      await exited(holder);
      const got = await run.done;
      expect(got).toMatchObject({ code: 0, stderr: "" });
      expect(as.refreshAttempts).toBe(attempts + 1);
      expect(existsSync(lockOf())).toBe(false);
    } finally {
      holder.kill("SIGKILL");
    }
  });

  it("a dead holder's lock: gits that all find it at once take it over once and spend the refresh token once", async () => {
    await signIn();
    for (let round = 0; round < 3; round++) {
      expire();
      const dead = spawn(process.execPath, ["-e", ""]);
      await exited(dead);
      writeFileSync(lockOf(), `${dead.pid} gone\n`);
      as.refreshDelayMs = 200;
      const attempts = as.refreshAttempts;
      const runs = await Promise.all([1, 2, 3, 4, 5].map(() => get().done));
      as.refreshDelayMs = 0;
      expect(as.refreshAttempts, `round ${round}`).toBe(attempts + 1);
      for (const r of runs) expect(r).toMatchObject({ code: 0, stderr: "" });
      expect(new Set(runs.map((r) => r.out.password)).size).toBe(1);
      expect(readdirSync(store()).filter((f) => f.endsWith(".lock") || f.endsWith(".stale"))).toEqual([]);
    }
  });

  it("a refused refresh keeps the newer tokens another git got meanwhile, and asks nobody", async () => {
    await signIn();
    expire();
    const file = join(store(), cacheFiles()[0]!);
    const theirs = { ...cacheEntry(), access_token: "at.theirs", refresh_token: "rt.theirs", expires_at: Date.now() + 3600_000 };
    as.onRefresh = () => writeFileSync(file, JSON.stringify(theirs));
    as.refuseRefresh = true;
    try {
      const got = await get().done;
      expect(got.code).toBe(0);
      expect(got.out.password).toBe("at.theirs");
      expect(got.stderr).not.toContain("/oauth/authorize");
      expect(cacheEntry()).toMatchObject({ access_token: "at.theirs", refresh_token: "rt.theirs" });
    } finally {
      as.onRefresh = undefined;
      as.refuseRefresh = false;
    }
  });
});

describe("the redirect", () => {
  it("ignores a request without the sign-in's state, and refuses another issuer", async () => {
    const run = helper("get", { protocol: "http", host: host(), path: REPO });
    const page = await run.page();
    const stray = new URL(page.searchParams.get("redirect_uri")!);
    stray.search = new URLSearchParams({ code: "ac.x", state: "guess", iss: as.issuer }).toString();
    expect((await fetch(stray)).status).toBe(400);
    expect((await allow(page, { iss: "http://127.0.0.1:1" })).status).toBe(400);
    const got = await run.done;
    expect(got.code).toBe(1);
    expect(got.stdout).toBe("");
    expect(got.stderr).toContain("came back from http://127.0.0.1:1");
  });

  it("over SSH, the address the browser ends on is pasted in the terminal; anything else is said so and asked again", async () => {
    const run = helperOnTty("get", { protocol: "http", host: host(), path: REPO });
    const page = await run.page();
    await run.said("paste the address it ends on here");
    // Something else, then another sign-in's answer: neither counts.
    run.paste("https://example.com/");
    await run.said("That isn't the address appOS sent your browser to");
    const back = allowed(page);
    const stray = new URL(back);
    stray.searchParams.set("state", "guess");
    run.paste(stray.href);
    await run.said("This isn't the sign-in git is waiting for.");
    run.paste(back.href);
    const got = await run.done;
    expect(got.code, got.stderr).toBe(0);
    expect(got.stdout).toMatch(/^username=appos\npassword=at\./);
    expect(cacheEntry()).toMatchObject({ resource: RESOURCE(), access_token: /^at\./ });
  });

  it("over SSH, a forwarded loopback still works, and the terminal is let go", async () => {
    const run = helperOnTty("get", { protocol: "http", host: host(), path: REPO });
    const page = await run.page();
    await run.said("paste the address it ends on here");
    expect((await allow(page)).status).toBe(200);
    expect((await run.done).code).toBe(0);
  });

  it("the person's Deny ends it, and nothing is kept", async () => {
    const run = helper("get", { protocol: "http", host: host(), path: REPO });
    const page = await run.page();
    const back = new URL(page.searchParams.get("redirect_uri")!);
    back.search = new URLSearchParams({ error: "access_denied", error_description: "The person declined.", state: page.searchParams.get("state")!, iss: as.issuer }).toString();
    expect((await fetch(back)).status).toBe(200);
    const got = await run.done;
    expect(got.code).toBe(1);
    expect(got.stdout).toBe("");
    expect(got.stderr).toContain("The person declined.");
    expect(cacheFiles()).toEqual([]);
  });
});

describe("erase", () => {
  it("drops the token git was refused and tells appOS; another helper's token, or a replaced one, leaves it alone", async () => {
    const got = await signIn();
    const e = cacheEntry();
    await helper("erase", { protocol: "http", host: host(), path: REPO, username: "appos", password: "someone-elses" }).done;
    expect(cacheEntry().access_token).toBe(e.access_token);
    await helper("erase", { protocol: "http", host: host(), path: REPO, username: "appos", password: got.out.password }).done;
    expect(cacheFiles()).toEqual([]);
    expect(as.revoked).toContain(e.refresh_token);
  });

  it("a token that ran out mid-operation goes, its refresh token stays", async () => {
    await signIn();
    const e = cacheEntry();
    writeFileSync(join(home, ".config/appos/git", cacheFiles()[0]!), JSON.stringify({ ...e, expires_at: Date.now() - 1000 }));
    await helper("erase", { protocol: "http", host: host(), path: REPO, password: e.access_token }).done;
    expect(cacheEntry()).toMatchObject({ access_token: "", refresh_token: e.refresh_token });
    const got = await helper("get", { protocol: "http", host: host(), path: REPO }).done;
    expect(got.out.password).toMatch(/^at\./);
    expect(got.stderr).toBe("");
  });

  it("without a password (git credential reject), everything for the repository goes", async () => {
    await signIn();
    const e = cacheEntry();
    await helper("erase", { protocol: "http", host: host(), path: REPO }).done;
    expect(cacheFiles()).toEqual([]);
    expect(as.revoked).toContain(e.refresh_token);
  });
});

describe("what it never signs in to", () => {
  it("any host but its own appOS: nothing fetched, registered or opened there, for get and erase alike", async () => {
    // Another appOS-like server, which must hear nothing.
    let asked = 0;
    const other = createServer((_req, res) => {
      asked++;
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
    const otherHost = `127.0.0.1:${(other.address() as AddressInfo).port}`;
    try {
      const registered = as.registrations.length;
      for (const action of ["get", "erase"]) {
        const got = await helper(action, { protocol: "http", host: otherHost, path: REPO, password: "x" }).done;
        expect(got, action).toMatchObject({ code: 0, stdout: "", stderr: "" });
      }
      expect((await helper("get", { protocol: "https", host: "github.com", path: "ada/engine.git" }).done).stdout).toBe("");
      expect(asked).toBe(0);
      expect(as.registrations.length).toBe(registered);
    } finally {
      other.close();
    }
  });

  it("refuses to run without one appOS origin, or with plain http to another machine", async () => {
    for (const origin of [null, "https://appos.example/ada", "http://appos.example", "appos.example"]) {
      const got = await helper("get", { protocol: "https", host: "appos.example", path: REPO }, {}, origin).done;
      expect(got.code, String(origin)).toBe(1);
      expect(got.stdout).toBe("");
      expect(got.stderr).toContain("needs --origin <appOS origin>");
    }
    // An origin with git's trailing slash is that origin.
    expect((await helper("store", { protocol: "https", host: "appos.example", path: REPO }, {}, "https://appos.example/").done).code).toBe(0);
  });

  it("another protocol, a URL with no repository path, or no path at all: no token", async () => {
    const tokens = as.tokens;
    expect((await helper("get", { protocol: "ftp", host: host(), path: REPO }).done).stdout).toBe("");
    expect((await helper("get", { protocol: "http", host: host(), path: "ada" }).done).stdout).toBe("");
    const nopath = await helper("get", { protocol: "http", host: host() }).done;
    expect(nopath.stdout).toBe("");
    expect(nopath.stderr).toContain(`appos git-setup ${as.issuer}, which sets credential.useHttpPath`);
    expect(as.tokens).toBe(tokens);
  });

  it("store keeps nothing of what git hands over", async () => {
    const got = await helper("store", { protocol: "https", host: "appos.example", path: REPO, username: "x", password: "csg_secret" }).done;
    expect(got.code).toBe(0);
    expect(() => readdirSync(join(home, ".config/appos/git"))).toThrow();
  });
});

describe("appos git-setup", () => {
  /** Setup on a machine whose only config is in `home` (no system config), run in `cwd`. */
  const machine = () => {
    const env = { ...process.env, HOME: home, GIT_CONFIG_GLOBAL: join(home, ".gitconfig"), GIT_CONFIG_NOSYSTEM: "1" };
    const setup = (cwd = home) => spawnSync(process.execPath, [CLI, "git-setup", "https://appos.example"], { env, cwd, encoding: "utf8" });
    const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { env, cwd, encoding: "utf8" });
    const get = (key: string) => git(home, "config", "--global", "--get-all", key).split("\n").slice(0, -1);
    return { env, setup, git, get };
  };

  it("points git at the helper pinned to one appOS, with the path, its list cleared first; again replaces it", async () => {
    const { env, setup, get } = machine();
    const first = setup();
    expect(first.stdout).toContain("https://appos.example");
    expect(first.stderr).toBe("");
    setup();
    const helpers = get("credential.https://appos.example.helper");
    expect(helpers).toHaveLength(2);
    expect(helpers[0]).toBe("");
    expect(helpers[1]).toMatch(/^!'.+node(\.exe)?' '.+appos\.mjs' git-credential --origin 'https:\/\/appos\.example'$/);
    expect(get("credential.https://appos.example.usehttppath")).toEqual(["true"]);
    expect(() => execFileSync(process.execPath, [CLI, "git-setup", "http://appos.example"], { env, stdio: "pipe" })).toThrow(/https/);
  });

  it("a keychain helper set after appOS's section: run again, the section moves last and git skips the keychain for appOS", async () => {
    const { setup, git, get } = machine();
    setup();
    // Set later, as `git config --global credential.helper osxkeychain` does: a [credential] section after appOS's.
    git(home, "config", "--global", "credential.helper", "osxkeychain");
    const listFor = () => git(home, "config", "--get-urlmatch", "credential.helper", "https://appos.example/ada/engine.git");
    setup();
    const text = readFileSync(join(home, ".gitconfig"), "utf8");
    expect(text.indexOf('[credential "https://appos.example"]')).toBeGreaterThan(text.indexOf("helper = osxkeychain"));
    // git's own list for appOS's URLs ends with appOS's helper, cleared before it.
    expect(listFor()).toMatch(/git-credential --origin/);
    expect(get("credential.helper")).toEqual(["osxkeychain"]);
  });

  it("warns about a helper git runs after appOS's, such as a repository's own", async () => {
    const { setup, git } = machine();
    const repo = mkdtempSync(join(tmpdir(), "appos-git-repo-"));
    git(repo, "init", "-q");
    git(repo, "config", "credential.helper", "store");
    const got = setup(repo);
    expect(got.status).toBe(0);
    expect(got.stderr).toContain('git also runs the credential helper "store" (local config)');
    expect(got.stderr).toContain("It gets git's store, with appOS's token");
    // A helper only for another host is no concern.
    git(repo, "config", "--unset", "credential.helper");
    git(repo, "config", "credential.https://github.com.helper", "store");
    expect(setup(repo).stderr).toBe("");
  });
});
