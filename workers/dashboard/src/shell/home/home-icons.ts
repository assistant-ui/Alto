// What leaves a device of an icon on Home, for the shell and the cloud alike (home-records.ts, workers/cloud/files/drive/home-layout.ts).
// Files on a person's own host are stored there, not with us, as the privacy policy says: so one on Home, or a folder
// there, stays on the device it was put on. And of an icon that was removed the account keeps a mark that says nothing
// of what it was. Pure.
import { CLOUD, parseLiveWorkerId } from "../../lib/live-workers/model";
import { sha256Sync } from "../../../../../packages/app-bundle/src/swbn/sha256";

/** Whether an icon is a file's or a folder's on another host than the Alto cloud (shell/home/layout.ts pinKey). */
export function onOwnHost(icon: string): boolean {
  const pin = /^pin:(file|folder):(.*)$/s.exec(icon);
  return !!pin && (pin[1] === "file" ? parseLiveWorkerId(pin[2])?.host !== CLOUD : !pin[2]!.startsWith(`${CLOUD}:`));
}

/** The mark of a removed icon. */
export const goneMark = (icon: string): string => "#" + Array.from(sha256Sync(new TextEncoder().encode(icon)).subarray(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
