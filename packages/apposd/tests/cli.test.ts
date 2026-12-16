// The apposd command as its owner runs it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { openStore } from "../src/store.ts";

const cli = join(import.meta.dirname, "..", "src", "cli.ts");
const data = realpathSync(mkdtempSync(join(tmpdir(), "apposd-cli-")));
after(() => rmSync(data, { recursive: true, force: true }));

function run(args: string[], stdin?: string, env: NodeJS.ProcessEnv = process.env): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...args], { stdio: ["pipe", "pipe", "pipe"], env });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("exit", (code) => resolve({ code: code ?? -1, out, err }));
    child.stdin.end(stdin ?? "");
  });
}

test("no command prints the usage and exits 2; a bad flag exits 2", async () => {
  const none = await run([]);
  assert.equal(none.code, 2);
  assert.match(none.out, /apposd init/);
  const bad = await run(["start", "--nope"]);
  assert.equal(bad.code, 2);
  assert.match(bad.err, /nope/);
});

test("start refuses an https origin on a port other than 443, where appOS's shell can't frame the host's broker", async () => {
  const off = await run(["start", "--data", data, "--origin", "https://home.example.ts.net:8443"]);
  assert.equal(off.code, 1);
  assert.match(off.err, /only on https's port 443/);
  assert.match(off.err, /tailscale serve --bg 8787/);
});

test("without --data, init keeps the host in the platform's own data folder", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "apposd-home-")));
  try {
    const { XDG_DATA_HOME: _, ...rest } = process.env;
    const env = { ...rest, HOME: home };
    const password = "correct horse battery\n";
    assert.equal((await run(["init", "--name", "Kinfe", "--password-stdin"], password, env)).code, 0);
    const own = process.platform === "darwin" ? join(home, "Library", "Application Support", "apposd") : join(home, ".local", "share", "apposd");
    assert.equal(statSync(own).mode & 0o777, 0o700);
    if (process.platform === "linux") {
      // XDG_DATA_HOME wins when it's absolute, and is ignored when it isn't, as XDG says.
      const xdg = join(home, "xdg");
      assert.equal((await run(["init", "--name", "Kinfe", "--password-stdin"], password, { ...env, XDG_DATA_HOME: xdg })).code, 0);
      assert.equal(statSync(join(xdg, "apposd")).mode & 0o777, 0o700);
      const relative = await run(["init", "--name", "Kinfe", "--password-stdin"], password, { ...env, XDG_DATA_HOME: "xdg" });
      assert.notEqual(relative.code, 0, "a second init in the default folder is refused: it already has an owner");
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("init makes the owner once; passwd changes the password and signs every shell out", async () => {
  const short = await run(["init", "--data", data, "--name", "Kinfe", "--password-stdin"], "short\n");
  assert.equal(short.code, 2);
  assert.match(short.err, /at least 8 characters/);
  const init = await run(["init", "--data", data, "--name", "Kinfe", "--password-stdin"], "correct horse battery\n");
  assert.equal(init.code, 0, init.err);
  assert.equal(statSync(data).mode & 0o777, 0o700, "the data folder is the owner's alone");
  const again = await run(["init", "--data", data, "--name", "Someone", "--password-stdin"], "another password\n");
  assert.equal(again.code, 2);
  assert.match(again.err, /already has an owner \(Kinfe\)/);

  const store = openStore(join(data, "apposd.sqlite"));
  const before = store.owner()!;
  store.addToken("h", { jkt: "j", clientId: "c", clientOrigin: "o", created: 1 });
  store.close();
  const passwd = await run(["passwd", "--data", data, "--password-stdin"], "a new password\n");
  assert.equal(passwd.code, 0, passwd.err);
  const after = openStore(join(data, "apposd.sqlite"));
  assert.equal(after.owner()!.id, before.id);
  assert.notEqual(after.owner()!.password, before.password);
  assert.equal(after.token("h"), undefined);
  after.close();
});

test("devices lists the signed-in shells; revoke signs one out and leaves the rest", async () => {
  const store = openStore(join(data, "apposd.sqlite"));
  store.addToken("aaaaaaaaaaaa1111", { jkt: "j1", clientId: "https://appos.example/oauth-client.json", clientOrigin: "https://appos.example", created: 1 });
  store.addToken("bbbbbbbbbbbb2222", { jkt: "j2", clientId: "http://localhost:10031/oauth-client.json", clientOrigin: "http://localhost:10031", created: 2 });
  store.close();
  const list = await run(["devices", "--data", data]);
  assert.equal(list.code, 0, list.err);
  assert.match(list.out, /^aaaaaaaaaaaa {2}https:\/\/appos\.example\/oauth-client\.json {2}signed in 1970-01-01 00:00\n/m);
  assert.match(list.out, /^bbbbbbbbbbbb {2}http:\/\/localhost:10031\/oauth-client\.json/m);
  const vague = await run(["revoke", "--data", data, "aaaa"]);
  assert.equal(vague.code, 2);
  const unknown = await run(["revoke", "--data", data, "cccccccccccc"]);
  assert.equal(unknown.code, 1);
  const revoke = await run(["revoke", "--data", data, "aaaaaaaaaaaa"]);
  assert.equal(revoke.code, 0, revoke.err);
  const left = openStore(join(data, "apposd.sqlite"));
  assert.equal(left.token("aaaaaaaaaaaa1111"), undefined);
  assert.ok(left.token("bbbbbbbbbbbb2222"));
  left.close();
});

test("start serves the host until it's told to stop", async () => {
  const port = await new Promise<number>((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });
  const child = spawn(process.execPath, [cli, "start", "--data", data, "--port", String(port), "--always-on"], { stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  await new Promise<void>((resolve, reject) => {
    child.stderr.on("data", (d) => {
      err += d;
      if (err.includes(`Custom) as: http://localhost:${port}\n`)) resolve();
    });
    child.on("exit", (code) => reject(new Error(`exited ${code}: ${err}`)));
  });
  const doc = (await (await fetch(`http://127.0.0.1:${port}/.well-known/oauth-authorization-server`)).json()) as Record<string, unknown>;
  assert.equal(doc.issuer, `http://localhost:${port}`);
  assert.equal(doc.appos_always_on, true);
  const exit = new Promise<number | null>((r) => child.on("exit", (code) => r(code)));
  child.kill("SIGTERM");
  assert.equal(await exit, 0);
});

test(
  "start refuses to serve where a box can't be walled in, and says what to install",
  { skip: process.platform !== "linux" && "bubblewrap is Linux's walls" },
  async () => {
    // A PATH with Node but no bwrap: every box would fail, so the host doesn't start.
    const res = await run(["start", "--data", data, "--port", "1"], undefined, { ...process.env, PATH: dirname(process.execPath) });
    assert.equal(res.code, 1);
    assert.match(res.err, /can't run a file's box.*install it \(apt install bubblewrap/s);
    assert.doesNotMatch(res.err, /listening/);
  },
);

test("start refuses a data folder with no owner, and says what to run", async () => {
  const empty = realpathSync(mkdtempSync(join(tmpdir(), "apposd-cli-empty-")));
  try {
    const res = await run(["start", "--data", empty, "--port", "1"]);
    assert.equal(res.code, 1);
    assert.match(res.err, /no owner.*apposd init/);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});
