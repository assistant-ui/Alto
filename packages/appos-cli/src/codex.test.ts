// `board install codex` against a stand-in Codex: a script that answers `plugin marketplace add`, `plugin add` and
// `codex app-server` (initialize, hooks/list) the way codex-cli does, and decides each hook's trust from config.toml as
// Codex does (trusted_hash equal to the hash before its "/": trusted; another value: modified; none: untrusted). The
// real codex-cli 0.142.5 (Codex.app) was run the same way by hand; this keeps the behaviour without it.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { before, test } from "node:test";
import { main } from "./cli.js";
import { findCodex } from "./codex.js";

const root = fileURLToPath(new URL("../../..", import.meta.url)).replace(/\/$/, "");
const KEY = (event: string) => `board@agentbase:hooks/codex-hooks.json:${event}:0:0`;

const FAKE = `#!${process.execPath}
const fs = require("fs");
const path = require("path");
const home = process.env.CODEX_HOME;
const config = path.join(home, "config.toml");
const read = () => { try { return fs.readFileSync(config, "utf8"); } catch { return ""; } };
const args = process.argv.slice(2);
fs.appendFileSync(path.join(home, "calls.log"), args.join(" ") + "\\n");
if (args[0] === "plugin" && args[1] === "marketplace" && args[2] === "add") {
  if (process.env.FAKE_OTHER_SOURCE) { console.error("Error: marketplace 'agentbase' is already added from a different source; remove it before adding this source"); process.exit(1); }
  if (!read().includes("[marketplaces.agentbase]")) fs.appendFileSync(config, "\\n[marketplaces.agentbase]\\nsource = " + JSON.stringify(args[3]) + "\\n");
  process.exit(0);
}
if (args[0] === "plugin" && args[1] === "add") {
  if (!read().includes('[plugins."board@agentbase"]')) fs.appendFileSync(config, '\\n[plugins."board@agentbase"]\\nenabled = true\\n');
  process.exit(0);
}
if (args[0] !== "app-server") process.exit(2);
const runs = path.join(home, "app-server-runs");
const run = Number(fs.existsSync(runs) ? fs.readFileSync(runs, "utf8") : 0) + 1;
fs.writeFileSync(runs, String(run));
const hooks = JSON.parse(fs.readFileSync(path.join(home, "fake-hooks.json"), "utf8"));
const status = (key, hash) => {
  if (process.env.FAKE_NEVER_TRUST && key.endsWith(":stop:0:0")) return "untrusted";
  const lines = read().split("\\n");
  const at = lines.indexOf('[hooks.state."' + key + '"]');
  let m;
  for (let i = at + 1; at >= 0 && i < lines.length && !lines[i].startsWith("["); i++) m = m || /^trusted_hash = "([^"]*)"/.exec(lines[i]);
  return !m ? "untrusted" : m[1] === hash.split("/")[0] ? "trusted" : "modified";
};
let buffer = "";
process.stdin.on("data", (d) => {
  buffer += d;
  let at;
  while ((at = buffer.indexOf("\\n")) >= 0) {
    const m = JSON.parse(buffer.slice(0, at));
    buffer = buffer.slice(at + 1);
    const answer = (body) => process.stdout.write(JSON.stringify({ id: m.id, ...body }) + "\\n");
    if (m.method === "initialize") answer({ result: { userAgent: "fake", codexHome: home } });
    else if (m.method === "hooks/list" && process.env.FAKE_REFUSE_SECOND && run > 1) answer({ error: { code: -32603, message: "config.toml: invalid TOML" } });
    else if (m.method === "hooks/list") {
      process.stdout.write(JSON.stringify({ method: "remoteControl/status/changed", params: { status: "disabled" } }) + "\\n");
      answer({ result: { data: [{ cwd: m.params.cwds[0], errors: [], warnings: [], hooks: [
        { key: "user:hooks.json:stop:0:0", currentHash: "sha256:u", trustStatus: "untrusted", pluginId: null, source: "user" },
        ...hooks.map((h) => ({ key: h.key, eventName: h.event, currentHash: h.hash, trustStatus: status(h.key, h.hash), pluginId: "board@agentbase", source: "plugin" })),
      ] }] } });
    }
  }
});
process.stdin.on("end", () => process.exit(0));
`;

