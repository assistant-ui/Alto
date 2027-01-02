import { waitWords } from "../../../../../packages/protocol/src/agent-wait";
import { PROVIDER_NAMES } from "../../../../cloud/agents/sessions/protocol";
import type { HostSessionView } from "./session-client";

/** A start awaiting confirmation (waits: true) has its own instructions. */
export function agentProblem(host: string, s: HostSessionView): string | undefined {
  if (s.state === "ended" || s.failed) return;
  if (s.waits && s.waits !== true) return waitWords(host, PROVIDER_NAMES[s.provider] ?? s.provider, s.waits);
  if (s.state === "error") return `This agent had a problem on ${host}`;
}
