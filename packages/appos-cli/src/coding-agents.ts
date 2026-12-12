// A copy of assistant-ui/board packages/cli/src/coding-agents.ts at 68e81599c94a41fff23ee25b99977cb351f69bf4: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * The coding agents `board agent` starts (AUI-488): Claude Code (the board plugin for that run, agent.ts), Codex (as
 * `board codex` runs it, codex-wake.ts) or Antigravity's CLI (as `board antigravity` runs it, antigravity-wake.ts). In
 * a terminal it asks which, each marked installed or not, and offers to install a missing one instead of failing. Each
 * is found as its launch finds it: claude is BOARD_CLAUDE, else `claude` on the PATH; codex is BOARD_CODEX, else
 * `codex` on the PATH, else the Codex app's (codex.ts findCodex); agy is BOARD_ANTIGRAVITY, else `agy` on the PATH,
 * else ~/.local/bin/agy (antigravity.ts locateAgy). Its version is what `--version` says. A missing one installs from
 * its official npm package (INSTALL), only once the person says yes, never with sudo; Antigravity has none (its
 * installer is a script piped to a shell), so it is named for the person to run. The last one picked on this machine
 * is the default (`coding-agent.json` in the CLI's config).
 */
import { execFile, spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, join } from "node:path";
import { AGY_INSTALL, locateAgy } from "./antigravity.ts";
import { findCodex } from "./codex.ts";
import { pickedAgent, savePickedAgent } from "./config.ts";

export type CodingAgent = "claude" | "codex" | "antigravity";
export const CODING_AGENTS: readonly CodingAgent[] = ["claude", "codex", "antigravity"];
export const AGENT_NAME: Record<CodingAgent, string> = { claude: "Claude Code", codex: "Codex", antigravity: "Antigravity" };

/**
 * What installs each, as the person would type it: the official npm packages, Anthropic's and OpenAI's (no script piped
 * to a shell). It runs only after a yes, and never with sudo: a global npm folder the person can't write to fails with
 * npm's own message, and they run it themselves.
 */
export const INSTALL: Record<Exclude<CodingAgent, "antigravity">, string[]> = {
  claude: ["npm", "install", "-g", "@anthropic-ai/claude-code"],
  codex: ["npm", "install", "-g", "@openai/codex"],
};

/** Where an agent is: its program, and whether it is the Codex app's (no codex on the PATH). */
export type Located = { bin: string; app?: true };

const executable = (path: string) => {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

const onPath = (name: string, env: NodeJS.ProcessEnv): string | undefined => {
  for (const dir of (env.PATH ?? "").split(delimiter)) if (dir && executable(join(dir, name))) return join(dir, name);
  return undefined;
};

/**
 * The agent's program as its launch would run it, or nothing when it isn't installed. BOARD_CLAUDE or BOARD_CODEX is
 * taken as it is (its launch says what's wrong with it): set on purpose, it is never offered an install. `codexApp`:
 * the Codex app's program, looked for on any platform (by default findCodex's: Codex.app's on macOS, none elsewhere).
 */
export function locate(agent: CodingAgent, env: NodeJS.ProcessEnv, codexApp?: string): Located | undefined {
  if (agent === "claude") {
    const bin = env.BOARD_CLAUDE || onPath("claude", env);
    return bin ? { bin } : undefined;
  }
  if (agent === "antigravity") {
    const bin = locateAgy(env);
    return bin ? { bin } : undefined;
  }
  if (env.BOARD_CODEX) return { bin: env.BOARD_CODEX };
  const path = onPath("codex", env);
  if (path) return { bin: path };
  try {
    return { bin: findCodex(env, codexApp), app: true };
  } catch {
    return undefined;
  }
}

/** What `<bin> --version` says, as a version (`2.1.332 (Claude Code)`, `codex-cli 0.142.5`); nothing when it doesn't answer in time. */
export function versionOf(bin: string, env: NodeJS.ProcessEnv, timeoutMs = 3000): Promise<string | undefined> {
  return new Promise((done) => {
    execFile(bin, ["--version"], { env, timeout: timeoutMs }, (error, stdout) => done(error ? undefined : /\d+\.\d+[\w.+-]*/.exec(String(stdout))?.[0]));
  });
}

export type Found = Located & { version?: string };

/** Each agent, where it is and its version, looked up side by side (each `--version` takes a few ms). */
export async function detect(env: NodeJS.ProcessEnv, codexApp?: string): Promise<Record<CodingAgent, Found | undefined>> {
  const found = await Promise.all(
    CODING_AGENTS.map(async (agent) => {
      const where = locate(agent, env, codexApp);
      return where && { ...where, version: await versionOf(where.bin, env) };
    }),
  );
  return { claude: found[0], codex: found[1], antigravity: found[2] };
}

/** How the picker shows an agent: its name, and whether it is installed (its version), or not. */
export function pickLabel(agent: CodingAgent, found: Found | undefined): string {
  if (!found) return `${AGENT_NAME[agent]} (not installed)`;
  const version = found.version ? `, ${found.version}` : "";
  return `${AGENT_NAME[agent]} (installed${found.app ? " in the Codex app" : ""}${version})`;
}

/** The agent picked last on this machine, if it is one of these. */
export const lastPicked = (): CodingAgent | undefined => {
  const agent = pickedAgent();
  return CODING_AGENTS.find((a) => a === agent);
};
export const savePicked = (agent: CodingAgent) => savePickedAgent(agent);

/** Runs an install command in this terminal, answering its exit code (127: its program isn't on the PATH). */
export type Installer = (command: string[]) => Promise<number>;

export const runInstall: Installer = ([bin, ...args]) =>
  new Promise((done) => {
    // Windows' npm is npm.cmd, which only a shell runs.
    const child = spawn(bin!, args, { stdio: "inherit", shell: process.platform === "win32" });
    child.on("error", () => done(127));
    child.on("exit", (code) => done(code ?? 1));
  });

/** What `board agent` says where it can't offer the install (outside a terminal): how to install it, then run it again. */
export function notInstalled(agent: CodingAgent, install: string): string {
  if (agent === "antigravity")
    return [
      "board agent --antigravity runs Antigravity's CLI, and there is no agy on your PATH. Install it with Google's installer, then run board agent again:",
      `  ${AGY_INSTALL}`,
      "Other ways: https://antigravity.google/docs/getting-started. An agy somewhere else: BOARD_ANTIGRAVITY=<path> board agent --antigravity",
    ].join("\n");
  if (agent === "claude")
    return [
      "board agent runs Claude Code, and there is no claude on your PATH. Install it, then run board agent again:",
      `  ${install}`,
      "Other ways (Homebrew, Windows): https://code.claude.com/docs/en/setup. A claude somewhere else: BOARD_CLAUDE=<path> board agent",
    ].join("\n");
  return [
    "board agent --codex runs Codex, and there is no codex on your PATH (nor the Codex app). Install it, then run board agent again:",
    `  ${install}`,
    "Other ways: the Codex app, brew install --cask codex. A codex somewhere else: BOARD_CODEX=<path> board agent --codex",
  ].join("\n");
}
