// A copy of assistant-ui/tracehub src/protocol/sessionRef.ts at c03cbf7318ce9a5c0817aaa8ff2ef10cb4f3df5c: change it there, then pnpm tracehub:sync.
export const AGENTS = ["claude", "codex", "opencode", "antigravity"] as const;
export type Agent = (typeof AGENTS)[number];

export interface SessionRef {
  agent: Agent;
  id: string;
}

const AGENT = AGENTS.join("|");
const REF = new RegExp(`^(${AGENT}):([A-Za-z0-9._-]+)$`);
const NAME = new RegExp(`^(${AGENT})-([A-Za-z0-9._-]+)\\.jsonl$`);

// "claude:<id>", as the CLI prints and accepts a session.
export function parseSessionRef(input: string): SessionRef | undefined {
  const m = REF.exec(input.trim());
  return m ? { agent: m[1] as Agent, id: m[2]! } : undefined;
}

export function formatSessionRef(ref: SessionRef): string {
  return `${ref.agent}:${ref.id}`;
}

// "claude-<id>.jsonl", as tracehub names a session.
export function parseSessionName(name: string): SessionRef | undefined {
  const m = NAME.exec(name);
  return m ? { agent: m[1] as Agent, id: m[2]! } : undefined;
}

export function sessionName(ref: SessionRef): string {
  return `${ref.agent}-${ref.id}.jsonl`;
}
