// A LiveWorker in a box of its host's (a process the host walls in, as harness-sdk's pinboard-sandbox does), where the
// cloud runs one in a facet. boxModules is what the box runs: the backend's verified module and its class's wrapper
// (workers/cloud/runtime.ts backendModules), `cloudflare:workers` (cloudflare-workers.ts), and box-entry.ts, its main
// module, which keeps the LiveWorker's storage in one SQLite file in the box's folder. boxedLiveWorker makes the host's
// calls into it over the box's fetch(request), the box's one door.
import { backendModules, isUnattached } from "../../workers/cloud/runtime";
import entry from "./box-entry.ts?raw";
import cloudflareWorkers from "./cloudflare-workers.ts?raw";
import durableSql from "./durable-sql.ts?raw";

/** The header on the host's own calls into the box (box-entry.ts's CALL_HEADER). */
const CALL_HEADER = "x-appos-call";
const CLASS_NAME = /^[A-Za-z_$][\w$]*$/;

/** What a boxed LiveWorker is, as the cloud attaches a facet: env.appos's identity, instance, version and origins. */
export type BoxAttach = {
  app: string;
  owner: string;
  version: string;
  instance: { className: string; name: string; owner: string };
  origins: readonly string[];
};

/** Who an RPC is for, as the host verified them: what a fetch's x-appos-user and x-appos-roles say. */
export type BoxCaller = { user: string; roles: readonly string[]; via?: string; agent?: string };

/** A boxed LiveWorker as its host calls it. Every answer comes from the box, so it's the app's word. */
export type BoxedLiveWorker = {
  /** A request for the LiveWorker's fetch(), with the host's x-appos-* headers on it. An x-appos-call on it is dropped. */
  fetch(request: Request): Promise<Response>;
  /** The class's method, for the caller: liveWorker.call(method, ...args). Throws what the method threw. */
  rpc(method: string, args: readonly unknown[], caller: BoxCaller): Promise<unknown>;
  /** The class's onUpgrade(from, to), once the host runs a new version of the backend. */
  upgrade(from: string, to: string): Promise<unknown>;
};

/**
 * The modules, for a box, that run `className` out of `code` (a verified bundle's backend module), with `mainModule`
 * the one to start. The box runs Node 22.18 or later, which loads TypeScript, and starts in its own folder, where the
 * LiveWorker's storage is kept (liveworker.sqlite).
 */
export function boxModules(code: string, className: string): { modules: Record<string, string>; mainModule: string } {
  if (!CLASS_NAME.test(className)) throw new TypeError(`boxModules: ${JSON.stringify(className)} isn't a class name; pass the one the manifest's appos.actors names.`);
  const modules: Record<string, string> = { "box-entry.ts": entry, "cloudflare-workers.ts": cloudflareWorkers, "durable-sql.ts": durableSql };
  for (const [path, { js }] of Object.entries(backendModules(code, [className], { attachFirst: true }))) modules[path] = js;
  return { modules, mainModule: "box-entry.ts" };
}

/**
 * The host's calls into a box that runs boxModules, through `fetch`, the box's own (a sandbox's box.fetch). The box is
 * attached with `attach` before the first call, and again after an attach that failed.
 */
export function boxedLiveWorker(fetch: (request: Request) => Promise<Response>, attach: BoxAttach): BoxedLiveWorker {
  const call = async (op: string, args: readonly unknown[]): Promise<unknown> => {
    const response = await fetch(
      new Request(`http://box.invalid/${op}`, { method: "POST", headers: { [CALL_HEADER]: op, "content-type": "application/json" }, body: JSON.stringify(args) }),
    );
    const answer: unknown = await response.json().catch(() => undefined);
    if (typeof answer === "object" && answer !== null) {
      if ("error" in answer && typeof answer.error === "string") throw new Error(answer.error);
      if (response.ok && "result" in answer) {
        if (isUnattached(answer.result)) throw new Error(`The box answered the host's ${op} call as if nothing were attached.`);
        return answer.result;
      }
    }
    throw new Error(`The box answered the host's ${op} call with ${response.status} and no result.`);
  };
  let attaching: Promise<unknown> | undefined;
  const attached = () =>
    (attaching ??= call("attach", [attach]).catch((e: unknown) => {
      attaching = undefined;
      throw e;
    }));
  return {
    async fetch(request) {
      await attached();
      if (!request.headers.has(CALL_HEADER)) return fetch(request);
      const headers = new Headers(request.headers);
      headers.delete(CALL_HEADER);
      return fetch(new Request(request, { headers }));
    },
    async rpc(method, args, caller) {
      await attached();
      return call("rpc", [method, args, caller]);
    },
    async upgrade(from, to) {
      await attached();
      return call("upgrade", [from, to]);
    },
  };
}
