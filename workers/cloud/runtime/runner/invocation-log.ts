// What the cloud's Tail (entrypoints.ts) logs about one invocation of app code, beside its console output: an
// `app-invocation` line for one that ran out of CPU or memory, threw (except an event stream whose reader went away,
// readerGone), or used half its CPU limit or more, so a CPU problem is one query by app and route.
// A schedule's delivery gets an `app-schedule` line from much less on (scheduleLine).
// This file alone decides which invocations get those lines: the Tail logs whatever the two return.

import { OBJECT_GONE } from "./runner-reset";

/** The parts of a Workers trace item this reads. */
export interface TracedInvocation {
  outcome?: string;
  cpuTime?: number;
  wallTime?: number;
  event?: unknown;
}

// nomOS reads the app-invocation line (apps/web/server/alto-prod.ts): it keeps only exceededCpu and exceededMemory
// ones, but each line it matches counts against its pull's cap, so a line here costs it even when it's dropped.
const LOGGED_OUTCOMES = new Set(["exceededCpu", "exceededMemory", "exception"]);

/**
 * What the runtime throws in an invocation whose answer's reader went away: an event stream's client left (a page closed,
 * a CLI stopped, a deploy or restart cut the connection). Workers fails the invocation with it in production: the
 * body's pump meets a write to a reader that disconnected, and fails with that after cancelling the app's stream. In
 * wrangler dev the pump is dropped instead, and the invocation ends fine (ER-3342). Workers throws the same message when
 * one of the app's own subrequests loses its connection (an upstream stream it pipes, say an LLM's through the gateway),
 * and the two can't be told apart here.
 */
export const READER_GONE = "Network connection lost.";

/**
 * Whether `e` is an event stream (the request asked for text/event-stream) that ended only with READER_GONE, or because
 * the Durable Object it ran in shut down (OBJECT_GONE: a deploy or an eviction; its client reconnects to the new
 * instance, ER-3449): most often its client left, so the Tail logs it as an `app-stream-closed` line (info in error
 * reports, counted per app) instead of an app-exception, which keeps an upstream that keeps dropping in sight. Any
 * other exception, or these on any other request, stays an error.
 */
export function readerGone(e: TracedInvocation & { exceptions?: { message?: string }[] }): boolean {
  const headers = (e.event as { request?: { headers?: Record<string, unknown> } } | null | undefined)?.request?.headers;
  const accept = headers?.accept;
  return typeof accept === "string" && accept.includes("text/event-stream") && !!e.exceptions?.length && e.exceptions.every((x) => x.message === READER_GONE || !!x.message?.includes(OBJECT_GONE));
}

/** The path a traced invocation answered (no query: it may carry tokens), or the RPC method it ran. */
export function routeOf(event: unknown): string | undefined {
  const e = event as { request?: { url?: unknown }; rpcMethod?: unknown } | null | undefined;
  if (typeof e?.request?.url === "string") {
    try {
      return new URL(e.request.url).pathname;
    } catch {
      return undefined;
    }
  }
  return typeof e?.rpcMethod === "string" ? `rpc ${e.rpcMethod}` : undefined;
}

/**
 * The `app-invocation` line's fields for `e`, or undefined when it went fine and well inside `cpuLimitMs`. A closed
 * stream (readerGone) has its own app-stream-closed line, so its outcome doesn't count here: it gets this line only for
 * using half its CPU limit or more.
 */
export function invocationLine(e: TracedInvocation & { exceptions?: { message?: string }[] }, cpuLimitMs: number) {
  const outcomeLogged = e.outcome !== undefined && LOGGED_OUTCOMES.has(e.outcome) && !readerGone(e);
  const logged = outcomeLogged || (e.cpuTime ?? 0) >= cpuLimitMs / 2;
  if (!logged) return undefined;
  return { outcome: e.outcome, cpuMs: e.cpuTime, wallMs: e.wallTime, route: routeOf(e.event) };
}

/** A scheduled call that used this much CPU, or took this long, gets an `app-schedule` line. */
const SCHEDULE_LOGGED_MS = 250;

/**
 * The `app-schedule` line's fields for `e`, or undefined when it isn't a schedule's delivery (onSchedule) or was a small
 * one. It shows what a schedule costs long before the CPU limit, where app-invocation starts (AUI-1201: a tick cut off
 * for its CPU, with nothing logged about the ones before it). An own event, not app-invocation: nomOS pulls those.
 */
export function scheduleLine(e: TracedInvocation) {
  if (routeOf(e.event) !== "rpc __altoScheduled") return undefined;
  if (Math.max(e.cpuTime ?? 0, e.wallTime ?? 0) < SCHEDULE_LOGGED_MS) return undefined;
  return { outcome: e.outcome, cpuMs: e.cpuTime, wallMs: e.wallTime };
}

/**
 * A console line's arguments as one line of text: strings as they are, anything else as JSON. What a Tail gets, as a run
 * in workerd 1.20261207.1 found: a top-level Error arrives already a string ("TypeError: boom"), a plain object as itself, and
 * an Error nested inside an object as `{}`.
 */
export function logText(message: unknown): string {
  const one = (v: unknown): string => {
    if (typeof v === "string") return v;
    try {
      return JSON.stringify(v) ?? String(v);
    } catch {
      return String(v);
    }
  };
  return (Array.isArray(message) ? message : [message]).map(one).join(" ").slice(0, 2000);
}
