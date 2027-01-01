/**
 * `alto setup --codex`: the inbox plugin in Codex, on and with its hooks trusted, in one command that needs no screen.
 * Codex runs a plugin's hooks only once a person trusts them, and the only place to do that is `/hooks` in its TUI, so a
 * harness that drives Codex headless (`codex app-server`) never ran them. This does what `/hooks` does:
 *
 * 1. `codex plugin marketplace add <checkout>` and `codex plugin add board@agentbase`: the marketplace, and the plugin
 *    copied into Codex's cache and turned on. Again on a later run, so the cache takes a new version's hooks. Trust
 *    only follows a marketplace this call added from `root`: one of the same name Codex has from another source (another
 *    checkout, GitHub, anything) is refused, with the command that removes it, and nothing is trusted. Its hooks are
 *    code nobody here looked at, and Codex's own per-hook trust is what would catch them. An earlier release of this
 *    same install is no other source: it is replaced (Codex keeps a release's own folder, not the link to it).
 * 2. `codex app-server` (JSON-RPC over stdio: initialize, initialized, hooks/list) lists the plugin's hooks with their
 *    hashes, and `config.toml` in Codex's home gets `[hooks.state."<key>"] trusted_hash` for each (./codex-toml.ts).
 * 3. A second app-server lists them again: every one must say `trusted`. One that Codex can't read the file for puts
 *    the file back as it was.
 *
 * Codex's home is `--codex-home`, else `CODEX_HOME`, else `~/.codex`: the one the harness uses (T3 Code's hub instance
 * has its own). The Codex program is `BOARD_CODEX`, else `codex` on the PATH, else the one inside Codex.app.
 */
import { spawn } from "node:child_process";
import { chmodSync, existsSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { executable, onPath, run } from "./proc.ts";
import { fileURLToPath } from "node:url";
import { trustedHash, withTrustedHooks } from "./codex-toml.ts";

const BOARD_PLUGIN = "board@agentbase";
const CODEX_APP = "/Applications/Codex.app/Contents/Resources/codex";
/** The Codex app's program on this platform: macOS only, so elsewhere there is none to look for. */
export const codexAppOn = (platform: NodeJS.Platform = process.platform): string | undefined => (platform === "darwin" ? CODEX_APP : undefined);

export class CodexError extends Error {}

/** The Codex program: BOARD_CODEX, else `codex` on the PATH, else the Codex app's (`app`: on macOS, Codex.app's). */
export function findCodex(env: NodeJS.ProcessEnv = process.env, app: string | undefined = codexAppOn()): string {
  if (env.BOARD_CODEX) {
    if (!executable(env.BOARD_CODEX)) throw new CodexError(`BOARD_CODEX is ${env.BOARD_CODEX}, which isn't a program.`);
    return env.BOARD_CODEX;
  }
  const found = onPath("codex", env);
  if (found) return found;
  if (app && executable(app)) return app;
  throw new CodexError("Codex isn't installed here: no codex on your PATH. Install it (npm install -g @openai/codex, or the Codex app), then run this again.");
}

/** The checkout this CLI runs from: its root holds the marketplace (`.agents/plugins/marketplace.json`). */
function checkoutRoot(): string {
  const root = fileURLToPath(new URL("../../..", import.meta.url));
  if (!existsSync(join(root, ".agents", "plugins", "marketplace.json"))) throw new CodexError(`This inbox CLI isn't running from a checkout of assistant-ui/inbox (no .agents/plugins/marketplace.json in ${root}).`);
  return resolve(root);
}

type CodexHook = { key: string; eventName?: string; currentHash: string; trustStatus: string; pluginId?: string | null };
type Listed = { codexHome?: string; hooks: CodexHook[]; errors: string[] };

/** One `codex app-server` over stdio: initialize, initialized, then hooks/list for `cwd`. */
function listHooks(bin: string, env: NodeJS.ProcessEnv, cwd: string, plugin: string, timeoutMs = 30_000): Promise<Listed> {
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
    // setEncoding: a character whose bytes come in two chunks stays whole.
    child.stderr.setEncoding("utf8").on("data", (d) => (err += d));
    child.stdout.setEncoding("utf8").on("data", (d) => {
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
          const hooks = data.flatMap((entry) => entry.hooks ?? []).filter((h) => h.pluginId === plugin || h.key.startsWith(`${plugin}:`));
          const errors = data.flatMap((entry) => entry.errors ?? []).map((e) => `${e.path ? `${e.path}: ` : ""}${e.message ?? ""}`);
          finish(undefined, { ...(codexHome && { codexHome }), hooks: [...new Map(hooks.map((h) => [h.key, h])).values()], errors });
        }
      }
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "board", title: "alto setup --codex", version: "0.1.0" } } });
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

