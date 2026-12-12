// A copy of assistant-ui/board packages/cli/src/channel-check.ts at aa5bfb454d379ebe66a8223060b6eff14f273153: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * Whether a `board agent --channels` session hears its boards (AUI-474). Two ways it silently didn't, in the trial
 * (AUI-455), with the session looking healthy:
 *
 * - The channel plugin runs `board channel` from the PATH claude gets, which may be another CLI than this one (a checkout
 *   behind main: "Unknown command channel"). Claude Code shows that only as a ✗ in /mcp, and remembers it in
 *   mcp-needs-auth-cache.json: later sessions skip the server without a word.
 * - Claude Code drops a channel's messages when the plugin isn't on its approved channels allowlist (the development
 *   flag not taken, a setting that doesn't count), and says so only among its start's hidden notices.
 *
 * So, before claude starts, the `board` on that PATH is asked whether it has the command (channelPreflight). After, the
 * channel server notes in a file of the launch's (BOARD_CHANNEL_STATUS, board agent sets it) when Claude Code started it,
 * when it pushed its first message, and whether that message reached the session's transcript. The plugin's monitor,
 * asleep while the channel follows the board, watches that file (channelWatch): a server that never started, or a
 * message that never arrived, and it says why, in words the session reads, and follows the board itself.
 */
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { reinstallCommand } from "./update.ts";

/** How long after the monitor starts the channel server has to be started by Claude Code (it starts with the session). */
export const SERVER_WAIT_MS = 30_000;
/** How long after its first push the message has to be in the session's transcript. */
export const DELIVERY_WAIT_MS = 10_000;
/** How long the probe of `board channel` may take. */
const PROBE_MS = 15_000;

const executable = (file: string) => {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** The `board` the channel plugin's `board channel` runs: the first on the PATH claude gets. */
export function boardOnPath(env: NodeJS.ProcessEnv = process.env): string | undefined {
  for (const dir of (env.PATH ?? "").split(delimiter)) if (dir && executable(join(dir, "board"))) return join(dir, "board");
  return undefined;
}

/**
 * `<bin> channel` with nothing on its stdin and the channel off: a CLI with the command says it follows nothing and ends
 * at once with 0; one without it refuses ("Unknown command").
 */
export function probeChannel(bin: string, env: NodeJS.ProcessEnv = process.env): { ok: boolean; said: string } {
  const { BOARD_CHANNEL: _, ...rest } = env;
  const r = spawnSync(bin, ["channel"], { input: "", encoding: "utf8", timeout: PROBE_MS, env: rest });
  const said = `${r.stderr ?? ""}${r.stdout ?? ""}`.split("\n").find((l) => l.trim() && !/BOARD_CHANNEL isn't on/.test(l))?.trim() ?? "";
  if (r.error) return { ok: false, said: r.error.message };
  return { ok: r.status === 0, said };
}

/** Claude Code's own folder: CLAUDE_CONFIG_DIR, else ~/.claude. */
export const claudeConfigDir = (env: NodeJS.ProcessEnv = process.env) => env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");

/** board-channel as Claude Code installs it from this repository's marketplace (.claude-plugin/marketplace.json, AUI-491). */
export const CHANNEL_PLUGIN_ID = "board-channel@agentbase";

const jsonAt = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as unknown;
  } catch {
    return undefined;
  }
};

/** Where Claude Code reads this machine's managed settings (managed-settings.json, and managed-settings.d/*.json beside it). */
export function managedSettingsDir(platform: NodeJS.Platform = process.platform): string {
  if (platform === "darwin") return "/Library/Application Support/ClaudeCode";
  if (platform === "win32") return "C:\\Program Files\\ClaudeCode";
  return "/etc/claude-code";
}

/**
 * Whether this machine's managed settings put board-channel@agentbase on Claude Code's channel allowlist
 * (`allowedChannelPlugins`, which replaces Anthropic's own list). On a personal account only the managed file's list
 * counts; user, project and local settings are ignored (AUI-455). Claude Code takes an entry as `{ "marketplace":
 * "agentbase", "plugin": "board-channel" }` or as the string `board-channel@agentbase`. A file that can't be read: no.
 */
export function channelAllowlisted(dir = managedSettingsDir()): boolean {
  let dropIns: string[] = [];
  try {
    dropIns = readdirSync(join(dir, "managed-settings.d"))
      .filter((f) => f.endsWith(".json"))
      .map((f) => join(dir, "managed-settings.d", f));
  } catch {}
  return [join(dir, "managed-settings.json"), ...dropIns].some((file) => {
    const list = (jsonAt(file) as { allowedChannelPlugins?: unknown } | undefined)?.allowedChannelPlugins;
    return (
      Array.isArray(list) &&
      list.some((e: unknown) => e === CHANNEL_PLUGIN_ID || (typeof e === "object" && e !== null && (e as { marketplace?: unknown }).marketplace === "agentbase" && (e as { plugin?: unknown }).plugin === "board-channel"))
    );
  });
}

/**
 * Whether Claude Code has board-channel@agentbase installed, on or off (its plugins' record, plugins/installed_plugins.json
 * in its folder, with the plugin still where the record says). A copy loaded by --plugin-dir is board-channel@inline,
 * which no allowlist entry for agentbase lets in: the allowlist needs this one.
 */
export function channelInstalled(env: NodeJS.ProcessEnv = process.env): boolean {
  const record = jsonAt(join(claudeConfigDir(env), "plugins", "installed_plugins.json")) as { plugins?: Record<string, unknown> } | undefined;
  const installs = record?.plugins?.[CHANNEL_PLUGIN_ID];
  return Array.isArray(installs) && installs.some((i: unknown) => typeof (i as { installPath?: unknown })?.installPath === "string" && existsSync(join((i as { installPath: string }).installPath, ".claude-plugin", "plugin.json")));
}

/** Claude Code's file of MCP servers that failed, when it names the channel's: it skips that server without a word. */
export function failedServerCache(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const file = join(claudeConfigDir(env), "mcp-needs-auth-cache.json");
  try {
    return readFileSync(file, "utf8").includes("board-channel") ? file : undefined;
  } catch {
    return undefined;
  }
}

/** What stops a --channels launch (`error`), and what it says first (`warning`). */
export function channelPreflight(env: NodeJS.ProcessEnv = process.env, probe = probeChannel): { error?: string; warning?: string } {
  const cache = failedServerCache(env);
  const warning = cache
    ? `board agent --channels: Claude Code remembers the board channel's server as failed (${cache}) and may skip it in this session without a word. If the board's events don't come, remove its board-channel entry there.`
    : undefined;
  const bin = boardOnPath(env);
  if (!bin)
    return { error: `board agent --channels: the channel runs \`board channel\` from your PATH, and there's no board on it. Install the CLI again (${reinstallCommand()}), then run board agent --channels again.` };
  const { ok, said } = probe(bin, env);
  if (!ok)
    return {
      error: [
        `board agent --channels: the board on your PATH (${bin}) has no channel command${said ? ` (it says: ${said})` : ""}. The channel runs that one, so the session would hear nothing, and Claude Code would skip the server after.`,
        "Update it (board update, or pull and install the checkout it runs), then run board agent --channels again.",
      ].join("\n"),
      ...(warning && { warning }),
    };
  return warning ? { warning } : {};
}

/** What the channel server notes for its launch (ms since the epoch). */
export type ChannelStatus = { initialized?: number; pushed?: number; delivered?: number; dropped?: number };

export function readStatus(file: string): ChannelStatus {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as ChannelStatus;
  } catch {
    return {};
  }
}

