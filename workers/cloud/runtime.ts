// The modules the Worker Loader gets for an app backend: the app's own
// verified module (app.js), a small platform module (alto.js) that
// wraps each declared class, and the built-ins it imports (alto-prims.js). The wrapper gives the class `env.alto`, runs
// requests with the caller the supervisor verified, and adds the
// __alto* methods only the supervisor calls (the facet's stub is never
// handed to anyone else).
import { AGENT_NAME } from "./identity/auth/auth";
import { BLOB_LIMITS } from "./files/storage/blobs";
import { FIRST_ORIGIN, KEPT_HEADERS } from "./runtime/network/egress";
import { FACET_RESTARTED } from "./runtime/runner/runner-reset";
import { OAUTH } from "./runtime/facet/oauth";
import { STORAGE } from "./runtime/facet/storage";
import { ENVIRONMENT } from "./runtime/facet/environment";
import { PLATFORM } from "./runtime/facet/platform";
import { PRIMS } from "./runtime/facet/primordials";
import { overlap } from "./runtime/overlap";
import { GUEST, GUEST_COST } from "./files/guests/guest-id";

export const COMPATIBILITY_DATE = "2026-12-01";
/** The compatibility flags an app's backend and its server run with: alto.js and alto-context.js import node:async_hooks (AsyncLocalStorage). */
export const COMPATIBILITY_FLAGS: readonly string[] = ["nodejs_als"];

/** Lifecycle and platform names a client may never call over _rpc. */
export const RESERVED_METHODS = [
  "constructor",
  "fetch",
  "alarm",
  "webSocketMessage",
  "webSocketClose",
  "webSocketError",
  "onSchedule",
  "onUpgrade",
  "onWebhook",
  "onAccess",
  "onSessionEnded",
  "onTurnEnded",
  "onMcp",
];

/**
 * What a facet answers, before any app code runs, when a call reaches it with nothing attached (`attachFirst`): the
 * runtime started it again on its own under a supervisor that attached the one before. That happens with no word to
 * the supervisor: on Cloudflare a facet left idle about 15 s while its supervisor stayed up started again on the next
 * call without the supervisor's startup callback (facet-repro, Dec 13), so no attach was on its way. The supervisor
 * attaches this one and makes the call once more (app-runner.ts #withFacet). A WebSocket event reaches the facet
 * without its supervisor, so the facet asks it itself before the app's handler runs (FACET_ATTACHER). It is an answer, not a throw: a throw is
 * the app's exception in its Tail, and nothing of the app's ran. A fetch() answers 503 with FACET_UNATTACHED_HEADER;
 * every other call answers { [FACET_UNATTACHED]: true }. An app that answers the same itself doesn't get through with it (ran).
 */
const FACET_UNATTACHED = "alto: this LiveWorker's facet started again with nothing attached yet.";
const FACET_UNATTACHED_HEADER = "x-alto-unattached";
/**
 * The key, in an attach-first facet's Worker Loader env, of its link to its supervisor's attach (entrypoints.ts FacetAttach):
 * attach() makes the supervisor attach it if nothing is, or answer false: its app may not run (app-runner.ts platformAttach). Not a
 * secret's name (those are upper case), and kept out of the env the app's class gets.
 */
export const FACET_ATTACHER = "altoAttach";
export const isUnattached = (answer: unknown): boolean =>
  answer instanceof Response
    ? answer.headers.get(FACET_UNATTACHED_HEADER) === "1"
    : typeof answer === "object" && answer !== null && (answer as Record<string, unknown>)[FACET_UNATTACHED] === true;

/**
 * What __altoRpc answers, before any app code runs, for a method the class doesn't have or that can't be called (a
 * reserved or `_` name): { [FACET_NO_METHOD]: message }. An answer, not a throw, as FACET_UNATTACHED is: a throw is
 * the app's exception, and the app did nothing wrong (a caller may ask for an optional method, as the shell's file
 * picker asks every file for its title()). Each host answers it 404 `no-method` with the message (noMethod): the cloud
 * (app-runner.ts), altod and the host kit's box (packages/altod/src/files.ts, packages/host-kit/box.ts NoMethodError),
 * the dev stub (scripts/app-stub.mjs), and nomOS's host (its alto-host/actors.ts).
 */
const FACET_NO_METHOD = "alto: this LiveWorker has no such method.";
/** The refusal's message when `answer` is __altoRpc's no-such-method answer (FACET_NO_METHOD); otherwise undefined. */
export const noMethod = (answer: unknown): string | undefined => {
  const message = typeof answer === "object" && answer !== null ? (answer as Record<string, unknown>)[FACET_NO_METHOD] : undefined;
  return typeof message === "string" ? message : undefined;
};

