/**
 * Who is calling: the harness session this process runs in (from the harness's environment, or a hook's input) and the
 * agent that session is on the board. A session agent's id is its session id; a session that registered as a named
 * agent (`board agent register --named <id>`) keeps that id. Outside a harness there is no agent: the member acts.
 */
import { sessionState } from "./config.ts";
import type { Identity } from "./client.ts";
import type { Harness } from "./protocol.ts";

export const envSession = (env: NodeJS.ProcessEnv = process.env): string | undefined => env.BOARD_SESSION || env.CLAUDE_CODE_SESSION_ID || env.CLAUDE_SESSION_ID || env.CODEX_THREAD_ID || undefined;

export const envHarness = (env: NodeJS.ProcessEnv = process.env): Harness => {
  if (env.BOARD_HARNESS === "claude-code" || env.BOARD_HARNESS === "codex" || env.BOARD_HARNESS === "other") return env.BOARD_HARNESS;
  if (env.CLAUDE_CODE_SESSION_ID || env.CLAUDE_SESSION_ID || env.CLAUDECODE) return "claude-code";
  if (env.CODEX_THREAD_ID) return "codex";
  return "other";
};

export function identityOf(session: string | undefined = envSession(), env: NodeJS.ProcessEnv = process.env): Identity {
  const agent = env.BOARD_AGENT || (session ? (sessionState(session)?.agent ?? session) : undefined);
  return { ...(agent && { agent }), ...(session && { session }) };
}