export function noteStatus(file: string | undefined, patch: ChannelStatus) {
  if (!file) return;
  try {
    writeFileSync(file, JSON.stringify({ ...readStatus(file), ...patch }));
  } catch {}
}

/**
 * Whether a channel message reached this session: its transcript (CLAUDE_CONFIG_DIR's projects/<project>/<session>.jsonl)
 * has one from the board channel. Undefined when that can't be told: no session id, or no projects folder there.
 */
export function transcriptHasChannel(env: NodeJS.ProcessEnv = process.env): boolean | undefined {
  const session = env.CLAUDE_CODE_SESSION_ID;
  const projects = join(claudeConfigDir(env), "projects");
  if (!session || !existsSync(projects)) return undefined;
  let dirs: string[];
  try {
    dirs = readdirSync(projects);
  } catch {
    return undefined;
  }
  for (const dir of dirs) {
    try {
      const text = readFileSync(join(projects, dir, `${session}.jsonl`), "utf8");
      if (text.split("\n").some((l) => l.includes("<channel") && l.includes("plugin:board-channel"))) return true;
    } catch {}
  }
  return false;
}

/** What the session reads when the channel server never started. */
export const notStarted = (env: NodeJS.ProcessEnv = process.env) =>
  [
    "The board's channel isn't on in this session: Claude Code didn't start its board-channel server (`board channel`), so your boards' events wouldn't reach you through it.",
    `In /mcp it shows with a ✗ if it failed to start; Claude Code then skips it in later sessions until its board-channel entry is removed from ${join(claudeConfigDir(env), "mcp-needs-auth-cache.json")}.`,
    "This monitor follows your boards instead. Tell your owner the channel didn't start.",
  ].join(" ");

