// The main module of a host's box for one LiveWorker (box.ts boxModules), run in the box as it is: Node strips its
// types. It makes the app's class, wrapped as the cloud wraps it (appos.js), over the box's own SQLite file, and answers
// the host's calls into it (box.ts boxedLiveWorker), which arrive as requests carrying CALL_HEADER. It runs beside the
// app's code, so it holds nothing that code may not have: the host takes every answer from here as the app's.
import { registerHooks } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { durableStorage } from "./durable-sql.ts";

/** The header on the host's own calls (box.ts's CALL_HEADER), which a client's request never keeps. */
const CALL_HEADER = "x-appos-call";
/** The LiveWorker's storage: one SQLite file in the box's folder, its working directory. */
const DATABASE = "liveworker.sqlite";
/** What env.appos asks of the platform (workers/cloud/runtime.ts makeAppos). A box can't reach its host for any yet. */
const PLATFORM = [
  "profiles",
  "people",
  "members",
  "webhookUrl",
  "signUrl",
  "sealKey",
  "oauthClient",
  "schedule",
  "cancelSchedule",
  "notify",
  "removeNotification",
  "connections",
  "hostCall",
  "blobPut",
  "blobHead",
  "blobPart",
  "blobDelete",
  "blobList",
];

type Facet = {
  fetch(request: Request): Response | Promise<Response>;
  __apposAttach(platform: object, info: unknown): unknown;
  __apposRpc(method: unknown, args: unknown, caller: unknown): Promise<unknown>;
  __apposUpgrade(from: unknown, to: unknown): Promise<unknown>;
};

registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "cloudflare:workers" ? { url: new URL("./cloudflare-workers.ts", import.meta.url).href, shortCircuit: true } : next(specifier, context),
});
// A path in a variable, so TypeScript leaves the import of a module it can't see alone.
const APPOS = "./appos.js";
const classes = Object.values((await import(APPOS)) as Record<string, unknown>);
if (classes.length !== 1 || typeof classes[0] !== "function") throw new Error("appos.js exports one class, the LiveWorker's.");
const LiveWorker = classes[0] as new (ctx: object, env: Record<string, string>) => Facet;

const storage = durableStorage(new DatabaseSync(join(process.cwd(), DATABASE)));
const platform = Object.fromEntries(
  PLATFORM.map((name) => [
    name,
    () => {
      throw new Error(`unsupported: this host doesn't give a LiveWorker the platform's ${name} yet.`);
    },
  ]),
);
const CALLS: Record<string, (worker: Facet, args: unknown[]) => unknown> = {
  attach: (worker, [info]) => worker.__apposAttach(platform, info),
  rpc: (worker, [method, args, caller]) => worker.__apposRpc(method, args, caller),
  upgrade: (worker, [from, to]) => worker.__apposUpgrade(from, to),
};
let worker: Facet | undefined;

export default {
  async fetch(request: Request, env: Record<string, string>): Promise<Response> {
    // Made at the first call, the host's attach, with the env the host gave the box: the app's own secrets.
    worker ??= new LiveWorker({ storage }, { ...env });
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
