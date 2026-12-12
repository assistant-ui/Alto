// Each app's AI spend limit, as the user set it (the permission prompt,
// App info, Settings), and what the app spent today on this device when the
// shell calls the provider itself (signed out). Signed in, the cloud meters
// and enforces (workers/cloud/ai-account.ts); src/lib/ai-account.ts keeps it in sync.
// Prices and formats: src/lib/ai-spend.ts.
import { META, req, store } from "./db";
import { DEFAULT_LIMIT, utcDay, type SpendLimit } from "./ai-spend";

const LIMITS = "ai-limits";
const SPEND = "ai-spend";

type Listener = (did: string, what: "limit" | "spend") => void;
const listeners = new Set<Listener>();
export function onBudgetChanged(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const changed = (did: string, what: "limit" | "spend") => listeners.forEach((fn) => fn(did, what));

export async function allLimits(): Promise<Record<string, SpendLimit>> {
  return ((await req((await store("readonly", META)).get(LIMITS))) as Record<string, SpendLimit> | undefined) ?? {};
}

/** The app's daily limit; DEFAULT_LIMIT until the user picks one. */
export async function limitOf(did: string): Promise<SpendLimit> {
  const l = (await allLimits())[did];
  return l === undefined ? DEFAULT_LIMIT : l;
}

export async function setLimit(did: string, limit: SpendLimit): Promise<void> {
  const s = await store("readwrite", META);
  const all = ((await req(s.get(LIMITS))) as Record<string, SpendLimit> | undefined) ?? {};
  all[did] = limit;
  await req(s.put(all, LIMITS));
  changed(did, "limit");
}

interface Spend {
  day: string;
  apps: Record<string, number>;
}

async function readSpend(): Promise<Spend> {
  const s = (await req((await store("readonly", META)).get(SPEND))) as Spend | undefined;
  return s?.day === utcDay() ? s : { day: utcDay(), apps: {} };
}

/** Micro-dollars the app spent today through this device's own key. */
export async function localSpent(did: string): Promise<number> {
  return (await readSpend()).apps[did] ?? 0;
}

/** This page's running calls on this device's key, per app: what each may cost so far. */
const running = new Map<string, Set<() => number>>();

/**
 * Starts one of the app's calls on this device's key: null when the app's spend today and what its running calls
 * may cost (`cost`, micro-dollars, as each meters itself) reach `limit`; else the end to call once it is over, which
 * adds what it cost. The call leaves `running` only once its spend is written, so it never counts zero times.
 */
export async function startLocal(did: string, limit: number, cost: () => number): Promise<(() => Promise<void>) | null> {
  const spent = await localSpent(did);
  let calls = running.get(did);
  if (!calls) running.set(did, (calls = new Set()));
  let held = 0;
  for (const c of calls) held += c();
  if (spent + held >= limit) return null;
  calls.add(cost);
  return async () => {
    try {
      await addLocalSpend(did, cost());
    } finally {
      calls.delete(cost);
    }
  };
}

export async function addLocalSpend(did: string, micros: number): Promise<void> {
  if (!(micros > 0)) return;
  const s = await store("readwrite", META);
  const prev = (await req(s.get(SPEND))) as Spend | undefined;
  const cur: Spend = prev?.day === utcDay() ? prev : { day: utcDay(), apps: {} };
  cur.apps[did] = (cur.apps[did] ?? 0) + micros;
  await req(s.put(cur, SPEND));
  changed(did, "spend");
}
