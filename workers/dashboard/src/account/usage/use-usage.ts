// What the signed-in person uses of what Alto gives them and of what they set themselves: their storage in the Alto
// cloud, and what AI cost them today by app against each app's daily limit. One reading for the page, which the ring in
// the sidebar and the one in a page's corner both show.
import { useEffect, useSyncExternalStore } from "react";
import { loadCloudAi, onCloudAiChanged } from "../../runtime/capabilities/ai-account";
import { limitMicros } from "../../../../../packages/ai/src/limits";
import { listApps } from "../../apps/records/store";
import { personNow, useAccount } from "../session";
import { personStore } from "../person-here";
import { shownName } from "../../../../../packages/protocol/src/shown-name";
import { myStorage } from "../identity/profile";

export interface Usage {
  storage: Awaited<ReturnType<typeof myStorage>>;
  /** What AI cost today in all, in micro-dollars; none while the account can't say. */
  spent?: number;
  /** The apps nearest their daily limit for AI, of those that used some today. */
  apps: { did: string; name: string; spent: number; limit: number }[];
  /** What is left of whichever runs out first, from 0 to 1; none while nothing has a limit. */
  left?: number;
}

/** Rows of apps there are at most. */
const APPS = 3;
const share = (used: number, limit: number) => Math.min(Math.max(1 - used / limit, 0), 1);

/** Read again as the page is looked at again, when it was read longer ago than this: what was used since shows. */
const OLD_MS = 5 * 60_000;
let kept: { who: string; usage: Usage } | undefined;
let reading: { who: string; done: Promise<void> } | undefined;
/** What the ring showed last, for it to begin with: no more than that, as the rest is of its day. `left`: as Usage has it. */
const ring = personStore<Pick<Usage, "left">>("alto:usage-left", (was) => {
  const { left } = (was ?? {}) as { left?: unknown };
  return was && (left === undefined || typeof left === "number") ? { left } : undefined;
});
const listeners = new Set<() => void>();

async function read(who: string, fresh: boolean): Promise<void> {
  const [storage, ai, installed] = await Promise.all([myStorage(), loadCloudAi(fresh), listApps()]);
  if (personNow() !== who) return;
  const used = Object.entries(ai?.apps ?? {}).filter(([, a]) => a.spent > 0);
  const apps = used
    .flatMap(([did, { spent, policy }]) => {
      const app = installed.find((a) => a.bundleId === did);
      return app && policy?.limit ? [{ did, name: shownName(app.name, did), spent, limit: limitMicros(policy.limit) }] : [];
    })
    .sort((a, b) => share(a.spent, a.limit) - share(b.spent, b.limit))
    .slice(0, APPS);
  const lefts = [storage, ...(storage.builds?.used ? [storage.builds] : [])].flatMap((u) => (u.limit === null ? [] : [share(u.used, u.limit)]));
  lefts.push(...apps.map((a) => share(a.spent, a.limit)));
  kept = { who, usage: { storage, spent: ai ? used.reduce((sum, [, a]) => sum + a.spent, 0) : undefined, apps, left: lefts.length ? Math.min(...lefts) : undefined } };
  ring.keep(who, { left: kept.usage.left });
  listeners.forEach((fn) => fn());
}

/** Reads it again. `fresh`: today's AI too, not as the page has it. Rejects when the cloud doesn't answer; what was read before stays. */
export function readUsage(fresh = false): Promise<void> {
  const who = personNow();
  if (!who) return Promise.resolve();
  if (reading?.who !== who) {
    const mine = { who, done: read(who, fresh).finally(() => reading === mine && (reading = undefined)) };
    reading = mine;
  }
  return reading!.done;
}

const again = () => void readUsage().catch(() => {});
let looked = 0;
const lookedAt = () => {
  if (document.visibilityState !== "visible" || Date.now() - looked < OLD_MS) return;
  looked = Date.now();
  void readUsage(true).catch(() => {});
};
let offAi: (() => void) | undefined;
function listen(fn: () => void): () => void {
  listeners.add(fn);
  if (!offAi) {
    offAi = onCloudAiChanged(again);
    looked = Date.now();
    document.addEventListener("visibilitychange", lookedAt);
  }
  return () => {
    listeners.delete(fn);
    if (listeners.size) return;
    offAi?.();
    document.removeEventListener("visibilitychange", lookedAt);
    offAi = undefined;
  };
}

/** The person's, once it is read; undefined before, and signed out. */
export function useUsage(): Usage | undefined {
  const account = useAccount();
  const who = account.status === "signed-in" ? account.user.id : undefined;
  const now = useSyncExternalStore(listen, () => kept);
  useEffect(() => {
    if (who && kept?.who !== who) again();
  }, [who]);
  return who && now?.who === who ? now.usage : undefined;
}

/** What is left, for the ring: as read, and before that as it was here last. */
export function useLeft(usage: Usage | undefined): Pick<Usage, "left"> | undefined {
  const was = ring.use();
  return usage ?? was;
}
