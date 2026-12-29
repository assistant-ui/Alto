import { WorkerEntrypoint } from "cloudflare:workers";
import { invocationLine, logText, readerGone, routeOf, scheduleLine, type TracedInvocation } from "./invocation-log";
import { log } from "../../platform/log";
import { type Env, LIMITS } from "../../platform/config";

/**
 * Collects app code's console output into Workers Logs, and an `app-invocation` line for each invocation that hit a
 * limit, threw or came near the CPU limit, and an `app-schedule` line for each schedule of 250 ms or more
 * (workers/cloud/runtime/runner/invocation-log.ts).
 */
export class Tail extends WorkerEntrypoint<Env> {
  async tail(events: ({ logs?: { level: string; message: unknown }[]; exceptions?: { message: string }[] } & TracedInvocation)[]) {
    const { app } = this.ctx.props as { app: string };
    for (const e of events) {
      const route = routeOf(e.event);
      for (const l of e.logs ?? []) {
        // An app's console.error is an `app-error` line, with its words and route, which error reports read. Its text is
        // one string: Workers Logs takes a line's `level` and `message` fields as its own, and an array message read as none.
        const message = logText(l.message);
        // A guest's command refused for now or for good (guest-id.ts), which Statewire says as it can't note it down: no fault.
        if (l.level === "error" && /^statewire: saving client watermarks failed .*\b(guest-fast|storage-full): This draft /s.test(message)) log("guest-command-refused", { app });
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
  }
}

/** env.alto's link back to its instance: props name the instance, so app code can't name another. */
export class InstanceApi extends WorkerEntrypoint<Env> {
  #runner() {
    return this.ctx.exports.AppRunner.getByName((this.ctx.props as { name: string }).name);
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
  changed(writes: number, heard?: number, billed?: number, nth?: number) {
    return this.#runner().platformChanged(writes, heard, billed, nth);
  }
  open(sockets: number, nth: number) {
    return this.#runner().platformGuestOpen(sockets, nth);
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
  oauthClient(name: unknown) {
    return this.#runner().platformOauthClient(name);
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
 * A facet's own ask whether it may run, and to be attached (runtime.ts #whenAttached), in its Worker Loader env
 * (FACET_ATTACHER): a WebSocket event reaches the facet without its supervisor. props name the instance. That is all
 * it does: the supervisor checks the facet itself
 * (AppRunner platformAttach), so app code that reaches it through cloudflare:workers' env gets nothing more.
 */
export class FacetAttach extends WorkerEntrypoint<Env> {
  attach() {
    return this.ctx.exports.AppRunner.getByName((this.ctx.props as { name: string }).name).platformAttach();
  }
}
