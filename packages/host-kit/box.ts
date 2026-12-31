// A LiveWorker in a box of its host's (a process the host walls in, as harness-sdk's @assistant-ui/pinboard/sandbox
// does), where the cloud runs one in a facet. boxModules is what the box runs: the backend's verified module and its
// class's wrapper (workers/cloud/runtime.ts backendModules), `cloudflare:workers` (cloudflare-workers.ts), and
// box-entry.ts, its main module, which keeps the LiveWorker's storage in one SQLite file in the box's folder.
// boxedLiveWorker makes the host's calls into it over the box's fetch(request), the box's one door. boxPlatform answers
// its env.alto calls, through the binding the host gives the box as BOX_PLATFORM: the cloud's InstanceApi.
import { NotReached, backendModules, isUnattached, noMethod, type BlobInfo } from "../../workers/cloud/for-hosts/runtime";
import type { GrantRole, Role } from "../protocol/src/live-workers";
import entry from "./box-entry.ts?raw";
import { PLATFORM_CALLS, fromBody, toBody } from "./box-wire";
import boxWire from "./box-wire.ts?raw";
import cloudRequest from "./cloud-request.ts?raw";
import cloudflareWorkers from "./cloudflare-workers.ts?raw";
import durableSql from "./durable-sql.ts?raw";

/** The header on the host's own calls into the box (box-entry.ts's CALL_HEADER). */
const CALL_HEADER = "x-alto-call";
/** The most a box's answer to one of the host's calls takes, as JSON: what a Workers RPC, the cloud's same call, may return. */
const MAX_ANSWER_BYTES = 32 * 1024 * 1024;
/** How many times `pieceMs` a whole answer may take to read: one sent a byte at a time would never be late with a piece. */
const ANSWER_PIECES = 4;
const CLASS_NAME = /^[A-Za-z_$][\w$]*$/;
/** The most a platform call's arguments take: a blob's part (1 MB) and then some. */
const MAX_CALL_BYTES = 4 * 1024 * 1024;

/** The name of the binding (a box's `env.<name>.fetch`, answered by the host) that boxPlatform answers. */
export const BOX_PLATFORM = "ALTO_PLATFORM" as const;

/** A BoxedLiveWorker's rpc for a method the class doesn't have or that can't be called: answer it 404 `no-method`. */
export class NoMethodError extends Error {}

/**
 * The platform a host gives one boxed LiveWorker: env.alto's calls, by name, answered for that LiveWorker alone, as
 * the cloud's InstanceApi answers a facet's. Each takes what env.alto passes and answers JSON, bytes or dates; what it
 * throws reaches the app with its message. A call left out is one the app can't make on this host: blobs, people,
 * sealKey, signUrl, oauthToken, removeNotification, connections and hostCall are then absent, as env.alto documents,
 * and the others say "unsupported". Kit 75: oauthToken(def) is env.alto.oauth(def).token(), which a host answers from the
 * sign-ins it keeps itself (keptSignIns' token); oauthKeep(rows) takes over the ones a runtime before that kept in the file's
 * own storage, and answers true once they are kept. oauthClient is gone: no client reaches a box. Bytes come as an ArrayBuffer or a Uint8Array (any other view as a Uint8Array).
 *
 * The box makes these calls itself. env.alto's own checks run in the box beside the app's code, which can skip them,
 * so check every argument as the cloud's InstanceApi does: a blob's key and size, a schedule's time, a notification.
 */
export type BoxPlatform = { [Call in keyof BoxAnswers]?: (...args: never[]) => BoxAnswers[Call] | Promise<BoxAnswers[Call]> };
/** What each call answers, as the cloud's does (kit.ts holds it to that): `members` and `roles` leave the owner out. */
export type BoxAnswers = {
  profiles: { id: string; role: Role; name?: string; image?: string }[];
  people: { id: string; role: Role | null; name?: string; image?: string }[];
  members: { owner: string; members: string[]; roles: Record<string, GrantRole> };
  webhookUrl: string;
  signUrl: string | undefined;
  sealKey: string | undefined;
  oauthToken: { token?: string } | { refused: string };
  oauthKeep: true;
  schedule: string;
  cancelSchedule: boolean;
  notify: boolean;
  removeNotification: boolean;
  connections: unknown;
  hostCall: unknown;
  blobPut: BlobInfo;
  blobHead: BlobInfo | null;
  blobPart: ArrayBuffer | Uint8Array | null;
  blobDelete: boolean;
  blobList: BlobInfo[];
};

