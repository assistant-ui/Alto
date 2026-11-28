import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const script = fileURLToPath(new URL("../scripts/install.sh", import.meta.url));
const cli = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const pinned = JSON.parse(readFileSync(fileURLToPath(new URL("../../../package.json", import.meta.url)), "utf8")).packageManager.replace("pnpm@", "");

/**
 * Runs install.sh against stand-in tools: each logs its arguments, and nothing is installed. The stand-in node answers
 * `--version` with the version given, the launcher's path question (`-e`) with its own path, and anything else (the
 * CLI through the launcher) with 0.0.0; npm's global prefix is `<tmp>/npm-global`.
 */
function install(tools: { node: string; corepack?: string; pnpm?: boolean; staleCache?: boolean; args?: string[]; before?: (bin: string) => void }) {
  const bin = mkdtempSync(join(tmpdir(), "board-install-"));
  const log = join(bin, "calls.log");
  const tool = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  tool("node", `if [ "$1" = --version ]; then echo "${tools.node}"; elif [ "$1" = -e ]; then echo "$0"; else echo 0.0.0; fi`);
  if (tools.pnpm ?? true) tool("pnpm", "exit 0");
  if (tools.corepack) tool("corepack", `echo ${tools.corepack}`);
  tool("npm", `if [ "$1 $2" = "prefix -g" ]; then echo "${join(bin, "npm-global")}"; fi`);
  tools.before?.(bin);
  const cache = join(bin, "corepack-home", "v1", "pnpm", pinned);
  if (tools.staleCache) {
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, ".corepack"), JSON.stringify({ locator: { name: "pnpm", reference: pinned }, bin: { pnpm: "./bin/pnpm.cjs" } }));
  }
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: bin, COREPACK_HOME: join(bin, "corepack-home") };
  const run = spawnSync("/bin/sh", [script, ...(tools.args ?? ["--no-plugin"])], { encoding: "utf8", env });
  let calls: string[] = [];
  try {
    calls = readFileSync(log, "utf8").trim().split("\n");
  } catch {}
  return { code: run.status, out: run.stdout, err: run.stderr, calls, cache, bin, log };
}
const ranPnpm = (calls: string[]) => calls.some((c) => c.startsWith("pnpm "));

test("Node 22.18 and Corepack 0.34.5 go on to install and build with pnpm", () => {
  const r = install({ node: "v22.18.0", corepack: "0.34.5" });
  assert.equal(r.code, 0, r.err);
  assert.ok(r.calls.includes("pnpm install --frozen-lockfile"));
  assert.ok(r.calls.includes("pnpm --filter @agentbase/board build"));
});

test("a Node older than 22.18 stops before pnpm, naming the Node it found and the one it needs", () => {
  const r = install({ node: "v22.17.1", corepack: "0.36.0" });
  assert.equal(r.code, 1);
  assert.match(r.err, /needs Node 22\.18 or later; this is Node v22\.17\.1/);
  assert.ok(!ranPnpm(r.calls));
});

test("a Corepack older than 0.34.5 stops before pnpm with the command that updates it (#164)", () => {
  for (const old of ["0.33.0", "0.34.4"]) {
    const r = install({ node: "v24.11.1", corepack: old });
    assert.equal(r.code, 1, old);
    assert.match(r.err, new RegExp(`needs Corepack 0\\.34\\.5 or later; this is Corepack ${old.replace(/\./g, "\\.")}`));
    assert.match(r.err, /^ {2}npm install -g corepack@latest$/m);
    assert.ok(!ranPnpm(r.calls));
  }
});

test("an old Corepack's cache entry for the pinned pnpm is named with its removal, with or without the old Corepack", () => {
  const old = install({ node: "v24.11.1", corepack: "0.34.2", staleCache: true });
  assert.equal(old.code, 1);
  assert.ok(old.err.includes(`npm install -g corepack@latest && rm -rf "${old.cache}"`), old.err);
  const updated = install({ node: "v24.11.1", corepack: "0.36.0", staleCache: true });
  assert.equal(updated.code, 1);
  assert.ok(updated.err.includes(`rm -rf "${updated.cache}"`), updated.err);
  assert.ok(!ranPnpm(updated.calls));
});

