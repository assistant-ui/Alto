// The appOS CLI's front door (appos.ts), its first run's copy of the Board CLI's settings (config.ts migrateConfig),
// its setup (setup.ts: the appos plugin in Claude Code and the board shim), and the rule that every session follows
// the attached files but a Board CLI session's (join.ts).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { appos } from "./appos.js";
import { migrateConfig } from "./config.js";
import { boardCliSession, joinedOf, markJoined } from "./join.js";
import { BOARD_PLUGIN_ID, PLUGIN_ID, SHIM, boardIsAppos, installPlugin, installShim, otherAppos, setup, setupDone, type Run } from "./setup.js";
import { CLI_DIR, CLI_VERSION } from "./update.js";

const temp = (name: string) => mkdtempSync(join(tmpdir(), `appos-cli-${name}-`));
const io = () => {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (t: string) => void out.push(t), err: (t: string) => void err.push(t) } };
};
const BIN = fileURLToPath(new URL("../bin/appos.js", import.meta.url));

test("the first command copies the Board CLI's settings to ~/.config/appos, once, and leaves them as they were", () => {
  const home = temp("xdg");
  const board = join(home, "board");
  mkdirSync(join(board, "sessions"), { recursive: true });
  mkdirSync(join(board, "streams"), { recursive: true });
  writeFileSync(join(board, "boards.json"), JSON.stringify({ boards: { AUI: { url: "https://x.example/api/cloud/cli/app/a/actor/b", name: "AUI" } } }));
  writeFileSync(join(board, "devices.json"), JSON.stringify({ devices: [{ id: "d1" }] }));
  writeFileSync(join(board, "sessions", "s1.json"), "{}");
  writeFileSync(join(board, "streams", "s1.json"), "{}");
  writeFileSync(join(board, "update-check.json"), "{}");
  // appOS's developer keys were here first (scripts/appos.mjs): the folder exists, with no CLI settings yet.
  mkdirSync(join(home, "appos", "keys"), { recursive: true });
  writeFileSync(join(home, "appos", "keys", "draw.pem"), "key");
  const env = { XDG_CONFIG_HOME: home };
  assert.equal(migrateConfig(env), board);
  const appos = join(home, "appos");
  assert.deepEqual(JSON.parse(readFileSync(join(appos, "boards.json"), "utf8")).boards.AUI.name, "AUI");
  assert.ok(existsSync(join(appos, "devices.json")));
  assert.ok(existsSync(join(appos, "sessions", "s1.json")));
  assert.ok(!existsSync(join(appos, "streams")), "a running stream's marks aren't copied");
  assert.ok(!existsSync(join(appos, "update-check.json")), "the Board CLI's own update state isn't");
  assert.equal(readFileSync(join(appos, "keys", "draw.pem"), "utf8"), "key");
  assert.ok(existsSync(join(board, "boards.json")), "the old folder stays");
  // Once: a board attached since, or settings changed, are never copied over again.
  writeFileSync(join(board, "boards.json"), JSON.stringify({ boards: {} }));
  assert.equal(migrateConfig(env), undefined);
  assert.equal(JSON.parse(readFileSync(join(appos, "boards.json"), "utf8")).boards.AUI.name, "AUI");
  // Another folder named: nothing copied.
  assert.equal(migrateConfig({ ...env, APPOS_CONFIG_DIR: temp("cfg") }), undefined);
  // No Board CLI here: nothing.
  assert.equal(migrateConfig({ XDG_CONFIG_HOME: temp("none") }), undefined);
});

