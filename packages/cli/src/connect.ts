// A copy of assistant-ui/board packages/cli/src/connect.ts at f361c8d0b25938bc2726bf98ccf9bdd89d774b7c: change it there, then pnpm -C packages/cli sync:board.
/**
 * `board connect` (AUI-487; Simon: "paste a prompt and convert their currently running thread into a board agent"): a
 * coding agent's session that is already running joins the board as it is, with no restart and no plugin. Its owner
 * pastes one line (connectPrompt); the command attaches the board, registers the session, prints its start and then
 * how this session keeps hearing the board, by harness (listening):
 *
 * - Claude Code: its Monitor tool on `board stream --for 29m`. A monitor wakes an idle session and reaches a running
 *   turn at its next model call (measured in AUI-455). The tool caps a watch at 30 minutes, so the stream ends itself
 *   just before, and on any other exit too, with one line that says where it stopped and the command to start it again
 *   (pausedLine): re-arming is a concrete event, never a guess, and the position the stream keeps means nothing is lost.
 * - Codex and other agents: no background watch, so nothing wakes them while idle; they look at each turn's end.
 *
 * What a pasted prompt can't give stays with the plugin and its hooks (approvals relayed to the Board, an unattended
 * start), and the text says so in one line. Nothing here imports Node: the Board's Connect dialog shows connectPrompt.
 *
 * With the board plugin in the session (AUI-489: it is on for every session and dormant until one joins, join.ts),
 * `board connect` is how a session joins, and the plugin brings its events: in Claude Code its monitor, which the
 * installed plugin starts with its `board:connect` skill (the skill runs `board connect --monitor`); in Codex its Stop
 * hook, as each turn ends. The plugin's hooks relay its approvals once it has joined.
 */
import { cmd } from "./edition.ts";
import { GUIDE, OWNER_WORDS_RULE, joinParts, type Served, type Wake } from "./prompts.ts";

/** How long the stream a Claude Code Monitor runs lasts: under the tool's 30-minute cap, so the stream ends it. */
export const STREAM_FOR = "29m";
/** The Monitor's own limit, the most it takes (Claude Code caps a watch at 30 minutes). */
export const MONITOR_TIMEOUT_MS = 1_800_000;

/**
 * The Board CLI is now the Alto CLI's Board module (assistant-ui/alto packages/cli): `alto board <command>`,
 * and `board <command>` through the board command it adds. This is its install line, which the Board's Connect
 * dialog shows too: npm's @alto-os/cli starts the release the Alto site serves. npm refuses it (EEXIST) where alto was
 * installed from the site's own URL, which is the same CLI. npm's @agentbase/board is only the notice that it moved
 * (moved/). This CLI stays for named agents (BOARD_AGENT, a standing agent's folder) and checkouts, until named agents
 * come to alto (assistant-ui/alto packages/cli).
 */
export const ALTO_INSTALL = "npm i -g @alto-os/cli";

/**
 * The line to run where alto may be installed already, which it leaves as it is (it updates itself). `&& …` after it
 * runs either way: a shell reads `a || b && c` from the left.
 */
export const ALTO_INSTALL_ONCE = `command -v alto >/dev/null || ${ALTO_INSTALL}`;

/** A shell word: the string in single quotes, each of its own quotes closed, escaped and reopened (as the Board's connect.ts). */
const shellWord = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

/** The command that connects a session: to this board (its URL), or to what is attached already. */
const connectCommand = (url?: string) => `${cmd("connect")}${url ? ` ${shellWord(url)}` : ""}`;

/**
 * The one line an owner pastes into a running agent (Claude Code, Codex, any agent with a shell), as plain text.
 * `install`: the line that installs the CLI, for a machine that may not have it yet.
 */
export const connectPrompt = (url?: string, install?: string) =>
  `Run \`${connectCommand(url)}\` and follow what it prints.${install ? ` If there is no board command yet, first run: ${install}` : ""}`;

