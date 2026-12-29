// The modules the Worker Loader gets for an app backend: the app's own
// verified module (app.js), a small platform module (alto.js) that
// wraps each declared class, and the built-ins it imports (alto-prims.js). The wrapper gives the class `env.alto`, runs
// requests with the caller the supervisor verified, and adds the
// __alto* methods only the supervisor calls (the facet's stub is never
// handed to anyone else).
import { AGENT_NAME } from "./identity/auth/auth";
import { BLOB_LIMITS } from "./files/storage/blobs";
import { FIRST_ORIGIN, KEPT_HEADERS } from "./runtime/network/egress";
import { CLIENT_ID_NAME, CLIENT_SECRET_NAME } from "./identity/oauth/sign-in";
import { FACET_RESTARTED } from "./runtime/runner/runner-reset";

export const COMPATIBILITY_DATE = "2026-12-01";
/** The compatibility flags an app backend runs with: alto.js imports node:async_hooks (AsyncLocalStorage). */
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
const RUNTIME = String.raw`
import { AsyncLocalStorage } from "node:async_hooks";
import { DurableObject } from "cloudflare:workers";
import { OBJECT_PROTO, ITERATOR_PROTO, ITERATOR_TO_ARRAY, SYMBOL_ITERATOR, SYMBOL_DISPOSE, PROMISE, REJECT, ERROR, ALS_GET, ALS_RUN, IS_ARRAY, JSON_PARSE, JSON_STRINGIFY, DATE_NOW, SLICE, STARTS_WITH, WS_CLOSE, WS_LISTEN, WS_STATE, HEADERS_GET, REQUEST_HEADERS, STRING_SPLIT, REGEXP_EXEC, SET_TIMEOUT, CLEAR_TIMEOUT, acceptedSockets, onAccepted, apply, construct, create, defineProperty, freeze, getOwnPropertyDescriptor, getPrototypeOf, hasOwn, ownKeys, setPrototypeOf } from "./alto-prims.js";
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
const NO_METHOD = __NO_METHOD__;
// Host-owned sign-in (oauth-signin.ts), the file's side: env.alto.oauth(def).token() for the backend, and the supervisor's
// __altoOAuth. The PKCE verifier, the tokens and the last outcome are kept here, in the file's own storage, sealed with
// the host's sealing key for this app; the client is the publisher's (its secrets, under the names def gives) or the one
// the file's owner gave the host. A flow waits OAUTH_FLOW_MS (oauth-signin.ts) for its code.
const OAUTH_FLOW_MS = 10 * 60 * 1000;
// The config names a definition may give (oauth-signin.ts): only a public id may land in an authorize URL.
const CLIENT_ID_NAME = __CLIENT_ID_NAME__;
const CLIENT_SECRET_NAME = __CLIENT_SECRET_NAME__;
const b64url = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/[+]/g, "-").replace(/[/]/g, "_").replace(/=+$/, "");
};
const unb64url = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const utf8 = (text) => new TextEncoder().encode(text);
function makeOAuth(state, later) {
  let key;
  const refreshing = new Map();
  let ready = false;
  const exec = (q, ...args) => {
    const sql = state.sql();
    if (!ready) {
      call("exec", sql, "exec", ["CREATE TABLE IF NOT EXISTS _alto_oauth (name TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL)"]);
      // The vault's table before the Alto rename, _appos_oauth: its rows move in once, at this start. A row both have
      // keeps the later write, so a sign-in made by the previous build of the cloud (in a deploy, or after a revert)
      // is never lost to an older one here; then the old table goes. One synchronous turn: it commits whole or not at all.
      const old = call("one", call("exec", sql, "exec", ["SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = '_appos_oauth'"]), "one", []);
      if (own(old, "n") > 0) {
        call("exec", sql, "exec", ["INSERT INTO _alto_oauth (name, value, at) SELECT name, value, at FROM _appos_oauth WHERE true ON CONFLICT (name) DO UPDATE SET value = excluded.value, at = excluded.at WHERE excluded.at > _alto_oauth.at"]);
        call("exec", sql, "exec", ["DROP TABLE _appos_oauth"]);
      }
      ready = true;
    }
    return call("exec", sql, "exec", [q, ...args]);
  };
  const aes = async () => {
    if (key) return key;
    const raw = await later((p) => (typeof p.sealKey === "function" ? p.sealKey() : undefined));
    if (!raw) throw new ERROR("unsupported: this host gives no sealing key, so it can't keep a sign-in.");
    return (key = await crypto.subtle.importKey("raw", unb64url(raw), "AES-GCM", false, ["encrypt", "decrypt"]));
  };
  const put = async (name, value) => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: utf8("appos-oauth:" + name) }, await aes(), utf8(JSON_STRINGIFY(value))));
    exec("INSERT INTO _alto_oauth (name, value, at) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value, at = excluded.at", name, b64url(iv) + "." + b64url(ct), Date.now());
  };
  const get = async (name) => {
    let row;
    try {
      row = call("one", exec("SELECT value FROM _alto_oauth WHERE name = ?", name), "one", []);
    } catch {
      return undefined;
    }
    const parts = apply(STRING_SPLIT, own(row, "value"), ["."]);
    try {
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64url(parts[0]), additionalData: utf8("appos-oauth:" + name) }, await aes(), unb64url(parts[1]));
      return JSON_PARSE(new TextDecoder().decode(plain));
    } catch {
      return undefined;
    }
  };
  const drop = (name) => void exec("DELETE FROM _alto_oauth WHERE name = ?", name);
  const https = (u) => typeof u === "string" && (apply(STARTS_WITH, u, ["https://"]) || apply(STARTS_WITH, u, ["http://127.0.0.1"]) || apply(STARTS_WITH, u, ["http://localhost"]));
  const checked = (def) => {
    if (!def || typeof def !== "object" || !https(def.authorize) || !https(def.token) || (def.revoke !== undefined && !https(def.revoke))) throw new ERROR("oauth: the client's authorize, token and revoke are https URLs.");
    if (typeof def.clientId !== "string" || !CLIENT_ID_NAME.test(def.clientId)) throw new ERROR("oauth: clientId names a config value ending in _CLIENT_ID (like GOOGLE_CLIENT_ID), not the id.");
    if (def.clientSecret !== undefined && (typeof def.clientSecret !== "string" || !CLIENT_SECRET_NAME.test(def.clientSecret))) throw new ERROR("oauth: clientSecret names a config value ending in _CLIENT_SECRET (like GOOGLE_CLIENT_SECRET), not the secret.");
    if (!IS_ARRAY(def.scopes)) throw new ERROR("oauth: scopes is a list.");
    return def;
  };
  const keyOf = (def) => def.token + "\n" + def.clientId;
  // The publisher's client (its secrets under the names def gives, all of them), else the owner's own on this host.
  const clientOf = async (def) => {
    const env = state.env ?? {};
    const id = env[def.clientId];
    const secret = def.clientSecret ? env[def.clientSecret] : undefined;
    if (typeof id === "string" && id && (!def.clientSecret || (typeof secret === "string" && secret))) return { id, ...(def.clientSecret ? { secret } : {}), own: false };
    const mine = await later((p) => (typeof p.oauthClient === "function" ? p.oauthClient(def.clientId) : undefined));
    if (!mine || typeof mine.id !== "string" || (def.clientSecret && typeof mine.secret !== "string")) return undefined;
    // Only for the token URL and authorize origin the owner gave it for: its secret goes to no other.
    if (mine.token !== def.token || mine.authorize !== new URL(def.authorize).origin) return undefined;
    return { id: mine.id, ...(def.clientSecret ? { secret: mine.secret } : {}), own: true };
  };
  // Over a minute is left of its access token, or the provider named no end.
  const fresh = (t) => typeof t.expires !== "number" || t.expires - 60000 > Date.now();
  // The sign-in, when it is this client's, at this token URL, with every scope def asks for, and still good for a token:
  // one that ran out with nothing to renew it is none, for token() and status() alike. One that can be renewed stays,
  // whatever its provider answers but invalid_grant.
  const tokensOf = async (def, client) => {
    const t = await get("tokens:" + keyOf(def));
    if (!t || !client || t.client !== client.id || t.token !== def.token) return undefined;
    for (let i = 0; i < def.scopes.length; i++) if (!IS_ARRAY(t.scopes) || t.scopes.indexOf(def.scopes[i]) < 0) return undefined;
    return fresh(t) || t.refresh ? t : undefined;
  };
  const exchange = async (def, client, params) => {
    const body = new URLSearchParams(params);
    body.set("client_id", client.id);
    if (client.secret) body.set("client_secret", client.secret);
    // Never on to where a redirect points: a 307 or 308 would send the body, and the client's secret in it, to that host.
    const res = await fetch(def.token, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body });
    let answer = {};
    try {
      answer = await res.json();
    } catch {}
    return { ok: res.ok, answer: answer && typeof answer === "object" ? answer : {} };
  };
  const status = async (def) => {
    const client = await clientOf(def);
    if (!client) return { status: "needs-client" };
    if (await tokensOf(def, client)) return { status: "signed-in" };
    const error = await get("error:" + keyOf(def));
    if (error) drop("error:" + keyOf(def));
    return { status: "signed-out", own: client.own, ...(typeof error === "string" ? { error } : {}) };
  };
  const revoke = async (url, t) => {
    try {
      const res = await fetch(url, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: t.refresh ?? t.access }) });
      return res.ok;
    } catch {
      return false;
    }
  };
  const signOut = async (def) => {
    const t = await get("tokens:" + keyOf(def));
    drop("tokens:" + keyOf(def));
    drop("error:" + keyOf(def));
    if (t && def.revoke) await revoke(def.revoke, t);
  };
  // Every sign-in of the file, which is being deleted: no app names them, so each is ended where its row says. A row from
  // before it did (Dec 22, 2026), and not refreshed since, is Google's: no other app signed in then. A row goes only once
  // its provider said it ended the sign-in: when the deletion stops and is tried again, the rest is tried again too, and
  // counted. One that can't be read, or says nowhere to end it, counts as not ended.
  const signOutAll = async () => {
    let ended = 0, failed = 0, name = "";
    for (;;) {
      // Always one row, null after the last: a read that fails throws, so nobody takes it for no more rows.
      name = own(call("one", exec("SELECT (SELECT name FROM _alto_oauth WHERE name LIKE 'tokens:%' AND name > ? ORDER BY name LIMIT 1) AS name", name), "one", []), "name");
      if (name === null) return { ended, failed };
      const t = await get(name);
      const url = t && (t.revoke ?? (t.token === "https://oauth2.googleapis.com/token" ? "https://oauth2.googleapis.com/revoke" : undefined));
      if (url && (await revoke(url, t))) {
        drop(name);
        ended++;
      } else failed++;
    }
  };
  const ops = {
    __proto__: null,
    state: (def) => status(def),
    "sign-out": async (def) => (await signOut(def), status(def)),
    async start(def, input) {
      const client = await clientOf(def);
      if (!client) return { error: "needs-client" };
      exec("DELETE FROM _alto_oauth WHERE name LIKE 'flow:%' AND at < ?", Date.now() - OAUTH_FLOW_MS);
      const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
      const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(verifier))));
      const url = new URL(def.authorize);
      const params = def.params ?? {};
      for (const k of Object.keys(params)) url.searchParams.set(k, params[k]);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("client_id", client.id);
      url.searchParams.set("redirect_uri", input.redirectUri);
      if (def.scopes.length) url.searchParams.set("scope", def.scopes.join(" "));
      url.searchParams.set("state", input.state);
      url.searchParams.set("code_challenge", challenge);
      url.searchParams.set("code_challenge_method", "S256");
      await put("flow:" + input.state, { verifier, client: client.id, redirect: input.redirectUri, def, at: Date.now() });
      return { url: url.href };
    },
    async finish(_, input) {
      const flow = await get("flow:" + input.state);
      drop("flow:" + input.state);
      if (!flow || Date.now() - flow.at > OAUTH_FLOW_MS) return { error: "expired" };
      const def = flow.def;
      const fail = async (error) => (await put("error:" + keyOf(def), error), { error });
      if (typeof input.error === "string") return fail(input.error === "access_denied" ? "denied" : "failed");
      const client = await clientOf(def);
      if (!client || client.id !== flow.client) return fail("failed");
      const { ok, answer } = await exchange(def, client, { grant_type: "authorization_code", code: input.code, redirect_uri: flow.redirect, code_verifier: flow.verifier });
      if (!ok || typeof answer.access_token !== "string") return fail("failed");
      if (typeof answer.scope === "string") {
        const got = answer.scope.split(" ");
        for (let i = 0; i < def.scopes.length; i++) if (got.indexOf(def.scopes[i]) < 0) return fail("scope");
      }
      await put("tokens:" + keyOf(def), {
        access: answer.access_token,
        ...(typeof answer.refresh_token === "string" ? { refresh: answer.refresh_token } : {}),
        ...(typeof answer.expires_in === "number" ? { expires: Date.now() + answer.expires_in * 1000 } : {}),
        client: client.id,
        token: def.token,
        ...(def.revoke ? { revoke: def.revoke } : {}),
        scopes: def.scopes,
      });
      drop("error:" + keyOf(def));
      return { ok: true };
    },
  };
  /** A fresh access token for def, refreshed when under a minute is left (one refresh at a time); undefined: not signed in, or it ran out and can't be renewed. */
  const token = async (def) => {
    const client = await clientOf(def);
    const t = await tokensOf(def, client);
    if (!t) return undefined;
    if (!t.refresh || fresh(t)) return t.access;
    const k = keyOf(def);
    if (!refreshing.has(k)) {
      const p = (async () => {
        // Read again: a call that read the tokens before another refresh ended would refresh once more with the
        // refresh token that one rotated away (invalid_grant, which signs the file out).
        const now = await tokensOf(def, client);
        if (!now) return undefined;
        if (!now.refresh || fresh(now)) return now.access;
        const t = now;
        const { ok, answer } = await exchange(def, client, { grant_type: "refresh_token", refresh_token: t.refresh });
        if (!ok) {
          if (answer.error === "invalid_grant") {
            drop("tokens:" + k);
            return undefined;
          }
          throw new ERROR("oauth: the provider's token endpoint refused a refresh (" + (typeof answer.error === "string" ? answer.error.slice(0, 64) : "error") + ").");
        }
        if (typeof answer.access_token !== "string") throw new ERROR("oauth: the provider's token endpoint gave no access token.");
        await put("tokens:" + k, { ...t, ...(def.revoke ? { revoke: def.revoke } : {}), access: answer.access_token, ...(typeof answer.refresh_token === "string" ? { refresh: answer.refresh_token } : {}), ...(typeof answer.expires_in === "number" ? { expires: Date.now() + answer.expires_in * 1000 } : {}) });
        return answer.access_token;
      })();
      refreshing.set(k, p);
      p.then(() => refreshing.delete(k), () => refreshing.delete(k));
    }
    return refreshing.get(k);
  };
  return {
    // A finish carries no definition: the flow kept the one it started with.
    op: (op, def, input) => (op === "sign-out-all" ? signOutAll() : ops[op] ? ops[op](op === "finish" ? undefined : checked(def), input) : { error: "bad-op" }),
    client: (def) => {
      checked(def);
      return freeze({ token: () => token(def) });
    },
  };
}

// The storage quota, or null on a host without one. A unit of writing that ends over it with the SQLite file bigger
// is rolled back and throws storage-full, however far under it started; one that keeps or shrinks it (a delete, a
// shorter value) goes through, so a full file can be opened and cleaned up. A unit is one call into the facet's storage
// (every method of storage, storage.sql and storage.kv but the ones that only read or remove, and an exec of one
// SELECT), or a whole storage.transaction(), checked as it ends.
const STORAGE_BYTES = __STORAGE_BYTES__;
const STORAGE_FULL = "storage-full: This live file is over its " + ((STORAGE_BYTES / 1048576) | 0) + " MB storage quota. Remove something from it first.";
// What a guest's draft says in place of that: it has a limit of its own (__altoMost).
const GUEST_FULL = "storage-full: " + __GUEST_FULL__;
const GUEST_FAST = "guest-fast: This draft changes too fast. Try again in a moment.";
const COMMAND_ROW = /^\s*INSERT\s+INTO\s+statewire_clients\b/i;
// How big the file may grow while its owner's storage is full (person-storage.ts): small ones still can.
const SMALL_BYTES = 1048576;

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
/** The storage, SQL and KV methods that only read or remove: nothing they do grows the file. */
const READS = { __proto__: null, get: true, list: true, delete: true, deleteAll: true, getAlarm: true, deleteAlarm: true, sync: true, getCurrentBookmark: true, getBookmarkForTime: true };
// The storage method app code never gets: a rewind. A facet's history is its whole Durable Object's, so a restore it
// schedules rewinds its supervisor's storage too, who may open the file among it, at that object's next restart (on
// Cloudflare, Dec 13).
const NO_REWIND = { __proto__: null, onNextSessionRestoreBookmark: null };
// Nor an alarm: it would run app code with no word to the supervisor. Cloudflare refuses one in a facet today ("Facets
// currently cannot set alarms"); this holds on every host, whatever the runtime comes to allow. The app has schedules.
const NO_ALARM = { __proto__: null, setAlarm: () => { throw new ERROR("A LiveWorker sets no alarm: use env.alto.schedule(when, data)."); } };
/** Whether an exec's query is one SELECT and nothing after it (a ; only at its end), which writes nothing. */
const SELECT_ONLY = /^\s*SELECT\b[^;]*;?\s*$/i;
const oneSelect = (query) => typeof query === "string" && matches(SELECT_ONLY, query);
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
 * one, raw, close, Symbol.dispose, columnNames, rowsRead, rowsWritten).
 */
function readCursor(cursor) {
  const columnNames = cursor.columnNames;
  const raw = apply(ITERATOR_TO_ARRAY, cursor.raw(), []);
  const rowsRead = cursor.rowsRead;
  const rowsWritten = cursor.rowsWritten;
  const rows = [];
  for (let i = 0; i < raw.length; i++) {
    const row = {};
    for (let j = 0; j < columnNames.length; j++) row[columnNames[j]] = raw[i][j];
    rows[i] = row;
  }
  // Only the iterators have workerd's helpers. They all share the cursor's position.
  let at = 0;
  const next = (list) => (at < list.length ? { done: false, value: list[at++] } : { done: true, value: undefined });
  const over = (list) => ({ __proto__: ITERATOR_PROTO, next: () => next(list), columnNames, rowsRead, rowsWritten });
  const close = () => {
    raw.length = 0;
    rows.length = 0;
    at = 0;
  };
  return {
    next: () => next(rows),
    [SYMBOL_ITERATOR]: () => over(rows),
    raw: () => over(raw),
    toArray: () => {
      const rest = [];
      while (at < rows.length) rest[rest.length] = rows[at++];
      return rest;
    },
    one: () => {
      const remaining = rows.length - at;
      at = rows.length;
      if (remaining !== 1) throw new ERROR(remaining ? "Expected exactly one result from SQL query, but got multiple results." : "Expected exactly one result from SQL query, but got no results.");
      return rows[at - 1];
    },
    close,
    [SYMBOL_DISPOSE]: close,
    columnNames,
    rowsRead,
    rowsWritten,
  };
}

/**
 * Has Alto say it to the person whose call it is, in its own words (AppRunner platformRefused): the app may have none
 * for it. A call of nobody Alto knows (a visitor of a file open to the web, a webhook) says nothing: a stranger must not
 * reach its owner so. A schedule runs as the owner, who gets one notice until a write like it is saved again: nobody else would know.
 */
function sayFull(state, what, attachment = false, store = current(), size) {
  const p = state.platform;
  const user = store ? own(store, "user") : undefined;
  if (user && p && typeof p.refused === "function") p.refused(what, user, own(store, "scheduled") !== undefined, attachment, size).catch(() => {});
}
/**
 * The ctx the app's class gets: ctx with storage as a sealed, capped stand-in (seal), so the app never holds the real
 * storage, and so can't write around the quota (quota(): its bytes now; full(): why it may not grow at all past SMALL_BYTES, if so;
 * most(): a guest's draft's own limit, if it is one; given: what a guest's draft may write;
 * refused(what) hears which limit a write hit, and answers what to call with the file's size once that is settled). ctx.facets is left out: a facet's own facets
 * would be storage of their own, outside it.
 */
function sealCtx(ctx, acceptWebSocket, quota, full, refused, most, given) {
  const storage = ctx.storage;
  const sql = storage.sql;
  const size = sizeReader(sql);
  // A refused write is reported once the outermost transaction it was in has ended: only then is the file's size what is
  // really kept, whether the refusal rolled all of it back or the app caught it and kept the rest.
  let depth = 0;
  let report = null;
  const ended = () => {
    if (--depth || !report) return;
    const now = report;
    report = null;
    now(size());
  };
  const check = (before) => {
    if (size() <= before) return;
    if (size() > (most() ?? size())) {
      // Its supervisor asks again what the guest's other drafts leave it.
      report = refused("file");
      throw new ERROR(GUEST_FULL);
    }
    if (size() > quota()) {
      report = refused("file");
      throw new ERROR(STORAGE_FULL);
    }
    const why = full();
    if (why && size() > SMALL_BYTES) {
      report = refused("owner");
      throw new ERROR("storage-full: " + why);
    }
  };
  const transactionSync = storage.transactionSync;
  const transaction = storage.transaction;
  const exec = sql.exec;
  // One call that may write: in a transaction the check can roll back. The KV API's async methods answer the refusal
  // as a rejection. An exec's cursor is read to its end inside it (a write with RETURNING runs as its rows are read,
  // and a cursor still open keeps the transaction from ending), and answered as one over its rows. A call that only
  // reads or removes, and an exec of one SELECT (it streams its rows), runs as it is.
  const capped = (async, name) => (fn, real) => (...args) => {
    if (READS[name] === true || (fn === exec && oneSelect(args[0]))) return apply(fn, real, args);
    depth++;
    try {
      given.before(fn === exec ? args[0] : undefined);
      return apply(transactionSync, storage, [
        () => {
          const before = size();
          let out = apply(fn, real, args);
          if (fn === exec) out = readCursor(out);
          // A KV write is a row and its index.
          given.after(fn === exec ? out.rowsWritten : 2);
          check(before);
          return out;
        },
      ]);
    } catch (e) {
      if (async) return apply(REJECT, PROMISE, [e]);
      throw e;
    } finally {
      ended();
    }
  };
  const none = create(null);
  const sealedSql = seal(sql, { __proto__: null, Cursor: null, Statement: null }, (fn, real, name) => capped(false, name)(fn, real));
  const kv = hasOwn(storage, "kv") ? storage.kv : undefined;
  const sealedKv = kv && seal(kv, none, (fn, real, name) => capped(false, name)(fn, real));
  const sealedStorage = seal(
    storage,
    {
      __proto__: null,
      ...NO_REWIND,
      ...NO_ALARM,
      sql: { get: () => sealedSql },
      kv: { get: () => sealedKv },
      // A transaction is one unit: whatever it wrote (txn.put, sql.exec, …) is checked as it ends, and rolled back with it.
      transaction: async (fn, options) => {
        depth++;
        try {
          return await apply(transaction, storage, [
            async (txn) => {
              const before = size();
              const out = await fn(seal(txn, none, forward));
              check(before);
              return out;
            },
            options,
          ]);
        } finally {
          ended();
        }
      },
    },
    (fn, real, name) => capped(name !== "transactionSync", name)(fn, real),
  );
  return seal(ctx, { __proto__: null, storage: { get: () => sealedStorage }, facets: null, acceptWebSocket }, forward);
}

/**
 * The parent of the app's class in place of DurableObject, whose constructor takes only the runtime's own ctx. The
 * app's constructor passes the sealed one up; this gives DurableObject the real one, held in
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
    if (pair === null) throw new ERROR("alto: a LiveWorker's class is made by the platform only.");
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
      if (!setPrototypeOf(c, SealedBase) || !setPrototypeOf(c.prototype, SealedBase.prototype)) throw new ERROR("alto: the backend's class can't be sealed.");
      return;
    }
  }
}

// How a request reached the app, as the supervisor stamps it in x-alto-via: a CLI's app token, an agent's file
// token for MCP, a CLI or git, or another file of the app calling as the person it serves.
const VIAS = new Set(["cli", "mcp", "git", "file"]);
// The file of the app whose call this is (x-alto-from, with via "file"): its LiveWorker id, "<host>-<Class>-<key>".
const FROM_RE = /^[a-z0-9.:-]{1,259}-[A-Z][A-Za-z0-9_]{0,63}-[A-Za-z0-9_-]{1,64}$/;
const fromOf = (via, file) => (via === "file" && matches(FROM_RE, file) ? { from: freeze({ file }) } : {});
// The agent session that relayed a call to the file's MCP server (x-alto-session, with via "mcp"): its id, as_….
const SESSION_RE = /^as_[A-Za-z0-9_-]{22}$/;
const sessionOf = (via, id) => (via === "mcp" && matches(SESSION_RE, id) ? { session: freeze({ id }) } : {});
// An agent's grant on this file (x-alto-grant): its WebSockets carry it, so revoking it closes them.
const GRANT_RE = /^[A-Za-z0-9_-]{16}$/;
// How long past its end (x-alto-expires) a token is still taken (token.ts SKEW_S), and so a WebSocket opened with it stays
// open: Statewire ends its own at the token's end, with a word to its page.
const SKEW_MS = 60_000;
// The agent a host's login names (x-alto-agent): the caller is that agent of the user's.
const AGENT_RE = __AGENT_NAME__;
const agentOf = (agent) => (typeof agent === "string" && AGENT_RE.test(agent) ? { agent } : {});
// The OS role a host's call serves, and the app it serves it for (x-alto-serving, "<role> <app>"): the host's own call
// to the person's holder of that role (workers/cloud/roles.ts), such as their AI gateway app.
const SERVING_RE = /^([a-z][a-z0-9-]{0,31}) (\S{1,2048})$/;
const servingOf = (v) => {
  const m = typeof v === "string" ? apply(REGEXP_EXEC, SERVING_RE, [v]) : null;
  return m ? { serving: freeze({ role: m[1], app: m[2] }) } : {};
};

// The program behind an agent's call (x-alto-client, "<published|unverified> <name, percent-encoded>"): the name its client
// gave itself. unverified: nobody checked it, as the Share sheet says of it.
const CLIENT_RE = /^(published|unverified) (\S{1,1000})$/;
const DECODE = decodeURIComponent;
const clientOf = (v) => {
  const m = typeof v === "string" ? apply(REGEXP_EXEC, CLIENT_RE, [v]) : null;
  return m ? { client: freeze({ name: DECODE(m[2]), unverified: m[1] === "unverified" }) } : {};
};

/**
 * Who the platform says sent a request: { user, roles, via?, agent?, client? } from the x-alto-* headers the supervisor set
 * (it strips every x-alto-* a client sent), or undefined when it set none (the open web).
 */
function stampOf(headers) {
  // The platform's own requests have real Headers; passport.validate may be handed anything with a get.
  const get = (name) => {
    try {
      return apply(HEADERS_GET, headers, [name]);
    } catch {
      return headers.get(name);
    }
  };
  const user = get("x-alto-user");
  if (!user) return undefined;
  const roles = [];
  const listed = apply(STRING_SPLIT, get("x-alto-roles") ?? "", [","]);
  for (let i = 0; i < listed.length; i++) if (own(listed, i)) push(roles, own(listed, i));
  const via = get("x-alto-via");
  const grant = get("x-alto-grant");
  const ticket = get("x-alto-ticket");
  const until = +(get("x-alto-expires") ?? 0);
  // The app's own page, on its direct call: the origin the platform checked against the app's token (env.alto.origins).
  const origin = get("x-alto-origin");
  return {
    user,
    roles,
    ...(VIAS.has(via) ? { via } : {}),
    ...fromOf(via, get("x-alto-from")),
    ...sessionOf(via, get("x-alto-session")),
    ...agentOf(headers.get("x-alto-agent")),
    ...servingOf(get("x-alto-serving")),
    ...clientOf(get("x-alto-client")),
    ...(grant && matches(GRANT_RE, grant) ? { grant } : {}),
    ...(ticket && matches(TICKET_RE, ticket) ? { ticket } : {}),
    ...(typeof origin === "string" && origin ? { origin } : {}),
    ...(until > 0 ? { until: until + SKEW_MS } : {}),
  };
}
/** Whether re (no g or y flag) matches s, with RegExp's exec as it was before app code ran. */
const matches = (re, s) => typeof s === "string" && apply(REGEXP_EXEC, re, [s]) !== null;

// env.alto.connections' ticket for the request being served (x-alto-ticket, or the RPC's caller): the supervisor's
// handle on the person it runs for, valid while that request runs. The app never needs it: env.alto.connections
// sends it.
const TICKET_RE = /^[A-Za-z0-9_-]{16,64}$/;
const BLOB_PART_BYTES = __BLOB_PART_BYTES__;
const GITHUB_API = "https://api.github.com";
const PERMISSIONS = ["admin", "maintain", "push", "triage", "pull"];
const LEVELS = { push: "write", pull: "read" };

/** An error with Alto's code, as env.alto.connections throws it. */
function codedError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

/** env.alto.connections, and env.alto.github, which is its "github" connection. */
function makeConnections(platform) {
  const ask = async (op, input) => {
    const p = platform();
    if (typeof p.connections !== "function") throw codedError("not-configured", "This host offers no connections.");
    const r = await p.connections(current()?.ticket ?? null, op, input);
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
  const answer = (r) => new Response(r.ok.status === 204 || r.ok.status === 205 || r.ok.status === 304 || r.i.method === "HEAD" ? null : r.ok.body, { status: r.ok.status, headers: r.ok.headers });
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
     * which the app never sees: answers a Response. Throws with a code when Alto won't make the call: "not-found"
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

/** env.alto.files: this file's calls to other files of its app (AppRunner platformFileFetch). */
function makeFiles(platform) {
  return Object.freeze({
    /**
     * fetch(fileId, path, init): a request to the fetch() of another file of this app, as the person whose request
     * this code serves, at most at that request's role: answers that file's Response, its body streamed. fileId is
     * the file's LiveWorker id ("cloud-<Class>-<key>"), path its path ("/items?x=1"), init as fetch's (method,
     * headers, body). Throws with a code when Alto doesn't send it or it got no answer: "not-declared" (alto.apis
     * lacks "file-fetch"), "no-caller" (no person: a schedule, a webhook, the open web, a WebSocket's later messages,
     * or after the request was answered), "agent-grant" (an agent's call, by its grant or its session, can't call others),
     * "bad-request", "too-big" (a body over 1 MB), "too-many" (64 calls in one request), "timeout" (no answer in
     * 30 s) and "unserved" (the file's host doesn't take such calls yet: try again later).
     */
    async fetch(file, path, init) {
      const i = init ?? {};
      let request;
      try {
        request = new Request("https://file.invalid/", { method: i.method ?? "GET", headers: i.headers, body: i.body ?? null });
      } catch (e) {
        throw codedError("bad-request", "files.fetch(fileId, path, init): " + (e instanceof Error ? e.message : "an init fetch() would refuse"));
      }
      const headers = {};
      for (const [k, v] of request.headers) headers[k] = v;
      const body = request.body === null ? null : await request.arrayBuffer();
      const r = await platform().fileFetch(current()?.ticket ?? null, String(file), String(path), { method: request.method, headers, body });
      if (!(r instanceof Response)) throw codedError(r.refused, r.message);
      return r;
    },
  });
}

// Every platform call RUNTIME makes, p.<name>, is in packages/host-kit/box-wire.ts PLATFORM_CALLS, or a boxed LiveWorker
// never gets it. fileFetch isn't: its answer is a Response, which a box's JSON can't carry, so env.alto.files is the cloud's alone.
// Nor are changed (#wrote) and refused (sayFull), what the cloud's supervisor alone hears.
function makeAlto(state) {
  const platform = () => {
    if (!state.platform) throw new Error("env.alto is ready once the first request arrives, not in the constructor.");
    return state.platform;
  };
  // In a backend's constructor: every env.alto call that answers with a promise (schedule, cancelSchedule, notify,
  // removeNotification, members, webhookUrl, signUrl, sealKey, profiles, people) waits there until the platform attaches, which the host does
  // before its first call into the backend (app-runner.ts #withFacet; the facet asks for it before a WebSocket event,
  // #whenAttached), and then goes on as anywhere. The rest (identity,
  // instance, caller, blobs, connections, github, host) throw until then. So a constructor may start such a call, as
  // Harvest arms its schedule, but must not hold the object for it: awaited inside ctx.blockConcurrencyWhile, it never
  // answers, since the attach is itself a call into the object and waits for the block to end.
  // The platform waits in a list, never in a promise: a promise's then is the app's to replace, and would be handed it.
  const waiting = [];
  state.attached = () => {
    for (let i = 0; i < waiting.length; i++) waiting[i]();
    waiting.length = 0;
  };
  const later = (f) =>
    state.platform
      ? f(state.platform)
      : new PROMISE((ok, no) =>
          push(waiting, () => {
            try {
              ok(f(state.platform));
            } catch (e) {
              no(e);
            }
          }),
        );
  state.oauth = makeOAuth(state, later);
  const passport = Object.freeze({
    async validate(request) {
      const headers = request?.headers;
      if (!headers || typeof headers.get !== "function") return null;
      // A webhook delivery carries no user, whatever else it says.
      if (headers.get("x-alto-webhook") !== null) return null;
      const stamp = stampOf(headers);
      if (!stamp) return null;
      return {
        // "appos" from before the Alto rename: apps' signed code compares it, so it stays.
        provider: "appos",
        credential: { header: "x-alto-user" },
        sub: stamp.user,
        scopes: [...stamp.roles],
        claims: { app: state.info?.app, roles: [...stamp.roles], ...(stamp.via ? { via: stamp.via } : {}), ...(stamp.agent ? { agent: stamp.agent } : {}), ...(stamp.session ? { session: { id: stamp.session.id } } : {}), ...(stamp.client ? { client: stamp.client } : {}) },
      };
    },
  });
  const { connections, github } = makeConnections(platform);
  const files = makeFiles(platform);
  return Object.freeze({
    /**
     * { app, user, roles }: the app's DID, the verified user this code acts
     * for now, and their roles here (["owner"], ["editor"] or ["viewer"]).
     * The platform issues them; the app decides what each role may do.
     */
    get identity() {
      const info = state.info;
      if (!info) throw new Error("env.alto.identity is ready once the first request arrives.");
      const now = current();
      // Code run for a caller answers as that caller. One with no user the platform vouches for (the open web, a signed
      // URL, a WebSocket event with no person behind it, a webhook delivery, an access change) is nobody, never the
      // owner. Only code no caller started (the constructor, its timers) runs as the owner.
      if (now) return Object.freeze({ app: info.app, user: now.user, roles: Object.freeze([...(now.roles ?? [])]) });
      return Object.freeze({ app: info.app, user: info.owner, roles: Object.freeze(["owner"]) });
    },
    /** { className, name, owner } of this LiveWorker (its key is name). */
    get instance() {
      if (!state.info) throw new Error("env.alto.instance is ready once the first request arrives.");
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
     * serving: { role, app } on the host's own call to the person's home file of this app, as the holder of an OS role
     * (role "ai-gateway"): the app it serves, as the host knows it. via "file" with from: { file } when another file of
     * this app called this one's fetch() as the person whose request it served: that file's LiveWorker id. via "mcp"
     * with session: { id } when an agent session of the person's relayed the call or event stream to the file's MCP
     * server (onMcp): that session's id, the one alto.agents names on the page. client: { name, unverified } on an
     * agent's call, the program it runs in by the name it gave itself ("Claude"), never a person's. Its person and the
     * file's owner may see that name (the Share sheet shows it to them alone); an app shows it to nobody else.
     */
    caller() {
      const c = current();
      if (!c || !c.user) return c;
      // The grant and the connections ticket are the platform's own handles, not the app's to know; the page's origin
      // is env.alto.origins's.
      const { grant: _g, ticket: _t, origin: _o, ...rest } = c;
      return Object.freeze({ ...rest, role: c.roles?.[0] });
    },
    /**
     * The origins whose pages reach this file: the shell's, and, while the app's own call from its page is handled
     * (backend.fetch, backend.connect), that page's, which the platform checked against the app's token. A browser's
     * request or WebSocket that gets here carries one of them as its Origin (a CLI or an agent sends none). For an
     * origin check such as Statewire's allowedOrigins. Every host passes the shell's (nomOS's: its connected shells'
     * origins); undefined only on a host from before that, where an origin check lets no page in.
     */
    get origins() {
      const o = state.info?.origins;
      if (!Array.isArray(o)) return undefined;
      const page = current()?.origin;
      return Object.freeze([...o.filter((s) => typeof s === "string"), ...(page ? [page] : [])]);
    },
    /**
     * The platform's stamp on a request, as a Passport provider (harness-sdk pinboard/passport): validate(request)
     * answers { provider: "appos", credential, sub, scopes, claims: { app, roles, via?, agent?, session?, client? } }, scopes being the roles,
     * or null when no verified user stands behind the request (the open web, whose caller() says web: true; a
     * webhook). It reads the x-alto-* headers the supervisor set, never a token: the platform checked that before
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
        ? later((p) => p.schedule(at, data === undefined ? null : data))
        : later((p) => p.schedule(at, data === undefined ? null : data, options));
    },
    cancelSchedule(id) {
      return later((p) => p.cancelSchedule(id));
    },
    /**
     * notify({ title, body?, user?, key? }): a notice for a user of this instance (the owner by default) in their Alto
     * Inbox, which opens this file when tapped, and pushed to their devices if they allowed the app notifications (an
     * app that lists "notifications" in alto.apis). A newer notice with the same key replaces it.
     */
    notify(message) {
      return later((p) => p.notify(message));
    },
    /** removeNotification({ key, user? }): takes this instance's notice with that key out of the user's Inbox. */
    removeNotification(message) {
      return later((p) =>
        typeof p.removeNotification === "function" ? p.removeNotification(message) : apply(REJECT, PROMISE, [new ERROR("removeNotification(): this host keeps no notifications.")]),
      );
    },
    /** The LiveWorker's owner and members. */
    members() {
      return later((p) => p.members());
    },
    /**
     * Blob storage: this LiveWorker's files (what doesn't belong in its SQLite). Keys are the LiveWorker's own names
     * (letters, digits, . _ -, up to 128). A put is at most 1 MB; larger files are appended part by part, up to
     * 1 GB a blob. get() answers { key, size, type, body } or null. Its stream reads the parts indexed at open
     * and errors with the code "damaged" if a part is missing or the total size differs. Any other error is a read that
     * failed, or a replacement or deletion that took a part it still needed: get(key) again then.
     * list({ after?, limit? }) answers a page of up to 1,000, oldest first. Pass its last blob as after for the next.
     * Undefined on a host without blob storage.
     */
    get blobs() {
      const p = platform();
      // A host with no blob storage offers no blob calls: blobs is then absent, and an app checks for it.
      if (typeof p.blobPut !== "function") return undefined;
      const bytesOf = (v) => (v instanceof ArrayBuffer ? v : ArrayBuffer.isView(v) ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : null);
      return Object.freeze({
        async put(key, bytes, options) {
          // The part cap (BLOB_LIMITS.partBytes) before a copy or a send: the platform never receives more.
          if ((bytes instanceof ArrayBuffer || ArrayBuffer.isView(bytes)) && bytes.byteLength > BLOB_PART_BYTES) {
            throw new Error("too-big: One put is at most 1 MB; append the rest in further parts.");
          }
          const buf = bytesOf(bytes);
          if (!buf) throw new Error("blobs.put(key, bytes): bytes is an ArrayBuffer or a Uint8Array.");
          try {
            return await p.blobPut(key, buf, options ?? {});
          } catch (e) {
            if (e instanceof Error && e.message.startsWith("full: ")) sayFull(state, e.message.startsWith("full: The Alto storage") ? "owner" : "file", true);
            throw e;
          }
        },
        head: async (key) => (typeof key === "string" ? p.blobHead(key) : null),
        async get(key) {
          if (typeof key !== "string") return null;
          const opened = await p.blobHead({ read: key });
          if (!opened) return null;
          const { version, ...info } = opened;
          const read = { read: key, version };
          let n = 0;
          let size = 0;
          const body = new ReadableStream({
            async pull(controller) {
              let part;
              if (n < info.parts) {
                part = await p.blobPart(read, n++);
                if (!part) throw codedError("damaged", "An attachment part is missing. Restore it and try again.");
                size += part.byteLength;
              }
              const done = n >= info.parts;
              if (size > info.size || (done && size !== info.size)) {
                throw codedError("damaged", "The attachment doesn't match its recorded size. Restore it and try again.");
              }
              if (part) controller.enqueue(new Uint8Array(part));
              if (done) controller.close();
            },
          });
          return { ...info, body };
        },
        delete: (key) => p.blobDelete(key),
        // One page, oldest first: list({ after: <the last blob of a page>, limit }) for the next (workers/cloud/files/storage/blobs.ts).
        list: (options) => p.blobList(options ?? {}),
      });
    },
    /**
     * The host's own services for this app, by name: host.call(name, payload) answers the host's JSON. For what
     * only one host has (the personal host's own records). Undefined where the host offers none (the cloud
     * offers Mint's, to the Mint app alone), so an app checks for it. A host that offers calls attaches with info.hostCalls: true and
     * answers platform.hostCall(name, payload).
     */
    get host() {
      if (!state.info?.hostCalls) return undefined;
      const p = platform();
      if (typeof p.hostCall !== "function") return undefined;
      // The caller's ticket goes too (a host acts for whoever's request this is, as with connections). A host that
      // attaches with hostCalls: "answers" (the cloud: Mint, workers/cloud/apps/publishing/mint.ts) answers { ok } or { refused }, since
      // an error's code doesn't cross RPC: a refusal is thrown here with its code.
      const answers = state.info.hostCalls === "answers";
      return Object.freeze({
        call: (name, payload) => {
          if (typeof name !== "string" || !name) throw new Error("host.call(name, payload): name is a string.");
          const r = p.hostCall(name, payload === undefined ? null : payload, current()?.ticket ?? null);
          if (!answers) return r;
          return Promise.resolve(r).then((a) => {
            if (a && a.refused) throw codedError(a.refused.code, a.refused.message);
            return a ? a.ok : a;
          });
        },
      });
    },
    /**
     * The person's accounts at other services through Alto, for an app whose manifest declares alto.connections:
     * list() and fetch(id, url, init), with a token or key the app never sees.
     * Undefined on a host without the service.
     */
    get connections() {
      const p = platform();
      return typeof p.connections === "function" ? connections : undefined;
    },
    /**
     * The person's GitHub: fetch(path, init) and permission(owner, repo), through the
     * "github" connection. Undefined on a host without the service.
     */
    get github() {
      const p = platform();
      return typeof p.connections === "function" ? github : undefined;
    },
    /**
     * Other files of this app, as the person this request runs for: fetch(fileId, path, init) reaches that file's
     * fetch() and answers its Response (an app that lists "file-fetch" in alto.apis). The file sees
     * caller().via "file" and caller().from.file, this file's id; it lets the person in as for their own call (not a
     * member there: its 403 "not-member"), at most at the role this request has. A call reaches only fetch(): never
     * the platform's calls, /mcp or a WebSocket ("file-fetch-only"). At most 3 files deep ("file-depth") and never back
     * to a file the request passed through ("file-loop"), both answered as 409 by that file. 6 calls of one request run
     * at once (the rest wait), 64 in all; an Idempotency-Key header goes through, for sending a write again after a
     * 503. Undefined on a host without it (only the cloud has it).
     */
    get files() {
      const p = platform();
      return typeof p.fileFetch === "function" ? files : undefined;
    },
    /**
     * A public URL that delivers a POST to this LiveWorker's onWebhook(request): for services that can only call a
     * URL (GitHub). Whoever has the URL reaches onWebhook, so the handler must check the sender (a signature).
     */
    webhookUrl() {
      return later((p) => p.webhookUrl());
    },
    /**
     * Experimental. Host-owned sign-in for the provider the client definition describes (OAuthClient in
     * @alto-os/sdk, the same object the page passes to liveWorker.oauth()): token() is a fresh access token for
     * the file's sign-in, refreshed as needed, or undefined while it isn't signed in. The runtime made the sign-in and
     * redeemed its code; the app never holds a code, a verifier or a refresh token.
     */
    oauth(client) {
      return state.oauth.client(client);
    },
    /**
     * Experimental. This app's own sealing key on this host: 32 bytes, base64url, for sealing what the backend keeps
     * that must not be readable at rest (a person's own OAuth client secret, tokens) when its publisher set no key of
     * its own. The host derives it from its own master secret and the app's DID (and, on a host with many people, the
     * file's owner): the same on every start, never another app's. Undefined on a host that gives none.
     */
    sealKey() {
      return later(async (p) => (typeof p.sealKey === "function" ? (await p.sealKey()) ?? undefined : undefined));
    },
    /**
     * A URL of path under this file's address ("/pkg.tgz") that a program (curl, npm, another server) can GET and HEAD with
     * no sign-in until it expires: { ttlSeconds } from 1 to 3600, 900 by default. Not for a browser: in the cloud, opening it
     * shows Alto's own page and a page's fetch is refused (403 "browser"). For a person's download the app's page
     * fetches the file (liveWorker.fetch) and saves it. The request arrives as nobody:
     * caller() { roles: [], signed: true }. Undefined while the file has no address, and on a host without addresses.
     */
    signUrl(path, options) {
      return later(async (p) => (typeof p.signUrl === "function" ? (await p.signUrl(path, options === undefined ? null : options)) ?? undefined : undefined));
    },
    /**
     * The owner and members as [{ id, role, name?, image? }]: who they are to
     * show (a display name and an avatar URL from their assistant-ui account).
     * A member who never signed in to Alto has only id and role. No email.
     */
    profiles() {
      return later((p) => p.profiles());
    },
    /**
     * profiles() plus everyone who held a role in this LiveWorker once, with role null: [{ id, role, name?, image? }].
     * For names of past authors. A host that keeps no such list answers profiles().
     */
    people() {
      return later((p) => (typeof p.people === "function" ? p.people() : p.profiles()));
    },
  });
}

/**
 * Where the platform's own methods find what they call on the runtime's objects (ctx, its storage, SQL, a cursor):
 * each a getter or a function read from a prototype the first time a backend starts. Never a value read off an object:
 * those are read off each object as it's used (read), so no object answers with another's storage. Every record has a
 * null prototype and is read with hasOwn, so nothing an app puts on Object.prototype (a get, a value) is taken as one.
 */
let REAL = null;
function method(o, name) {
  for (let p = getPrototypeOf(o); p !== null; p = getPrototypeOf(p)) {
    const d = getOwnPropertyDescriptor(p, name);
    if (d) return hasOwn(d, "get") ? { __proto__: null, get: d.get } : { __proto__: null, value: d.value };
  }
  return { __proto__: null };
}
/** o's name as m (method) says: its own property if it has one (the runtime's own objects, which app code never holds), else the prototype's. */
function read(m, o, name) {
  if (hasOwn(o, name)) {
    const d = getOwnPropertyDescriptor(o, name);
    return hasOwn(d, "get") ? (typeof d.get === "function" ? apply(d.get, o, []) : undefined) : d.value;
  }
  if (hasOwn(m, "get")) return typeof m.get === "function" ? apply(m.get, o, []) : undefined;
  return hasOwn(m, "value") ? m.value : undefined;
}
/** o's method name (as REAL[key] found it) called with args. */
const call = (key, o, name, args) => apply(read(REAL[key], o, name), o, args);
const starts = (s, p) => typeof s === "string" && apply(STARTS_WITH, s, [p]);
const after = (s, p) => apply(SLICE, s, [p.length]);
/** o's own k, never one app code put on a prototype. */
const own = (o, k) => {
  if (o === null || (typeof o !== "object" && typeof o !== "function") || !hasOwn(o, k)) return undefined;
  const d = getOwnPropertyDescriptor(o, k);
  return hasOwn(d, "value") ? d.value : undefined;
};
/** What an app answered, without the mark that says none of its code ran (UNATTACHED): that is the platform's alone to say, never another server's whose answer the app passes on. */
const ran = (answer) => {
  if (!ATTACH_FIRST) return answer;
  if (answer instanceof Response) {
    if (!answer.headers.has(UNATTACHED_HEADER)) return answer;
    const headers = new Headers(answer.headers);
    headers.delete(UNATTACHED_HEADER);
    if (answer.status === 101) return new Response(null, { status: 101, headers, webSocket: answer.webSocket });
    return new Response(answer.body, { status: answer.status, statusText: answer.statusText, headers });
  }
  if (own(answer, UNATTACHED) !== true) return answer;
  const { [UNATTACHED]: _, ...rest } = answer;
  return rest;
};
/** A copy of array a's strings with no prototype: JSON_STRINGIFY finds no toJSON on it. */
const copy = (a) => {
  const out = [];
  if (IS_ARRAY(a)) for (let i = 0; i < a.length; i++) if (typeof own(a, i) === "string") push(out, own(a, i));
  setPrototypeOf(out, null);
  return out;
};
/** Header name of the platform's own Request, with Request's and Headers' getters as they were before app code ran. */
const header = (request, name) => apply(HEADERS_GET, apply(REQUEST_HEADERS, request, []), [name]);
/** Puts v at the end of the platform's own array a, past any setter app code put on Array.prototype's indexes. */
const push = (a, v) => defineProperty(a, a.length, { __proto__: null, value: v, writable: true, enumerable: true, configurable: true });
function realOf(ctx) {
  if (REAL) return REAL;
  const storageM = method(ctx, "storage");
  const storage = read(storageM, ctx, "storage");
  const sqlM = method(storage, "sql");
  const sql = read(sqlM, storage, "sql");
  const execM = method(sql, "exec");
  REAL = {
    __proto__: null,
    storage: storageM,
    sql: sqlM,
    size: method(sql, "databaseSize"),
    exec: execM,
    one: method(apply(read(execM, sql, "exec"), sql, ["SELECT 1"]), "one"),
    kv: method(storage, "kv"),
    getWebSockets: method(ctx, "getWebSockets"),
    getTags: method(ctx, "getTags"),
    accept: method(ctx, "acceptWebSocket"),
    abort: method(ctx, "abort"),
  };
  return REAL;
}

/** Closes ws, whose token has run out: its page or program connects again with a new one, which only a sign-in that still stands gets. */
function expire(ws) {
  try {
    apply(WS_CLOSE, ws, [4401, "token expired"]);
    socketEnded();
  } catch {}
}
/** Tells the supervisor that the platform ended a socket here, before its page answers (#tellOpen). */
let socketEnded = () => {};
// A socket the app accepts itself ends with the token it was opened with, whenever it is accepted. It keeps the file in
// memory while it is open, so a timer costs nothing until then, and goes once it has closed (as its own state says: the app
// can dispatch a close event itself).
onAccepted((ws, inAccept) => {
  const until = own(inAccept(current), "until");
  if (!until) return;
  const timer = apply(SET_TIMEOUT, globalThis, [() => expire(ws), until - DATE_NOW()]);
  apply(WS_LISTEN, ws, ["close", () => apply(WS_STATE, ws, []) !== 1 && apply(CLEAR_TIMEOUT, globalThis, [timer])]);
});

// A socket's person, as the platform tagged it at accept: who opened it, their roles, how (via), which agent, and until
// when the token they opened it with is taken (epoch ms).
// The platform's tags keep "appos." from before the Alto rename: hibernated sockets hold them.
const CALLER_TAG = "appos.caller:";
/** Why a facet ends itself: its calls are answered as cut off, and made again (runner-reset.ts FACET_RESTARTED). */
const FACET_AGAIN = __FACET_AGAIN__;
/** How often the supervisor hears that WebSocket messages keep changing the file (#wrote). */
const TELL_CHANGED_MS = 30_000;
/** The same in a guest's draft, whose limit depends on what their others hold. */
const TELL_GUEST_MS = 5_000;
const GUEST_BURST_ROWS = 250;
const GUEST_BURST_MESSAGES = 2_000;
const GUEST_SPARE_ROWS = __GUEST_SPARE_ROWS__;
/** What the facet before this one had been billed as it ended itself in the middle of a command (state.undo). This isolate is one file's alone, and outlives its facets. */
let overran;
/** How long an attached facet runs its WebSockets' events before it asks its supervisor again whether it may (#whenAttached). */
const ASK_MS = 60_000;
/** How long a facet's prop room is good for once its host gave it: less than the 10 s a facet is idle before it hibernates. */
const ROOM_MS = 8_000;

/**
 * The class the runtime makes a backend's object of. That object is the platform's: app code never holds it, so the
 * supervisor's calls (__altoSize, __altoCloseUser, …) reach the platform's code with the platform's state, whatever
 * app code does to its own object or prototypes. The app's class is made apart (#app), with a sealed ctx, and each of
 * its handlers is called on it.
 */
function wrap(Base, name) {
  if (typeof Base !== "function") {
    throw new Error("The backend's main module does not export class " + name + ".");
  }
  reparent(Base);
  const Platform = class extends DurableObject {
    #ctx;
    #state = { platform: null, info: null };
    #app;
    constructor(ctx, env) {
      super(ctx, env);
      this.#ctx = ctx;
      realOf(ctx);
      const state = this.#state;
      state.env = env;
      socketEnded = () => this.#tellOpen();
      // What it was given is used up: its supervisor hears it at once.
      state.short = () => {
        const p = state.platform;
        const now = DATE_NOW();
        if (!p || typeof p.short !== "function" || now - (state.shortAt ?? 0) < 100) return;
        state.shortAt = now;
        p.short(state.billed ?? 0, state.nth).catch(() => {});
      };
      // In the middle of a command: all of it goes, and this facet with it. Nothing it says now would get out: the next
      // facet tells the supervisor, as it is attached (__altoAttach).
      state.undo = () => {
        overran = state.billed ?? 0;
        call("abort", ctx, "abort", [new ERROR(FACET_AGAIN)]);
      };
      state.sql = () => this.#sql();
      // Hibernatable WebSockets carry their person, in tags only the platform writes (an app's own appos.* tags are
      // dropped), so __altoCloseUser and __altoCloseGrant find them and their events run as that person (#socket).
      // workerd keeps them with the socket through hibernation: the platform's record of who opened it. A socket is
      // accepted only inside a call the platform made (a request, an RPC: not the constructor or what it started), and
      // only once its tags read back as written.
      const accept = (ws, tags) => {
        const store = current();
        if (!store) throw new ERROR("alto: a WebSocket is accepted while a request runs, in its fetch().");
        const user = own(store, "user");
        const grant = own(store, "grant");
        const all = [];
        if (IS_ARRAY(tags)) for (let i = 0; i < tags.length; i++) if (!starts(tags[i], "appos.")) push(all, tags[i]);
        if (typeof user === "string" && user) {
          push(all, "appos.user:" + user);
          const roles = own(store, "roles");
          const via = own(store, "via");
          const agent = own(store, "agent");
          const who = { __proto__: null, user, roles: copy(roles) };
          if (via) who.via = via;
          if (agent) who.agent = agent;
          const until = own(store, "until");
          if (until) who.until = until;
          push(all, CALLER_TAG + JSON_STRINGIFY(who));
        }
        if (typeof grant === "string" && grant) push(all, "appos.grant:" + grant);
        const r = call("accept", ctx, "acceptWebSocket", [ws, all]);
        // The tags as workerd keeps them: a socket with a person and no tag of them would outlive their access.
        if (typeof user === "string" && user) {
          const kept = call("getTags", ctx, "getTags", [ws]);
          let found = false;
          for (let i = 0; i < kept.length; i++) if (kept[i] === "appos.user:" + user) found = true;
          if (!found) {
            try {
              apply(WS_CLOSE, ws, [1011, "untagged"]);
            } catch {}
            throw new ERROR("alto: the WebSocket's person wasn't kept with it.");
          }
        }
        return r;
      };
      let sealed;
      if (STORAGE_BYTES !== null) {
        // An update has room of its own, its host's to say: for the new build's constructor (the prop room) and for
        // onUpgrade (__altoUpgrade). It may copy a large table: cut off half way, it would fail at every try, and no
        // call gets in before it is done, a delete that makes room included. The prop is for the start it was given for:
        // a facet that hibernated and that the runtime starts again on its own, for a WebSocket's message, still has it.
        const room = own(ctx.props, "room");
        state.room = typeof room === "number" && DATE_NOW() - own(ctx.props, "at") < ROOM_MS ? room : 0;
        // A guest's draft: the rows its constructor may write, before anything can be told (__altoAttach).
        state.may = own(ctx.props, "may");
        state.need = own(ctx.props, "need");
        state.upgrades = 0;
        sealed = sealCtx(ctx, accept, () => state.room || STORAGE_BYTES, () => (state.room ? undefined : state.full), (what) => {
          const store = current();
          return (bytes) => sayFull(state, what, false, store, bytes);
        }, () => (state.room ? undefined : state.most), {
          // A guest's draft writes only what it was given (workers/cloud/files/guests/guest-id.ts GUEST_COST): may, the rows Cloudflare
          // bills since this facet started. A page's command begins by writing down its number (@alto-os/sdk's
          // statewire-serve.ts): there it is let in, if what the largest command on this board writes is left, or refused
          // whole. One that needs more than that all the same ends the facet with nothing of it kept: what a turn wrote is
          // stored as it ends. Its page comes back and sends it again, and by then more is given.
          before: (query) => {
            if (state.may === undefined || state.room) return;
            if (typeof query === "string" && matches(COMMAND_ROW, query)) {
              if ((state.billed ?? 0) + state.need > state.may) {
                state.short();
                throw new ERROR(GUEST_FAST);
              }
            // A page that comes to read writes a few rows too, before any command.
            } else if ((state.billed ?? 0) >= state.may + GUEST_SPARE_ROWS) {
              state.undo();
              throw new ERROR(GUEST_FAST);
            }
          },
          after: (rows) => (state.billed = (state.billed ?? 0) + rows),
        });
      } else {
        // A host without a quota (app-stub, a host-kit host that sets none) still seals storage, for its rewind alone.
        const storage = seal(read(REAL.storage, ctx, "storage"), { ...NO_REWIND, ...NO_ALARM }, forward);
        sealed = seal(ctx, { __proto__: null, storage: { get: () => storage }, acceptWebSocket: accept }, forward);
      }
      // The link to the supervisor's attach (ATTACHER) is the platform's: the app's class gets the env without it.
      state.attacher = own(env, ATTACHER);
      const appEnv = { ...env };
      delete appEnv[ATTACHER];
      unsealing = { real: ctx, sealed };
      try {
        // env.alto, and the same object as env["appos"] for builds from before the rename (their signed code names it).
        const alto = makeAlto(state);
        this.#app = construct(Base, [sealed, { ...appEnv, alto, appos: alto }]);
      } finally {
        unsealing = null;
      }
    }
    /** Whether a call here is answered UNATTACHED: the host attaches first and hasn't attached this one. */
    #unattached() {
      return ATTACH_FIRST && !this.#state.platform;
    }
    /**
     * Runs go, the app's handler for an event that reaches the facet without its supervisor (a hibernated WebSocket's),
     * once the supervisor (ATTACHER) said it may: asked when nothing is attached, as in a facet the runtime started
     * again on its own (it attaches it, so env.alto works in the handler as in any other), and ASK_MS after the last
     * ask. Told no (the file is in Trash, its build's key revoked), go never runs. Events that come meanwhile wait for
     * the same ask, in order. If the ask fails (a supervisor on a build without it, during a deploy or after a revert)
     * or the host gives no link, the handler runs as it is: env.alto's promise calls wait for the next attach.
     */
    #whenAttached(go) {
      const state = this.#state;
      if (!state.attaching) {
        if (!state.attacher || (!this.#unattached() && DATE_NOW() - state.asked < ASK_MS)) return go();
        state.attaching = this.#askAttach();
      }
      return this.#after(state.attaching, go);
    }
    async #after(attaching, go) {
      return (await attaching) === false ? undefined : go();
    }
    async #askAttach() {
      try {
        const may = await this.#state.attacher.attach();
        if (may !== false) this.#state.asked = DATE_NOW();
        return may;
      } catch {
      } finally {
        this.#state.attaching = null;
      }
    }
    /**
     * Someone's access changed ({ type: "granted" | "role" | "revoked" | "left", user, role?, was?, rev, at }): the
     * app's onAccess(event) runs, with no caller. Throwing keeps the event queued: the platform tries again before the
     * next request. Their WebSockets were closed already (__altoCloseUser), whatever onAccess does.
     */
    async __altoAccess(event) {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      const app = this.#app;
      if (typeof app.onAccess === "function") await run({ user: undefined, roles: [], access: true }, () => app.onAccess(event));
      return true;
    }
    /**
     * An agent session that had this file open ended ({ session, at }: its id, as alto.agents names it): the app's
     * onSessionEnded(event) runs, with no caller. Throwing, or not done in 10 s, keeps the event queued, for 5 tries in all.
     */
    async __altoSessionEnded(event) {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      const app = this.#app;
      if (typeof app.onSessionEnded === "function") await run({ user: undefined, roles: [], sessionEnded: true }, () => app.onSessionEnded(event));
      return true;
    }
    /** An agent of a session this file started ended a turn ({ session, turn, at, status }): the app's onTurnEnded(event) runs, as onSessionEnded does, and before that session's end. */
    async __altoTurnEnded(event) {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      const app = this.#app;
      if (typeof app.onTurnEnded === "function") await run({ user: undefined, roles: [], sessionEnded: true }, () => app.onTurnEnded(event));
      return true;
    }
    /**
     * Closes (4403) the hibernatable WebSockets tagged appos.<name>:<value>, and the ones the app accepted itself
     * (server.accept()) in a call whose caller's <name> is <value>.
     */
    #close(name, value, reason) {
      const tagged = call("getWebSockets", this.#ctx, "getWebSockets", ["appos." + name + ":" + value]);
      const list = [];
      for (let i = 0; i < tagged.length; i++) push(list, tagged[i]);
      const accepted = acceptedSockets();
      for (let i = 0; i < accepted.length; i++) {
        const ws = own(accepted[i], 0);
        const inAccept = own(accepted[i], 1);
        if (own(inAccept(current), name) === value) push(list, ws);
      }
      let n = 0;
      for (let i = 0; i < list.length; i++) {
        try {
          apply(WS_CLOSE, list[i], [4403, reason]);
          n++;
        } catch {}
      }
      this.#tellOpen();
      return n;
    }
    /** Someone lost access or their role changed: the WebSockets they opened close (4403), each let in under the old one. */
    __altoCloseUser(user) {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      return typeof user === "string" && user ? this.#close("user", user, "access changed") : 0;
    }
    /** An agent's grant was revoked: the WebSockets it opened close (4403). Its person's others stay. */
    __altoCloseGrant(grant) {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      return typeof grant === "string" && matches(GRANT_RE, grant) ? this.#close("grant", grant, "access revoked") : 0;
    }
    /**
     * Closes (4401) each hibernatable WebSocket whose token has run out. Answers when the next one's does, for the
     * supervisor to call again then (a timer here would keep the file from hibernating), or null. Those the app accepted
     * itself have a timer each (onAccepted).
     */
    __altoCloseExpired() {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      const now = DATE_NOW();
      let next = null;
      const sockets = call("getWebSockets", this.#ctx, "getWebSockets", []);
      for (let i = 0; i < sockets.length; i++) {
        const until = own(this.#who(sockets[i]).who, "until");
        if (typeof until !== "number" || apply(WS_STATE, sockets[i], []) !== 1) continue;
        if (until <= now) expire(sockets[i]);
        else if (next === null || until < next) next = until;
      }
      return next;
    }
    /**
     * After a WebSocket's message: rows written since the last look are a change to the file, which no request tells the
     * supervisor of. It hears so (platform.changed) at once, then at most every TELL_CHANGED_MS while they go on.
     */
    #wrote() {
      const state = this.#state;
      const n = this.__altoWrites();
      const guest = state.most !== undefined;
      // A guest's messages cost their draft too (workers/cloud/files/guests/guest-id.ts GUEST_COST), and many rows at once are told at once.
      state.heard = (state.heard ?? 0) + 1;
      const burst = guest && ((state.billed ?? 0) - (state.toldBilled ?? 0) >= GUEST_BURST_ROWS || state.heard - (state.toldHeard ?? 0) >= GUEST_BURST_MESSAGES);
      if (n === state.writes && !burst) return;
      state.writes = n;
      if (state.telling && !burst) return;
      const tell = () => {
        state.telling = false;
        state.told = Date.now();
        state.toldHeard = state.heard;
        state.toldBilled = state.billed;
        const p = state.platform;
        if (p && typeof p.changed === "function") p.changed(state.writes, state.heard, state.billed, state.nth).catch(() => {});
      };
      const wait = (state.told ?? 0) + (guest ? TELL_GUEST_MS : TELL_CHANGED_MS) - Date.now();
      if (wait <= 0 || burst) return tell();
      state.telling = true;
      setTimeout(tell, wait);
    }
    /** Hears the messages of the sockets the app accepted itself while it answered the request store is of. */
    #hear(store) {
      this.#state.writes = this.__altoWrites();
      const accepted = acceptedSockets();
      for (let i = 0; i < accepted.length; i++) {
        const inAccept = own(accepted[i], 1);
        if (inAccept(current) !== store) continue;
        const ws = own(accepted[i], 0);
        apply(WS_LISTEN, ws, ["message", () => this.#wrote()]);
        apply(WS_LISTEN, ws, ["close", () => this.#tellOpen()]);
        apply(WS_LISTEN, ws, ["error", () => this.#tellOpen()]);
      }
      this.#tellOpen();
    }
    /** Tells the supervisor of a guest's draft how many sockets the app has open that it accepted itself. They keep this facet awake: one that ends with any open wasn't idle (app-runner.ts #guestAttached). */
    #tellOpen() {
      const state = this.#state;
      const p = state.platform;
      if (state.most === undefined || !p || typeof p.open !== "function") return;
      const accepted = acceptedSockets();
      let n = 0;
      for (let i = 0; i < accepted.length; i++) if (apply(WS_STATE, own(accepted[i], 0), []) === 1) n++;
      if (n === (state.openTold ?? 0)) return;
      state.openTold = n;
      p.open(n, state.nth).catch(() => {});
    }
    // A hibernated WebSocket's events run as the person who opened it, never as nobody's default (the owner).
    async webSocketMessage(ws, message) {
      this.#state.writes ??= this.__altoWrites();
      try {
        return await this.#socket("webSocketMessage", ws, [ws, message]);
      } finally {
        this.#wrote();
      }
    }
    webSocketClose(ws, code, reason, wasClean) {
      return this.#socket("webSocketClose", ws, [ws, code, reason, wasClean]);
    }
    webSocketError(ws, error) {
      return this.#socket("webSocketError", ws, [ws, error]);
    }
    /** What the platform tagged a hibernatable WebSocket with at accept: its person (CALLER_TAG) and their agent's grant. */
    #who(ws) {
      let tags = [];
      try {
        tags = call("getTags", this.#ctx, "getTags", [ws]) ?? [];
      } catch {}
      let who;
      let grant;
      for (let i = 0; i < tags.length; i++) {
        if (starts(tags[i], CALLER_TAG)) {
          try {
            who = JSON_PARSE(after(tags[i], CALLER_TAG));
          } catch {}
        } else if (starts(tags[i], "appos.grant:")) grant = after(tags[i], "appos.grant:");
      }
      return { who, grant };
    }
    #socket(name, ws, args) {
      // Closed here already (#close): what its other side still sends isn't heard (as inContext in alto-prims.js).
      if (name === "webSocketMessage" && apply(WS_STATE, ws, []) !== 1) return undefined;
      const app = this.#app;
      const fn = app[name];
      if (typeof fn !== "function") return undefined;
      const { who, grant } = this.#who(ws);
      const store =
        who && typeof who.user === "string" && who.user
          ? {
              user: who.user,
              roles: IS_ARRAY(who.roles) ? who.roles : [],
              ...(VIAS.has(who.via) ? { via: who.via } : {}),
              ...agentOf(who.agent),
              ...(grant && matches(GRANT_RE, grant) ? { grant } : {}),
            }
          : { user: undefined, roles: [], socket: true };
      return this.#whenAttached(() => run(store, () => apply(fn, app, args)));
    }
    __altoAttach(platform, info) {
      // The first call here, so the constructor and what it blocked on are done, and its room with them.
      if (!this.#state.upgrades) this.#state.room = 0;
      this.#state.platform = platform;
      this.#state.info = info;
      this.#state.full = own(info, "full");
      this.#state.most = own(info, "most");
      // A supervisor that slept attaches this same facet again: it goes on counting, and with what it was told it may write.
      if (this.#state.nth === undefined) {
        this.#state.may = own(info, "may");
        this.#state.need = own(info, "need");
        this.#state.nth = own(info, "nth");
      }
      this.#state.asked = DATE_NOW();
      this.#state.attached?.();
      const rows = overran;
      overran = undefined;
      return this.#state.most === undefined ? true : { counts: this.#counts(), overran: rows };
    }
    // Why the file may not grow past SMALL_BYTES now (its owner's storage is full), or undefined once it may again.
    __altoFull(why) {
      this.#state.full = why;
    }
    // How big a guest's draft may be now, with what their others hold.
    __altoMost(bytes) {
      this.#state.most = bytes;
    }
    // The rows a guest's draft may write in all since this facet started, and what has to be left for a command to begin.
    __altoMay(may, need) {
      this.#state.may = may;
      this.#state.need = need;
    }
    // Whether a WebSocket is open here.
    __altoOpen() {
      const sockets = call("getWebSockets", this.#ctx, "getWebSockets", []);
      for (let i = 0; i < sockets.length; i++) if (apply(WS_STATE, sockets[i], []) === 1) return true;
      const accepted = acceptedSockets();
      for (let i = 0; i < accepted.length; i++) if (apply(WS_STATE, own(accepted[i], 0), []) === 1) return true;
      return false;
    }
    async fetch(request) {
      if (this.#unattached()) return new Response(UNATTACHED, { status: 503, headers: { [UNATTACHED_HEADER]: "1" } });
      return ran(await this.#fetch(request));
    }
    #fetch(request) {
      const app = this.#app;
      // A webhook delivery (the supervisor's own header; it strips x-alto-* from everything else): no user
      // stands behind it, so onWebhook runs with no caller and no roles, and checks the sender itself.
      const hs = apply(REQUEST_HEADERS, request, []);
      if (header(request, "x-alto-webhook") === "1") {
        if (typeof app.onWebhook !== "function") return new Response("This backend takes no webhooks.", { status: 404 });
        const headers = new Headers(request.headers);
        headers.delete("x-alto-webhook");
        const clean = new Request(request, { headers });
        return run({ user: undefined, roles: [], webhook: true }, () => app.onWebhook(clean));
      }
      const stamp = stampOf(hs);
      // The connections ticket is taken off the request handed to the app (env.alto.connections sends it).
      if (header(request, "x-alto-ticket") !== null) {
        const headers = new Headers(request.headers);
        headers.delete("x-alto-ticket");
        request = new Request(request, { headers });
      }
      // The file's MCP server (alto.mcp): the platform's /mcp reaches onMcp(request), never
      // fetch(), and only with a caller the platform verified. The supervisor refuses it for a build that doesn't
      // declare alto.mcp, and every other spelling of the segment (/MCP, /mcp/x) before it gets here.
      if (new URL(request.url).pathname === "/mcp") {
        if (typeof app.onMcp !== "function") return Response.json({ error: "no-onmcp", message: "This backend has no onMcp(request)." }, { status: 404 });
        if (!stamp) return Response.json({ error: "signed-out", message: "Sign in through Alto." }, { status: 401 });
        return run(stamp, () => app.onMcp(request));
      }
      const handler = app.fetch;
      if (typeof handler !== "function") return new Response("This backend has no fetch handler.", { status: 501 });
      // A GET or HEAD at a URL this LiveWorker signed (the supervisor's own header): no user.
      if (header(request, "x-alto-signed") === "1" && !stamp) {
        const headers = new Headers(request.headers);
        headers.delete("x-alto-signed");
        return run({ user: undefined, roles: [], signed: true }, () => apply(handler, app, [new Request(request, { headers })]));
      }
      // No x-alto-user (the supervisor strips every x-alto-* a client sent): a request from the open web, to a file
      // its owner opened. Nobody the platform vouches for: the app checks it.
      const store = stamp ?? { user: undefined, roles: [], web: true };
      const answer = run(store, () => apply(handler, app, [request]));
      if (header(request, "upgrade") === null) return answer;
      return this.#after(answer, () => {
        this.#hear(store);
        return answer;
      });
    }
    async __altoRpc(method, args, caller) {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      const { user, roles, via, agent, ticket } = caller ?? {};
      if (typeof method !== "string" || method.startsWith("_") || RESERVED.has(method)) {
        return freeze({ [NO_METHOD]: "Method " + method + " can't be called." });
      }
      const app = this.#app;
      let proto = getPrototypeOf(app);
      let fn;
      while (proto && proto !== OBJECT_PROTO && !fn) {
        const d = getOwnPropertyDescriptor(proto, method);
        if (d && typeof d.value === "function") fn = d.value;
        proto = getPrototypeOf(proto);
      }
      if (!fn) return freeze({ [NO_METHOD]: "No method " + method + "." });
      return ran(
        await run(
          { user, roles: Array.isArray(roles) ? roles : [], ...(VIAS.has(via) ? { via } : {}), ...agentOf(agent), ...(typeof ticket === "string" && matches(TICKET_RE, ticket) ? { ticket } : {}) },
          () => apply(fn, app, Array.isArray(args) ? args : []),
        ),
      );
    }
    async __altoScheduled(id, data, info) {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      const app = this.#app;
      if (typeof app.onSchedule !== "function") return false;
      const attempt = info?.attempt ?? 1;
      await run({ user: this.#state.info?.owner, roles: ["owner"], scheduled: id }, () => app.onSchedule(data, { id, attempt }));
      return true;
    }
    async __altoUpgrade(from, to, room) {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      const app = this.#app;
      const state = this.#state;
      state.upgrades++;
      state.room = typeof room === "number" ? room : 0;
      try {
        if (typeof app.onUpgrade === "function") await app.onUpgrade(from, to);
      } finally {
        if (!--state.upgrades) state.room = 0;
      }
      return true;
    }
    /**
     * Host-owned sign-in's calls from the supervisor (oauth-signin.ts): op "state", "start" ({ state, redirectUri }) and
     * "sign-out" for the client definition def, and "finish" ({ state, code } or { state, error }). No app code runs.
     */
    async __altoOAuth(op, def, input) {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      return this.#state.oauth.op(op, def, input ?? {});
    }
    // This object's own storage, each time: never one read once for every object in the isolate.
    #sql() {
      const storage = read(REAL.storage, this.#ctx, "storage");
      return read(REAL.sql, storage, "sql");
    }
    // Answers UNATTACHED as the calls that run app code do: a streamed request body goes into the facet only after
    // this call found it attached (worker.ts #streamIn), since that body can't be sent twice.
    __altoSize() {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      return read(REAL.size, this.#sql(), "databaseSize");
    }
    // The rows written since this facet started (SQLite's total_changes(), the KV API's too): when it goes up, the
    // file changed. Reads leave it.
    __altoWrites() {
      const sql = this.#sql();
      const cursor = call("exec", sql, "exec", ["SELECT total_changes() AS n"]);
      return own(call("one", cursor, "one", []), "n");
    }
    // The same in a guest's draft, and the rows Cloudflare bills for them (workers/cloud/files/guests/guest-id.ts GUEST_COST).
    __altoBilled() {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      return this.#counts();
    }
    #counts() {
      return [this.#state.nth, this.__altoWrites(), this.#state.heard ?? 0, this.#state.billed ?? 0];
    }
    // Whether nothing was ever put in this file, and no WebSocket is open on it. Every table is empty, and so is the KV
    // store, but for what @alto-os/sdk/statewire writes as a page attaches: its client's row, whose lanes stay {} until
    // the page's first command, and the events' epoch. A row that was added and deleted again shows in those lanes, in
    // an event, or in sqlite_sequence. An app that keeps rows of its own from its start is never blank.
    __altoBlank() {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      if (this.__altoOpen()) return false;
      const kv = read(REAL.kv, read(REAL.storage, this.#ctx, "storage"), "kv");
      if (!kv) return false;
      for (const _ of kv.list({ limit: 1 })) return false;
      const sql = this.#sql();
      const one = (query, ...args) => call("one", call("exec", sql, "exec", [query, ...args]), "one", []);
      const tables = "FROM sqlite_master WHERE type = 'table' AND substr(name, 1, 4) <> '_cf_'";
      const n = own(one("SELECT count(*) AS n " + tables), "n");
      for (let i = 0; i < n; i++) {
        const rows = own(one("SELECT printf('SELECT count(*) AS n FROM \"%w\"', name) || CASE name WHEN 'statewire_clients' THEN ' WHERE lanes <> ''{}''' WHEN 'mcp_events_kept' THEN ' WHERE key <> ''epoch''' ELSE '' END AS q " + tables + " ORDER BY name LIMIT 1 OFFSET ?", i), "q");
        if (own(one(rows), "n") !== 0) return false;
      }
      return true;
    }
  };
  // The platform's methods stay its own: app code that imports alto.js gets this class, not a way to change it.
  freeze(Platform.prototype);
  freeze(Platform);
  return Platform;
}

__EXPORTS__
`;

