/** A host's agent needs its person there. The host gives the start in milliseconds. */
export interface AgentWait {
  for: "permission" | "sign-in" | "screen";
  since: number;
}

export function agentWait(value: unknown): AgentWait | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const { for: reason, since } = value as Record<string, unknown>;
  if (reason !== "permission" && reason !== "sign-in" && reason !== "screen") return;
  if (typeof since !== "number" || !Number.isFinite(new Date(since).getTime())) return;
  return { for: reason, since };
}

/** `agent`: its name for people, such as "Claude Code". */
export function waitWords(host: string, agent: string, wait: AgentWait): string {
  const what = wait.for === "permission" ? "Waits for your OK" : wait.for === "sign-in" ? `${agent} isn't signed in` : "Waits for you";
  const when = new Date(wait.since).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return `${what} on ${host} · since ${when}`;
}