test("appos: help, version, the Board's commands by name, and an unknown command says how commands go", async () => {
  process.env.APPOS_CONFIG_DIR = temp("cfg");
  const help = io();
  assert.equal(await appos(["help"], help.io), 0);
  assert.match(help.out.join("\n"), /appos attach <url\|address>/);
  const version = io();
  assert.equal(await appos(["--version"], version.io), 0);
  assert.deepEqual(version.out, [CLI_VERSION]);
  const unknown = io();
  assert.equal(await appos(["tasks"], unknown.io), 2);
  assert.match(unknown.err.join("\n"), /unknown command "tasks"\. An app's commands go by its name \(appos board tasks …\)/);
  // The Board module's own: appos board version is the module's, the same CLI.
  const boardVersion = io();
  assert.equal(await appos(["board", "version"], boardVersion.io), 0);
  assert.deepEqual(boardVersion.out, [CLI_VERSION]);
  // As a command, from its bin.
  const r = spawnSync(process.execPath, [BIN, "version"], { encoding: "utf8", env: { ...process.env } });
  assert.equal(r.stdout.trim(), CLI_VERSION);
});

test("every session follows the attached files, but one the Board CLI runs: a named agent's, its board agent's", () => {
  process.env.APPOS_CONFIG_DIR = temp("cfg");
  const cwd = temp("cwd");
  assert.equal(joinedOf("s-plain", {}, cwd), "appos");
  assert.equal(joinedOf("s-launched", { BOARD_LAUNCH: "l1", APPOS_LAUNCH: "1" }, cwd), "appos", "appos agent's own launch");
  for (const env of [{ BOARD_AGENT: "nom" }, { BOARD_LAUNCH: "l1" }]) {
    assert.equal(boardCliSession(env, cwd), true);
    markJoined("s-named");
    assert.equal(joinedOf("s-named", env, cwd), undefined, "not even a session marked joined");
  }
  // The Board CLI's own rule, for its tests: dormant until it joins.
  assert.equal(joinedOf("s-dormant", { APPOS_DORMANT: "1" }, cwd), undefined);
});

test("the plugin: hooks run appos hook, and one monitor on appos stream for every session, as the spec has it", () => {
  const hooks = JSON.parse(readFileSync(join(CLI_DIR, "plugin/hooks/hooks.json"), "utf8")) as { hooks: Record<string, { hooks: { command: string }[] }[]> };
  for (const [event, entries] of Object.entries(hooks.hooks)) for (const entry of entries) for (const h of entry.hooks) assert.ok(h.command.includes(`run.sh" ${event}`), event);
  assert.match(readFileSync(join(CLI_DIR, "plugin/hooks/run.sh"), "utf8"), /exec appos hook "\$@"/);
  const monitors = JSON.parse(readFileSync(join(CLI_DIR, "plugin/monitors/monitors.json"), "utf8")) as { name: string; command: string; when?: string }[];
  assert.deepEqual(monitors.map(({ name, command, when }) => ({ name, command, when })), [{ name: "appos-events", command: "command -v appos >/dev/null && exec appos stream || exit 0", when: undefined }]);
  assert.equal(JSON.parse(readFileSync(join(CLI_DIR, "plugin/.claude-plugin/plugin.json"), "utf8")).name, "appos");
  const market = JSON.parse(readFileSync(join(CLI_DIR, ".claude-plugin/marketplace.json"), "utf8")) as { name: string; plugins: { name: string; source: string }[] };
  assert.equal(`${market.plugins[0]!.name}@${market.name}`, PLUGIN_ID);
  assert.equal(market.plugins[0]!.source, "./plugin");
});

test("setup: the plugin from this package's marketplace, for every session; a failure says what to run", async () => {
  process.env.APPOS_CONFIG_DIR = temp("cfg");
  const calls: string[][] = [];
  const run = (codes: number[]): Run => async (bin, args) => (calls.push([bin, ...args]), { code: codes.shift() ?? 0, out: "", err: "nope: no network" });
  const ok = await installPlugin({ run: run([0, 0]), env: { BOARD_CLAUDE: "/x/claude" }, cliDir: "/pkg" });
  assert.equal(ok.ok, true);
  assert.deepEqual(calls, [
    ["/x/claude", "plugin", "marketplace", "add", "/pkg"],
    ["/x/claude", "plugin", "install", "appos@appos", "--scope", "user"],
  ]);
  calls.length = 0;
  // Added before: updated from the package, then installed.
  const again = await installPlugin({ run: run([1, 0, 0]), env: { BOARD_CLAUDE: "/x/claude" }, cliDir: "/pkg" });
  assert.equal(again.ok, true);
  assert.deepEqual(calls[1], ["/x/claude", "plugin", "marketplace", "update", "appos"]);
  const failed = await installPlugin({ run: run([0, 1]), env: { BOARD_CLAUDE: "/x/claude" }, cliDir: "/pkg" });
  assert.deepEqual(failed, { ok: false, note: "Installing the appos plugin in Claude Code failed: nope: no network. Try: claude plugin install appos@appos" });
  const none = await installPlugin({ env: { PATH: temp("empty") } });
  assert.match(none.note, /Claude Code isn't on the PATH/);
  const done = await setup({ run: run([0, 0]), env: { BOARD_CLAUDE: "/x/claude", PATH: temp("empty") }, shim: false });
  assert.equal(done.state.plugin, true);
  assert.equal(setupDone()?.plugin, true);
});

test("the board shim: beside appos when board is free, never over a board that is there", () => {
  const bin = temp("bin");
  symlinkSync(BIN, join(bin, "appos"));
  const env = { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin` };
  const made = installShim(env, join(bin, "appos"));
  assert.equal(made.shim, join(bin, "board"));
  assert.equal(readFileSync(join(bin, "board"), "utf8"), SHIM);
  // It runs appos board: the Board module's version is this CLI's.
  assert.equal(execFileSync(join(bin, "board"), ["version"], { encoding: "utf8", env: { ...env, APPOS_CONFIG_DIR: temp("cfg") } }).trim(), CLI_VERSION);
  // Taken now: left alone, and said.
  const taken = installShim(env, join(bin, "appos"));
  assert.equal(taken.shim, undefined);
  assert.match(taken.note, /board is taken here/);
  // Another board earlier on the PATH (the Board CLI): no shim.
  const other = temp("other");
  writeFileSync(join(other, "board"), "#!/bin/sh\necho old\n");
  chmodSync(join(other, "board"), 0o755);
  const bin2 = temp("bin2");
  symlinkSync(BIN, join(bin2, "appos"));
  assert.match(installShim({ PATH: `${other}:${bin2}` }, join(bin2, "appos")).note, /board is taken here/);
  assert.ok(!existsSync(join(bin2, "board")));
  // No appos on the PATH: nowhere to put it.
  assert.match(installShim({ PATH: temp("empty") }).note, /No folder for a board command/);
});

test("setup takes the board plugin out of Claude Code once board is appos's shim; while the Board CLI is board, it stays", async () => {
  process.env.APPOS_CONFIG_DIR = temp("cfg");
  const calls: string[][] = [];
  const run: Run = async (bin, args) => (calls.push([bin, ...args]), { code: 0, out: "", err: "" });
  const uninstall = ["/x/claude", "plugin", "uninstall", BOARD_PLUGIN_ID, "--scope", "user"];
  // The Board CLI is the board on the PATH (a named agent's, a checkout's): its plugin stays.
  const old = temp("old");
  writeFileSync(join(old, "board"), "#!/bin/sh\necho old\n");
  chmodSync(join(old, "board"), 0o755);
  assert.equal(boardIsAppos({ PATH: old }), false);
  const kept = await setup({ run, env: { BOARD_CLAUDE: "/x/claude", PATH: old }, shim: false });
  assert.ok(!calls.some((c) => c.includes("uninstall")), JSON.stringify(calls));
  assert.ok(!kept.notes.some((n) => /board plugin/.test(n)));
  // The shim is board (or there is none): the plugin goes, and setup says so.
  const bin = temp("bin4");
  symlinkSync(BIN, join(bin, "appos"));
  writeFileSync(join(bin, "board"), SHIM, { mode: 0o755 });
  assert.equal(boardIsAppos({ PATH: bin }), true);
  assert.equal(boardIsAppos({ PATH: temp("none") }), true);
  calls.length = 0;
  const swapped = await setup({ run, env: { BOARD_CLAUDE: "/x/claude", PATH: bin }, shim: false });
  assert.deepEqual(calls.at(-1), uninstall);
  assert.ok(swapped.notes.includes("Took the board plugin out of Claude Code: the appos plugin does its work, and board is appos's command now."));
  // Not there to take out (uninstall fails): nothing said. The appos plugin not in: the board plugin stays.
  const quiet = await setup({ run: async (bin, args) => ({ code: args[1] === "uninstall" ? 1 : 0, out: "", err: "not installed" }), env: { BOARD_CLAUDE: "/x/claude", PATH: bin }, shim: false });
  assert.ok(!quiet.notes.some((n) => /board plugin/.test(n)));
  calls.length = 0;
  await setup({ run: async (bin, args) => (calls.push([bin, ...args]), { code: args[1] === "install" ? 1 : 0, out: "", err: "no network" }), env: { BOARD_CLAUDE: "/x/claude", PATH: bin }, shim: false });
  assert.ok(!calls.some((c) => c.includes("uninstall")));
});

test("setup says when another appos comes first on the PATH, which the plugin's hooks would run", () => {
  const first = temp("first");
  writeFileSync(join(first, "appos"), "#!/bin/sh\necho dev\n");
  chmodSync(join(first, "appos"), 0o755);
  const bin = temp("bin3");
  symlinkSync(BIN, join(bin, "appos"));
  assert.match(otherAppos({ PATH: `${first}:${bin}` }, join(bin, "appos"))!, /^Another appos comes first on your PATH \(.+\/appos\), so the plugin's hooks and monitor would run it/);
  assert.equal(otherAppos({ PATH: `${bin}:${first}` }, join(bin, "appos")), undefined);
  assert.match(otherAppos({ PATH: temp("none") }, join(bin, "appos"))!, /appos isn't on the PATH/);
});
