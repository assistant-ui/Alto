// The last thing a session's agent said on this page, for what the person answers it with (agent-commands.ts `saw`). The
// transcript notes it as it draws (agents/sessions/agent-transcript.tsx).
import { lastSaidIn } from "./agent-commands";

const lines = new Map<string, readonly string[]>();
export const noteLines = (session: string, log: readonly string[]) => void lines.set(session, log);
export const sawOf = async (session: string): Promise<{ saw?: string }> => {
  const saw = await lastSaidIn(lines.get(session) ?? []);
  return saw ? { saw } : {};
};
