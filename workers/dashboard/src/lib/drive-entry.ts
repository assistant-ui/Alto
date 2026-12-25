// What the cloud's listing says of a tab's file: its name, its address, whether it is a draft.
import { hasFile, ownCloudTree } from "./cloud";
import type { HostFile } from "./live-workers/hosts";

/** How soon it is asked again while the cloud can't be read. */
const AGAIN_MS = 5_000;

/**
 * Follows a cloud file's entry in the listing: read now, and as Alto gets the focus back, as any of it may have changed
 * on another device. `asks` runs as each read starts, and what it answers gets the entry: undefined when the person has
 * no such file. Only the newest read's counts, and while the cloud can't be read it is asked again.
 */
export function followEntry(liveWorker: string, asks: () => (entry: HostFile | undefined) => void): { read(): void; stop(): void } {
  let again: ReturnType<typeof setTimeout> | undefined;
  let turn = 0;
  const read = () => {
    clearTimeout(again);
    const mine = ++turn;
    const got = asks();
    void ownCloudTree(hasFile(liveWorker)).then(({ files, unread }) => {
      if (mine !== turn) return;
      if (unread) again = setTimeout(read, AGAIN_MS);
      else got(files.find((f) => f.id === liveWorker));
    });
  };
  read();
  window.addEventListener("focus", read);
  return {
    read,
    stop() {
      turn++;
      clearTimeout(again);
      window.removeEventListener("focus", read);
    },
  };
}
