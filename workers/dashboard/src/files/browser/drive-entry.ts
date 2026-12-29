// What the cloud's listing says of a tab's file: its name, its address, whether it is a draft.
import { ownCloudFile } from "../listing/own-cloud";
import type { HostFile } from "../../runtime/live-workers/hosts";
import { DRIVE_CHANGED } from "../listing/cloud-cache";

/** How soon it is asked again while the cloud can't be read. */
const AGAIN_MS = 5_000;

/**
 * Follows a cloud file's entry in the listing: read now, after each change of a name or a place in any window
 * here, and as Alto gets the focus back, as any of it may have changed on another device. `asks` runs as each read starts, and what it answers gets the entry: undefined when the person has
 * no such file. Only the newest read's counts, and while the cloud can't be read it is asked again.
 */
export function followEntry(liveWorker: string, asks: () => (entry: HostFile | undefined) => void): { read(): void; stop(): void } {
  let again: ReturnType<typeof setTimeout> | undefined;
  let turn = 0;
  const read = () => {
    clearTimeout(again);
    const mine = ++turn;
    const got = asks();
    void ownCloudFile(liveWorker).then(({ file, unread }) => {
      if (mine !== turn) return;
      if (unread) again = setTimeout(read, AGAIN_MS);
      else got(file);
    });
  };
  // Back in this browser tab the focus may go to the app's frame, which this window doesn't hear of.
  const shown = () => document.visibilityState === "visible" && read();
  read();
  window.addEventListener("focus", read);
  document.addEventListener("visibilitychange", shown);
  window.addEventListener(DRIVE_CHANGED, read);
  return {
    read,
    stop() {
      turn++;
      clearTimeout(again);
      window.removeEventListener("focus", read);
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener(DRIVE_CHANGED, read);
    },
  };
}
