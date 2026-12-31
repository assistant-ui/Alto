import { WorkerEntrypoint } from "cloudflare:workers";
import { invocationLine, logText, readerGone, routeOf, scheduleLine, type TracedInvocation } from "./invocation-log";
import { log } from "../../platform/log";
import { type Env, LIMITS } from "../../platform/config";
import { GUEST_FULL } from "../../runtime";
import { DRAFT_ANSWER } from "../../../../packages/protocol/src/guest-calls";

/** The computing of a draft a call to its runner is worth: this much costs $0.00001, the call and the row that keeps it an eighth of that. */
const SEEN_MS = 500;
/** What the app or Statewire logs of a draft that is full (runtime.ts GUEST_FULL), again and again: one note of the draft's runner instead. */
const DRAFT_IS_FULL = `storage-full: ${GUEST_FULL}`;
/** What Statewire logs as it can't note down a command that a draft's storage refused: for now (DRAFT_ANSWER.wait) or for good. */
const COMMAND_REFUSED = new RegExp(`^statewire: saving client watermarks failed .*\\b(${DRAFT_ANSWER.wait}|storage-full): This draft `, "s");

/**
 * Collects app code's console output into Workers Logs, and an `app-invocation` line for each invocation that hit a
 * limit, threw or came near the CPU limit, and an `app-schedule` line for each schedule of 250 ms or more
 * (workers/cloud/runtime/runner/invocation-log.ts).
 */
export class Tail extends WorkerEntrypoint<Env, { app: string; draft?: string }> {
  async tail(events: ({ logs?: { level: string; message: unknown }[]; exceptions?: { message: string }[] } & TracedInvocation)[]) {
    const { app, draft } = this.ctx.props;
    // A guest's draft: what Cloudflare says it computed, which no clock in it can (guest-id.ts GUEST_COST). One of unknown outcome says no time.
    let ms = 0;
    let full = false;
    for (const e of events) {
      if (draft && (e.outcome as string) !== "unknown") ms += e.cpuTime ?? 0;
      const route = routeOf(e.event);
      for (const l of e.logs ?? []) {
        // An app's console.error is an `app-error` line, with its words and route, which error reports read. Its text is
        // one string: Workers Logs takes a line's `level` and `message` fields as its own, and an array message read as none.
        const message = logText(l.message);
        // A guest's command refused for now or for good (guest-id.ts), which Statewire says as it can't note it down: no fault.
        if (draft && l.level === "error" && message.includes(DRAFT_IS_FULL)) full = true;
        else if (l.level === "error" && COMMAND_REFUSED.test(message)) log("guest-command-refused", { app });
        else if (l.level === "error") log("app-error", { app, message, ...(route && { route }) });
        else log("app-log", { app, level: l.level, message });
      }
      // A stream that lost its connection (its client left, or the app's upstream dropped) is its own non-error line
      // (invocation-log.ts readerGone), carrying its CPU too; invocationLine decides whether it also gets an app-invocation line.
      if (readerGone(e)) log("app-stream-closed", { app, cpuMs: e.cpuTime, wallMs: e.wallTime, ...(route && { route }) });
      else for (const x of e.exceptions ?? []) log("app-exception", { app, message: x.message, ...(route && { route }) });
      const invocation = invocationLine(e, LIMITS.cpuMs);
      if (invocation) log("app-invocation", { app, ...invocation });
      const schedule = scheduleLine(e);
      if (schedule) log("app-schedule", { app, ...schedule });
    }
    // There may be a trace for each message: a small one is passed on now and then, for all like it.
    if (ms > 0 && ms < SEEN_MS) ms = Math.random() * SEEN_MS < ms ? SEEN_MS : 0;
    if (draft && (ms || full)) await this.ctx.exports.AppRunner.getByName(draft).platformGuestSeen(ms, full).catch(() => {});
  }
}

/** env.alto's link back to its instance: props name the instance, so app code can't name another. */
export class InstanceApi extends WorkerEntrypoint<Env, { name: string }> {
  #runner() {
    return this.ctx.exports.AppRunner.getByName(this.ctx.props.name);
  }
  schedule(at: number, data: unknown, options?: unknown) {
    return this.#runner().platformSchedule(at, data, options);
  }
  cancelSchedule(id: string) {
    return this.#runner().platformCancel(id);
  }
  notify(message: unknown) {
    return this.#runner().platformNotify(message);
  }
  removeNotification(message: unknown) {
    return this.#runner().platformRemoveNotification(message);
  }
  changed(writes: number, heard?: number, billed?: number, nth?: number, size?: number, busy?: number, since?: number, dated?: number): Promise<void> {
    return this.#runner().platformChanged(writes, heard, billed, nth, size, busy, since, dated);
  }
  busy() {
    return this.#runner().platformBusy();
  }
  open(sockets: number, nth: number) {
    return this.#runner().platformGuestOpen(sockets, nth);
  }
  lateSocket() {
    return this.#runner().platformLateSocket();
  }
  short(billed: number, nth?: number) {
    return this.#runner().platformGuestShort(billed, nth);
  }
  refused(what: unknown, caller: unknown, scheduled?: unknown, attachment?: unknown, before?: unknown) {
    return this.#runner().platformRefused(what, caller, scheduled === true, attachment === true, before);
  }
  members() {
    return this.#runner().platformMembers();
  }
  profiles() {
    return this.#runner().platformProfiles();
  }
  people() {
    return this.#runner().platformPeople();
  }
  webhookUrl() {
    return this.#runner().platformWebhookUrl();
  }
  sealKey() {
    return this.#runner().platformSealKey();
  }
  oauthToken(def: unknown) {
    return this.#runner().platformOauthToken(def);
  }
  oauthKeep(rows: unknown) {
    return this.#runner().platformOauthKeep(rows);
  }
  connections(ticket: unknown, op: unknown, input: unknown) {
    return this.#runner().platformConnections(ticket, op, input);
  }
  hostCall(name: unknown, payload: unknown, ticket: unknown) {
    return this.#runner().platformHostCall(name, payload, ticket);
  }
  fileFetch(ticket: unknown, file: unknown, path: unknown, init: unknown) {
    return this.#runner().platformFileFetch(ticket, file, path, init);
  }
  signUrl(path: unknown, options: unknown) {
    return this.#runner().platformSignUrl(path, options);
  }
  blobPut(key: unknown, bytes: unknown, options: unknown) {
    return this.#runner().platformBlobPut(key, bytes, options);
  }
  blobHead(key: unknown) {
    return this.#runner().platformBlobHead(key);
  }
  blobPart(key: unknown, n: unknown) {
    return this.#runner().platformBlobPart(key, n);
  }
  blobDelete(key: unknown) {
    return this.#runner().platformBlobDelete(key);
  }
  blobList(options: unknown) {
    return this.#runner().platformBlobList(options);
  }
}

/**
 * A facet's own ask whether it may run, and to be attached (#whenAttached), in its Worker Loader env
 * (FACET_ATTACHER): a WebSocket event reaches the facet without its supervisor. props name the instance. That is all
 * it does: the supervisor checks the facet itself
 * (AppRunner platformAttach), so app code that reaches it through cloudflare:workers' env gets nothing more.
 */
export class FacetAttach extends WorkerEntrypoint<Env, { name: string }> {
  attach() {
    return this.ctx.exports.AppRunner.getByName(this.ctx.props.name).platformAttach();
  }
}