/** What a boxed LiveWorker is, as the cloud attaches a facet: env.alto's identity, instance, version and origins. */
export type BoxAttach = {
  app: string;
  owner: string;
  version: string;
  instance: { className: string; name: string; owner: string };
  origins: readonly string[];
  /**
   * Whether env.alto.host is there: true if the platform's hostCall(name, payload, ticket) answers the host's JSON,
   * "answers" if it answers { ok } or { refused: { code, message } }, as the cloud's does.
   */
  hostCalls?: true | "answers";
};

/**
 * Who an RPC is for, as the host verified them: what a fetch's x-alto-user, x-alto-roles and x-alto-ticket say.
 * `ticket` (16 to 64 of A-Z, a-z, 0-9, _ and -) is the host's handle on the caller, which env.alto hands back with
 * their connections and hostCall calls. The app's code can read it, as it can read all the host sends the box, so make
 * one good only for this LiveWorker's platform calls while the caller's call runs.
 */
export type BoxCaller = { user: string; roles: readonly string[]; via?: string; agent?: string; ticket?: string };

/**
 * A boxed LiveWorker as its host calls it. Every answer comes from the box, so it's the app's word. Every call but
 * fetch takes at most 32 MiB of JSON for an answer, and throws the box's own error if the box ends while it answers.
 */
export type BoxedLiveWorker = {
  /** A request for the LiveWorker's fetch(), with the host's x-alto-* headers on it. An x-alto-call on it is dropped. */
  fetch(request: Request): Promise<Response>;
  /** The class's method, for the caller: liveWorker.call(method, ...args). Throws what the method threw. */
  rpc(method: string, args: readonly unknown[], caller: BoxCaller): Promise<unknown>;
  /** The class's onUpgrade(from, to), once the host runs a new version of the backend. */
  upgrade(from: string, to: string): Promise<unknown>;
  /**
   * The class's onSchedule(data, { id, attempt }), as the owner: what a host's Schedules delivers. Throws what it threw,
   * and answers NotReached when the box couldn't be attached, so it was never called: pass that on to Schedules.
   */
  scheduled(id: string, data: unknown, info: { attempt: number }): Promise<void | NotReached>;
};

/**
 * The modules, for a box, that run `className` out of `code` (a verified bundle's backend module), with `mainModule`
 * the one to start. The box runs Node 22.18 or later, which loads TypeScript, and starts in its own folder, where the
 * LiveWorker's storage is kept (liveworker.sqlite). `storageBytes`: its storage quota, as backendModules takes it; none
 * without it. `dropsKeys`: as backendModules takes it. The quota is checked in the box, beside the app's code, which can write its folder's files past it.
 */
export function boxModules(code: string, className: string, options: { dropsKeys?: boolean; storageBytes?: number } = {}): { modules: Record<string, string>; mainModule: string } {
  if (!CLASS_NAME.test(className)) throw new TypeError(`boxModules: ${JSON.stringify(className)} isn't a class name; pass the one the manifest's alto.actors names.`);
  const modules: Record<string, string> = { "box-entry.ts": entry, "box-wire.ts": boxWire, "cloud-request.ts": cloudRequest, "cloudflare-workers.ts": cloudflareWorkers, "durable-sql.ts": durableSql };
  for (const [path, { js }] of Object.entries(backendModules(code, [className], { ...options, attachFirst: true }))) modules[path] = js;
  return { modules, mainModule: "box-entry.ts" };
}

/**
 * The host's calls into a box that runs boxModules, through `fetch`, the box's own (a sandbox's box.fetch). The box is
 * attached with `attach` before the first call, and again after an attach that failed. `pieceMs`: how long the box may
 * take for the next piece of an answer it began, before that call fails; no less than a call into the box may run, which
 * can keep it from sending. The whole answer gets four times that, without its wait for its turn.
 */
