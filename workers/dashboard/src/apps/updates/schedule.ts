import { listApps } from "../records/store";
import { type AppSummary } from "../records/model";
import { background } from "../../platform/browser/stale-chunks";
import { takesUpdates, updateMode } from "./feed";
import { checkForUpdate } from "./check";

const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** How often the scheduler looks for apps that are due a check. */
const SCAN_MS = 15 * 60 * 1000;
/** The first scan waits this long after Alto loads. */
const FIRST_SCAN_MS = 5000;

/** Checks every app that takes updates and is due, now and periodically. */
export function startUpdateChecks(): () => void {
  let stopped = false;
  let movesAt = 0;
  let again: ReturnType<typeof setTimeout> | undefined;
  // Apps that moved to another DID. One waiting for its app to be out of use is asked about again soon.
  const follow = async () => {
    movesAt = Date.now();
    clearTimeout(again);
    const { followMoves, MOVES_AGAIN_MS } = await import("../moves/did-moves");
    if ((await followMoves()) && !stopped) again = setTimeout(() => void background(follow()), MOVES_AGAIN_MS);
  };
  const scan = async () => {
    // Whatever becomes of it, the scan goes on.
    await import("./feeds-back").then((m) => m.giveFeedsBack()).catch(() => {});
    // Followed before their feeds are read.
    if (Date.now() - movesAt >= (await import("../moves/did-moves")).MOVES_EVERY_MS) await follow();
    // Apps made here on an old key: each scan, as one in use waits until it isn't.
    await (await import("../moves/device-moves")).moveDeviceApps();
    await import("./swbn").then((m) => m.countSwbn()).catch(() => {});
    const apps = await listApps().catch(() => [] as AppSummary[]);
    for (const app of apps) {
      if (stopped) return;
      const due = Date.now() - (app.updates?.lastCheck ?? 0) >= CHECK_INTERVAL_MS;
      if (due && takesUpdates(app) && updateMode(app) !== "off") {
        await checkForUpdate(app.id);
      }
    }
  };
  const first = setTimeout(() => void background(scan()), FIRST_SCAN_MS);
  const timer = setInterval(() => void background(scan()), SCAN_MS);
  return () => {
    stopped = true;
    clearTimeout(first);
    clearTimeout(again);
    clearInterval(timer);
  };
}