/** What the session reads when Claude Code dropped the channel's messages. */
export const DROPPED = [
  "Claude Code isn't delivering the board channel's messages in this session: plugin:board-channel@inline is most likely not on its approved channels allowlist. Claude Code says so only among its start's notices (behind \"more notices hidden\", ctrl+o).",
  "board agent --channels names it to --dangerously-load-development-channels: confirm the development channel when Claude Code asks at the start. allowedChannelPlugins in a settings file doesn't count for it.",
  "This monitor follows your boards instead. Tell your owner the channel isn't heard.",
].join(" ");

/** The same when board agent named the installed plugin to --channels, on this machine's allowlist (BOARD_CHANNEL_ROUTE=allowlist). */
export const DROPPED_ALLOWLISTED = [
  `Claude Code isn't delivering the board channel's messages in this session: board agent named plugin:${CHANNEL_PLUGIN_ID} to --channels, as this machine's managed settings allowlist it, and Claude Code didn't let it in. Claude Code says why only among its start's notices (behind "more notices hidden", ctrl+o): most likely the managed settings file changed, or the account's organization keeps channels off (channelsEnabled).`,
  "This monitor follows your boards instead. Tell your owner the channel isn't heard.",
].join(" ");

/** What the session reads when its channel's messages were dropped, by how board agent named the channel. */
export const droppedText = (env: NodeJS.ProcessEnv = process.env) => (env.BOARD_CHANNEL_ROUTE === "allowlist" ? DROPPED_ALLOWLISTED : DROPPED);

/**
 * What board agent says in the terminal once claude has exited (`ranMs`: how long it ran): the channel wasn't heard. A
 * session too short for the server to have started says nothing.
 */
export function channelAfter(s: ChannelStatus, ranMs: number, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (s.dropped && env.BOARD_CHANNEL_ROUTE === "allowlist")
    return `board agent --channels: Claude Code dropped the board channel's messages in that session (plugin:${CHANNEL_PLUGIN_ID}, named to --channels, wasn't let in: see the managed settings in ${managedSettingsDir()}). The plugin's monitor followed your boards instead.`;
  if (s.dropped)
    return "board agent --channels: Claude Code dropped the board channel's messages in that session (plugin:board-channel@inline not on its approved channels allowlist: confirm the development channel when it asks at the start). The plugin's monitor followed your boards instead.";
  if (!s.initialized && ranMs >= SERVER_WAIT_MS)
    return `board agent --channels: Claude Code never started the board channel's server in that session (see /mcp; a server that failed once is skipped until its board-channel entry is removed from ${join(claudeConfigDir(env), "mcp-needs-auth-cache.json")}). The plugin's monitor followed your boards instead.`;
  return undefined;
}

/**
 * The plugin's monitor while the channel follows the board: resolves with what to tell the session once the channel
 * isn't heard (its server not started SERVER_WAIT_MS after this starts, or its first message dropped); otherwise never.
 */
export function channelWatch(file: string, options: { env?: NodeJS.ProcessEnv; waitMs?: number; pollMs?: number } = {}): Promise<string> {
  const env = options.env ?? process.env;
  const started = Date.now();
  return new Promise((resolve) => {
    const look = () => {
      const s = readStatus(file);
      if (s.dropped) return resolve(droppedText(env));
      if (!s.initialized && Date.now() - started >= (options.waitMs ?? SERVER_WAIT_MS)) return resolve(notStarted(env));
      // Heard: nothing more to watch.
      if (s.delivered) return;
      // The monitor keeps itself up (cli.ts); the watch alone doesn't.
      setTimeout(look, options.pollMs ?? 1000).unref?.();
    };
    look();
  });
}
