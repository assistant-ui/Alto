import { declares, notDeclared } from "../../../../packages/app-bundle/src/swbn/manifest";
import { isPlatformHeader } from "../../../../packages/protocol/src/cloud-headers";
import { parseLiveWorkerId } from "../../../../packages/protocol/src/live-workers";
import type { Deployed } from "../../apps/deployment/deploy";
import { readTextStart } from "../../platform/bodies";
import { LIMITS } from "../../platform/config";
import { log } from "../../platform/log";
import type { InstanceTarget } from "../../routing";
import { FILE_CALLS, FILE_CALLS_AT_ONCE, FILE_CALL_MS, withoutPlatformHeaders, type Call, type CallerTicket } from "../requests";
import type { Meta } from "./app-runner";
import { toRunner } from "./runner-reset";

interface Dependencies {
  charge(): void;
  meta(): Meta | undefined;
  running(): Pick<Deployed, "apis"> | undefined;
  ticket(id: string): CallerTicket | undefined;
  id(meta: Meta): string;
  runner(app: Meta["app"], target: InstanceTarget): { fetch(request: Request): Promise<Response> };
}

export class RunnerCallerLinks {
  readonly #deps: Dependencies;

  constructor(deps: Dependencies) {
    this.#deps = deps;
  }

  /**
   * env.alto.files.fetch(file, path, init): a call to the fetch() of `file`, another file of this app, as the person
   * whose request holds `ticket` (AppRunner #callerTicket), at most at that request's role (Call.cap). The target is named under
   * this file's own app, so no other app's file is reached; its runner lets the person in as for their own call, and
   * the call reaches only its fetch(), FILE_CALL_DEPTH deep at most and never back through a file (fromRefused).
   * Answers the target's Response, its body streamed and its x-alto-* headers dropped, or { refused, message } when
   * the call wasn't made or got no answer: "not-declared", "no-caller" (no ticket: a schedule, a webhook, the open web,
   * or the request was answered), "agent-grant" (an agent's call, by its grant or its session, reaches no other file: refused in v1),
   * "bad-request", "too-big", "too-many", "timeout", or "unserved": the target's runner is from before it took
   * other files' calls (one deploy back, or after a revert), which it refuses as a client without a version.
   */
  async fileFetch(ticket: unknown, file: unknown, path: unknown, init: unknown): Promise<Response | { refused: string; message: string }> {
    this.#deps.charge();
    const refused = (code: string, message: string) => ({ refused: code, message });
    const meta = this.#deps.meta();
    const running = this.#deps.running();
    if (!meta || !running || !declares(running.apis, "file-fetch")) return refused("not-declared", notDeclared("file-fetch"));
    const held = typeof ticket === "string" ? this.#deps.ticket(ticket) : undefined;
    if (!held || held.exp < Date.now()) {
      return refused(
        "no-caller",
        "A file calls another only as the person whose request it is answering: a schedule, a webhook, the open web, a WebSocket's later messages and code still running after the answer have none.",
      );
    }
    if (held.agent) return refused("agent-grant", "An agent's call to one file reaches no other file.");
    const ref = typeof file === "string" ? parseLiveWorkerId(file) : undefined;
    if (!ref || ref.host !== "cloud") return refused("bad-request", 'files.fetch(fileId, path, init): fileId is a file of this app in the Alto cloud ("cloud-<Class>-<key>").');
    const base = "https://alto-cloud.internal";
    let url: URL | undefined;
    try {
      url = typeof path === "string" && path.startsWith("/") ? new URL(path, base) : undefined;
    } catch {}
    if (!url || url.origin !== base) return refused("bad-request", 'files.fetch(fileId, path, init): path is a path on the file, starting with "/".');
    const i = (init ?? {}) as { method?: unknown; headers?: unknown; body?: unknown };
    const body = i.body === null || i.body === undefined ? null : i.body instanceof ArrayBuffer ? i.body : undefined;
    if (body === undefined) return refused("bad-request", "files.fetch(fileId, path, init): init.body is bytes or a string.");
    if (body && body.byteLength > LIMITS.requestBytes) return refused("too-big", "A call to another file carries at most 1 MB.");
    const headers = new Headers();
    for (const [k, v] of Object.entries(i.headers && typeof i.headers === "object" ? i.headers : {})) {
      if (typeof v === "string" && !isPlatformHeader(k) && k.toLowerCase() !== "cookie") headers.set(k, v);
    }
    if (headers.get("upgrade") !== null) return refused("bad-request", "A call to another file takes no WebSocket.");
    let request: () => Request;
    const target: InstanceTarget = { kind: "actor", className: ref.name, name: ref.key, path: url.pathname };
    const call: Call = {
      app: meta.app,
      user: held.user,
      target,
      client: {},
      cap: held.role,
      from: { file: this.#deps.id(meta), chain: held.from ? [...held.from.chain, held.from.file] : [], depth: (held.from?.depth ?? 0) + 1 },
    };
    headers.set("x-alto-call", JSON.stringify(call));
    try {
      const made = new Request(`${base}/v1/actor/${file}${url.pathname}${url.search}`, { method: typeof i.method === "string" ? i.method : "GET", headers, body, redirect: "manual" });
      request = () => made.clone();
    } catch (e) {
      return refused("bad-request", `files.fetch(fileId, path, init): ${e instanceof Error ? e.message : "a request fetch() would refuse"}`);
    }
    if (held.calls >= FILE_CALLS) return refused("too-many", `One request makes at most ${FILE_CALLS} calls to other files.`);
    held.calls++;
    while (held.running >= FILE_CALLS_AT_ONCE) await new Promise<void>((go) => held.waiting.push(go));
    held.running++;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const answer = toRunner(() => this.#deps.runner(meta.app, target), request, { whole: true });
      const res = await Promise.race([answer, new Promise<"timeout">((done) => (timer = setTimeout(() => done("timeout"), FILE_CALL_MS)))]);
      if (res === "timeout") {
        answer.then((late) => late.body?.cancel(), () => {}).catch(() => {});
        log("file-call", { app: meta.app, refused: "timeout" });
        return refused("timeout", `The file didn't answer in ${FILE_CALL_MS / 1000} s.`);
      }
      if (res.status === 400 && res.headers.get("content-type")?.startsWith("application/json")) {
        const [mine, theirs] = res.body ? res.body.tee() : [null, null];
        if (/"error":"client-version"/.test(await readTextStart(mine, 64))) {
          await theirs?.cancel().catch(() => {});
          log("file-call", { app: meta.app, refused: "unserved" });
          return refused("unserved", "That file's host doesn't take calls from other files yet. Try again in a few minutes.");
        }
        log("file-call", { app: meta.app, status: res.status });
        return withoutPlatformHeaders(new Response(theirs, res));
      }
      log("file-call", { app: meta.app, status: res.status });
      return withoutPlatformHeaders(res);
    } finally {
      clearTimeout(timer);
      held.running--;
      held.waiting.shift()?.();
    }
  }
}