export function boxedLiveWorker(fetch: (request: Request) => Promise<Response>, attach: BoxAttach, { pieceMs = 30_000 }: { pieceMs?: number } = {}): BoxedLiveWorker {
  /** Settles once no long answer is being read. */
  let reading: Promise<void> = Promise.resolve();
  /**
   * An answer's JSON, its length checked as it comes: the app can change the code that makes it. One of more than a piece
   * waits for the one being read, so however many calls are made at once, the host reads one long answer and the others
   * stay in the box.
   */
  const textOfAnswer = async (op: string, response: Response): Promise<string> => {
    const decoder = new TextDecoder();
    let text = "";
    let size = 0;
    let done: (() => void) | undefined;
    let left = ANSWER_PIECES * pieceMs;
    const reader = response.body?.getReader();
    /** The next piece; undefined at the answer's end. One that never comes would keep the turn, and its caller, for good. */
    const next = async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const from = performance.now();
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`The box didn't finish its answer to the host's ${op} call in time.`)), Math.min(pieceMs, left));
      });
      try {
        return (await Promise.race([reader!.read(), late])).value;
      } finally {
        clearTimeout(timer);
        left -= performance.now() - from;
      }
    };
    try {
      for (let piece = reader && (await next()); piece; piece = await next()) {
        if (size > 0 && !done) {
          const before = reading;
          reading = new Promise((resolve) => (done = resolve));
          await before;
        }
        size += piece.byteLength;
        if (size > MAX_ANSWER_BYTES) throw new Error(`The box's answer to the host's ${op} call is over ${MAX_ANSWER_BYTES / 1024 / 1024} MiB of JSON. Return less at a time, or stream it from fetch().`);
        text += decoder.decode(piece, { stream: true });
      }
      return text + decoder.decode();
    } catch (e) {
      // The rest is dropped in the box.
      void reader?.cancel().catch(() => {});
      throw e;
    } finally {
      done?.();
    }
  };
  const call = async (op: string, args: readonly unknown[]): Promise<unknown> => {
    const response = await fetch(
      new Request(`http://box.invalid/${op}`, { method: "POST", headers: { [CALL_HEADER]: op, "content-type": "application/json" }, body: JSON.stringify(args) }),
    );
    const text = await textOfAnswer(op, response);
    let answer: unknown;
    try {
      answer = JSON.parse(text);
    } catch {
      // Not JSON: it has no result either.
    }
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
      const result = await call("rpc", [method, args, caller]);
      const refused = noMethod(result);
      if (refused !== undefined) throw new NoMethodError(refused);
      return result;
    },
    async upgrade(from, to) {
      await attached();
      return call("upgrade", [from, to]);
    },
    async scheduled(id, data, info) {
      try {
        await attached();
      } catch (e) {
        return new NotReached(e);
      }
      await call("scheduled", [id, data, info]);
    },
  };
}

/**
 * The binding a host gives a box as BOX_PLATFORM: it answers the box's env.alto calls with `platform`'s. The box is
 * the app's code, so every call is taken as untrusted: only env.alto's calls that `platform` has, with arguments
 * that are JSON, bytes or dates, at most 4 MiB of them.
 */
export function boxPlatform(platform: BoxPlatform): (request: Request) => Promise<Response> {
  const calls = platform as Record<string, ((...args: unknown[]) => unknown) | undefined>;
  const offered = PLATFORM_CALLS.filter((name) => Object.hasOwn(calls, name) && typeof calls[name] === "function");
  return async (request) => {
    const name = new URL(request.url).pathname.slice(1);
    if (request.method === "GET" && name === "") return Response.json({ methods: offered });
    if (request.method !== "POST" || !offered.includes(name)) return Response.json({ error: `unsupported: this host doesn't give a LiveWorker the platform's ${name} yet.` }, { status: 404 });
    try {
      const body = await bytesOf(request, MAX_CALL_BYTES);
      if (body === undefined) return Response.json({ error: `A platform call's arguments are at most ${MAX_CALL_BYTES / 1024 / 1024} MiB; put a blob in parts.` }, { status: 413 });
      const args = fromBody(body);
      if (!Array.isArray(args)) throw new TypeError("A platform call's arguments are a list.");
      return new Response(toBody(await calls[name]!(...args)));
    } catch (e) {
      return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    }
  };
}

/** The body, or undefined once it's past maxBytes, read no further. */
async function bytesOf(request: Request, maxBytes: number): Promise<Uint8Array | undefined> {
  if (request.body === null) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of request.body as unknown as AsyncIterable<Uint8Array>) {
    size += part.byteLength;
    if (size > maxBytes) return undefined;
    parts.push(part);
  }
  return Buffer.concat(parts);
}