test("no pnpm on the PATH stops with how to turn it on", () => {
  const withCorepack = install({ node: "v24.11.1", corepack: "0.36.0", pnpm: false });
  assert.equal(withCorepack.code, 1);
  assert.match(withCorepack.err, /^ {2}corepack enable pnpm$/m);
  const without = install({ node: "v26.0.0", pnpm: false });
  assert.equal(without.code, 1);
  assert.match(without.err, /^ {2}npm install -g corepack@latest && corepack enable pnpm$/m);
});

test("the board command is a launcher that runs the CLI on the Node that built it, whatever Node comes first on the PATH", () => {
  const r = install({ node: "v24.11.1", corepack: "0.36.0" });
  assert.equal(r.code, 0, r.err);
  const launcher = join(r.bin, "npm-global", "bin", "board");
  const text = readFileSync(launcher, "utf8");
  assert.match(text, /^#!\/bin\/sh\n/);
  assert.ok(text.includes(`node='${join(r.bin, "node")}'`), text);
  assert.ok(text.includes(`exec "$node" '${cli}/bin/board.js' "$@"`), text);
  assert.match(r.out, new RegExp(`board 0\\.0\\.0: ${launcher.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}, on Node v24\\.11\\.1`));
  // A harness whose PATH puts an older Node first: the launcher still runs the one it was built with.
  const old = mkdtempSync(join(tmpdir(), "board-old-node-"));
  writeFileSync(join(old, "node"), `#!/bin/sh\necho "old node $*" >> "${r.log}"\n`);
  chmodSync(join(old, "node"), 0o755);
  writeFileSync(r.log, "");
  const ran = spawnSync(launcher, ["mcp", "--json"], { encoding: "utf8", env: { PATH: `${old}:/usr/bin:/bin` } });
  assert.equal(ran.status, 0, ran.stderr);
  assert.deepEqual(readFileSync(r.log, "utf8").trim().split("\n"), [`node ${cli}/bin/board.js mcp --json`]);
  // The Node it was built with is gone: it says so, with the command that installs it again.
  rmSync(join(r.bin, "node"));
  const gone = spawnSync(launcher, ["version"], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });
  assert.equal(gone.status, 1);
  assert.ok(gone.stderr.includes(`its Node (${join(r.bin, "node")}) is gone. Install the CLI again: ${cli}/scripts/install.sh`), gone.stderr);
});

test("an earlier install's npm link is replaced (what it points at stays); another program called board is left alone", () => {
  const linked = install({
    node: "v24.11.1",
    corepack: "0.36.0",
    before: (bin) => {
      mkdirSync(join(bin, "npm-global", "bin"), { recursive: true });
      writeFileSync(join(bin, "board.js"), "the checkout's bin/board.js");
      symlinkSync(join(bin, "board.js"), join(bin, "npm-global", "bin", "board"));
    },
  });
  assert.equal(linked.code, 0, linked.err);
  assert.equal(lstatSync(join(linked.bin, "npm-global", "bin", "board")).isSymbolicLink(), false);
  assert.equal(readFileSync(join(linked.bin, "board.js"), "utf8"), "the checkout's bin/board.js");
  const theirs = install({
    node: "v24.11.1",
    corepack: "0.36.0",
    before: (bin) => {
      mkdirSync(join(bin, "npm-global", "bin"), { recursive: true });
      writeFileSync(join(bin, "npm-global", "bin", "board"), "#!/bin/sh\necho someone else's board\n");
    },
  });
  assert.equal(theirs.code, 1);
  assert.match(theirs.err, /is another program called board, so it stays\. .*--bin <dir>/);
  assert.equal(readFileSync(join(theirs.bin, "npm-global", "bin", "board"), "utf8"), "#!/bin/sh\necho someone else's board\n");
});

test("--bin puts the board command in another folder, and says when that folder isn't on the PATH", () => {
  const dir = mkdtempSync(join(tmpdir(), "board-bin-"));
  const r = install({ node: "v24.11.1", corepack: "0.36.0", args: ["--no-plugin", "--bin", join(dir, "new")] });
  assert.equal(r.code, 0, r.err);
  assert.match(readFileSync(join(dir, "new", "board"), "utf8"), /exec "\$node"/);
  assert.match(r.out, /isn't on your PATH\. Add it, or install the command into a folder that is/);
  const bad = install({ node: "v24.11.1", corepack: "0.36.0", args: ["--bogus"] });
  assert.equal(bad.code, 2);
  assert.match(bad.err, /Usage: scripts\/install\.sh \[--no-plugin\] \[--bin <dir>\]/);
});
