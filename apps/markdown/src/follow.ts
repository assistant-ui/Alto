// The file's revision as it moves, for host-doc.ts. Loaded once the document shows: Statewire is most of its size.
import { cloudTransport } from "@alto-os/sdk/statewire";
import type { LiveWorker } from "@alto-os/sdk";
import { StatewireClient } from "statewire";

/** Reports the revision on connection and each new revision, plus changes to the live connection itself. */
export function follow(worker: LiveWorker, moved: (rev: number) => void, onChange: (connection: StatewireClient.Connection) => void) {
  const file = new StatewireClient<{ rev: number } | undefined>({ transport: cloudTransport<{ rev: number }>(worker, { onChange }) });
  let rev: number | undefined;
  file.subscribe(() => void (file.state && file.state.rev !== rev && moved((rev = file.state.rev))));
}
