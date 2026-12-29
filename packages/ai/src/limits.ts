import type { InsteadAnswers } from "./providers.ts";

/** What a user decided for one app: allowed or not, and its daily limit (the account's, workers/cloud/ai/account.ts). */
export interface AppPolicy {
  allowed: boolean;
  limit: SpendLimit;
}

/** A decision as the shell sends it: without a limit, the account keeps the app's own (or gives it DEFAULT_LIMIT). */
export type AiDecision = Omit<AppPolicy, "limit"> & { limit?: SpendLimit };

/** The account's AI as it answers the shell. */
export interface AiSummary {
  /** `is`: which key it is (keyId), so a device knows its own copy of it. */
  key: { saved: boolean; hint?: string; is?: string };
  /** Per app DID: the policy (null: never asked) and today's spend in micro-dollars. */
  apps: Record<string, { policy: AppPolicy | null; spent: number; instead?: InsteadAnswers }>;
}
/** The fewest output tokens a call starts with: with less room under the app's limit than that, it is refused. */
export const MIN_OUTPUT_TOKENS = 256;

/**
 * What a starting call may cost, in micro-dollars, to fit under a limit (fitCall): its prompt (estimated) and each
 * output token, and the output tokens it asks for. Plain data, so the cloud's account can fit a call it is sent.
 */
export interface CallCost {
  input: number;
  perOutputToken: number;
  asked: number;
}

/**
 * The call as it fits in `room` micro-dollars (what the app's limit has left, its running calls counted): the output
 * tokens it may write, up to what it asked, and what it holds while it runs. Undefined when fewer than
 * MIN_OUTPUT_TOKENS (or what it asked, if less) fit.
 */
export function fitCall(cost: CallCost, room: number): { maxOutputTokens: number; held: number } | undefined {
  const fits = Number.isFinite(room) ? Math.floor((room - cost.input) / cost.perOutputToken) : cost.asked;
  if (fits < Math.min(MIN_OUTPUT_TOKENS, cost.asked)) return undefined;
  const maxOutputTokens = Math.min(cost.asked, fits);
  return { maxOutputTokens, held: Math.ceil(cost.input + maxOutputTokens * cost.perOutputToken) };
}

/** What each app's running calls hold against its limit, on this page (callMeter's held). */
const holds = new Map<string, number>();

/**
 * Starts a call of `app` that may cost `cost`, if it fits (fitCall) in what `limit` (micro-dollars) has left after what
 * the app spent today (`spent`) and what its running calls hold; else undefined. The call then holds what it may cost
 * while it runs. Returns the output tokens it may write, what it holds and the release, which runs once.
 */
export function holdSpend(app: string, spent: number, limit: number, cost: CallCost): { maxOutputTokens: number; held: number; release: () => void } | undefined {
  const running = holds.get(app) ?? 0;
  const fit = fitCall(cost, limit - spent - running);
  if (!fit) return undefined;
  holds.set(app, running + fit.held);
  let released = false;
  return {
    ...fit,
    release: () => {
      if (released) return;
      released = true;
      const remaining = (holds.get(app) ?? 0) - fit.held;
      if (remaining === 0) holds.delete(app);
      else holds.set(app, remaining);
    },
  };
}

/** Dollars per day; null is no limit. */
export type SpendLimit = number | null;

export const LIMIT_PRESETS = [1, 5, 20] as const;
/** What the permission prompt picks, and what an app with no limit set gets. */
export const DEFAULT_LIMIT: SpendLimit = 5;
/** A custom limit is a whole number of cents, up to this. */
export const MAX_LIMIT = 10_000;

/** A limit as sent or stored, or undefined if it isn't one. */
export function parseLimit(v: unknown): SpendLimit | undefined {
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  const cents = Math.round(v * 100) / 100;
  return cents > 0 && cents <= MAX_LIMIT ? cents : undefined;
}

export const limitMicros = (limit: SpendLimit) => (limit === null ? Infinity : Math.round(limit * 1_000_000));

/** "$5", "$2.50", "$0.004". */
function formatUsd(dollars: number): string {
  if (dollars === 0) return "$0";
  if (dollars < 0.01) return `$${dollars.toFixed(3)}`;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

export const formatMicros = (micros: number) => formatUsd(micros / 1_000_000);

export function formatLimit(limit: SpendLimit): string {
  return limit === null ? "No limit" : `${formatUsd(limit)}/day`;
}

/** Limits are per UTC day, on every path. */
export const utcDay = () => new Date().toISOString().slice(0, 10);

/** Whether what an app spent today (micro-dollars) used up its limit. */
export const limitUsedUp = (limit: SpendLimit, spent: number) => spent >= limitMicros(limit);

/**
 * Why a call was refused under a limit, as the app sees it, in Alto and on a site: the limit is used up, or this call,
 * by what it may cost beside the app's running ones, could go over it. `spent`: micro-dollars today; undefined when
 * the account didn't say (a cloud from before it did). `where`: " on this site", for a site's own limit.
 */
export function overLimitReason(limit: SpendLimit, spent: number | undefined, where = ""): string {
  return spent !== undefined && limitUsedUp(limit, spent)
    ? `This app reached its AI spend limit for today${where} (${formatLimit(limit)}).`
    : `This request could take this app over its AI spend limit${where} (${formatLimit(limit)}).`;
}

/** The same, in Alto. */
export const overLimitMessage = (limit: SpendLimit, spent: number | undefined) => `${overLimitReason(limit, spent)} The user can raise it in Alto.`;

/** What an app sees when the user has no AI key. */
export const NO_KEY_MESSAGE = "Add your AI key in Alto Settings.";
