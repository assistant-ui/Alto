import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { bundleSource, hostCommand, hostOrigin, signedInHosts } from "./host.js";

const home = mkdtempSync(join(tmpdir(), "appos-host-"));
after(() => rmSync(home, { recursive: true, force: true }));
process.env.XDG_CONFIG_HOME = home;
process.env.APPOS_CONFIG_DIR = join(home, "config");
const HOST = "https://home.example";
const BAKEOFF = "did:web:apps.example:apps:bakeoff";

/**
 * A personal host as a CLI sees it: its own provider (no protected-resource document), the device grant with `scope`,
 * and the host actions, each checking the bearer it issued. `approve` is the person on the host's page.
 */
function fakeHost() {
  const seen: { method: string; path: string; auth: string | null; body?: string }[] = [];
  let pending: { scope: string; approved: boolean } | undefined;
  const kept = new Set<string>();
  const ACCESS = "access-for-nom";
  const fetcher = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const auth = new Headers(init.headers).get("authorization");
    const body = typeof init.body === "string" || init.body instanceof URLSearchParams ? String(init.body) : init.body ? `<${(init.body as Uint8Array).byteLength} bytes>` : undefined;
    seen.push({ method: init.method ?? "GET", path: url.pathname, auth, ...(body && { body }) });
    if (url.origin === "https://store.example") return new Response(new Uint8Array([1, 2, 3]));
    if (url.pathname === "/.well-known/oauth-protected-resource") return new Response("no", { status: 404 });
    if (url.pathname === "/api/auth/device/code") {
      pending = { scope: new URLSearchParams(String(init.body)).get("scope") ?? "", approved: false };
      return Response.json({ device_code: "dc", user_code: "BCDF-GHJK", verification_uri: `${HOST}/appos-host/device`, verification_uri_complete: `${HOST}/appos-host/device?user_code=BCDF-GHJK`, expires_in: 600, interval: 0 });
    }
    if (url.pathname === "/api/auth/device/token") {
      const form = new URLSearchParams(String(init.body));
      if (form.get("grant_type") === "refresh_token") return Response.json({ access_token: ACCESS, refresh_token: "r2", token_type: "Bearer", expires_in: 600 });
      // The person approves on the host's page while the CLI waits: pending once, then approved.
      if (pending && !pending.approved) {
        pending.approved = true;
        return Response.json({ error: "authorization_pending" }, { status: 400 });
      }
      return Response.json({ access_token: ACCESS, refresh_token: "r1", token_type: "Bearer", expires_in: 600 });
    }
    if (url.pathname === "/api/auth/device/revoke") return new Response(null, { status: 200 });
    if (url.pathname === "/api/auth/oauth2/userinfo") return Response.json({ sub: "u_simon", name: "Simon" });
    if (auth !== `Bearer ${ACCESS}`) return Response.json({ error: "bad-token", message: "Sign in again." }, { status: 401 });
    if (url.pathname === "/api/cloud/cli/host/apps") return Response.json({ apps: [{ did: "did:web:apps.example:apps:board", version: "1.0.0", classes: ["Board"] }, { did: "nope" }] });
    if (url.pathname === "/api/cloud/cli/host/bundles") {
      kept.add(BAKEOFF);
      return Response.json({ did: BAKEOFF, hash: "ab".repeat(64), version: "0.0.9", build: 9 });
    }
    if (url.pathname === "/api/cloud/cli/host/files") {
      const asked = JSON.parse(String(init.body)) as { app: string };
      if (asked.app !== "did:web:apps.example:apps:board" && !kept.has(asked.app)) return Response.json({ error: "bundle-unknown", message: "Send this bundle first.", hash: "x" }, { status: 409 });
      const name = asked.app === BAKEOFF ? "Bakeoff" : "Board";
      return Response.json({ id: `home.example-${name}-k1`, app: asked.app, name, ...(name === "Bakeoff" && { home: true }) }, { status: 201 });
    }
    return Response.json({ error: "not-found" }, { status: 404 });
  }) as typeof fetch;
  return { seen, fetcher, scope: () => pending?.scope };
}

const io = () => {
  const lines: string[] = [];
  const errs: string[] = [];
  return { lines, errs, io: { out: (t: string) => void lines.push(t), err: (t: string) => void errs.push(t) } };
};