/**
 * Source of alto-prims.js: the built-ins the platform's code calls with the runtime's own objects, as they are before
 * app.js runs (alto.js imports it first). App code may replace a global, but never sees what the platform hands these.
 * app.js can import this module too, so nothing it exports is a capability: only built-ins any code has.
 */
const PRIMS = String.raw`
import { AsyncLocalStorage } from "node:async_hooks";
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
export const WS_STATE = Reflect.getOwnPropertyDescriptor(WebSocket.prototype, "readyState").get;
export const ALS_GET = AsyncLocalStorage.prototype.getStore;
export const ALS_RUN = AsyncLocalStorage.prototype.run;
export const HEADERS_GET = Headers.prototype.get;
export const REQUEST_HEADERS = Object.getOwnPropertyDescriptor(Request.prototype, "headers").get;
export const STRING_SPLIT = String.prototype.split;
export const REGEXP_EXEC = RegExp.prototype.exec;

// WebSockets the app accepts itself (server.accept(), not ctx.acceptWebSocket), each with the context it was accepted
// in: its listeners run in that context, so env.alto answers as the person whose request accepted it, and the
// platform finds it by that person (alto.js #close). Set up before app.js runs, with the built-ins as they were then.
// What it exports is the app's own sockets and the contexts they were accepted in: nothing the app didn't have.
const WM = WeakMap;
const WM_GET = WeakMap.prototype.get;
const WM_SET = WeakMap.prototype.set;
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
if (globalThis.WebSocketPair)
  globalThis.WebSocketPair = new Proxy(globalThis.WebSocketPair, {
    construct(Pair, args) {
      const pair = construct(Pair, args);
      APPLY(SET_ADD, paired, [pair[0]]);
      APPLY(SET_ADD, paired, [pair[1]]);
      return pair;
    },
  });
let told;
/** Calls fn with each socket of a WebSocketPair the app accepts from now on and the run of its accept's context, before any fn given earlier. */
export function onAccepted(fn) {
  const before = told;
  told = (ws, run) => {
    fn(ws, run);
    before?.(ws, run);
  };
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
      return run ? run(() => APPLY(fn, self, args)) : APPLY(fn, self, args);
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

/** An app server's modules: alto-server.js, the main one, answers as the app's own (server.js) once alto-fetch.js ran. */
export const serverModules = (code: string): Record<string, { js: string }> => ({
  "alto-server.js": { js: `import "./alto-fetch.js";\nexport * from "./server.js";\nexport { default } from "./server.js";\n` },
  "alto-fetch.js": { js: FETCH },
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
        .replace("__FACET_AGAIN__", JSON.stringify(FACET_RESTARTED))
        .replace("__CLIENT_ID_NAME__", () => String(CLIENT_ID_NAME))
        .replace("__CLIENT_SECRET_NAME__", () => String(CLIENT_SECRET_NAME))
        // A function, so a `$` in a class name is the name's own, not a replacement pattern.
        .replace("__EXPORTS__", () => exports),
    },
    // Before anything else of the platform's, and so of the app's, runs.
    "alto-prims.js": { js: options.dropsKeys ? `import "./alto-fetch.js";${PRIMS}` : PRIMS },
    ...(options.dropsKeys ? { "alto-fetch.js": { js: FETCH } } : {}),
    "app.js": { js: code },
  };
}
