import type { Meta } from "./app-runner";
import { NO_STORE, fail } from "../../answers";
import type { Deployed } from "../../apps/deployment/deploy";
import { timingSafeEqual } from "../../b64";
import { BodyTooSlow, type cappedStream, readRequestCapped, readTextStart } from "../../platform/bodies";
import { LIMITS } from "../../platform/config";
import { log } from "../../platform/log";
import { appAnswer, appHeaders, signedOut, type Call } from "../requests";
import { FileGone, Unreached } from "./runner-errors";
import { DELIVERY_BACK, RUNNER_RESET, isRestart, resetAnswer } from "./runner-reset";

/** The longest a webhook delivery's body may take to come: its sender has shown a key, and no person is behind it. */
const DELIVERY_BODY_MS = 15_000;

type BodyStream = ReturnType<typeof cappedStream>;

interface WebFile {
  meta(): Pick<Meta, "app" | "className" | "deleted"> | undefined;
  running(): Pick<Deployed, "backend" | "openWeb"> | undefined;
  webhookKey(): string | undefined;
  openWebGrant(): Promise<{ at: number } | undefined>;
  over(key: "signed-rate" | "hook-rate" | "open-web-rate", ms: number, limit: number): boolean;
  deliverAccess(): Promise<void>;
  deliverSessionEvents(): Promise<void>;
  /** The app's fetch(); Unreached for what never got to it. */
  fetch(request: () => Request): Promise<Response>;
  /** The same for a webhook delivery, which an update waits for a moment. */
  deliver(request: () => Request): Promise<Response>;
  webAnswer(res: Response, at: number, until?: number): Response;
  measure(): Promise<void>;
  streamIn(request: Request, limit: number): Promise<BodyStream | null | "over">;
  changesFirst(): Promise<void>;
  fetchIn(url: URL, method: string, headers: Headers, body: BodyStream | null): Promise<Response | "over">;
  noteChange(): void;
}

export class RunnerNoSignIn {
  readonly #file: WebFile;

  constructor(file: WebFile) {
    this.#file = file;
  }