let bin: string;
before(() => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE", "CODEX_HOME"]) delete process.env[name];
  const dir = mkdtempSync(join(tmpdir(), "board-codex-bin-"));
  bin = join(dir, "codex");
  writeFileSync(bin, FAKE);
  chmodSync(bin, 0o755);
  process.env.BOARD_CODEX = bin;
  process.env.APPOS_CONFIG_DIR = mkdtempSync(join(tmpdir(), "board-codex-config-"));
});

function home(hooks: { event: string; hash: string }[], config?: string) {
  const dir = mkdtempSync(join(tmpdir(), "board-codex-home-"));
  setHooks(dir, hooks);
  if (config !== undefined) writeFileSync(join(dir, "config.toml"), config);
  return dir;
}
const setHooks = (dir: string, hooks: { event: string; hash: string }[]) => writeFileSync(join(dir, "fake-hooks.json"), JSON.stringify(hooks.map((h) => ({ key: KEY(h.event), ...h }))));
const configOf = (dir: string) => readFileSync(join(dir, "config.toml"), "utf8");
const calls = (dir: string) => readFileSync(join(dir, "calls.log"), "utf8").trim().split("\n");

async function install(dir: string, env: Record<string, string> = {}, ...extra: string[]) {
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  const out: string[] = [];
  const err: string[] = [];
  try {
    const code = await main(["install", "codex", "--codex-home", dir, ...extra], { out: (t) => out.push(t), err: (t) => err.push(t) });
    return { code, out: out.join("\n"), err: err.join("\n") };
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const HOOKS = [
  { event: "session_start", hash: "sha256:start/sha256:script" },
  { event: "stop", hash: "sha256:stop/sha256:script" },
  { event: "post_tool_use", hash: "sha256:tool/sha256:script" },
];
const SEED = `# mine\nmodel = "gpt-x"\n\n[projects."/Users/ada/code"]\ntrust_level = "trusted"\n`;

test("one command adds the marketplace, turns the plugin on and trusts each of its hooks, keeping the rest of config.toml", async () => {
  const dir = home(HOOKS, SEED);
  const r = await install(dir);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /the board plugin is on, and its 3 hooks are trusted now: post_tool_use, session_start, stop\./);
  assert.deepEqual(calls(dir), [`plugin marketplace add ${root}`, "plugin add board@agentbase", "app-server", "app-server"]);
  const config = configOf(dir);
  assert.ok(config.startsWith(SEED), config);
  for (const h of HOOKS) assert.ok(config.includes(`[hooks.state."${KEY(h.event)}"]\ntrusted_hash = "${h.hash.split("/")[0]}"\n`), config);
  assert.doesNotMatch(config, /user:hooks\.json/, "a hook that isn't the board plugin's is left to its owner");
  assert.ok(existsSync(join(root, ".agents", "plugins", "marketplace.json")));
});

test("run again it changes nothing; after the hooks change (a git pull) it trusts them again and drops one that is gone", async () => {
  const dir = home(HOOKS, SEED);
  assert.equal((await install(dir)).code, 0);
  const first = configOf(dir);
  const again = await install(dir);
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /its 3 hooks were trusted already/);
  assert.equal(configOf(dir), first);
  setHooks(dir, [HOOKS[0]!, { event: "stop", hash: "sha256:stop2/sha256:script2" }]);
  const pulled = await install(dir);
  assert.equal(pulled.code, 0, pulled.err);
  assert.match(pulled.out, /its 2 hooks are trusted now: session_start, stop\./);
  const config = configOf(dir);
  assert.ok(config.includes(`[hooks.state."${KEY("stop")}"]\ntrusted_hash = "sha256:stop2"\n`), config);
  assert.ok(!config.includes(KEY("post_tool_use")), config);
  assert.ok(config.startsWith(SEED));
});

