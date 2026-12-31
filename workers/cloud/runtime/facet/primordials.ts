/**
 * Source of alto-prims.js: the built-ins the platform's code calls with the runtime's own objects, as they are before
 * app.js runs (alto.js imports it first). App code may replace a global, but never sees what the platform hands these.
 * app.js can import this module too, so nothing it exports is a capability: only built-ins any code has.
 */
export const PRIMS = String.raw`
import { AsyncLocalStorage } from "node:async_hooks";
import * as workers from "cloudflare:workers";
export const { apply, construct, getPrototypeOf, setPrototypeOf, ownKeys, getOwnPropertyDescriptor, defineProperty } = Reflect;
export const { hasOwn, freeze, create } = Object;
export const OBJECT_PROTO = Object.prototype;
export const ITERATOR_PROTO = Iterator.prototype;
export const ITERATOR_TO_ARRAY = ITERATOR_PROTO.toArray;
export const SYMBOL_ITERATOR = Symbol.iterator;
export const SYMBOL_DISPOSE = Symbol.dispose;
export const PROMISE = Promise;
export const REJECT = Promise.reject;
export const ERROR = Error;
export const IS_ARRAY = Array.isArray;
export const JSON_PARSE = JSON.parse;
export const DATE_NOW = Date.now;
export const SET_TIMEOUT = setTimeout;
export const CLEAR_TIMEOUT = clearTimeout;
export const JSON_STRINGIFY = JSON.stringify;
export const STARTS_WITH = String.prototype.startsWith;
export const SLICE = String.prototype.slice;
export const WS_CLOSE = WebSocket.prototype.close;
export const WS_LISTEN = WebSocket.prototype.addEventListener;
export const BYTES_OF = Reflect.getOwnPropertyDescriptor(ArrayBuffer.prototype, "byteLength").get;
export const WS_STATE = Reflect.getOwnPropertyDescriptor(WebSocket.prototype, "readyState").get;
export const ALS_GET = AsyncLocalStorage.prototype.getStore;
export const ALS_RUN = AsyncLocalStorage.prototype.run;
export const HEADERS_GET = Headers.prototype.get;
export const REQUEST_HEADERS = Object.getOwnPropertyDescriptor(Request.prototype, "headers").get;
export const STRING_SPLIT = String.prototype.split;
export const REGEXP_EXEC = RegExp.prototype.exec;
// Off workerd (altod, the app stub) there are none of these, and an answer is an ordinary promise.
export const RPC_THEN = (workers.RpcPromise ?? Promise).prototype.then;
// The platform's own calls to its host go over these: nothing the app puts on them, or on Object.prototype, comes between.
for (const name of ["RpcPromise", "RpcProperty", "RpcStub", "ServiceStub"]) {
  if (!workers[name]) continue;
  setPrototypeOf(workers[name].prototype, null);
  freeze(workers[name].prototype);
}

// WebSockets the app accepts itself (server.accept(), not ctx.acceptWebSocket), each with the context it was accepted
// in: its listeners run in that context, so env.alto answers as the person whose request accepted it, and the
// platform finds it by that person (alto.js #close). Set up before app.js runs, with the built-ins as they were then.
// What it exports is the app's own sockets and the contexts they were accepted in: nothing the app didn't have.
export const WM = WeakMap;
export const WM_GET = WeakMap.prototype.get;
export const WM_SET = WeakMap.prototype.set;
const ACCEPT = WebSocket.prototype.accept;
const ADD = WebSocket.prototype.addEventListener;
const REMOVE = WebSocket.prototype.removeEventListener;
const SNAPSHOT = AsyncLocalStorage.snapshot;
const READY_STATE = WS_STATE;
const { apply: APPLY, defineProperty: DEFINE, ownKeys: KEYS } = Reflect;
const contexts = new WM();
const wrappers = new WM();
const open = Object.create(null);
let opened = 0;
/** The sockets the app accepted that are still open: a frozen [socket, run in its accept's context] each, a copy. */
export function acceptedSockets() {
  sweep(false);
  const out = [];
  const keys = KEYS(open);
  for (let i = 0; i < keys.length; i++) {
    const record = open[keys[i]];
    if (stateOf(record.ws) === null) continue;
    DEFINE(out, out.length, { __proto__: null, value: freeze([record.ws, record.run]), enumerable: true });
  }
  return out;
}
/**
 * A socket's own state, or null for one that isn't this object's: a file has this isolate to itself (app-runner.ts), and
 * keeps it when its object is made again (Trash and back, a restart, a reset), but the runtime lets no object touch what
 * the one before it held, and says so by throwing.
 */
function stateOf(ws) {
  try {
    return APPLY(READY_STATE, ws, []);
  } catch {
    return null;
  }
}
/**
 * Drops the closed sockets, as each one's own state says: never on a close event, which the app can dispatch itself.
 * ended: those of an object before this one too, which ended with it. Only accept knows that it runs in the file's object.
 */
function sweep(ended) {
  const keys = KEYS(open);
  for (let i = 0; i < keys.length; i++) {
    const state = stateOf(open[keys[i]].ws);
    if (state === 3 || (ended && state === null)) delete open[keys[i]];
  }
}
const method = (name, value) => DEFINE(WebSocket.prototype, name, { __proto__: null, value, writable: true, configurable: true });
method("accept", function accept(...args) {
  if (APPLY(SET_HAS, paired, [this]) && full?.()) throw new ERROR("alto: this draft has too many pages open.");
  const out = APPLY(ACCEPT, this, args);
  const run = APPLY(SNAPSHOT, AsyncLocalStorage, []);
  APPLY(WM_SET, contexts, [this, run]);
  // Each accept clears out the closed ones, so they don't pile up between revocations.
  sweep(true);
  const id = "s" + opened++;
  // The platform's own record, never handed out: acceptedSockets gives the app a frozen copy of it.
  open[id] = { __proto__: null, ws: this, run };
  if (APPLY(SET_HAS, paired, [this])) told?.(this, run);
  return out;
});
// The sockets made here for whoever connects to the file: not one to another server, which the app accepts as well
// (fetch's response.webSocket) and which is its own, whoever's request opened it.
const paired = new WeakSet();
const SET_HAS = WeakSet.prototype.has;
const SET_ADD = WeakSet.prototype.add;
if (globalThis.WebSocketPair) {
  const { prototype } = globalThis.WebSocketPair;
  globalThis.WebSocketPair = new Proxy(globalThis.WebSocketPair, {
    __proto__: null,
    construct(Pair, args) {
      const pair = construct(Pair, args);
      APPLY(SET_ADD, paired, [pair[0]]);
      APPLY(SET_ADD, paired, [pair[1]]);
      return pair;
    },
  });
  // A pair leads to this one too, not to the runtime's own.
  DEFINE(prototype, "constructor", { __proto__: null, value: globalThis.WebSocketPair, writable: true, configurable: true });
}
let told;
/** Calls fn with each socket of a WebSocketPair the app accepts from now on and the run of its accept's context, before any fn given earlier, which are called even if this one throws. */
export function onAccepted(fn) {
  const before = told;
  told = (ws, run) => {
    try {
      fn(ws, run);
    } finally {
      before?.(ws, run);
    }
  };
}
const PROMISE_THEN = Promise.prototype.then;
let began;
/** Calls fn as a listener of such a socket begins to run, and what fn returns once it has run. Before any fn given earlier. */
export function onListen(fn) {
  const before = began;
  began = () => {
    const mine = fn();
    const theirs = before?.();
    return mine && theirs ? () => (mine(), theirs()) : (mine ?? theirs);
  };
}
/** Calls go, and done once it has run: as its promise settles, if it gave one. */
export function until(go, done) {
  let out;
  try {
    out = go();
  } catch (e) {
    done();
    throw e;
  }
  if (out instanceof PROMISE) APPLY(PROMISE_THEN, out, [done, done]);
  else done();
  return out;
}
// What the app starts by a timer runs as a listener of its sockets does: timed, in a draft made without an account
// (onListen). What it queues as microtasks runs before the time is taken. The platform's own timers are SET_TIMEOUT's.
const timed = (fn) =>
  function (...args) {
    const ran = began?.();
    const go = () => APPLY(fn, this, args);
    return ran ? until(go, ran) : go();
  };
for (const name of ["setTimeout", "setInterval"]) {
  const real = globalThis[name];
  globalThis[name] = function (fn, ...rest) {
    return APPLY(real, this, [typeof fn === "function" ? timed(fn) : fn, ...rest]);
  };
}
let full;
/** fn says whether the object may take no more sockets (a draft made without an account has a few): accept then throws. */
export function onFull(fn) {
  const before = full;
  full = () => fn() || !!before?.();
}
/** A listener that runs in its socket's accept context, once accepted: one per socket and listener, so a remove finds it. */
function inContext(ws, listener) {
  if (typeof listener !== "function" && (listener === null || typeof listener !== "object")) return listener;
  let mine = APPLY(WM_GET, wrappers, [ws]);
  if (!mine) APPLY(WM_SET, wrappers, [ws, (mine = new WM())]);
  let w = APPLY(WM_GET, mine, [listener]);
  if (!w) {
    w = function (...args) {
      // Closed here, by the app or by the platform (access that ended, #close): the other side may not have answered, and
      // workerd still hands over what it sends. As in a browser, nothing is heard from then on.
      if (args[0]?.type === "message" && stateOf(ws) !== 1) return undefined;
      const fn = typeof listener === "function" ? listener : listener.handleEvent;
      const self = typeof listener === "function" ? this : listener;
      const run = APPLY(WM_GET, contexts, [ws]);
      const go = () => (run ? run(() => APPLY(fn, self, args)) : APPLY(fn, self, args));
      const ran = began?.();
      return ran ? until(go, ran) : go();
    };
    APPLY(WM_SET, mine, [listener, w]);
  }
  return w;
}
method("addEventListener", function addEventListener(type, listener, ...rest) {
  return APPLY(ADD, this, [type, inContext(this, listener), ...rest]);
});
method("removeEventListener", function removeEventListener(type, listener, ...rest) {
  return APPLY(REMOVE, this, [type, inContext(this, listener), ...rest]);
});
// onmessage and the rest: set as the listener in context, read back as the app set it.
const handlers = new WM();
const ON = ["onopen", "onmessage", "onclose", "onerror"];
for (let i = 0; i < ON.length; i++) {
  const name = ON[i];
  const d = Reflect.getOwnPropertyDescriptor(WebSocket.prototype, name);
  if (!d || typeof d.set !== "function") continue;
  const { get, set } = d;
  DEFINE(WebSocket.prototype, name, {
    __proto__: null,
    configurable: true,
    get() {
      const mine = APPLY(WM_GET, handlers, [this]);
      return mine && hasOwn(mine, name) ? mine[name] : APPLY(get, this, []);
    },
    set(v) {
      let mine = APPLY(WM_GET, handlers, [this]);
      if (!mine) APPLY(WM_SET, handlers, [this, (mine = create(null))]);
      mine[name] = v;
      APPLY(set, this, [typeof v === "function" ? inContext(this, v) : v]);
    },
  });
}
`;
