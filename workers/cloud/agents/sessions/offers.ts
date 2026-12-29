// What the coding agents on a person's computer offer, as it says itself (agentbase.ts "offers"): kept with the computer, so
// that the chat app they chose has it at once and need not wait until each was asked. For choosing from alone: the computer
// answers for itself as soon as it is read, and checks a start on its own, never by this.
//
// The computer's program is the person's, but what it passes on is other programs' words, and an app shows them: named
// fields only, each of its form, none longer than a menu needs. A model that isn't is left out, as Alto couldn't start
// it either; anything else wrong, and nothing of it is kept.
import { isChoice } from "./protocol";

export interface OfferedModel {
  id: string;
  name: string;
  /** Whose agent runs it, where the program runs others' (T3 Code). */
  provider?: string;
  default?: true;
  /** How hard it can think, lowest first. */
  efforts: string[];
  effort?: string;
}
export interface OfferedAgent {
  harness: string;
  name: string;
  signedIn: boolean;
  why?: (typeof WHY)[number];
  /** Its usage limit is used up until then, ISO 8601. */
  fullUntil?: string;
  models?: OfferedModel[];
}
const WHY = ["signed-out", "own-sign-in", "not-running", "not-yet", "no-answer"] as const;

const MOST = { agents: 8, models: 60, efforts: 8, bytes: 16 * 1024 };
const HARNESS = /^[a-z0-9-]{1,40}$/;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,6})?)?(?:Z|[+-]\d\d:\d\d)$/;
/** Words for a menu's row: nothing in them that draws nothing, turns the direction or breaks the line. */
const isWords = (v: unknown, most = 80): v is string => typeof v === "string" && v.length > 0 && v.length <= most && !/[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(v);
const isId = (v: unknown): v is string => typeof v === "string" && isChoice(v);

class Wrong extends Error {}
function must(fits: boolean): asserts fits {
  if (!fits) throw new Wrong();
}
const recordOf = (v: unknown): Record<string, unknown> => {
  must(typeof v === "object" && v !== null && !Array.isArray(v));
  return v as Record<string, unknown>;
};
const listOf = (v: unknown, most: number): unknown[] => {
  must(Array.isArray(v) && v.length <= most);
  return v as unknown[];
};

/** Nothing for one that isn't of the form. */
const fit = <T>(make: () => T): T | undefined => {
  try {
    return make();
  } catch (e) {
    if (e instanceof Wrong) return undefined;
    throw e;
  }
};

function modelOf(v: unknown): OfferedModel {
  const { id, name, provider, default: first, efforts, effort } = recordOf(v);
  must(isId(id) && isWords(name) && (provider === undefined || isWords(provider)) && (first === undefined || typeof first === "boolean"));
  const levels = listOf(efforts, MOST.efforts).map((e) => (must(isId(e)), e));
  must(effort === undefined || (isId(effort) && levels.includes(effort)));
  return { id, name, ...(provider !== undefined && { provider }), ...(first === true && { default: true as const }), efforts: levels, ...(effort !== undefined && { effort }) };
}
function agentOf(v: unknown): OfferedAgent {
  const { harness, name, signedIn, why, fullUntil, models } = recordOf(v);
  must(typeof harness === "string" && HARNESS.test(harness) && isWords(name) && typeof signedIn === "boolean");
  must(why === undefined || WHY.includes(why as never));
  must(fullUntil === undefined || (typeof fullUntil === "string" && TIME.test(fullUntil)));
  return {
    ...{ harness, name, signedIn },
    ...(why !== undefined && { why: why as OfferedAgent["why"] }),
    ...(fullUntil !== undefined && { fullUntil }),
    ...(models !== undefined && { models: listOf(models, MOST.models).flatMap((m) => fit(() => modelOf(m)) ?? []) }),
  };
}

/** What a computer says it offers, by its named fields; undefined when that isn't of the form, or too much. */
export const offersOf = (v: unknown): OfferedAgent[] | undefined =>
  fit(() => {
    const agents = listOf(v, MOST.agents).map(agentOf);
    must(new Set(agents.map((a) => a.harness)).size === agents.length);
    must(new TextEncoder().encode(JSON.stringify(agents)).length <= MOST.bytes);
    return agents;
  });
