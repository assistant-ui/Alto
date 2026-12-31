// The file's revision as it moves, for host-doc.ts. Loaded once the document shows: Statewire is most of its size.
import { cloudTransport } from "@alto-os/sdk/statewire";
import type { LiveWorker } from "@alto-os/sdk";
import { StatewireClient } from "statewire";

/** Tells of each new revision of the document in `worker`, somebody else's or this page's, and of the one it has as it connects. */
export function follow(worker: LiveWorker, moved: (rev: number) => void) {
  const file = new StatewireClient<{ rev: number } | undefined>({ transport: cloudTransport<{ rev: number }>(worker) });
  let rev: number | undefined;
  file.subscribe(() => void (file.state && file.state.rev !== rev && moved((rev = file.state.rev))));
}
