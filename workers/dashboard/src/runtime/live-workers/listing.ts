import { loadAccount } from "../../account/session";
import { CLOUD } from "../../../../../packages/protocol/src/live-workers";
import { homeIn, listOnHosts, liveWorkerHost, liveWorkerHosts, type LiveWorkerEntry } from "./hosts";
import { noteHostApps, rememberHome } from "../../files/livefile/hosts";
import { withoutTryFiles } from "../../files/trying/try-list";
import { type BackendApp, declares } from "../backend/app";
import { cloudSide, tellAgreed } from "../backend/cloud";
import { cachedHostList, listingCurrent } from "./cache";

/** How long the cloud may take to say which files an app has: twice a host's own, as a signed-in read is sent twice. */
const CLOUD_LIST_MS = 20_000;

/** One host's LiveWorkers of an app; undefined when it didn't answer, so what is there isn't known. */
export interface HostList {
  host: string;
  entries: Promise<LiveWorkerEntry[] | undefined>;
}

export async function workersOnHost(app: BackendApp, id: string): Promise<LiveWorkerEntry[] | undefined> {
  if (id === CLOUD) return cloudWorkers(app);
  const host = liveWorkerHost(id);
  if (!host) return;
  return cachedHostList(host, app.did, () => host.list(app).catch(() => undefined), async (entries, current) => {
    await rememberHome(app.did, host.id, homeIn(entries), current).catch(() => {});
    await noteHostApps(host.id, new Map([[app.did, entries.length > 0]]), false, current).catch(() => {});
  });
}

/** A request for the app alone also registers it for the person's next directory listing. */
export async function cloudWorkers(app: BackendApp, user?: string, actors?: LiveWorkerEntry[]): Promise<LiveWorkerEntry[] | undefined> {
  if (!declares(app)) return [];
  if (user === undefined) {
    const acct = await loadAccount();
    if (acct.status !== "signed-in") return acct.status === "unavailable" && acct.unreachable ? undefined : [];
    user = acct.user.id;
  }
  const remember = (entries: LiveWorkerEntry[], current: () => boolean) => rememberHome(app.did, CLOUD, homeIn(entries), current).catch(() => {});
  if (actors) {
    const current = listingCurrent(user, app.did);
    if (!current()) return;
    await Promise.all([remember(actors, current), app.added && tellAgreed(app)]);
    return current() ? withoutTryFiles(actors) : undefined;
  }
  const entries = await cachedHostList(user, app.did, async () => {
    const listed = await listOnHosts(app, cloudSide(app), [], AbortSignal.timeout(CLOUD_LIST_MS)).catch(() => undefined);
    return listed && "entries" in listed && !listed.missing.length ? listed.entries : undefined;
  }, remember);
  return entries && withoutTryFiles(entries);
}

/** Only the hosts being asked, in order. An opening app may retry just one. */
export function liveWorkersByHost(app: BackendApp, hosts = [CLOUD, ...liveWorkerHosts().map((h) => h.id)]): HostList[] {
  return hosts.map((host) => ({ host, entries: workersOnHost(app, host) }));
}

/** This app's LiveWorkers in the user's cloud Trash ([] signed out, or when the app has none there); undefined when the cloud didn't answer. */
export async function listTrash(app: BackendApp): Promise<TrashEntry[] | undefined> {
  if (!declares(app)) return [];
  const acct = await loadAccount();
  if (acct.status !== "signed-in") return acct.status === "unavailable" && acct.unreachable ? undefined : [];
  try {
    const res = await cloudSide(app).fetch("/trash", { method: "GET", signal: AbortSignal.timeout(CLOUD_LIST_MS) });
    return res.ok ? ((await res.json()) as { actors: TrashEntry[] }).actors : undefined;
  } catch {
    return undefined;
  }
}

export interface TrashEntry {
  id: string;
  /** Its title in Files when it was deleted. */
  title?: string;
  /** When it was deleted (ms). */
  deleted: number;
  /** Who can open it again once it is put back: how many people besides its owner, and anyone with a link that still works. An older cloud doesn't say. */
  people?: number;
  link?: true;
  /** Others may have work in it that only they can see, and it goes with it (#othersWork). */
  othersWork?: true;
}