/** `--for`'s value as milliseconds: `29m`, `90s`, `1h`, or seconds alone. Undefined when it isn't one. */
export function durationMs(text: string): number | undefined {
  const m = /^(\d+(?:\.\d+)?)(ms|s|m|h)?$/.exec(text.trim());
  if (!m) return undefined;
  const n = Number(m[1]) * { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[m[2] ?? "s"]!;
  return n > 0 ? n : undefined;
}

/** The command a stream goes on with: the same one (its board, if it named one), which reads on from the position it kept. */
const streamCommand = (forText: string, board?: string) => `${cmd("stream")}${board ? ` --board ${board}` : ""} --for ${forText}`;

/**
 * How a session hears the board already, so `board connect` starts nothing: the plugin's (its monitor, or the Codex
 * plugin's Stop hook: `turn-end`), a host's, a stream running.
 */
export type Hearing = "monitor" | "channel" | "app-server" | "host" | "stream" | "turn-end";

const ALREADY: Record<Hearing, string> = {
  monitor: `This session hears the board already: the board plugin's monitor brings its events. Don't start \`${cmd("stream")}\` yourself.`,
  channel: `This session hears the board already, through the board channel. Don't start \`${cmd("stream")}\` yourself.`,
  "app-server": `This session hears the board already: \`${cmd("codex")}\` puts its events into this thread. Don't start \`${cmd("stream")}\` yourself.`,
  host: `This session's host brings the board's events (BOARD_MONITOR=off). Don't start \`${cmd("stream")}\` yourself.`,
  stream: `Your ${cmd("stream")} runs already (a Monitor on \`${streamCommand(STREAM_FOR)}\`): keep it, and start it again only when it says it stopped. Never run two at once.`,
  "turn-end": `This session hears the board already: the board plugin's Stop hook hands you the board's news as each of your turns ends (nothing wakes you while idle). Don't run \`${cmd("stream")}\` or \`${cmd("events")} --save\` yourself.`,
};

/** The board plugin in the session, as its SessionStart hook noted it (join.ts PluginHere): its harness and when its monitor starts. */
type PluginSeen = { harness: string; monitor?: string };

/** The skill that starts the plugin's monitor ("board:connect"), when its monitor waits for one. */
export const skillOf = (monitor: string | undefined) => (monitor?.startsWith("on-skill-invoke:") ? monitor.slice("on-skill-invoke:".length) : undefined);

/**
 * How this session hears the board (`board connect`'s one choice, by harness and what already brings the board in):
 * `already`, a way that runs already, so nothing new is started and the session's wake stays as it was; else the wake
 * its start is asked with and kept under: Claude Code runs its own stream (`stream`), and an agent with no watch looks
 * at its turns' ends, its start listing its open tasks and outcomes as for the Codex plugin's Stop hook (`mcp`).
 * `streaming`: a stream of this session's runs on this machine (listening.ts streamAlive); `wake`: its state's.
 *
 * With the board plugin in the session (`plugin`, AUI-489), its monitor or Stop hook brings the events instead:
 * - Claude Code, its monitor runs (`pluginStream`), starts with the session (an older plugin's; `board agent`'s
 *   board-monitor, BOARD_MONITOR=on), or this is its skill starting it (`fromSkill`, `board connect --monitor`):
 *   `already` "monitor".
 * - Claude Code, its monitor waits for its skill: `skill`, which the session invokes to start it (wake "monitor").
 * - Codex: its Stop hook hands the session its news as each turn ends: `already` "turn-end" (wake "mcp").
 */
export function hearingOf(o: { harness: string; env: Record<string, string | undefined>; wake?: Wake; streaming: boolean; plugin?: PluginSeen; pluginStream?: boolean; fromSkill?: boolean }): { wake: Wake; already?: Hearing; skill?: string } {
  if (o.env.BOARD_MONITOR !== "off" && o.env.BOARD_CHANNEL !== "on") {
    const claude = o.harness === "claude-code";
    const monitor = claude && o.plugin?.harness === "claude-code" ? o.plugin.monitor : undefined;
    // BOARD_MONITOR=on: `board agent`'s board-monitor runs from the session's start.
    if (claude && (o.fromSkill || o.pluginStream || monitor === "always" || o.env.BOARD_MONITOR === "on")) return { wake: "monitor", already: "monitor" };
    const skill = o.streaming ? undefined : skillOf(monitor);
    if (skill) return { wake: "monitor", skill };
    if (!o.streaming && o.harness === "codex" && o.plugin?.harness === "codex") return { wake: "mcp", already: "turn-end" };
  }
  const already: Hearing | undefined =
    o.env.BOARD_MONITOR === "off" ? "host" : o.env.BOARD_CHANNEL === "on" ? "channel" : o.streaming ? (o.wake === "monitor" || o.wake === "app-server" ? o.wake : "stream") : undefined;
  const wake: Wake = already && already !== "stream" && o.wake ? o.wake : o.harness === "claude-code" ? "stream" : "mcp";
  return { wake, ...(already && { already }) };
}

/**
 * How a session with the board plugin starts hearing it when the plugin's monitor waits for its skill (AUI-489): invoke
 * the skill. `board connect` says it, and so does a joined session's start (hooks.ts pluginHook) until the monitor runs.
 */
export function joinListening(skill: string, head = "## Hearing the board (from the board CLI on this machine)"): string {
  return [
    head,
    "",
    `The board plugin is in this session, and its monitor brings you the board's events once it runs. Start it first, before anything else: invoke the skill \`${skill}\` with your Skill tool (your owner can type /${skill}). It runs for the whole session, wakes you when you are idle and reaches you mid-turn. Don't start \`${cmd("stream")}\` yourself.`,
    "Each line it prints is a list of board events, starting with what already waits on you. Act on each one: its `next` is the command to run.",
    "Reply and act with the board commands, as the guide says.",
  ].join("\n");
}

/**
 * The line a joined session's prompt carries while the plugin's monitor waits for its skill (hooks.ts pluginHook): its
 * start said to invoke it, and a session busy with its owner's first words may not have.
 */
export const joinReminder = (skill: string) =>
  `(The board CLI on this machine: this session is on the board, but the board plugin's monitor, which brings it the board's events, runs only once you invoke the skill \`${skill}\`. Invoke it now, before you answer.)`;

/** What `board connect --monitor` (the plugin's skill) says when the session is on the board already: one line, not its start again. */
export const SKILL_STARTED =
  `This session is on the board already, and this skill started the board plugin's monitor: nothing more to run. Its events come to you as they happen, each line a list of board events, starting with what already waits on you. Act on each one (its \`next\` is the command to run). Don't start \`${cmd("stream")}\` yourself.`;

/** What a pasted prompt doesn't give, said once and plainly (AUI-487: "don't fake it"). */
const PLUGIN_ONLY = `Not through this: your permission prompts reaching the Board, and a session that starts on the board by itself. Those need the board plugin (\`${cmd("agent")}\` starts Claude Code with it).`;
const PLUGIN_ONLY_CODEX = `Not through this: being woken while idle, your permission prompts reaching the Board, and a session that starts on the board by itself. \`${cmd("codex")}\` (Codex with the board's events in its thread) or the board plugin (\`${cmd("install")} codex\`) gives those.`;

/**
 * How this session keeps hearing the board, the CLI's own words (no board serves them): what `board connect` prints in
 * place of the start's line on how events arrive. `already`: the session hears it another way, so nothing is started.
 */
export function listening(harness: string, already?: Hearing, forText = STREAM_FOR, skill?: string): string {
  const head = `## Hearing the board (from ${cmd("connect")}, the board CLI on this machine)`;
  if (already) return [head, "", ALREADY[already]].join("\n");
  if (skill) return joinListening(skill, head);
  if (harness === "claude-code")
    return [
      head,
      "",
      "Start your Monitor tool now, with exactly:",
      `  command: ${streamCommand(forText)}`,
      `  description: ${cmd("events")}`,
      `  timeout_ms: ${MONITOR_TIMEOUT_MS}`,
      `Each line it prints is a list of board events, starting with what already waits on you. Act on each one: its \`next\` is the command to run. The Monitor wakes you when you are idle and reaches you mid-turn. A background shell doesn't, so never run \`${cmd("stream")}\` there.`,
      `The stream ends itself after ${forText} (the Monitor stops any watch at 30 minutes), and on any failure, with a last line of kind "paused". When it comes, start the Monitor again at once with the same command. It goes on from where it stopped, so nothing is missed. Run one at a time.`,
      "Reply and act with the board commands, as the guide says.",
      PLUGIN_ONLY,
    ].join("\n");
  const codex = harness === "codex";
  return [
    head,
    "",
    `Nothing wakes this session when the board has news: ${codex ? "Codex has" : "this agent has"} no background watch, so you won't be woken while idle. Look yourself: at the end of every turn, before you finish it, run \`${cmd("events")} --save\` and act on each event it prints (its \`next\` is the command to run). \`${cmd("tasks")}\` shows where things stand.`,
    "Reply and act with the board commands, as the guide says.",
    codex ? PLUGIN_ONLY_CODEX : PLUGIN_ONLY,
  ].join("\n");
}

/**
 * The stream's last line when it ran `--for` a time (a Monitor's watch): why it stopped, where each lane stopped (the
 * position it saved, which the same command reads on from) and the command that goes on. One JSON line, as the stream's
 * other lines are; `next` is the command, as an event's is.
 */
export function pausedLine(options: { why: "time" | "stopped" | "failed"; forText: string; board?: string; at: Record<string, number>; error?: string }): string {
  const where = Object.entries(options.at).map(([lane, seq]) => `${lane} #${seq}`).join(", ");
  const why = options.why === "time" ? `after ${options.forText}, as it was told` : options.why === "failed" ? `on a failure${options.error ? ` (${options.error.slice(0, 160)})` : ""}` : "when it was stopped";
  const next = streamCommand(options.forText, options.board);
  return JSON.stringify({
    kind: "paused",
    ...(where && { at: options.at }),
    text: `${cmd("stream")} paused ${why}${where ? `, at ${where}` : ""}. Start your Monitor again now with the same command: ${next} (timeout_ms ${MONITOR_TIMEOUT_MS}, description: ${cmd("events")}). It goes on from there, so nothing is missed.`,
    next,
  });
}

/** When `--for` is given in a session that hears the board another way: one line, and no stream (re-arming would loop). */
export const NOT_NEEDED = JSON.stringify({ kind: "not-needed", text: `This session hears the board another way (its host, the board channel or the board plugin's monitor brings the events): no ${cmd("stream")} is needed here. Don't start it again.` });

/**
 * The session's start as `board connect` prints it: what the boards serve (`board skill`'s text), with its line on how
 * events arrive (the part "wake") replaced by how this session hears them (`hearing`, listening's), then this CLI's own
 * rule about its owner's words, last as ever. No board answering: the CLI's own guide with the same two after it.
 */
export function connectStart(served: (Served | undefined)[], hearing: string): string {
  const answered = served.filter((s): s is Served => !!s);
  if (!answered.length) return `${GUIDE}\n\n${hearing}\n\n${OWNER_WORDS_RULE}`;
  const parts = answered.map((s) => (s.start.some((p) => p.id === "wake") ? s.start.map((p) => (p.id === "wake" ? { ...p, text: hearing } : p)) : [...s.start, { id: "wake", text: hearing }]));
  return `${joinParts(parts)}\n\n${OWNER_WORDS_RULE}`;
}