test("a Codex home with no config.toml yet gets one; --json answers the hooks and where it wrote", async () => {
  const dir = home(HOOKS);
  const r = await install(dir, {}, "--json");
  assert.equal(r.code, 0, r.err);
  const answer = JSON.parse(r.out) as { ok: boolean; codexHome: string; config: string; trusted: string[]; changed: boolean };
  assert.equal(answer.ok, true);
  assert.equal(answer.codexHome, dir);
  assert.equal(answer.config, join(dir, "config.toml"));
  assert.deepEqual(answer.trusted, ["post_tool_use", "session_start", "stop"]);
  assert.equal(answer.changed, true);
});

test("CODEX_HOME is the home without --codex-home", async () => {
  const dir = home(HOOKS, SEED);
  const saved = process.env.CODEX_HOME;
  process.env.CODEX_HOME = dir;
  try {
    const out: string[] = [];
    const code = await main(["install", "codex"], { out: (t) => out.push(t), err: () => {} });
    assert.equal(code, 0);
    assert.match(out.join("\n"), new RegExp(`Codex \\(${dir.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}\\)`));
    assert.match(configOf(dir), /trusted_hash = "sha256:stop"/);
  } finally {
    if (saved === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = saved;
  }
});

test("a file Codex can't read afterwards is put back as it was, and the command fails", async () => {
  const dir = home(HOOKS, SEED);
  const r = await install(dir, { FAKE_REFUSE_SECOND: "1" });
  assert.equal(r.code, 1);
  assert.match(r.err, /couldn't list the hooks: config\.toml: invalid TOML.*is back as it was/);
  assert.doesNotMatch(configOf(dir), /hooks\.state/);
});

test("a hook Codex still doesn't trust is named, and the command fails", async () => {
  const dir = home(HOOKS, SEED);
  const r = await install(dir, { FAKE_NEVER_TRUST: "1" });
  assert.equal(r.code, 1);
  assert.match(r.err, /still doesn't trust stop \(untrusted\)/);
});

test("a marketplace added before from elsewhere stays, with a line on how to switch; a config that isn't TOML is left alone", async () => {
  const dir = home(HOOKS, SEED);
  const other = await install(dir, { FAKE_OTHER_SOURCE: "1" });
  assert.equal(other.code, 0, other.err);
  assert.match(other.err, /from another source; it stays/);
  const broken = home(HOOKS, `model = "unclosed\n`);
  const r = await install(broken);
  assert.equal(r.code, 1);
  assert.match(r.err, /isn't TOML Board can read \(line 1/);
  assert.equal(configOf(broken).includes("hooks.state"), false);
});

test("the Codex program: BOARD_CODEX, else codex on the PATH; none is said plainly", async () => {
  const empty = mkdtempSync(join(tmpdir(), "board-codex-none-"));
  assert.equal(findCodex({ PATH: `${empty}:${join(bin, "..")}` }), bin);
  assert.throws(() => findCodex({ PATH: empty }, "/nonexistent/codex"), /Codex isn't installed here: no codex on your PATH/);
  assert.throws(() => findCodex({ BOARD_CODEX: join(empty, "codex") }), /BOARD_CODEX is .* which isn't a program/);
  const dir = home(HOOKS, SEED);
  const missing = await install(dir, { BOARD_CODEX: join(empty, "codex") });
  assert.equal(missing.code, 1);
  const usage = await main(["install"], { out: () => {}, err: () => {} });
  assert.equal(usage, 2);
  const flagged = await main(["install", "codex", "--home", dir], { out: () => {}, err: () => {} });
  assert.equal(flagged, 2);
});