test("what was typed as a host, and as an app's bundle", () => {
  assert.equal(hostOrigin("home.example.com"), "https://home.example.com");
  assert.equal(hostOrigin("https://home.example.com/x"), "https://home.example.com");
  assert.equal(hostOrigin("http://localhost:8789"), "http://localhost:8789");
  assert.throws(() => hostOrigin("http://home.example.com"), /https/);
  assert.throws(() => hostOrigin(undefined), /Name the host/);
  assert.deepEqual(bundleSource("https://app-os.example/?install=/apps/bakeoff/bakeoff.swbn"), { url: "https://app-os.example/apps/bakeoff/bakeoff.swbn" });
  assert.deepEqual(bundleSource("https://store.example/b.swbn"), { url: "https://store.example/b.swbn" });
  assert.deepEqual(bundleSource("./x.swbn"), { file: "./x.swbn" });
  assert.equal(bundleSource("bakeoff"), undefined);
  assert.equal(bundleSource(BAKEOFF), undefined);
});

test("signed out, a host action says how to sign in and asks the host for no action", async () => {
  const host = fakeHost();
  const out = io();
  await assert.rejects(hostCommand("host", ["apps", "home.example"], out.io, { fetch: host.fetcher }), /appos host login https:\/\/home.example/);
  assert.ok(!host.seen.some((s) => s.path.startsWith("/api/cloud/cli/host/")));
});

test("login asks for exactly the host actions, shows the approve link, keeps the sign-in; then apps, new (sending the bundle first) and logout", async () => {
  const host = fakeHost();
  const deps = { fetch: host.fetcher, sleep: async () => {}, site: "https://app-os.example" };
  const login = io();
  assert.equal(await hostCommand("host", ["login", "home.example"], login.io, deps), 0);
  assert.equal(host.scope(), "openid profile offline_access apps:list files:create");
  assert.match(login.lines[0]!, /^Open https:\/\/home\.example\/appos-host\/device\?user_code=BCDF-GHJK and approve the code BCDF-GHJK \(apps:list, files:create\)/);
  assert.equal(login.lines[1], "Signed in to https://home.example for apps:list, files:create.");
  assert.deepEqual(signedInHosts(), [HOST]);
  // The sign-in is kept as aui-auth keeps every login, and never printed.
  assert.ok(!login.lines.join("\n").includes("access-for-nom"));

  const apps = io();
  assert.equal(await hostCommand("host", ["apps", "home.example", "--json"], apps.io, deps), 0);
  assert.deepEqual(JSON.parse(apps.lines[0]!), { apps: [{ did: "did:web:apps.example:apps:board", version: "1.0.0", classes: ["Board"] }] });

  // By name, an app the host keeps.
  const board = io();
  assert.equal(await hostCommand("host", ["new", "home.example", "board"], board.io, deps), 0);
  assert.equal(board.lines[0], "Made home.example-Board-k1 on https://home.example. Open it: https://app-os.example/apps/home.example-Board-k1");
  // An app the host has never run, by name or DID: it says to give the bundle.
  await assert.rejects(hostCommand("host", ["new", "home.example", "bakeoff"], io().io, deps), /keeps no app called bakeoff/);
  await assert.rejects(hostCommand("host", ["new", "home.example", BAKEOFF], io().io, deps), /has no build of did:web:apps.example:apps:bakeoff/);
  // Its bundle, by an install link: fetched, sent to the host, then the file made on that build.
  const made = io();
  host.seen.length = 0;
  assert.equal(await hostCommand("host", ["new", "home.example", "https://store.example/?install=/apps/bakeoff/bakeoff.swbn", "--json"], made.io, deps), 0);
  assert.deepEqual(JSON.parse(made.lines[0]!), { id: "home.example-Bakeoff-k1", app: BAKEOFF, name: "Bakeoff", home: true, link: "https://app-os.example/apps/home.example-Bakeoff-k1" });
  assert.deepEqual(
    host.seen.filter((s) => s.path.startsWith("/api/cloud") || s.path.startsWith("/apps")).map((s) => [s.method, s.path, s.body]),
    [
      ["GET", "/apps/bakeoff/bakeoff.swbn", undefined],
      ["POST", "/api/cloud/cli/host/bundles", "<3 bytes>"],
      ["POST", "/api/cloud/cli/host/files", JSON.stringify({ app: BAKEOFF, hash: "ab".repeat(64) })],
    ],
  );
  // A bundle from a file.
  const file = join(home, "b.swbn");
  writeFileSync(file, new Uint8Array([9]));
  assert.equal(await hostCommand("host", ["new", "home.example", file, "--class", "Bakeoff"], io().io, deps), 0);
  assert.deepEqual(JSON.parse(host.seen.at(-1)!.body!), { app: BAKEOFF, className: "Bakeoff", hash: "ab".repeat(64) });

  const out = io();
  assert.equal(await hostCommand("host", ["logout", "home.example"], out.io, deps), 0);
  assert.deepEqual(signedInHosts(), []);
  assert.ok(host.seen.some((s) => s.path === "/api/auth/device/revoke"));
  assert.ok(readFileSync(join(process.env.APPOS_CONFIG_DIR!, "hosts.json"), "utf8").includes(HOST));
});
