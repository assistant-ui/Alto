// Only with pnpm app:stub community and ?agents=made-up: the stub's made-up sessions (scripts/app-stub/agents.ts) as agents here.
import { alto } from "@alto-os/sdk";
import type { State } from "../shared/community";
import type { Send } from "./main";

export async function addMadeUp(state: State, send: Send) {
  const here = new Set(Object.values(state.sessions).flatMap((own) => Object.values(own)));
  for (const s of await alto.agents.list())
    if (!here.has(s.id)) await send.agentAdd(`agent-${s.id.slice(-8)}`, s.id, { name: s.name, provider: s.provider, channels: [state.channels[0]!.id], mode: "mentions" });
}
