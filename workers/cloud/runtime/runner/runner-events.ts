import type { DurableObjectStorage } from "cloudflare:workers";
import type { Role } from "../../../../packages/protocol/src/live-workers";
import { LIMITS } from "../../platform/config";
import { log } from "../../platform/log";
import { isRestart } from "./runner-reset";
import type { Meta, SessionEndedEvent, SessionEvent, TurnEndedEvent } from "./app-runner";

/** How often a handler gets an event it fails on, how long it has for one, and how long it is left alone at least after it failed: it comes again with the file's next request or session event. */
const TRIES = 5;
const HANDLER_MS = 10_000;
const AGAIN_MS = 60_000;
/** An event the handler still fails on this long after it came is dropped, whatever the errors were. */
const WAITS_MS = 24 * 60 * 60_000;
/** How long what sessions told the file holds its requests up. */
const REQUEST_MS = 1_500;

interface EventDeps {
  kv(): DurableObjectStorage["kv"];
  deliverable(): Meta | undefined;
  shut(): Promise<boolean>;
  roleNow(user: string): Role | null;
  dispatch(kind: SessionEvent["kind"], event: SessionEndedEvent): Promise<unknown>;
  rethrow(error: unknown): boolean;
  sayStuck(event: string, app: string, message: string, once: string): void;
  sameEvent(a: SessionEvent, b: SessionEvent): boolean;
  within<T>(ms: number, work: Promise<T>): Promise<T>;
}

export class RunnerEvents {
  constructor(private readonly deps: EventDeps) {}

  /** What agent sessions told the file and its app hasn't taken yet, in the order it happened. */
  read(): SessionEvent[] {
    // Until Dec 24, 2026 each kind had a queue of its own: what waits there goes first. Remove this on Jan 24, 2027.
    const old = [
      ...(this.deps.kv().get<TurnEndedEvent[]>("turn-ended-queue") ?? []).map((e) => ({ kind: "turn" as const, ...e })),
      ...(this.deps.kv().get<SessionEndedEvent[]>("session-ended-queue") ?? []).map((e) => ({ kind: "ended" as const, ...e })),
    ];
    if (old.length) {
      this.keep([...old, ...(this.deps.kv().get<SessionEvent[]>("session-events") ?? [])]);
      this.deps.kv().delete("turn-ended-queue");
      this.deps.kv().delete("session-ended-queue");
    }
    return this.deps.kv().get<SessionEvent[]>("session-events") ?? [];
  }
  /** Past the limit the oldest go, turns first. */
  keep(events: SessionEvent[]) {
    const kept = [...events];
    while (kept.length > LIMITS.sessionEventQueue) kept.splice(Math.max(0, kept.findIndex((e) => e.kind === "turn")), 1);
    this.deps.kv().put("session-events", kept);
  }

  /** The delivery that runs now, if one does, and since when. */
  #delivering: { done: Promise<void>; since: number } | undefined;

  /**
   * Gives the app's handlers what waits, before a request goes on. One delivery runs at a time, one handler call after
   * the other, and holds requests up for its first REQUEST_MS, however many come.
   */
  async deliver() {
    const { done, since } = (this.#delivering ??= { done: this.#deliverWaiting().finally(() => (this.#delivering = undefined)), since: Date.now() });
    await this.deps.within(Math.max(0, since + REQUEST_MS - Date.now()), done).catch((e: unknown) => {
      if (this.deps.rethrow(e)) throw e;
    });
  }

  /**
   * In order within each agent session: its turns, then its end. An event whose handler throws, or takes longer than
   * HANDLER_MS (its code goes on, and its answer counts no more), is tried again with the file's next request or session
   * event, AGAIN_MS later at the earliest (no timer runs), TRIES times in all; then it is dropped. A call that a restart of the facet cut off isn't one of them: that says nothing
   * about the handler. An app can throw an error that reads like one, so an event that waited WAITS_MS is dropped after
   * any failed call. That session's next events wait for it, another's don't.
   */
  async #deliverWaiting() {
    for (;;) {
      const waiting = this.read();
      const e = waiting.find((x, i) => (x.after ?? 0) <= Date.now() && !waiting.slice(0, i).some((y) => y.session === x.session));
      const meta = e && this.deps.deliverable();
      // While the file is restored they wait, and none of their tries is used.
      if (!meta || (await this.deps.shut())) return;
      const { kind, user, tries = 0, after: _, since = Date.now(), ...event } = e;
      let failed = false;
      let cut = false;
      // Its person may have lost their role while it waited.
      if (user === undefined || this.deps.roleNow(user))
        try {
          await this.deps.within(HANDLER_MS, this.deps.dispatch(kind, event));
        } catch (err) {
          // The next object has it as it is: it waits in the queue, no try of it used and nothing put off.
          if (this.deps.rethrow(err)) throw err;
          failed = true;
          cut = isRestart(err);
          const said = kind === "turn" ? "turn-ended-error" : "session-ended-error";
          const message = err instanceof Error ? err.message : String(err);
          if (cut) this.deps.sayStuck(said, meta.app, message, said);
          else log(said, { app: meta.app, message });
        }
      const tried = cut ? tries : tries + 1;
      const again = failed && tried < TRIES && Date.now() - since < WAITS_MS;
      if (failed && !again) log(kind === "turn" ? "turn-ended-dropped" : "session-ended-dropped", { app: meta.app, tries: tried });
      this.keep(this.read().flatMap((x) => (!this.deps.sameEvent(x, e) ? [x] : again ? [{ ...x, tries: tried, after: Date.now() + AGAIN_MS, since }] : [])));
    }
  }
}