/** Source of alto.js. Kept as plain JS: it runs as is in the app's isolate. */
const PRELUDE = String.raw`
import { AsyncLocalStorage } from "node:async_hooks";
import { DurableObject } from "cloudflare:workers";
import { OBJECT_PROTO, ITERATOR_PROTO, ITERATOR_TO_ARRAY, SYMBOL_ITERATOR, SYMBOL_DISPOSE, PROMISE, REJECT, ERROR, ALS_GET, ALS_RUN, IS_ARRAY, JSON_PARSE, JSON_STRINGIFY, DATE_NOW, SLICE, STARTS_WITH, WS_CLOSE, WS_LISTEN, WS_STATE, BYTES_OF, HEADERS_GET, REQUEST_HEADERS, STRING_SPLIT, REGEXP_EXEC, RPC_THEN, SET_TIMEOUT, CLEAR_TIMEOUT, WM, WM_GET, WM_SET, acceptedSockets, onAccepted, onFull, onListen, until, apply, construct, create, defineProperty, freeze, getOwnPropertyDescriptor, getPrototypeOf, hasOwn, ownKeys, setPrototypeOf } from "./alto-prims.js";
import * as app from "./app.js";

const RESERVED = new Set(__RESERVED__);
const als = new AsyncLocalStorage();
// The caller the platform says a call runs for, with AsyncLocalStorage's own methods as they were before app.js ran.
const current = () => apply(ALS_GET, als, []);
const run = (store, fn) => apply(ALS_RUN, als, [store, fn]);
// A host that attaches before every call into the facet (the cloud) has a call with nothing attached answered
// UNATTACHED at once, before any app code runs, and attaches and calls again (FACET_UNATTACHED in runtime.ts).
const ATTACH_FIRST = __ATTACH_FIRST__;
const UNATTACHED = __UNATTACHED__;
const UNATTACHED_HEADER = __UNATTACHED_HEADER__;
const UNATTACHED_ANSWER = freeze({ [UNATTACHED]: true });
// The env key of the facet's own link to its supervisor's attach (FACET_ATTACHER in runtime.ts).
const ATTACHER = __ATTACHER__;
// A method the class doesn't have, or one that can't be called, is answered so, not thrown (FACET_NO_METHOD in runtime.ts).
const NO_METHOD = __NO_METHOD__;`;

const RUNTIME = PRELUDE + OAUTH + STORAGE + ENVIRONMENT + PLATFORM + "\n__EXPORTS__\n";

/** A file's own SQLite: past it, writes that grow it are refused (sealCtx). One number for the cloud and altod's default. */
export const FILE_STORAGE_BYTES = 256 * 1024 * 1024;

/**
 * Source of alto-fetch.js, which runs before the app's code: its fetch() names the origin it was called for on a request
 * with a header that may carry a key, so the host can take it off once a redirect leaves that origin (egress.ts withoutKeys).
 * The runtime still follows the redirects. It drops authorization there itself, so that alone needs no mark.
 */
const FETCH = String.raw`
const { apply } = Reflect;
const FETCH = globalThis.fetch;
const REQUEST = Request;
const LOCATION = URL;
const KEPT = __KEPT__;
globalThis.fetch = function fetch(input, init) {
  let request;
  try {
    // What fetch() itself does first. Its arguments are read here once and never again: a body or headers may be an
    // iterator or a stream, which only the first reader gets.
    request = new REQUEST(input, init);
    if ([...request.headers.keys()].some((name) => !KEPT.includes(name))) request.headers.set("__FIRST_ORIGIN__", new LOCATION(request.url).origin);
  } catch (e) {
    return Promise.reject(e);
  }
  return apply(FETCH, globalThis, [request]);
};
`.replace("__FIRST_ORIGIN__", FIRST_ORIGIN).replace("__KEPT__", JSON.stringify([...KEPT_HEADERS, "authorization"]));

/**
 * An app server's modules: alto-server.js, the main one, answers as the app's own (server.js) once alto-fetch.js and
 * alto-context.js ran. alto-context.js gives the app two globals, where a framework looks for them: AsyncLocalStorage, in
 * which the Next.js adapter's next/headers keeps each request (packages/sdk/src/next/request.ts), and what Next asks a
 * platform for, a waitUntil for the request that calls it, with which the adapter's after() holds its work (server.ts there).
 */
