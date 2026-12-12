// A copy of assistant-ui/board packages/cli/src/identity.ts at aa5bfb454d379ebe66a8223060b6eff14f273153: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * Who is calling: the harness session this process runs in (from the harness's environment, or a hook's input) and the
 * agent that session is on the board. A session agent's id is its session id; a session that registered as a named
 * agent (`board agent register --named <id>`) keeps that id. Outside a harness there is no agent: the member acts, except
 * on a host whose sign-in is an agent's (a personal appOS host): the board takes the agent its platform names.
 */
import { sessionState } from "./config.ts";
import type { Identity } from "./client.ts";
import type { Harness } from "./protocol.ts";

/**
 * The harness session this process runs in. Antigravity's conversation comes before Claude Code's and Codex's: agy hands
 * its commands the environment it was started with, so one started from a Claude Code session carries that session's id
 * too, and the command is the Antigravity conversation's.
 */
export const envSession = (env: NodeJS.ProcessEnv = process.env): string | undefined => env.BOARD_SESSION || env.ANTIGRAVITY_CONVERSATION_ID || env.CLAUDE_CODE_SESSION_ID || env.CLAUDE_SESSION_ID || env.CODEX_THREAD_ID || undefined;

export const envHarness = (env: NodeJS.ProcessEnv = process.env): Harness => {
  if (env.BOARD_HARNESS === "claude-code" || env.BOARD_HARNESS === "codex" || env.BOARD_HARNESS === "antigravity" || env.BOARD_HARNESS === "other") return env.BOARD_HARNESS;
  if (env.ANTIGRAVITY_CONVERSATION_ID) return "antigravity"; // first, as in envSession
  if (env.CLAUDE_CODE_SESSION_ID || env.CLAUDE_SESSION_ID || env.CLAUDECODE) return "claude-code";
  if (env.CODEX_THREAD_ID) return "codex";
  return "other";
};

export function identityOf(session: string | undefined = envSession(), env: NodeJS.ProcessEnv = process.env): Identity {
  const agent = env.BOARD_AGENT || (session ? (sessionState(session)?.agent ?? session) : undefined);
  return { ...(agent && { agent }), ...(session && { session }) };
}
