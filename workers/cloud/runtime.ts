// The modules the Worker Loader gets for an app backend: the app's own
// verified module (app.js) and a small platform module (appos.js) that
// wraps each declared class. The wrapper gives the class `env.appos`, runs
// requests with the caller the supervisor verified, and adds the
// __appos* methods only the supervisor calls (the facet's stub is never
// handed to anyone else).
import { AGENT_NAME } from "./auth";

export const COMPATIBILITY_DATE = "2026-12-01";
/** The compatibility flags an app backend runs with: appos.js imports node:async_hooks (AsyncLocalStorage). */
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
  "onMcp",
];

/**
 * What a facet answers, before any app code runs, when a call reaches it with nothing attached (`attachFirst`): the
 * runtime started it again on its own (its isolate evicted, an abort) under a supervisor that attached the one before.
 * The supervisor then attaches this one and makes the call once more (worker.ts #withFacet).
 */
export const FACET_UNATTACHED = "appos: this LiveWorker's facet started again with nothing attached yet.";
export const isUnattached = (e: unknown) => (e instanceof Error ? e.message : String(e)).includes(FACET_UNATTACHED);

/** Source of appos.js. Kept as plain JS: it runs as is in the app's isolate. */
const RUNTIME = String.raw`
import { AsyncLocalStorage } from "node:async_hooks";
import { DurableObject } from "cloudflare:workers";
import { OBJECT_PROTO, PROMISE, REJECT, ERROR, apply, construct, create, defineProperty, freeze, getOwnPropertyDescriptor, getPrototypeOf, hasOwn, ownKeys, setPrototypeOf } from "./appos-prims.js";
import * as app from "./app.js";

const RESERVED = new Set(__RESERVED__);
const als = new AsyncLocalStorage();
// A host that attaches before every call into the facet (the cloud) has a call with nothing attached refused.
const ATTACH_FIRST = __ATTACH_FIRST__;
const UNATTACHED = __UNATTACHED__;
const attached = (self) => {
  if (ATTACH_FIRST && !self.__apposState.platform) throw new Error(UNATTACHED);
};

// The storage quota, or null on a host without one. Over it, a unit of writing
// that leaves the SQLite file bigger is rolled back and throws storage-full; one that keeps or shrinks it (a delete, a
// shorter value) goes through, so a full file can be opened and cleaned up. A unit is one call into the facet's storage
// (every method of storage, storage.sql and storage.kv), or a whole storage.transaction(), checked as it ends.
const STORAGE_BYTES = __STORAGE_BYTES__;
const STORAGE_FULL = "storage-full: This live file is over its " + (STORAGE_BYTES >> 20) + " MB storage quota. Remove something from it first.";

/**
 * A stand-in for one of the runtime's objects (ctx, storage, sql, kv, a transaction): each of its methods and accessors,
 * forwarded by a closure that holds the real one. Nothing on it leads back: no prototype but Object's, no constructor,
 * and a method's this is never the real object. A name in over is that value instead (a function, or { get }); one
 * over sets to null is left out. call(fn, real, name) makes each forwarding closure.
 */
function seal(real, over, call) {
  const out = {};
  for (let p = real; p !== null && p !== OBJECT_PROTO; p = getPrototypeOf(p)) {
    const keys = ownKeys(p);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (typeof k !== "string" || k === "constructor" || hasOwn(out, k)) continue;
      if (hasOwn(over, k)) {
        const o = over[k];
        if (o !== null) defineProperty(out, k, typeof o === "function" ? { __proto__: null, value: o, enumerable: true } : { __proto__: null, get: o.get, enumerable: true });
        continue;
      }
      // Each read is of an own property, and each descriptor has no prototype: no getter the app set on Object's runs.
      const d = getOwnPropertyDescriptor(p, k);
      const value = hasOwn(d, "value") ? d.value : undefined;
      const get = hasOwn(d, "get") ? d.get : undefined;
      if (typeof value === "function") defineProperty(out, k, { __proto__: null, value: call(value, real, k), enumerable: true });
      else if (typeof get === "function") defineProperty(out, k, { __proto__: null, get: () => apply(get, real, []), enumerable: true });
      else if (hasOwn(d, "value")) defineProperty(out, k, { __proto__: null, get: () => real[k], enumerable: true });
    }
  }
  return freeze(out);
}
const forward = (fn, real) => (...args) => apply(fn, real, args);
/** sql.databaseSize, read with the getter as it was when the facet started. */
function sizeReader(sql) {
  for (let p = sql; p !== null; p = getPrototypeOf(p)) {
    const d = getOwnPropertyDescriptor(p, "databaseSize");
    if (d) {
      const get = hasOwn(d, "get") ? d.get : undefined;
      return typeof get === "function" ? () => apply(get, sql, []) : () => sql.databaseSize;
    }
  }
  return () => sql.databaseSize;
}

/**
 * A cursor read to its end: its rows, column names and counts, as a cursor over them (next, the iterator, toArray,
 * one, raw, columnNames, rowsRead, rowsWritten).
 */
function readCursor(cursor) {
  const columnNames = cursor.columnNames;
  const raw = cursor.raw().toArray();
  const rowsRead = cursor.rowsRead;
  const rowsWritten = cursor.rowsWritten;
  const rows = [];
  for (let i = 0; i < raw.length; i++) {
    const row = {};
    for (let j = 0; j < columnNames.length; j++) row[columnNames[j]] = raw[i][j];
    rows[i] = row;
  }
  const over = (list) => {
    let at = 0;
    const it = {
      next: () => (at < list.length ? { done: false, value: list[at++] } : { done: true, value: undefined }),
      [Symbol.iterator]: () => it,
      toArray: () => {
        const rest = [];
        while (at < list.length) rest[rest.length] = list[at++];
        return rest;
      },
      columnNames,
      rowsRead,
      rowsWritten,
    };
    return it;
  };
  const cursor2 = over(rows);
  cursor2.raw = () => over(raw);
  cursor2.one = () => {
    if (rows.length !== 1) throw new ERROR(rows.length ? "Expected exactly one result from SQL query, but got multiple results." : "Expected exactly one result from SQL query, but got no results.");
    return rows[0];
  };
  return cursor2;
}

/**
 * The ctx the app's class gets: ctx with storage as a sealed, capped stand-in (seal), so the app never holds the real
 * storage, and so can't write around the quota. ctx.facets is left out: a facet's own facets would be storage of their
 * own, outside it.
 */
function sealCtx(ctx) {
  const storage = ctx.storage;
  const sql = storage.sql;
  const size = sizeReader(sql);
  const check = (before) => {
    if (size() > STORAGE_BYTES && size() > before) throw new ERROR(STORAGE_FULL);
  };
  const transactionSync = storage.transactionSync;
  const transaction = storage.transaction;
  const exec = sql.exec;
  // One call: as it is under the quota, else in a transaction the check can roll back. The KV API's async methods
  // answer the refusal as a rejection. An exec's cursor is read to its end inside it (a write with RETURNING runs as
  // its rows are read, and a cursor still open keeps the transaction from ending), and answered as one over its rows.
  const capped = (async) => (fn, real) => (...args) => {
    if (size() <= STORAGE_BYTES) return apply(fn, real, args);
    try {
      return apply(transactionSync, storage, [
        () => {
          const before = size();
          let out = apply(fn, real, args);
          if (fn === exec) out = readCursor(out);
          check(before);
          return out;
        },
      ]);
    } catch (e) {
      if (async) return apply(REJECT, PROMISE, [e]);
      throw e;
    }
  };
  const none = create(null);
  const sealedSql = seal(sql, { __proto__: null, Cursor: null, Statement: null }, capped(false));
  const kv = hasOwn(storage, "kv") ? storage.kv : undefined;
  const sealedKv = kv && seal(kv, none, capped(false));
  const sealedStorage = seal(
    storage,
    {
      __proto__: null,
      sql: { get: () => sealedSql },
      kv: { get: () => sealedKv },
      // A transaction is one unit: whatever it wrote (txn.put, sql.exec, …) is checked as it ends, and rolled back with it.
      transaction: (fn, options) =>
        apply(transaction, storage, [
          async (txn) => {
            const before = size();
            const out = await fn(seal(txn, none, forward));
            check(before);
            return out;
          },
          options,
        ]),
    },
    (fn, real, name) => capped(name !== "transactionSync")(fn, real),
  );
  return seal(ctx, { __proto__: null, storage: { get: () => sealedStorage }, facets: null }, forward);
}

/**
 * Under a sealed ctx, the parent of the app's class in place of DurableObject, whose constructor takes only the
 * runtime's own ctx. The app's constructor passes the sealed one up; this gives DurableObject the real one, held in
 * unsealing while the wrapped class is being made, and taken once. DurableObject stores it with an assignment
 * (this.ctx = ctx), which a setter the app put on its prototypes would see, so it makes the object on a prototype with
 * none (Bare), and the object then takes the app's prototype and the sealed ctx.
 */
let unsealing = null;
function Bare() {}
Bare.prototype = create(null);
class SealedBase extends DurableObject {
  constructor(_ctx, env) {
    const pair = unsealing;
    unsealing = null;
    if (pair === null) throw new ERROR("appos: a LiveWorker's class is made by the platform only.");
    const self = construct(DurableObject, [pair.real, env], Bare);
    setPrototypeOf(self, new.target.prototype);
    defineProperty(self, "ctx", { __proto__: null, value: pair.sealed, writable: true, configurable: true, enumerable: true });
    return self;
  }
}
/** Puts SealedBase in place of DurableObject among Base's parents, once (two classes may share them). */
function reparent(Base) {
  for (let c = Base; typeof c === "function"; c = getPrototypeOf(c)) {
    const parent = getPrototypeOf(c);
    if (parent === SealedBase) return;
    if (parent === DurableObject) {
      if (!setPrototypeOf(c, SealedBase) || !setPrototypeOf(c.prototype, SealedBase.prototype)) throw new ERROR("appos: the backend's class can't be sealed.");
      return;
    }
  }
}

// How a request reached the app, as the supervisor stamps it in x-appos-via: a CLI's app token, or an agent's file
// token for MCP, a CLI or git.
const VIAS = new Set(["cli", "mcp", "git"]);
// An agent's grant on this file (x-appos-grant): its WebSockets carry it, so revoking it closes them.
const GRANT_RE = /^[A-Za-z0-9_-]{16}$/;
// The agent a host's login names (x-appos-agent): the caller is that agent of the user's.
const AGENT_RE = __AGENT_NAME__;
const agentOf = (agent) => (typeof agent === "string" && AGENT_RE.test(agent) ? { agent } : {});

/**
 * Who the platform says sent a request: { user, roles, via?, agent? } from the x-appos-* headers the supervisor set
 * (it strips every x-appos-* a client sent), or undefined when it set none (the open web).
 */
function stampOf(headers) {
  const user = headers.get("x-appos-user");
  if (!user) return undefined;
  const roles = (headers.get("x-appos-roles") ?? "").split(",").filter(Boolean);
  const via = headers.get("x-appos-via");
  const grant = headers.get("x-appos-grant");
  const ticket = headers.get("x-appos-ticket");
  return {
    user,
    roles,
    ...(VIAS.has(via) ? { via } : {}),
    ...agentOf(headers.get("x-appos-agent")),
    ...(grant && GRANT_RE.test(grant) ? { grant } : {}),
    ...(ticket && TICKET_RE.test(ticket) ? { ticket } : {}),
  };
}

// env.appos.connections' ticket for the request being served (x-appos-ticket, or the RPC's caller): the supervisor's
// handle on the person it runs for, valid while that request runs. The app never needs it: env.appos.connections
// sends it.
const TICKET_RE = /^[A-Za-z0-9_-]{16,64}$/;
const GITHUB_API = "https://api.github.com";
const PERMISSIONS = ["admin", "maintain", "push", "triage", "pull"];
const LEVELS = { push: "write", pull: "read" };

/** An error with appOS's code, as env.appos.connections throws it. */
function codedError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

/** env.appos.connections (01-spec/10-connections.md), and env.appos.github, which is its "github" connection. */
function makeConnections(platform) {
  const ask = async (op, input) => {
    const p = platform();
    if (typeof p.connections !== "function") throw codedError("not-configured", "This host offers no connections.");
    const r = await p.connections(als.getStore()?.ticket ?? null, op, input);
    if (r.refused) throw codedError(r.refused, r.message);
    return r;
  };
  const call = async (id, url, init) => {
    const i = init ?? {};
    const headers = {};
    if (i.headers) for (const [k, v] of new Headers(i.headers)) headers[k] = v;
    const body = i.body === undefined || i.body === null ? null : typeof i.body === "string" ? i.body : JSON.stringify(i.body);
    return { i, ...(await ask("fetch", { id: String(id), request: { method: i.method ?? "GET", url: String(url), headers, body } })) };
  };
  const answer = (r) => new Response(r.ok.status === 204 || r.ok.status === 304 || r.i.method === "HEAD" ? null : r.ok.body, { status: r.ok.status, headers: r.ok.headers });
  const connections = Object.freeze({
    /**
     * The connections this file may use now: [{ id, provider, label, scopes, url? }]. A provider's ("github") is the
     * caller's own, once they connected it and allowed this app; a custom one is one added for this file, for a
     * caller who is its owner or an editor.
     */
    async list() {
      return (await ask("list")).list;
    },
    /**
     * One request through connection id, to a full https URL on its own server, with the person's token or key,
     * which the app never sees: answers a Response. Throws with a code when appOS won't make the call: "not-found"
     * (no such connection for this file and this caller: never added, removed, or the caller only reads the file), "host" (a URL that isn't the connection's
     * server), "no-caller" (no person: a schedule, a webhook, the open web), "not-declared", "reconnect",
     * "bad-request", and a provider's "ask", "not-connected", "denied", "scope".
     */
    async fetch(id, url, init) {
      return answer(await call(id, url, init));
    },
  });
  const github = Object.freeze({
    /**
     * GitHub's REST or GraphQL API as the person this request runs for: fetch("/repos/o/r/pulls/1") is
     * connections.fetch("github", "https://api.github.com/repos/o/r/pulls/1"), with the same refusals.
     */
    async fetch(path, init) {
      const full = String(path);
      return answer(await call("github", full.startsWith("/") ? GITHUB_API + full : full, init));
    },
    /**
     * The person's access to owner/repo: "admin", "maintain", "write", "triage", "read", or null when GitHub shows
     * them none (a private repository they can't see, one that doesn't exist or moved). Refusals throw as fetch's do.
     */
    async permission(owner, repo) {
      if (typeof owner !== "string" || typeof repo !== "string" || !/^[A-Za-z0-9_.-]{1,100}$/.test(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repo)) {
        throw codedError("bad-request", "permission(owner, repo): a GitHub owner and repository name.");
      }
      const r = await call("github", GITHUB_API + "/repos/" + owner + "/" + repo);
      if (r.ok.status !== 200) {
        if ([301, 302, 307, 403, 404].includes(r.ok.status)) return null;
        throw codedError("github", "GitHub answered " + r.ok.status + " for " + owner + "/" + repo + ".");
      }
      const repoInfo = JSON.parse(r.ok.body);
      // Only the repository asked about: a renamed one's old name answers as someone else's.
      if (String(repoInfo.full_name ?? "").toLowerCase() !== (owner + "/" + repo).toLowerCase()) return null;
      const p = repoInfo.permissions ?? {};
      const top = PERMISSIONS.find((k) => p[k] === true);
      return top ? LEVELS[top] ?? top : null;
    },
  });
  return { connections, github };
}

function makeAppos(state) {
  const platform = () => {
    if (!state.platform) throw new Error("env.appos is ready once the first request arrives, not in the constructor.");
    return state.platform;
  };
  const passport = Object.freeze({
    async validate(request) {
      const headers = request?.headers;
      if (!headers || typeof headers.get !== "function") return null;
      // A webhook delivery carries no user, whatever else it says.
      if (headers.get("x-appos-webhook") !== null) return null;
      const stamp = stampOf(headers);
      if (!stamp) return null;
      return {
        provider: "appos",
        credential: { header: "x-appos-user" },
        sub: stamp.user,
        scopes: [...stamp.roles],
        claims: { app: state.info?.app, roles: [...stamp.roles], ...(stamp.via ? { via: stamp.via } : {}), ...(stamp.agent ? { agent: stamp.agent } : {}) },
      };
    },
  });
  const { connections, github } = makeConnections(platform);
  return Object.freeze({
    /**
     * { app, user, roles }: the app's DID, the verified user this code acts
     * for now, and their roles here (["owner"], ["editor"] or ["viewer"]).
     * The platform issues them; the app decides what each role may do.
     */
    get identity() {
      const info = state.info;
      if (!info) throw new Error("env.appos.identity is ready once the first request arrives.");
      const current = als.getStore();
      // A request from the open web or at a signed URL (no user the platform vouches for): nobody, never the owner.
      if (current?.web || current?.signed) return Object.freeze({ app: info.app, user: undefined, roles: Object.freeze([]) });
      const user = current?.user ?? info.owner;
      const roles = current?.roles ?? (user === info.owner ? ["owner"] : []);
      return Object.freeze({ app: info.app, user, roles: Object.freeze([...roles]) });
    },
    /** { className, name, owner } of this LiveWorker (its key is name). */
    get instance() {
      if (!state.info) throw new Error("env.appos.instance is ready once the first request arrives.");
      return state.info.instance;
    },
    /** The version of this backend now running. */
    get version() {
      return state.info?.version;
    },
    /**
     * The verified caller of the request or call being handled, or undefined: { user, roles, role, via?, agent? }. role
     * is the one role they hold ("owner", "editor" or "viewer"); via "cli" when their token was minted for a CLI (an
     * agent on its person's account); agent, the name of that agent of the user's, where the host's sign-in names it
     * (a personal host's CLIs sign in as agents). Only the platform sets these, never a request. A request from the open
     * web (a file its owner opened to it) has { roles: [], web: true }: nobody the platform vouches for. A request at a
     * URL this LiveWorker signed (signUrl) has { roles: [], signed: true }: nobody signed in, only the URL's holder.
     */
    caller() {
      const c = als.getStore();
      if (!c || !c.user) return c;
      // The grant and the connections ticket are the platform's own handles, not the app's to know.
      const { grant: _g, ticket: _t, ...rest } = c;
      return Object.freeze({ ...rest, role: c.roles?.[0] });
    },
    /**
     * The shell origins whose pages reach this file: a browser's request or WebSocket that gets here carries one of
     * them as its Origin (a CLI or an agent sends none). For an origin check such as Statewire's allowedOrigins.
     * Undefined on a host that doesn't say (one older than this field).
     */
    get origins() {
      const o = state.info?.origins;
      return Array.isArray(o) ? Object.freeze(o.filter((s) => typeof s === "string")) : undefined;
    },
    /**
     * The platform's stamp on a request, as a Passport provider (harness-sdk pinboard/passport): validate(request)
     * answers { provider: "appos", credential, sub, scopes, claims: { app, roles, via?, agent? } }, scopes being the roles,
     * or null when no verified user stands behind the request (the open web, whose caller() says web: true; a
     * webhook). It reads the x-appos-* headers the supervisor set, never a token: the platform checked that before
     * the app ran, and a token never reaches it.
     */
    passport,
    /**
     * Runs onSchedule(data) after delayMs (or at a Date). Returns its id.
     * { key }: replaces any pending schedule of this LiveWorker with the same key.
     */
    schedule(when, data, options) {
      const at = when instanceof Date ? when.getTime() : Date.now() + Number(when);
      return options === undefined
        ? platform().schedule(at, data === undefined ? null : data)
        : platform().schedule(at, data === undefined ? null : data, options);
    },
    cancelSchedule(id) {
      return platform().cancelSchedule(id);
    },
    /** Stores a notification for a user of this instance (the owner by default). */
    notify(message) {
      return platform().notify(message);
    },
    /** The LiveWorker's owner and members. */
    members() {
      return platform().members();
    },
    /**
     * Blob storage: this LiveWorker's files (what doesn't belong in its SQLite). Keys are the LiveWorker's own names
     * (letters, digits, . _ -, up to 128). A put is at most 1 MB; larger files are appended part by part, up to
     * 1 GB a blob. get() answers { key, size, type, body } with body a ReadableStream, or null. list({ after?, limit? })
     * answers a page of up to 1,000, oldest first; pass its last blob as after for the next. Undefined on a host without
     * blob storage.
     */
    get blobs() {
      const p = platform();
      // A host with no blob storage offers no blob calls: blobs is then absent, and an app checks for it.
      if (typeof p.blobPut !== "function") return undefined;
      const bytesOf = (v) => (v instanceof ArrayBuffer ? v : ArrayBuffer.isView(v) ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : null);
      return Object.freeze({
        async put(key, bytes, options) {
          const buf = bytesOf(bytes);
          if (!buf) throw new Error("blobs.put(key, bytes): bytes is an ArrayBuffer or a Uint8Array.");
          return p.blobPut(key, buf, options ?? {});
        },
        head: (key) => p.blobHead(key),
        async get(key) {
          const info = await p.blobHead(key);
          if (!info) return null;
          let n = 0;
          const body = new ReadableStream({
            async pull(controller) {
              if (n >= info.parts) return controller.close();
              const part = await p.blobPart(key, n++);
              if (!part) return controller.close();
              controller.enqueue(new Uint8Array(part));
            },
          });
          return { ...info, body };
        },
        delete: (key) => p.blobDelete(key),
        // One page, oldest first: list({ after: <the last blob of a page>, limit }) for the next (workers/cloud/blobs.ts).
        list: (options) => p.blobList(options ?? {}),
      });
    },
    /**
     * The host's own services for this app, by name: host.call(name, payload) answers the host's JSON. For what
     * only one host has (the personal host's own records). Undefined where the host offers none (the cloud
     * offers none), so an app checks for it. A host that offers calls attaches with info.hostCalls: true and
     * answers platform.hostCall(name, payload).
     */
    get host() {
      if (!state.info?.hostCalls) return undefined;
      const p = platform();
      if (typeof p.hostCall !== "function") return undefined;
      // The caller's ticket goes too (a host acts for whoever's request this is, as with connections). A host that
      // attaches with hostCalls: "answers" (the cloud: Mint, workers/cloud/mint.ts) answers { ok } or { refused }, since
      // an error's code doesn't cross RPC: a refusal is thrown here with its code.
      const answers = state.info.hostCalls === "answers";
      return Object.freeze({
        call: (name, payload) => {
          if (typeof name !== "string" || !name) throw new Error("host.call(name, payload): name is a string.");
          const r = p.hostCall(name, payload === undefined ? null : payload, als.getStore()?.ticket ?? null);
          if (!answers) return r;
          return Promise.resolve(r).then((a) => {
            if (a && a.refused) throw codedError(a.refused.code, a.refused.message);
            return a ? a.ok : a;
          });
        },
      });
    },
    /**
     * The person's accounts at other services through appOS, for an app whose manifest declares appos.connections
     * (01-spec/10-connections.md): list() and fetch(id, url, init), with a token or key the app never sees.
     * Undefined on a host without the service.
     */
    get connections() {
      const p = platform();
      return typeof p.connections === "function" ? connections : undefined;
    },
    /**
     * The person's GitHub (01-spec/09-github.md): fetch(path, init) and permission(owner, repo), through the
     * "github" connection. Undefined on a host without the service.
     */
    get github() {
      const p = platform();
      return typeof p.connections === "function" ? github : undefined;
    },
    /**
     * A public URL that delivers a POST to this LiveWorker's onWebhook(request): for services that can only call a
     * URL (GitHub). Whoever has the URL reaches onWebhook, so the handler must check the sender (a signature).
     */
    webhookUrl() {
      return platform().webhookUrl();
    },
    /**
     * A URL of path under this file's address ("/pkg.tgz") that GET and HEAD reach with no sign-in until it expires:
     * { ttlSeconds } from 1 to 3600, 900 by default. The request arrives as nobody:
     * caller() { roles: [], signed: true }. Undefined while the file has no address, and on a host without addresses.
     */
    async signUrl(path, options) {
      const p = platform();
      return typeof p.signUrl === "function" ? (await p.signUrl(path, options === undefined ? null : options)) ?? undefined : undefined;
    },
    /**
     * The owner and members as [{ id, role, name?, image? }]: who they are to
     * show (a display name and an avatar URL from their assistant-ui account).
     * A member who never signed in to appOS has only id and role. No email.
     */
    profiles() {
      return platform().profiles();
    },
    /**
     * profiles() plus everyone who held a role in this LiveWorker once, with role null: [{ id, role, name?, image? }].
     * For names of past authors. A host that keeps no such list answers profiles().
     */
    async people() {
      const p = platform();
      return typeof p.people === "function" ? p.people() : p.profiles();
    },
  });
}

function wrap(Base, name) {
  if (typeof Base !== "function") {
    throw new Error("The backend's main module does not export class " + name + ".");
  }
  if (STORAGE_BYTES !== null) reparent(Base);
  const Wrapped = class extends Base {
    // The runtime's own ctx: the platform's methods use it, the app has a sealed one (sealCtx).
    #ctx;
    constructor(ctx, env) {
      const state = { platform: null, info: null };
      // Hibernatable WebSockets carry their person, so __apposCloseUser can close them when access ends.
      try {
        const accept = ctx.acceptWebSocket;
        if (typeof accept === "function") {
          ctx.acceptWebSocket = (ws, tags) => {
            const store = als.getStore();
            const mine = [...(store?.user ? ["appos.user:" + store.user] : []), ...(store?.grant ? ["appos.grant:" + store.grant] : [])];
            return apply(accept, ctx, [ws, mine.length ? [...(tags ?? []), ...mine] : tags]);
          };
        }
      } catch {
        // A state that can't be wrapped: its sockets end when the app ends them.
      }
      const sealed = STORAGE_BYTES !== null ? sealCtx(ctx) : ctx;
      unsealing = sealed === ctx ? null : { real: ctx, sealed };
      try {
        super(sealed, { ...env, appos: makeAppos(state) });
      } finally {
        unsealing = null;
      }
      this.#ctx = ctx;
      Object.defineProperty(this, "__apposState", { value: state });
    }
    /**
     * Someone's access changed ({ type: "granted" | "role" | "revoked" | "left", user, role?, was?, rev, at }): the
     * app's onAccess(event) runs, with no caller. Throwing keeps the event queued: the platform tries again before the
     * next request. Their WebSockets were closed already (__apposCloseUser), whatever onAccess does.
     */
    async __apposAccess(event) {
      attached(this);
      if (typeof this.onAccess === "function") await als.run({ user: undefined, roles: [], access: true }, () => this.onAccess(event));
      return true;
    }
    /** Someone lost access or their role changed: the WebSockets they opened close (4403), each let in under the old one. */
    __apposCloseUser(user) {
      attached(this);
      if (typeof user !== "string" || !user || typeof this.#ctx.getWebSockets !== "function") return 0;
      let n = 0;
      for (const ws of this.#ctx.getWebSockets("appos.user:" + user)) {
        try { ws.close(4403, "access changed"); n++; } catch {}
      }
      return n;
    }
    /** An agent's grant was revoked: the WebSockets it opened close (4403). Its person's others stay. */
    __apposCloseGrant(grant) {
      attached(this);
      if (typeof grant !== "string" || !GRANT_RE.test(grant) || typeof this.#ctx.getWebSockets !== "function") return 0;
      let n = 0;
      for (const ws of this.#ctx.getWebSockets("appos.grant:" + grant)) {
        try { ws.close(4403, "access revoked"); n++; } catch {}
      }
      return n;
    }
    __apposAttach(platform, info) {
      this.__apposState.platform = platform;
      this.__apposState.info = info;
      return true;
    }
    fetch(request) {
      attached(this);
      // A webhook delivery (the supervisor's own header; it strips x-appos-* from everything else): no user
      // stands behind it, so onWebhook runs with no caller and no roles, and checks the sender itself.
      if (request.headers.get("x-appos-webhook") === "1") {
        if (typeof this.onWebhook !== "function") return new Response("This backend takes no webhooks.", { status: 404 });
        const headers = new Headers(request.headers);
        headers.delete("x-appos-webhook");
        const clean = new Request(request, { headers });
        return als.run({ user: undefined, roles: [], webhook: true }, () => this.onWebhook(clean));
      }
      const stamp = stampOf(request.headers);
      // The connections ticket is the platform's: the app's code never reads it (env.appos.connections sends it), so
      // it can't keep one person's for another's request.
      if (request.headers.has("x-appos-ticket")) {
        const headers = new Headers(request.headers);
        headers.delete("x-appos-ticket");
        request = new Request(request, { headers });
      }
      // The file's MCP server (appos.mcp): the platform's /mcp reaches onMcp(request), never
      // fetch(), and only with a caller the platform verified. The supervisor refuses it for a build that doesn't
      // declare appos.mcp, and every other spelling of the segment (/MCP, /mcp/x) before it gets here.
      if (new URL(request.url).pathname === "/mcp") {
        if (typeof this.onMcp !== "function") return Response.json({ error: "no-mcp", message: "This backend has no onMcp(request)." }, { status: 404 });
        if (!stamp) return Response.json({ error: "signed-out", message: "Sign in through appOS." }, { status: 401 });
        return als.run(stamp, () => this.onMcp(request));
      }
      const handler = super.fetch;
      if (typeof handler !== "function") return new Response("This backend has no fetch handler.", { status: 501 });
      // A GET or HEAD at a URL this LiveWorker signed (the supervisor's own header): no user.
      if (request.headers.get("x-appos-signed") === "1" && !stamp) {
        const headers = new Headers(request.headers);
        headers.delete("x-appos-signed");
        return als.run({ user: undefined, roles: [], signed: true }, () => handler.call(this, new Request(request, { headers })));
      }
      // No x-appos-user (the supervisor strips every x-appos-* a client sent): a request from the open web, to a file
      // its owner opened. Nobody the platform vouches for: the app checks it.
      return als.run(stamp ?? { user: undefined, roles: [], web: true }, () => handler.call(this, request));
    }
    async __apposRpc(method, args, caller) {
      attached(this);
      const { user, roles, via, agent, ticket } = caller ?? {};
      if (typeof method !== "string" || method.startsWith("_") || RESERVED.has(method)) {
        throw new Error("Method " + method + " can't be called.");
      }
      let proto = Object.getPrototypeOf(this);
      let fn;
      while (proto && proto !== Object.prototype && !fn) {
        const d = Object.getOwnPropertyDescriptor(proto, method);
        if (d && typeof d.value === "function") fn = d.value;
        proto = Object.getPrototypeOf(proto);
      }
      if (!fn) throw new Error("No method " + method + ".");
      return als.run(
        { user, roles: Array.isArray(roles) ? roles : [], ...(VIAS.has(via) ? { via } : {}), ...agentOf(agent), ...(typeof ticket === "string" && TICKET_RE.test(ticket) ? { ticket } : {}) },
        () => fn.apply(this, Array.isArray(args) ? args : []),
      );
    }
    async __apposScheduled(id, data, info) {
      attached(this);
      if (typeof this.onSchedule !== "function") return false;
      const attempt = info?.attempt ?? 1;
      await als.run({ user: this.__apposState.info?.owner, roles: ["owner"], scheduled: id }, () => this.onSchedule(data, { id, attempt }));
      return true;
    }
    async __apposUpgrade(from, to) {
      attached(this);
      if (typeof this.onUpgrade === "function") await this.onUpgrade(from, to);
      return true;
    }
    __apposSize() {
      return this.#ctx.storage.sql.databaseSize;
    }
    // The rows written since this facet started (SQLite's total_changes(), the KV API's too): when it goes up, the
    // file changed. Reads leave it.
    __apposWrites() {
      return this.#ctx.storage.sql.exec("SELECT total_changes() AS n").one().n;
    }
  };
  // The platform's methods stay its own: app code can't put others on this prototype.
  freeze(Wrapped.prototype);
  return Wrapped;
}

__EXPORTS__
`;