export const serverModules = (code: string): Record<string, { js: string }> => ({
  "alto-server.js": { js: `import "./alto-fetch.js";\nimport "./alto-context.js";\nexport * from "./server.js";\nexport { default } from "./server.js";\n` },
  "alto-fetch.js": { js: FETCH },
  "alto-context.js": {
    js: `import { AsyncLocalStorage } from "node:async_hooks";
import { waitUntil } from "cloudflare:workers";
globalThis.AsyncLocalStorage ??= AsyncLocalStorage;
globalThis[Symbol.for("@next/request-context")] ??= { get: () => ({ waitUntil }) };
`,
  },
  "server.js": { js: code },
});

/**
 * A Worker Loader config as a version, for its loader id: the config as given, which callers pass without its bindings,
 * so any change to the modules, the generated exports, the quota, the compatibility date or flags or the limits starts
 * new isolates, and a warm one built from an older config is never reused. Nobody has to remember a bump.
 */
export function configVersion(config: Record<string, unknown>): string {
  // FNV-1a, twice over (two offsets), as 16 hex digits.
  const s = JSON.stringify(config);
  let a = 0x811c9dc5;
  let b = 0x050c5d1f;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

/** The rows a guest's draft may write past what it was told, for what isn't a command: held back from that. */
export const GUEST_SPARE_ROWS = 200;
/** What a guest's draft at its limit refuses a write with (guest.ts). */
export const GUEST_FULL = "This draft is full. Sign in for more room.";

/** How the cloud runs every backend, its storage quota aside (AppRunner; scripts/check-runtime.mjs loads the same modules before a deploy). */
export const CLOUD_BACKEND = { attachFirst: true, dropsKeys: true } as const;

/**
 * The modules for one verified backend. `attachFirst`: the host attaches the facet (__altoAttach) before every call
 * into it, so a call that finds nothing attached is refused with FACET_UNATTACHED before the app's code runs, for the
 * host to attach it and call again; without it (a host that may call before attaching), such a call runs as it is.
 * `dropsKeys`: the host passes each of the app's requests through egress.ts withoutKeys, so its fetch() may be marked for it.
 * `storageBytes`: the facet's storage quota, past which writes that grow it throw storage-full; none without it.
 * An update may have more: the bytes a host gives a facet it starts for one as the prop `room` (with `at`, the time it
 * did), and __altoUpgrade.
 */
export function backendModules(code: string, classes: string[], options: { attachFirst?: boolean; dropsKeys?: boolean; storageBytes?: number } = {}): Record<string, { js: string }> {
  const exports = classes
    .map((c) => `export const ${c} = wrap(app[${JSON.stringify(c)}], ${JSON.stringify(c)});`)
    .join("\n");
  return {
    "alto.js": {
      js: RUNTIME.replace("__RESERVED__", JSON.stringify(RESERVED_METHODS))
        .replace("__AGENT_NAME__", String(AGENT_NAME))
        .replace("__BLOB_PART_BYTES__", String(BLOB_LIMITS.partBytes))
        .replace("__ATTACH_FIRST__", JSON.stringify(!!options.attachFirst))
        .replace("__UNATTACHED__", JSON.stringify(FACET_UNATTACHED))
        .replace("__UNATTACHED_HEADER__", JSON.stringify(FACET_UNATTACHED_HEADER))
        .replace("__ATTACHER__", JSON.stringify(FACET_ATTACHER))
        .replace("__NO_METHOD__", JSON.stringify(FACET_NO_METHOD))
        .replace("__STORAGE_BYTES__", JSON.stringify(options.storageBytes ?? null))
        .replace("__GUEST_FULL__", JSON.stringify(GUEST_FULL))
        .replace("__GUEST_SPARE_ROWS__", String(GUEST_SPARE_ROWS))
        .replace("__GUEST_PAGES__", String(GUEST.pages))
        .replace("__GUEST_KB_MS__", String(GUEST_COST.kbMs))
        .replace("__GUEST_WRITES_KB_MS__", String(GUEST_COST.writesKbMs))
        .replace("__OVERLAP__", () => String(overlap))
        .replace("__FACET_AGAIN__", JSON.stringify(FACET_RESTARTED))
        // A function, so a `$` in a class name is the name's own, not a replacement pattern.
        .replace("__EXPORTS__", () => exports),
    },
    // Before anything else of the platform's, and so of the app's, runs.
    "alto-prims.js": { js: options.dropsKeys ? `import "./alto-fetch.js";${PRIMS}` : PRIMS },
    ...(options.dropsKeys ? { "alto-fetch.js": { js: FETCH } } : {}),
    "app.js": { js: code },
  };
}
