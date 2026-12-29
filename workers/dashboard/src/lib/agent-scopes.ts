// What an agent may do on a host itself, outside any app's files: one table, for the auth provider that grants them
// (workers/cloud/identity/auth/auth.ts, a host with one account), the hosts that check them, and the shell that shows them (Accounts).
// Pure, with no imports, so the browser takes it as it is.

/**
 * What an agent may do on a host itself, outside any app's files: each scope is
 * one action, named as the CLI asks for it (`scope`) and described as the approve page shows it. A later action is one
 * more line here and one more route on the host; nothing else changes.
 */
export const AGENT_SCOPES = {
  "apps:list": "See which apps this host keeps a build of",
  "files:create": "Make a new file of an app on this host (sending the app's signed build if the host has none)",
  "sessions:use": "Make and end your agent sessions on this host, open your connections on this host in them (your keys and sign-ins), and connect itself to them. It uses a file only after you open it in one of its sessions",
} as const;
export type AgentScope = keyof typeof AGENT_SCOPES;
const isAgentScope = (s: string): s is AgentScope => Object.hasOwn(AGENT_SCOPES, s);

/**
 * The host actions a device grant's `scope` asks for, in AGENT_SCOPES order; [] when it asks none. The OpenID ones
 * (`openid`, `profile`, `email`, `offline_access`) carry no colon and are not actions. Null: it names an action this
 * host doesn't know, which it never grants in part.
 */
export function agentScopes(scope: string | null | undefined): AgentScope[] | null {
  const asked = new Set((scope ?? "").split(/\s+/).filter((s) => s.includes(":")));
  if ([...asked].some((s) => !isAgentScope(s))) return null;
  return (Object.keys(AGENT_SCOPES) as AgentScope[]).filter((s) => asked.has(s));
}

/** How an agent reaches a file, in words (Accounts, a file's Share sheet). */
export const AGENT_VIA = { mcp: "MCP", cli: "CLI", git: "git" } as const;
export type AgentVia = keyof typeof AGENT_VIA;
