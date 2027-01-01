// The main module of a host's box for one LiveWorker (boxModules), run in the box as it is: Node strips its
// types. It makes the app's class, wrapped as the cloud wraps it (alto.js), over the box's own SQLite file, and answers
// the host's calls into it (boxedLiveWorker), which arrive as requests carrying CALL_HEADER. env.alto's platform
// calls go to the host through the box's PLATFORM_BINDING (boxPlatform), the facet's InstanceApi in the cloud. It
// runs beside the app's code, so it holds nothing that code may not have: the host takes every answer from here as the
// app's, and answers its platform calls for this LiveWorker alone.
import { mkdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PLATFORM_CALLS, ask, type Binding } from "./box-wire.ts";
import { durableCtx, durableStorage, writeTurns } from "./durable-sql.ts";
import "./cloud-request.ts";

/** The header on the host's own calls (the host's CALL_HEADER), which a client's request never keeps. */
const CALL_HEADER = "x-alto-call";
/** The binding in the box's env whose fetch reaches the host's platform (BOX_PLATFORM). Not in the class's env. */
const PLATFORM_BINDING = "ALTO_PLATFORM";
/** The LiveWorker's storage: one SQLite file in the box's folder, its working directory. */
const DATABASE = "liveworker.sqlite";
/** The calls env.alto looks for before making them: one the host doesn't offer is left out, and the app sees the feature absent. */
const OPTIONAL = new Set(["people", "signUrl", "sealKey", "oauthToken", "oauthKeep", "removeNotification", "connections", "hostCall", "blobPut"]);

type Facet = {
  fetch(request: Request): Response | Promise<Response>;
  __altoAttach(platform: object, info: unknown): unknown;
  __altoRpc(method: unknown, args: unknown, caller: unknown): Promise<unknown>;
  __altoUpgrade(from: unknown, to: unknown): Promise<unknown>;
  __altoScheduled(id: unknown, data: unknown, info: unknown): Promise<unknown>;
};

registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "cloudflare:workers" ? { url: new URL("./cloudflare-workers.ts", import.meta.url).href, shortCircuit: true } : next(specifier, context),
});
// What the app lets fail with nobody waiting for it, a promise or a timer, goes to its log and the box goes on, as in the
// cloud: Node would end the box, and with it the file's memory and every open page. Node brings failed promises here too,
// unless the app listens for those itself. Set before the app's code loads. The box still ends with its channel to the
// host: Pinboard's runner sees to that.
process.on("uncaughtException", (e) => console.error("Uncaught", e));
let turns: ReturnType<typeof writeTurns> | undefined;
// What leaves the box waits until the writes before it are kept, as in the cloud. Before the app's code loads, which may hold
// on to fetch. What it gave is read at once: it may change it as soon as the call returns.
const network = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  await turns?.kept();
  return network(request);
};
// A path in a variable, so TypeScript leaves the import of a module it can't see alone.
const ALTO_MODULE = "./alto.js";
const classes = Object.values((await import(ALTO_MODULE)) as Record<string, unknown>);
if (classes.length !== 1 || typeof classes[0] !== "function") throw new Error("alto.js exports one class, the LiveWorker's.");
const LiveWorker = classes[0] as new (ctx: object, env: Record<string, string>) => Facet;

const db = new DatabaseSync(join(process.cwd(), DATABASE));
// A large sort, an index, or a turn that changes much of the file twice works in temporary files, not in the box's memory.
// SQLite unlinks each as it opens it, and wants a folder it may replace, which the box's own isn't.
try {
  const folder = join(process.cwd(), "sqlite-tmp");
  mkdirSync(folder, { recursive: true });
  db.exec(`PRAGMA temp_store_directory = '${folder.replaceAll("'", "''")}'`);
} catch {
  // A full disk, say: the file opens all the same.
  db.exec("PRAGMA temp_store = MEMORY");
}
// What an app deletes is overwritten in the file too: SQLite leaves it in the file's free space else, for whoever reads the file or a copy of it.
db.exec("PRAGMA secure_delete = ON");
// altod reads the file's commits from its header's counter, and while the file stays in WAL from SQLite's -shm index,
// which it can't always read: a database an app put in WAL leaves it when it can.
try {
  db.exec("PRAGMA journal_mode = DELETE");
} catch {
  // Something has it open, or the disk is full. It works as it is, and is asked again at the next start.
}
// A commit is on the disk once it returns, as far as SQLite takes it: on a Mac the host flushes the folder too (altod's kept).
db.exec("PRAGMA synchronous = EXTRA; PRAGMA fullfsync = ON");
// A copy being made of the file holds a commit up for a moment.
db.exec("PRAGMA busy_timeout = 2000");
const kept = (turns = writeTurns(db, (e) => {
  console.error("This turn's writes couldn't be kept, so the box ends:", e);
  // Time for the calls that wait for them to be answered, with why. Another call hears the same until then.
  setTimeout(() => process.exit(1), 100);
})).kept;
const storage = durableStorage(db, turns);
/** `response`, each piece of its body sent once the writes before it are kept. */
function keptFirst(response: Response): Response {
  if (!(response instanceof Response) || !response.body || response.bodyUsed || response.body.locked) return response;
  const reader = response.body.getReader();
  const body = new ReadableStream({
    async pull(out) {
      const { done, value } = await reader.read();
      await kept();
      if (done) out.close();
      else out.enqueue(value);
    },
    cancel: (why) => reader.cancel(why),
  }, { highWaterMark: 0 });
  return new Response(body, response);
}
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
      const sending = binding as Binding | undefined;
      host = sending && { fetch: (input, init) => kept().then(() => sending.fetch(input, init)) };
      worker = new LiveWorker(durableCtx(storage), secrets as Record<string, string>);
    }
    const op = request.headers.get(CALL_HEADER);
    if (op === null) {
      try {
        return keptFirst(await worker.fetch(request));
      } finally {
        await kept();
      }
    }
    const call = Object.hasOwn(CALLS, op) ? CALLS[op] : undefined;
    if (!call) return Response.json({ error: `There's no call ${JSON.stringify(op)} into a LiveWorker.` }, { status: 400 });
    try {
      const args: unknown = await request.json();
      try {
        return Response.json({ result: (await call(worker, Array.isArray(args) ? args : [])) ?? null });
      } finally {
        await kept();
      }
    } catch (e) {
      return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    }
  },
};
