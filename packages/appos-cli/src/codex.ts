// A copy of assistant-ui/board packages/cli/src/codex.ts at 68e81599c94a41fff23ee25b99977cb351f69bf4: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * `board install codex`: the board plugin in Codex, on and with its hooks trusted, in one command that needs no screen.
 * Codex runs a plugin's hooks only once a person trusts them, and the only place to do that is `/hooks` in its TUI, so a
 * harness that drives Codex headless (`codex app-server`) never ran them. This does what `/hooks` does:
 *
 * 1. `codex plugin marketplace add <checkout>` and `codex plugin add board@agentbase`: the marketplace, and the plugin
 *    copied into Codex's cache and turned on. Again on a later run, so the cache takes a `git pull`'s new hooks.
 * 2. `codex app-server` (JSON-RPC over stdio: initialize, initialized, hooks/list) lists the plugin's hooks with their
 *    hashes, and `config.toml` in Codex's home gets `[hooks.state."<key>"] trusted_hash` for each (./codex-toml.ts).
 * 3. A second app-server lists them again: every one must say `trusted`. One that Codex can't read the file for puts
 *    the file back as it was.
 *
 * Codex's home is `--codex-home`, else `CODEX_HOME`, else `~/.codex`: the one the harness uses (T3 Code's hub instance
 * has its own). The Codex program is `BOARD_CODEX`, else `codex` on the PATH, else the one inside Codex.app.
 */
import { spawn } from "node:child_process";
import { accessSync, chmodSync, constants, existsSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BOARD_HOOK_PREFIX, trustedHash, withTrustedHooks } from "./codex-toml.ts";

export const BOARD_PLUGIN = "board@agentbase";
const CODEX_APP = "/Applications/Codex.app/Contents/Resources/codex";
/** The Codex app's program on this platform: macOS only, so elsewhere there is none to look for. */
export const codexAppOn = (platform: NodeJS.Platform = process.platform): string | undefined => (platform === "darwin" ? CODEX_APP : undefined);

export class CodexError extends Error {}

const executable = (path: string) => {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** The Codex program: BOARD_CODEX, else `codex` on the PATH, else the Codex app's (`app`: on macOS, Codex.app's). */
export function findCodex(env: NodeJS.ProcessEnv = process.env, app: string | undefined = codexAppOn()): string {
  if (env.BOARD_CODEX) {
    if (!executable(env.BOARD_CODEX)) throw new CodexError(`BOARD_CODEX is ${env.BOARD_CODEX}, which isn't a program.`);
    return env.BOARD_CODEX;
  }
  for (const dir of (env.PATH ?? "").split(delimiter)) if (dir && executable(join(dir, "codex"))) return join(dir, "codex");
  if (app && executable(app)) return app;
  throw new CodexError("Codex isn't installed here: no codex on your PATH. Install it (npm install -g @openai/codex, or the Codex app), then run this again.");
}

/** The checkout this CLI runs from: its root holds the marketplace (`.agents/plugins/marketplace.json`). */
export function checkoutRoot(): string {
  const root = fileURLToPath(new URL("../../..", import.meta.url));
  if (!existsSync(join(root, ".agents", "plugins", "marketplace.json"))) throw new CodexError(`This board CLI isn't running from a checkout of assistant-ui/board (no .agents/plugins/marketplace.json in ${root}).`);
  return resolve(root);
}

type Ran = { code: number; out: string; err: string };
function run(bin: string, args: string[], env: NodeJS.ProcessEnv): Promise<Ran> {
  return new Promise((done) => {
    const child = spawn(bin, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (error) => done({ code: 127, out, err: error.message }));
    child.on("close", (code) => done({ code: code ?? 1, out, err }));
  });
}

export type CodexHook = { key: string; eventName?: string; currentHash: string; trustStatus: string; pluginId?: string | null };
type Listed = { codexHome?: string; hooks: CodexHook[]; errors: string[] };