/**
 * Source of appos-prims.js: the built-ins the platform's code calls with the runtime's own objects, as they are before
 * app.js runs (appos.js imports it first). App code may replace a global, but never sees what the platform hands these.
 */
const PRIMS = String.raw`
export const { apply, construct, getPrototypeOf, setPrototypeOf, ownKeys, getOwnPropertyDescriptor, defineProperty } = Reflect;
export const { hasOwn, freeze, create } = Object;
export const OBJECT_PROTO = Object.prototype;
export const PROMISE = Promise;
export const REJECT = Promise.reject;
export const ERROR = Error;
`;

/**
 * The platform's runtime, as a version: a hash of everything backendModules ships but the app (appos.js and
 * appos-prims.js, and what it fills them with that is the same on every call) and the compatibility date. A host names
 * its builds by it; the cloud's loader ids hash their whole config instead (configVersion).
 */
export const RUNTIME_VERSION = versionOf([RUNTIME, PRIMS, JSON.stringify(RESERVED_METHODS), String(AGENT_NAME), FACET_UNATTACHED, COMPATIBILITY_DATE]);

/**
 * A Worker Loader config as a version, for its loader id: every field but the bindings (env, globalOutbound, tails),
 * so any change to the modules, the generated exports, the quota, the compatibility date or flags or the limits starts
 * new isolates, and a warm one built from an older config is never reused. Nobody has to remember a bump.
 */
