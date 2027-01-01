/**
 * A person's workspace as `inbox.json` keeps it beside `boards.json`, and its routes under `/api/triage/`
 * (apps/inbox/src/actor/triage.ts): its events lane (its sessions' news) and its files.
 */
import { join } from "node:path";
import { BoardClient, agentSays, type Identity, type OnWait } from "./client.ts";
import { configDir, readJson, writeJson, type BoardEntry } from "./config.ts";
import type { SessionLaneEvent } from "./session.ts";

/** The workspace over HTTP under `/api/triage/`: the same requests, sign-in and retries as an inbox's. */
export class TriageClient extends BoardClient {
  protected override readonly area: string = "triage";
  protected override readonly mcpArea: string = "workspace";
  protected override says() {
    return agentSays(this.identity.agent);
  }

  triageCommand = (command: "agent.gone", args: Record<string, unknown>) => this.request<{ changed: boolean }>("POST", "commands", { command, args });
}

const triageFile = () => join(configDir(), "inbox.json");
/** The workspace attached here, if any. */
export const personalTriage = (): BoardEntry | undefined => readJson<{ inbox?: BoardEntry }>(triageFile(), {}).inbox;
export const savePersonalTriage = (entry: BoardEntry | undefined) => writeJson(triageFile(), entry ? { inbox: entry } : {});

export function triageClient(onWait: OnWait, identity: Identity): TriageClient | undefined {
  const entry = personalTriage();
  return entry && new TriageClient(entry, onWait, identity);
}

/** The workspace's lane under this name in `alto inbox stream` (its positions too): no inbox has a task prefix of it. */
export const TRIAGE_LANE = "INBOX";

/** What the workspace's lane says: its sessions' news (session.ts); any other row moves only the place in the lane. */
export type TriageLaneEvent = SessionLaneEvent | { seq: number; at: number; type: "routed" };