/** One `codex app-server` over stdio: initialize, initialized, then hooks/list for `cwd`. */
export function listHooks(bin: string, env: NodeJS.ProcessEnv, cwd: string, timeoutMs = 30_000): Promise<Listed> {
  return new Promise((done, fail) => {
    const child = spawn(bin, ["app-server"], { env, stdio: ["pipe", "pipe", "pipe"] });
    let buffer = "";
    let err = "";
    let codexHome: string | undefined;
    let settled = false;
    const finish = (error: Error | undefined, value?: Listed) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdin.end();
      setTimeout(() => child.kill(), 2000).unref();
      if (error) fail(error);
      else done(value!);
    };
    const timer = setTimeout(() => finish(new CodexError(`codex app-server didn't answer within ${timeoutMs / 1000} s.${err ? ` It said: ${err.trim().slice(-400)}` : ""}`)), timeoutMs);
    const send = (message: unknown) => child.stdin.write(`${JSON.stringify(message)}\n`);
    child.on("error", (error) => finish(new CodexError(`codex app-server didn't start: ${error.message}`)));
    child.on("close", (code) => finish(new CodexError(`codex app-server ended (exit ${code}) before it listed the hooks.${err ? ` It said: ${err.trim().slice(-400)}` : ""}`)));
    child.stdin.on("error", () => {});
    child.stderr.on("data", (d) => (err += d));
    child.stdout.on("data", (d) => {
      buffer += d;
      for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (!line) continue;
        let message: { id?: unknown; result?: Record<string, unknown>; error?: { message?: string } };
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.id === 1) {
          if (message.error) return finish(new CodexError(`codex app-server refused to start a session: ${message.error.message ?? "no reason given"}`));
          codexHome = typeof message.result?.codexHome === "string" ? message.result.codexHome : undefined;
          send({ method: "initialized" });
          send({ id: 2, method: "hooks/list", params: { cwds: [cwd] } });
        } else if (message.id === 2) {
          if (message.error) return finish(new CodexError(`codex app-server couldn't list the hooks: ${message.error.message ?? "no reason given"}`));
          const data = (message.result?.data ?? []) as { hooks?: CodexHook[]; errors?: { message?: string; path?: string }[] }[];
          const hooks = data.flatMap((entry) => entry.hooks ?? []).filter((h) => h.pluginId === BOARD_PLUGIN || h.key.startsWith(BOARD_HOOK_PREFIX));
          const errors = data.flatMap((entry) => entry.errors ?? []).map((e) => `${e.path ? `${e.path}: ` : ""}${e.message ?? ""}`);
          finish(undefined, { ...(codexHome && { codexHome }), hooks: [...new Map(hooks.map((h) => [h.key, h])).values()], errors });
        }
      }
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "board", title: "board install codex", version: "0.1.0" } } });
  });
}

/** Writes beside the file and renames over it (through a symlink to its target), keeping its mode. */
function replaceFile(file: string, text: string): void {
  const target = existsSync(file) ? realpathSync(file) : file;
  const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o600;
  const temporary = join(dirname(target), `.config.toml.board-${process.pid}.tmp`);
  writeFileSync(temporary, text, { mode });
  chmodSync(temporary, mode);
  renameSync(temporary, target);
}

const hookName = (h: CodexHook) => h.key.split(":")[2] ?? h.key;

export type CodexInstall = { codexHome: string; config: string; marketplace?: string; hooks: CodexHook[]; trusted: string[]; changed: boolean };

export async function installCodex(options: { home?: string; cwd?: string; env?: NodeJS.ProcessEnv; root?: string; note?: (line: string) => void }): Promise<CodexInstall> {
  const env = { ...(options.env ?? process.env), ...(options.home && { CODEX_HOME: resolve(options.home) }) };
  const bin = findCodex(env);
  const root = options.root ?? checkoutRoot();
  const cwd = options.cwd ?? process.cwd();

  const added = await run(bin, ["plugin", "marketplace", "add", root], env);
  let marketplace: string | undefined = root;
  if (added.code !== 0) {
    // Added before from somewhere else (another checkout, or GitHub): the plugin is the same, so that source stays.
    if (!/already added from a different source/i.test(added.err + added.out)) throw new CodexError(`codex plugin marketplace add ${root} failed: ${(added.err || added.out).trim()}`);
    marketplace = undefined;
    options.note?.(`Codex already has the board's marketplace (agentbase) from another source; it stays. To use this checkout's instead: codex plugin marketplace remove agentbase, then run this again.`);
  }
  const plugin = await run(bin, ["plugin", "add", BOARD_PLUGIN], env);
  if (plugin.code !== 0) throw new CodexError(`codex plugin add ${BOARD_PLUGIN} failed: ${(plugin.err || plugin.out).trim()}`);

  const listed = await listHooks(bin, env, cwd);
  const codexHome = listed.codexHome ?? env.CODEX_HOME ?? join(homedir(), ".codex");
  if (!listed.hooks.length) throw new CodexError(`Codex lists none of the board plugin's hooks.${listed.errors.length ? ` Its errors: ${listed.errors.join("; ")}` : ""}`);
  const config = join(codexHome, "config.toml");
  const before = existsSync(config) ? readFileSync(config, "utf8") : "";
  const after = withTrustedHooks(before, Object.fromEntries(listed.hooks.map((h) => [h.key, trustedHash(h.currentHash)])));
  const changed = after !== before;
  if (changed) replaceFile(config, after);

  let again: Listed;
  try {
    again = await listHooks(bin, env, cwd);
  } catch (error) {
    if (changed) replaceFile(config, before);
    throw new CodexError(`${error instanceof Error ? error.message : String(error)}${changed ? ` ${config} is back as it was.` : ""}`);
  }
  const untrusted = again.hooks.filter((h) => h.trustStatus !== "trusted");
  if (untrusted.length || !again.hooks.length) {
    throw new CodexError(`Codex still doesn't trust ${untrusted.length ? untrusted.map((h) => `${hookName(h)} (${h.trustStatus})`).join(", ") : "the board's hooks (it lists none now)"} after Board wrote ${config}. Trust them in Codex's /hooks instead.`);
  }
  return { codexHome, config, ...(marketplace && { marketplace }), hooks: again.hooks, trusted: again.hooks.map(hookName).sort(), changed };
}
