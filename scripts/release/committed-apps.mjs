// Which first-party apps moved to alto-os.com for good, as the host says now. The one answer for everything that must
// only touch, or must never break, a committed move (scripts/app-moves.mjs).
import { firstPartyDids, NEW_HOST, newApp } from "../../workers/dashboard/app-moves.ts";

async function read(path) {
  const res = await fetch(`https://${NEW_HOST}/api/cloud/${path}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`https://${NEW_HOST}/api/cloud/${path} answered ${res.status}: which apps moved for good isn't known. Run it again.`);
  return res.json();
}

/** The Alto Recovery Log's entries (workers/cloud/identity/recovery/recovery-log.ts), oldest first. */
export const logEntries = async () => (await read("recovery-log/entries")).entries.map((leaf) => JSON.parse(leaf));

/**
 * The app folders whose move the host committed: those on its public list, which has a move only 5 to 10 minutes after
 * it commits (did-moves.ts SETTLE_MS, and its cache), and those the log says are committed, which it does within a
 * moment. Throws when either can't be read, so not knowing never reads as not committed.
 */
export async function committedApps(entries) {
  const [{ moves }, logged] = await Promise.all([read("did-moves"), entries ?? logEntries()]);
  const app = ({ from, to }) => (newApp(to) && from !== to && firstPartyDids(to).includes(from) ? [newApp(to)] : []);
  return new Set([...moves, ...logged.filter((e) => e.state === "committed")].flatMap(app));
}