export function configVersion(config: Record<string, unknown>): string {
  const { env: _e, globalOutbound: _g, tails: _t, ...rest } = config;
  return versionOf([JSON.stringify(rest)]);
}

/** FNV-1a, twice over (two offsets), as 16 hex digits: synchronous, so the version is a plain constant. */
function versionOf(parts: string[]): string {
  let a = 0x811c9dc5;
  let b = 0x050c5d1f;
  for (const part of parts) {
    for (let i = 0; i < part.length; i++) {
      const c = part.charCodeAt(i);
      a = Math.imul(a ^ c, 0x01000193) >>> 0;
      b = Math.imul(b ^ c, 0x01000193) >>> 0;
    }
    a = Math.imul(a ^ 0xff, 0x01000193) >>> 0;
    b = Math.imul(b ^ 0xfe, 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

/**
 * The modules for one verified backend. `attachFirst`: the host attaches the facet (__apposAttach) before every call
 * into it, so a call that finds nothing attached is refused with FACET_UNATTACHED before the app's code runs, for the
 * host to attach it and call again; without it (a host that may call before attaching), such a call runs as it is.
 * `storageBytes`: the facet's storage quota, past which writes that grow it throw storage-full; none without it.
 */
export function backendModules(code: string, classes: string[], options: { attachFirst?: boolean; storageBytes?: number } = {}): Record<string, { js: string }> {
  const exports = classes
    .map((c) => `export const ${c} = wrap(app[${JSON.stringify(c)}], ${JSON.stringify(c)});`)
    .join("\n");
  return {
    "appos.js": {
      js: RUNTIME.replace("__RESERVED__", JSON.stringify(RESERVED_METHODS))
        .replace("__AGENT_NAME__", String(AGENT_NAME))
        .replace("__ATTACH_FIRST__", JSON.stringify(!!options.attachFirst))
        .replace("__UNATTACHED__", JSON.stringify(FACET_UNATTACHED))
        .replace("__STORAGE_BYTES__", JSON.stringify(options.storageBytes ?? null))
        .replace("__EXPORTS__", exports),
    },
    "appos-prims.js": { js: PRIMS },
    "app.js": { js: code },
  };
}
