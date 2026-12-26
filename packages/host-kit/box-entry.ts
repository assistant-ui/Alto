// The main module of a host's box for one LiveWorker (box.ts boxModules), run in the box as it is: Node strips its
// types. It makes the app's class, wrapped as the cloud wraps it (alto.js), over the box's own SQLite file, and answers
// the host's calls into it (box.ts boxedLiveWorker), which arrive as requests carrying CALL_HEADER. env.alto's platform
// calls go to the host through the box's PLATFORM_BINDING (box.ts boxPlatform), the facet's InstanceApi in the cloud. It
// runs beside the app's code, so it holds nothing that code may not have: the host takes every answer from here as the
// app's, and answers its platform calls for this LiveWorker alone.
import { registerHooks } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PLATFORM_CALLS, fromWire, toWire } from "./box-wire.ts";
import { durableStorage } from "./durable-sql.ts";

/** The header on the host's own calls (box.ts's CALL_HEADER), which a client's request never keeps. */
const CALL_HEADER = "x-alto-call";
/** The binding in the box's env whose fetch reaches the host's platform (box.ts BOX_PLATFORM). Not in the class's env. */
const PLATFORM_BINDING = "ALTO_PLATFORM";
/** The LiveWorker's storage: one SQLite file in the box's folder, its working directory. */
const DATABASE = "liveworker.sqlite";
/** The calls env.alto looks for before making them: one the host doesn't offer is left out, and the app sees the feature absent. */
const OPTIONAL = new Set(["people", "signUrl", "sealKey", "oauthClient", "removeNotification", "connections", "hostCall", "blobPut"]);

type Binding = { fetch(input: string, init?: RequestInit): Promise<Response> };

type Facet = {
  fetch(request: Request): Response | Promise<Response>;
  __altoAttach(platform: object, info: unknown): unknown;
  __altoRpc(method: unknown, args: unknown, caller: unknown): Promise<unknown>;
  __altoUpgrade(from: unknown, to: unknown): Promise<unknown>;
  __altoScheduled(id: unknown, data: unknown, info: unknown): Promise<unknown>;
};

// The app's Request takes what the cloud's does, and so does fetch(), which makes one of what it's given (alto-fetch.js and
// Pinboard's runner): a stream as a body without `duplex: "half"`, which Node asks for, and a method in small letters. Node
// reads the app's init through this, each field once: an init may be a Request, frozen or made of getters.
globalThis.Request = new Proxy(Request, {
  construct(target, args: unknown[], newTarget) {
    const init = args[1] as Record<PropertyKey, unknown>;
    const get = (_: object, key: PropertyKey) => {
      if (key === "duplex") return "half";
      const value = init[key];
      return key === "method" && typeof value === "string" ? value.toUpperCase() : value;
    };
    // An init that is no object is Node's to refuse.
    if (Object(init) === init) args[1] = new Proxy({}, { get });
    return Reflect.construct(target, args, newTarget);
  },
});
Request.prototype.constructor = Request;

registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "cloudflare:workers" ? { url: new URL("./cloudflare-workers.ts", import.meta.url).href, shortCircuit: true } : next(specifier, context),
});
// A path in a variable, so TypeScript leaves the import of a module it can't see alone.
const ALTO_MODULE = "./alto.js";
const classes = Object.values((await import(ALTO_MODULE)) as Record<string, unknown>);
if (classes.length !== 1 || typeof classes[0] !== "function") throw new Error("alto.js exports one class, the LiveWorker's.");
const LiveWorker = classes[0] as new (ctx: object, env: Record<string, string>) => Facet;

const db = new DatabaseSync(join(process.cwd(), DATABASE));
// SQLite can't make its temporary files in the box: a large sort, an index or VACUUM works in memory, within the box's limit.
db.exec("PRAGMA temp_store = MEMORY");
const storage = durableStorage(db);
let host: Binding | undefined;

/** The platform env.alto calls: the host's answer for each call it offers, through its binding. */
async function platformOf(binding: Binding | undefined): Promise<object> {
  const offered = new Set<string>();
  if (binding) {
    const answer: unknown = await (await binding.fetch("http://alto.invalid/")).json();
    const methods = typeof answer === "object" && answer !== null && "methods" in answer ? answer.methods : undefined;
    if (!Array.isArray(methods)) throw new Error("The host's platform didn't say which calls it offers.");
    for (const name of methods) if (PLATFORM_CALLS.includes(name)) offered.add(name);
  }
  const platform: Record<string, (...args: unknown[]) => unknown> = {};
  for (const name of PLATFORM_CALLS) {
    if (offered.has(name)) platform[name] = (...args) => ask(binding!, name, args);
    else if (!OPTIONAL.has(name))
      // A rejection, not a throw, as the call it stands for would fail: an app's .catch() sees it.
      platform[name] = () => Promise.reject(new Error(`unsupported: this host doesn't give a LiveWorker the platform's ${name} yet.`));
  }
  return Object.freeze(platform);
}

async function ask(binding: Binding, name: string, args: unknown[]): Promise<unknown> {
  const response = await binding.fetch(`http://alto.invalid/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(toWire(args)) });
  const answer: unknown = await response.json();
  if (typeof answer === "object" && answer !== null) {
    if ("error" in answer && typeof answer.error === "string") throw new Error(answer.error);
    if ("result" in answer) return fromWire(answer.result);
  }
  throw new Error(`The host answered the platform's ${name} with ${response.status} and no result.`);
}

const CALLS: Record<string, (worker: Facet, args: unknown[]) => unknown> = {
  attach: async (worker, [info]) => worker.__altoAttach(await platformOf(host), info),
  rpc: (worker, [method, args, caller]) => worker.__altoRpc(method, args, caller),
  upgrade: (worker, [from, to]) => worker.__altoUpgrade(from, to),
  scheduled: (worker, [id, data, info]) => worker.__altoScheduled(id, data, info),
};
let worker: Facet | undefined;

export default {
  async fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
    // Made at the first call, the host's attach, with the env the host gave the box: the app's own secrets.
    if (!worker) {
      const { [PLATFORM_BINDING]: binding, ...secrets } = env;
      host = binding as Binding | undefined;
      worker = new LiveWorker({ storage }, secrets as Record<string, string>);
    }
    const op = request.headers.get(CALL_HEADER);
    if (op === null) return worker.fetch(request);
    const call = Object.hasOwn(CALLS, op) ? CALLS[op] : undefined;
    if (!call) return Response.json({ error: `There's no call ${JSON.stringify(op)} into a LiveWorker.` }, { status: 400 });
    try {
      const args: unknown = await request.json();
      return Response.json({ result: (await call(worker, Array.isArray(args) ? args : [])) ?? null });
    } catch (e) {
      return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    }
  },
};