export type CodexInstall = { codexHome: string; config: string; marketplace: string; hooks: CodexHook[]; trusted: string[]; changed: boolean };

/** The folder of releases an installed CLI's folder is in (install.ts releasesDir), its links followed; undefined for any other. */
const releasesOf = (dir: string) => (existsSync(dir) ? /^(.+\/alto-cli-releases)\/[^/]+\/lib\/node_modules\/alto-cli$/.exec(realpathSync(dir))?.[1] : undefined);

/** Whether Codex has `market` from another release of the install `root` is in. */
async function earlierRelease(bin: string, env: NodeJS.ProcessEnv, market: string, root: string): Promise<boolean> {
  const listed = await run(bin, ["plugin", "marketplace", "list", "--json"], env);
  try {
    const { marketplaces } = JSON.parse(listed.out) as { marketplaces: { name: string; marketplaceSource?: { sourceType?: string; source?: string } }[] };
    const from = marketplaces.find((m) => m.name === market)?.marketplaceSource;
    const mine = releasesOf(root);
    return from?.sourceType === "local" && typeof from.source === "string" && mine !== undefined && releasesOf(from.source) === mine;
  } catch {
    return false;
  }
}

/**
 * `root`: the marketplace's folder (the checkout's; the Alto CLI's package); `plugin`: the plugin's id there
 * (board@agentbase; the Alto CLI's alto@alto), whose hooks are the ones trusted.
 */
export async function installCodex(options: { home?: string; cwd?: string; env?: NodeJS.ProcessEnv; root?: string; plugin?: string }): Promise<CodexInstall> {
  const id = options.plugin ?? BOARD_PLUGIN;
  const env = { ...(options.env ?? process.env), ...(options.home && { CODEX_HOME: resolve(options.home) }) };
  const bin = findCodex(env);
  const root = options.root ?? checkoutRoot();
  const cwd = options.cwd ?? process.cwd();

  const market = id.split("@")[1] ?? id;
  const add = () => run(bin, ["plugin", "marketplace", "add", root], env);
  const elsewhere = (r: { out: string; err: string }) => /already added from a different source/i.test(r.err + r.out);
  let added = await add();
  if (added.code !== 0 && elsewhere(added) && (await earlierRelease(bin, env, market, root))) {
    await run(bin, ["plugin", "marketplace", "remove", market], env);
    added = await add();
  }
  if (added.code !== 0) {
    // Added before from somewhere else: its hooks aren't root's, and none of them is trusted for it (see above).
    if (elsewhere(added))
      throw new CodexError(`Codex already has a marketplace named ${market} from another source, so its ${id} isn't this one's and none of its hooks is trusted. To use this one: codex plugin marketplace remove ${market}, then run this again. Or trust that one's hooks yourself in Codex's /hooks.`);
    throw new CodexError(`codex plugin marketplace add ${root} failed: ${(added.err || added.out).trim()}`);
  }
  const plugin = await run(bin, ["plugin", "add", id], env);
  if (plugin.code !== 0) throw new CodexError(`codex plugin add ${id} failed: ${(plugin.err || plugin.out).trim()}`);

  const listed = await listHooks(bin, env, cwd, id);
  const codexHome = listed.codexHome ?? env.CODEX_HOME ?? join(homedir(), ".codex");
  if (!listed.hooks.length) throw new CodexError(`Codex lists none of ${id}'s hooks.${listed.errors.length ? ` Its errors: ${listed.errors.join("; ")}` : ""}`);
  const config = join(codexHome, "config.toml");
  const before = existsSync(config) ? readFileSync(config, "utf8") : "";
  const after = withTrustedHooks(before, Object.fromEntries(listed.hooks.map((h) => [h.key, trustedHash(h.currentHash)])), `${id}:`);
  const changed = after !== before;
  if (changed) replaceFile(config, after);

  let again: Listed;
  try {
    again = await listHooks(bin, env, cwd, id);
  } catch (error) {
    if (changed) replaceFile(config, before);
    throw new CodexError(`${error instanceof Error ? error.message : String(error)}${changed ? ` ${config} is back as it was.` : ""}`);
  }
  const untrusted = again.hooks.filter((h) => h.trustStatus !== "trusted");
  if (untrusted.length || !again.hooks.length) {
    throw new CodexError(`Codex still doesn't trust ${untrusted.length ? untrusted.map((h) => `${hookName(h)} (${h.trustStatus})`).join(", ") : `${id}'s hooks (it lists none now)`} after Inbox wrote ${config}. Trust them in Codex's /hooks instead.`);
  }
  return { codexHome, config, marketplace: root, hooks: again.hooks, trusted: again.hooks.map(hookName).sort(), changed };
}
