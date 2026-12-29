// Each app's AI spend limit, as the user set it (the permission prompt,
// App info, Settings), and what the app spent today on this device when the
// shell calls the provider itself (signed out). Signed in, the limit is the
// account's (src/lib/ai-account.ts), which meters and enforces it
// (workers/cloud/ai/account.ts); this device's is used signed out.
// Prices and formats: packages/ai/src/pricing.ts and packages/ai/src/limits.ts.
import { META, committed, req, store } from "./db";
import { DEFAULT_LIMIT, utcDay, type SpendLimit } from "../../../../packages/ai/src/limits";
import { decide } from "./decisions";
import { accountView, onOutboxChanged, type Unread } from "../runtime/permissions/grant-outbox";

export const LIMITS = "ai-limits";
const SPEND = "ai-spend";

type Listener = (did: string, what: "limit" | "spend") => void;
const listeners = new Set<Listener>();
export function onBudgetChanged(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const changed = (did: string, what: "limit" | "spend") => listeners.forEach((fn) => fn(did, what));
// The account took, dropped or refused a waiting AI change: the limit shown may differ.
onOutboxChanged((did, cap) => cap === "ai" && changed(did, "limit"));

/** This device's limits, by app. */
export async function allLimits(): Promise<Record<string, SpendLimit>> {
  return ((await req((await store("readonly", META)).get(LIMITS))) as Record<string, SpendLimit> | undefined) ?? {};
}

/**
 * The app's daily limit (the account's with this device's waiting changes, signed in); DEFAULT_LIMIT until one is
 * picked, and "unread" while the account's can't be.
 */
export async function limitOf(did: string): Promise<SpendLimit | Unread> {
  const view = await accountView();
  const account = view?.limitOf(did);
  // Out of reach with a limit of this device's own (a guest's): that one.
  const l = !view || account === "unread" ? (await allLimits())[did] : account;
  return l !== undefined ? l : account === "unread" ? "unread" : DEFAULT_LIMIT;
}

/**
 * Sets the app's daily limit: a decision like a grant's (decisions.ts), kept in its turn; Settings shows it waiting or
 * refused. Rejects, for the person who picked it to read, when it couldn't be kept.
 */
export const setLimit = (did: string, limit: SpendLimit): Promise<void> => decide({ did, cap: "ai", kind: "limit", limit });
export const limitChanged = (did: string) => changed(did, "limit");

/** Keeps the app's limit on this device: nobody is signed in. */
export async function keepDeviceLimit(did: string, limit: SpendLimit): Promise<void> {
  const s = await store("readwrite", META);
  const all = ((await req(s.get(LIMITS))) as Record<string, SpendLimit> | undefined) ?? {};
  all[did] = limit;
  await committed(s.put(all, LIMITS));
}
/** Why a change to the account's answers can't be made now. */
export const UNREACHABLE = "Can't reach your Alto account right now. Try again in a moment.";

/** Drops this device's limit for the app (the account holds it now). */
export async function clearLimit(did: string): Promise<void> {
  const s = await store("readwrite", META);
  const all = ((await req(s.get(LIMITS))) as Record<string, SpendLimit> | undefined) ?? {};
  delete all[did];
  await committed(s.put(all, LIMITS));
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

export async function addLocalSpend(did: string, micros: number): Promise<void> {
  if (!(micros > 0)) return;
  const s = await store("readwrite", META);
  const prev = (await req(s.get(SPEND))) as Spend | undefined;
  const cur: Spend = prev?.day === utcDay() ? prev : { day: utcDay(), apps: {} };
  cur.apps[did] = (cur.apps[did] ?? 0) + micros;
  await committed(s.put(cur, SPEND));
  changed(did, "spend");
}