  /**
   * A GET or HEAD at a signed URL (atAddress checked the signature, the path and the expiry), while the file
   * is open to the web under the grant it was signed under. It reaches the app's fetch() with no user: the runtime's
   * caller() says { roles: [], signed: true }. Headers as the open web's: the client's own, minus cookies and anything
   * x-alto-*. An event stream it answers ends when the URL expires, or when the file is closed to the web.
   */
  async signedRequest(request: Request, call: Call): Promise<Response> {
    const meta = this.#file.meta();
    const running = this.#file.running();
    const exp = call.signed?.exp;
    if (!meta || meta.deleted !== undefined || typeof exp !== "number" || meta.app !== call.app || meta.className !== call.target.className || call.target.call !== undefined || !running?.backend?.classes.includes(meta.className)) {
      return signedOut();
    }
    const grant = await this.#file.openWebGrant();
    if (!grant || grant.at !== call.signed?.grant) return signedOut();
    if (request.method !== "GET" && request.method !== "HEAD") return signedOut();
    if (this.#file.over("signed-rate", 60_000, LIMITS.openWebPerMinute)) return fail("rate-limited", "Too many requests to this file; try again in a minute.", 429);
    await this.#file.deliverAccess();
    const url = new URL(request.url);
    url.pathname = call.target.path;
    url.search = "";
    const headers = appHeaders(request.headers);
    headers.set("x-alto-signed", "1");
    const res = appAnswer(await this.#file.fetch(() => new Request(url, { method: request.method, headers, redirect: "manual" })));
    // An event stream ends when the URL does, as an agent's ends with its token, or when the file is closed to the web.
    return this.#file.webAnswer(res, grant.at, exp * 1000);
  }

  /**
   * A delivery to the LiveWorker's webhook URL (ShellEntry, POST /hook/…). Only a
   * LiveWorker open to the web that asked for its URL has one; a wrong key, a LiveWorker that never asked or was
   * closed, a deleted one and an unknown one all answer the same 404. The app's onWebhook runs with no caller.
   */
  async webhook(request: Request, key: string): Promise<Response> {
    const none = () => fail("not-found", "No such webhook.", 404);
    const meta = this.#file.meta();
    const want = this.#file.webhookKey();
    if (!meta || meta.deleted !== undefined || !want || !timingSafeEqual(key, want) || !this.#file.running()) return none();
    if (!(await this.#file.openWebGrant())) return none();
    if (this.#file.over("hook-rate", 60_000, LIMITS.webhooksPerMinute)) return fail("rate-limited", "Too many webhook deliveries; try again in a minute.", 429, {});
    const body = await readRequestCapped(request, LIMITS.requestBytes, DELIVERY_BODY_MS).catch((e: unknown) => {
      if (e instanceof BodyTooSlow) return "slow" as const;
      throw e;
    });
    if (body === "slow") return fail("too-slow", `A webhook's body has ${DELIVERY_BODY_MS / 1000} seconds to arrive.`, 408);
    if (!body) return fail("too-big", "Webhook bodies are capped at 1 MB.", 413);
    const headers = appHeaders(request.headers);
    headers.delete("content-length");
    headers.set("x-alto-webhook", "1");
    const started = Date.now();
    let res: Response;
    try {
      res = await this.#file.deliver(() =>
        new Request(`https://actor.invalid/_webhook${new URL(request.url).search}`, { method: "POST", headers, body, redirect: "manual" }),
      );
    } catch (thrown) {
      const e = thrown instanceof Unreached ? thrown.why : thrown;
      if (e instanceof FileGone) return none();
      // An update, a deploy's reset or a dropped connection. One the app never got goes back to the edge, which sends it
      // once more (toWebhook). One it may have begun is answered 503 and not run twice; whether it comes again is up to
      // its sender.
      const cut = isRestart(e);
      const unrun = cut && thrown instanceof Unreached;
      log(cut ? "webhook-cut" : "webhook-error", { app: meta.app, message: e instanceof Error ? e.message.slice(0, cut ? 200 : undefined) : String(e) });
      if (unrun && request.headers.get(DELIVERY_BACK) === "1") return new Response(body, { status: 503, headers: { [DELIVERY_BACK]: String(body.byteLength), ...NO_STORE } });
      res = cut ? resetAnswer(request.method, unrun) : fail("backend-error", "The LiveWorker's webhook handler failed.", 500);
    }
    log("request", { app: meta.app, kind: "webhook", class: meta.className, status: res.status, ms: Date.now() - started });
    // The sender learns the status and a short body; nothing the app set in headers goes out. Only that much of the
    // app's answer is read: one that is big or never ends is cancelled past it, not held in this runner's memory.
    const text = await readTextStart(res.body, 2000).catch(() => "");
    const out = new Response(text, { status: res.status, headers: { "Content-Type": res.headers.get("content-type") ?? "text/plain", ...NO_STORE } });
    if (res.headers.has(RUNNER_RESET)) out.headers.set("Retry-After", "1");
    return out;
  }

  /**
   * A request from the open web (atAddress: no platform sign-in). It reaches the app's fetch() only when the
   * owner opened this file and the running build declares alto.openWeb; anything else gets the same 401 as before.
   * It carries no identity header, so the app sees nobody the platform vouches for (caller() is
   * { roles: [], web: true }), and Authorization arrives untouched for the app to check. The body streams through
   * up to the build's alto.openWeb.maxBody.
   */
  async openWebRequest(request: Request, call: Call): Promise<Response> {
    const meta = this.#file.meta();
    const running = this.#file.running();
    const limit = running?.openWeb?.maxBody;
    if (!meta || meta.deleted !== undefined || !limit || meta.app !== call.app || meta.className !== call.target.className || !running.backend?.classes.includes(meta.className)) {
      return signedOut();
    }
    const grant = await this.#file.openWebGrant();
    if (!grant) return signedOut();
    if (this.#file.over("open-web-rate", 60_000, LIMITS.openWebPerMinute)) return fail("rate-limited", "Too many requests to this file; try again in a minute.", 429);
    const tooBig = () => fail("too-big", `Requests to this file are capped at ${limit} bytes.`, 413);
    const write = request.method !== "GET" && request.method !== "HEAD";
    if (write) await this.#file.measure();
    // Streamed, cut at the build's limit: past it, the rest is read before the 413.
    const body = write ? await this.#file.streamIn(request, limit) : null;
    if (body === "over") return tooBig();
    if (write) await this.#file.changesFirst();
    // What changed in who may come in, and what agent sessions told the file, reach the app before this request does.
    await this.#file.deliverAccess();
    await this.#file.deliverSessionEvents();
    const url = new URL(request.url);
    url.pathname = call.target.path;
    const headers = appHeaders(request.headers, { authorization: true });
    const res = await this.#file.fetchIn(url, request.method, headers, body);
    if (res === "over") return tooBig();
    if (write) this.#file.noteChange();
    // An event stream ends when the file is closed to the web (#openWebCall).
    return this.#file.webAnswer(res, grant.at);
  }
}
