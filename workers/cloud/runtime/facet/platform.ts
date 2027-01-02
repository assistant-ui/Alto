/** Maximum time an unanswered call or work given to ctx.waitUntil keeps an app in memory. */
export const WORK_MS = 30 * 60_000;
/**
 * On a CLI's WebSocket dial, from the supervisor: its sign-in's tag in this file (AppRunner #loginTag). Read and taken off
 * here, before the app gets the request.
 */
export const LOGIN_HEADER = "x-alto-login";

export const PLATFORM = String.raw`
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
    waitUntil: method(ctx, "waitUntil"),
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
// can dispatch a close event itself). The app can cancel that timer (clearTimeout takes any id), so the supervisor's wake
// closes what is past its end too (__altoCloseExpired).
const endsAt = construct(WM, []);
/** The requests that asked for a WebSocket: true until they are answered, then false. As they are, the supervisor looks at the sockets open here. */
const opening = construct(WM, []);
/**
 * Tells the supervisor of a socket accepted at any other time, which that look didn't see, and of a hibernatable one that
 * closed (platformLateSocket). None of those is accepted late: the runtime takes none whose other side was answered with.
 */
let lateSocket = () => {};
onAccepted((ws, inAccept) => {
  const store = inAccept(current);
  if (!store || apply(WM_GET, opening, [store]) !== true) lateSocket();
  const until = own(store, "until");
  if (!until) return;
  apply(WM_SET, endsAt, [ws, until]);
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
/** After how many WebSocket messages the supervisor is asked for a call into this facet (#wrote, app-runner.ts platformBusy). On Cloudflare 1,040 to 2,570 on a Canvas board of 2,000 things used the whole limit up; larger boards take fewer. */
const BUSY_MESSAGES = 50;
/** And how often at most: each word is one of the calls a facet has before it is restarted (facet-budget.ts). */
const BUSY_MS = 5_000;
const GUEST_BURST_ROWS = 250;
const GUEST_BURST_MESSAGES = 2_000;
/** A draft that computed this long, in ms, says so, whether or not it wrote a row; and at once from the second on. */
const GUEST_TELL_BUSY = 100;
const GUEST_BURST_BUSY = 5_000;
/**
 * A Statewire frame of cursors alone, by its letters: it begins with them, and neither names a command nor hides the name
 * behind an escape. Whether it writes would be known too late: a command in a page's first frame runs some turns after.
 */
const CURSORS = /^\{"ctx":(?![^]*(?:cmd|\\))/;
/** The ms each KB of a draft's messages is taken to compute: of cursors, and of any other, which may write (guest-id.ts GUEST_COST). */
const GUEST_KB_MS = __GUEST_KB_MS__;
const GUEST_WRITES_KB_MS = __GUEST_WRITES_KB_MS__;
/** How long a WebSocket's message is: a string's letters, or bytes. An event the app made itself may have none. */
const lengthOf = (data) => {
  if (typeof data === "string") return data.length;
  try {
    return apply(BYTES_OF, data, []);
  } catch {
    return 0;
  }
};
// The runner's own function, as text (runtime/overlap.ts).
const overlap = __OVERLAP__;
/** App code begins to run for an event of a socket the app accepted itself (#runs). */
let runs = () => undefined;
onListen(() => runs());
const GUEST_SPARE_ROWS = __GUEST_SPARE_ROWS__;
/** The sockets a draft made without an account takes at once. */
const GUEST_PAGES = __GUEST_PAGES__;
/** The platform's close of a draft's socket whose place a newer page took (__altoDisplace). */
const DISPLACED = 4409;
/**
 * When a draft's page last said anything (heard), and when it was last used (used): a page that is there pings every few
 * seconds, with a message of two letters, and that is no use.
 */
const seenAt = () => ({ __proto__: null, heard: DATE_NOW(), used: DATE_NOW() });
const says = (at, data) => {
  at.heard = DATE_NOW();
  if (lengthOf(data) > 2) at.used = at.heard;
};
/** Not heard for this long, it is gone: a page pings every 10 s, one long out of sight at least once a minute. */
const GONE_MS = 75_000;
/** The same of each socket the app accepted itself. */
const heardAt = construct(WM, []);
let draftFull = () => false;
onFull(() => draftFull());
/** What the facet before this one had been billed and had computed as it ended itself in the middle of a command (state.undo), and since when an event of a socket ran in it. This isolate is one file's alone, and outlives its facets. */
let overran;
/** The object running in this isolate, and the one before it until the next is attached: what that one had counted when it ended. */
let facetNow;
let facetBefore;
/** The tag of a hibernatable WebSocket whose events go to handlers the app gave with it (env.alto.acceptWebSocket). */
const HANDLED_TAG = "appos.handled";
/** While one of those is open a timer stands, so the object doesn't hibernate: that would forget the handlers, and what the app keeps in memory. */
const AWAKE_MS = 30_000;
/** How long an attached facet runs its WebSockets' events before it asks its supervisor again whether it may (#whenAttached). */
const ASK_MS = 60_000;
/** How long a facet's prop room is good for once its host gave it: less than the 10 s a facet is idle before it hibernates. */
const ROOM_MS = 8_000;
/** How long after its last use an app is unused (#unusedAt). */
const UNUSED_MS = 10 * 60_000;
/** The same while work given to ctx.waitUntil isn't done, or an answer may still be on its way: counted from the last use, so an app can't keep itself in memory by giving more. */
const WORK_MS = ${WORK_MS};
const LOGIN_HEADER = "${LOGIN_HEADER}";
/** An answer that is sent for as long as its reader takes: only the end of its stream says when, and nobody here sees that. */
const mayLast = (answer) => {
  if (!(answer instanceof Response) || !answer.body) return false;
  const length = apply(HEADERS_GET, answer.headers, ["content-length"]);
  return length === null ? !matches(JSON_TYPE, apply(HEADERS_GET, answer.headers, ["content-type"])) : +length > 1 << 20;
};
const JSON_TYPE = /^application\/([^;]+\+)?json\s*(;|$)/i;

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
    #state = { __proto__: null, platform: null, info: null, usedAt: 0, answeredAt: 0, waits: 0, open: false, handled: construct(WM, []) };
    #app;
    constructor(ctx, env) {
      super(ctx, env);
      this.#ctx = ctx;
      realOf(ctx);
      const state = this.#state;
      state.env = env;
      facetBefore = facetNow;
      facetNow = state;
      socketEnded = () => this.#tellOpen();
      lateSocket = () => {
        const p = state.platform;
        if (p && typeof p.lateSocket === "function") p.lateSocket().catch(() => {});
      };
      runs = () => this.#runs();
      draftFull = () => state.may !== undefined && this.#openHere() >= GUEST_PAGES;
      state.accept = (ws, handlers) => accept(ws, undefined, handlers);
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
        overran = { __proto__: null, rows: state.billed ?? 0, busy: state.busy ?? 0, since: state.meter?.since() };
        call("abort", ctx, "abort", [new ERROR(FACET_AGAIN)]);
      };
      state.sql = () => this.#sql();
      // Hibernatable WebSockets carry their person, in tags only the platform writes (an app's own appos.* tags are
      // dropped), so __altoCloseUser, __altoCloseGrant and __altoCloseLogin find them and their events run as that person
      // (#socket).
      // workerd keeps them with the socket through hibernation: the platform's record of who opened it. A socket is
      // accepted only inside a call the platform made (a request, an RPC: not the constructor or what it started), and
      // only once its tags read back as written.
      const accept = (ws, tags, handlers) => {
        const store = current();
        if (!store) throw new ERROR("alto: a WebSocket is accepted while a request runs, in its fetch().");
        // It keeps the object awake, and counts as use: only one somebody dialled may.
        if (handlers && apply(WM_GET, opening, [store]) !== true) throw new ERROR("alto: env.alto.acceptWebSocket takes a WebSocket while the request for it runs.");
        if (draftFull()) throw new ERROR("alto: this draft has too many pages open.");
        const user = own(store, "user");
        const grant = own(store, "grant");
        const login = own(store, "login");
        const all = [];
        if (IS_ARRAY(tags)) {
          for (let i = 0; i < tags.length; i++) {
            // Read once: a getter of the app's may answer otherwise the second time.
            const tag = "" + tags[i];
            if (!starts(tag, "appos.")) push(all, tag);
          }
        }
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
        if (typeof login === "string" && login) push(all, "appos.login:" + login);
        if (handlers) push(all, HANDLED_TAG);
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
        if (handlers) {
          apply(WM_SET, state.handled, [ws, { __proto__: null, handlers, at: seenAt() }]);
          this.#stayAwake();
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
        state.secrets = own(ctx.props, "secrets");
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
          // Rows of Statewire's own note of each page's commands (storage.ts CLIENTS_ONLY): for the file's date alone (__altoDated).
          own: (rows) => (state.own = (state.own ?? 0) + rows),
          wait: (work) => {
            const done = () => void state.waits--;
            state.waits++;
            (async () => await work)().then(done, done);
          },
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
      // The app's start is timed as its sockets' events are: what it reads and builds as it starts is the draft's.
      const ran = this.#runs();
      try {
        // env.alto, and the same object as env["appos"] for builds from before the rename (their signed code names it).
        const alto = makeAlto(state);
        this.#app = construct(Base, [sealed, { ...appEnv, alto, appos: alto }]);
      } finally {
        unsealing = null;
        ran?.();
      }
    }
    /** Runs the app's handler for a hibernatable socket's event: use, if somebody outside opened it (__altoCloseExpired). */
    #heardFrom(name, ws, args) {
      const work = this.#socket(name, ws, args);
      return typeof own(this.#who(ws).who, "until") === "number" ? this.#used(work) : work;
    }
    /** Record the start and end of a call from outside. The supervisor limits how long a pending call counts. */
    async #used(work) {
      this.#state.usedAt = DATE_NOW();
      try {
        return await work;
      } finally {
        this.#state.usedAt = DATE_NOW();
      }
    }
    /**
     * When the app is unused, if nobody uses it until then: 0 for one nobody has used since it started, as when a look
     * alone woke it from hibernation. Its own timers are no use, nor what they do: the supervisor ends an unused app that
     * they keep in memory (app-runner.ts #closeExpired).
     */
    #unusedAt() {
      const { usedAt, answeredAt, waits } = this.#state;
      if (!usedAt) return 0;
      const sent = answeredAt + WORK_MS;
      const at = usedAt + (waits > 0 ? WORK_MS : UNUSED_MS);
      return sent > at ? sent : at;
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
      if (!state.attaching && (!state.attacher || (!this.#unattached() && DATE_NOW() - state.asked < ASK_MS))) return go();
      return new PROMISE((done, failed) => {
        const ask = !state.attaching;
        if (ask) state.attaching = [];
        push(state.attaching, (may) => {
          try {
            done(may === false ? undefined : go());
          } catch (e) {
            failed(e);
          }
        });
        if (ask) this.#askAttach();
      });
    }
    /** The answer is read with the RPC's own then and handed on by plain calls: what an app does to promises changes nothing of it. */
    #askAttach() {
      const state = this.#state;
      const answered = (may) => {
        const waiting = state.attaching;
        state.attaching = null;
        for (let i = 0; i < waiting.length; i++) waiting[i](may);
      };
      const asked = (may) => {
        if (may !== false) state.asked = DATE_NOW();
        answered(may);
      };
      try {
        apply(RPC_THEN, state.attacher.attach(), [asked, () => answered()]);
      } catch {
        answered();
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
      if (typeof app.onAccess === "function") await this.#used(run({ user: undefined, roles: [], access: true }, () => app.onAccess(event)));
      return true;
    }
    /**
     * An agent session that had this file open ended ({ session, at }: its id, as alto.agents names it): the app's
     * onSessionEnded(event) runs, with no caller. Throwing, or not done in 10 s, keeps the event queued, for 5 tries in all.
     */
    async __altoSessionEnded(event) {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      const app = this.#app;
      if (typeof app.onSessionEnded === "function") await this.#used(run({ user: undefined, roles: [], sessionEnded: true }, () => app.onSessionEnded(event)));
      return true;
    }
    /** An agent of a session this file started ended a turn ({ session, turn, at, status }): the app's onTurnEnded(event) runs, as onSessionEnded does, and before that session's end. */
    async __altoTurnEnded(event) {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      const app = this.#app;
      if (typeof app.onTurnEnded === "function") await this.#used(run({ user: undefined, roles: [], sessionEnded: true }, () => app.onTurnEnded(event)));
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
    /** A CLI signed out: the WebSockets it opened close (4403). Its person's others stay. */
    __altoCloseLogin(login) {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      return typeof login === "string" && login ? this.#close("login", login, "signed out") : 0;
    }
    /**
     * Closes (4401) each WebSocket whose token has run out. Answers [when the next one's does, or null; when the next
     * hibernatable one's does, 0 when none with an end is open, null when some of either kind
     * are; when the app is unused (#unusedAt), or null while it is in use], for the supervisor to call again then: a
     * timer here would keep the file from hibernating, and the app can cancel those that the sockets it accepted itself
     * have (onAccepted).
     * inUse: the supervisor has event streams of it. It checks pending calls separately. An open socket is use too, of those the app accepted only
     * one for a request that asked for a WebSocket: elsewhere it can accept one that leads nowhere.
     * look, past (epoch ms): while a socket of either kind stays open past the second, or has no end, the answer is no
     * later than the first. Such a socket keeps the app's code in memory, where it may run by its own timers with no call,
     * and each call here has passed the supervisor's check that the build may still run.
     */
    __altoCloseExpired(look, past, inUse) {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      const now = DATE_NOW();
      let next = null;
      let stays = false;
      const see = (ws, until) => {
        if (typeof look === "number" && typeof past === "number" && (typeof until !== "number" || until > past)) stays = true;
        if (typeof until !== "number") return true;
        if (until <= now) return expire(ws);
        if (next === null || until < next) next = until;
        return true;
      };
      let asleep = 0;
      let awake = false;
      let open = inUse === true;
      const sockets = call("getWebSockets", this.#ctx, "getWebSockets", []);
      for (let i = 0; i < sockets.length; i++) {
        if (apply(WS_STATE, sockets[i], []) !== 1) continue;
        const until = own(this.#who(sockets[i]).who, "until");
        // Whoever opens one from outside has a token that ends: one without an end is the app's own, and leads nowhere.
        if (!see(sockets[i], until) || typeof until !== "number") continue;
        open = true;
        if (this.#isHandled(sockets[i])) awake = true;
        else if (!asleep || until < asleep) asleep = until;
      }
      // One of those keeps the object awake, as one the app accepted itself does.
      if (awake && asleep) asleep = null;
      // One to another server has no end here, whoever's request opened it.
      const accepted = acceptedSockets();
      for (let i = 0; i < accepted.length; i++) {
        const ws = own(accepted[i], 0);
        if (apply(WS_STATE, ws, []) !== 1) continue;
        const until = apply(WM_GET, endsAt, [ws]);
        if (!see(ws, until)) continue;
        const store = own(accepted[i], 1)(current);
        if (until !== undefined && store && apply(WM_GET, opening, [store]) !== undefined) open = true;
        if (asleep) asleep = null;
      }
      if (stays && (next === null || next > look)) next = look;
      // What was open at the last look and has ended since may have ended just now.
      const state = this.#state;
      if (open || state.open) state.usedAt = now;
      state.open = open;
      return [next, asleep, open ? null : this.#unusedAt()];
    }
    /**
     * After a WebSocket's message: rows written since the last look are a change to the file, which no request tells the
     * supervisor of. It hears so (platform.changed) at once, then at most every TELL_CHANGED_MS while they go on, with
     * the file's size, so it needn't call back into the facet that called it. Its answer isn't used: what holds for the
     * file comes by the supervisor's own calls alone (__altoFull, __altoMost).
     */
    #wrote(data, apart) {
      const state = this.#state;
      // What it is taken to compute by its length; what each message is, its supervisor adds (account.ts guestMessagesMs).
      if (state.may !== undefined) state.busy = (state.busy ?? 0) + (lengthOf(data) / 1024) * (typeof data === "string" && matches(CURSORS, data) ? GUEST_KB_MS : GUEST_WRITES_KB_MS);
      // A guest's messages cost their draft too (workers/cloud/files/guests/guest-id.ts GUEST_COST), and many rows at once are told at once.
      state.heard = (state.heard ?? 0) + 1;
      // Whether or not they write: cursors don't.
      // One of env.alto.acceptWebSocket (apart) has a limit of its own already.
      if (!apart) state.sinceBusy = (state.sinceBusy ?? 0) + 1;
      if (state.sinceBusy >= BUSY_MESSAGES && DATE_NOW() - (state.busyAt ?? 0) >= BUSY_MS) {
        state.sinceBusy = 0;
        state.busyAt = DATE_NOW();
        const p = state.platform;
        if (p && typeof p.busy === "function") p.busy().catch(() => {});
      }
      this.#say();
    }
    #say() {
      const state = this.#state;
      const n = this.__altoWrites();
      const guest = state.most !== undefined;
      const burst = guest && ((state.billed ?? 0) - (state.toldBilled ?? 0) >= GUEST_BURST_ROWS || (state.heard ?? 0) - (state.toldHeard ?? 0) >= GUEST_BURST_MESSAGES || (state.busy ?? 0) - (state.toldBusy ?? 0) >= GUEST_BURST_BUSY);
      const ran = guest && (state.busy ?? 0) - (state.toldBusy ?? 0) >= GUEST_TELL_BUSY;
      if (n === state.writes && !burst && !ran) return;
      state.writes = n;
      if (state.telling && !burst) return;
      const tell = () => {
        state.telling = false;
        state.told = Date.now();
        state.toldHeard = state.heard;
        state.toldBilled = state.billed;
        state.toldBusy = state.busy;
        const p = state.platform;
        // Last: the rows since they were last told that count for the file's date (#datedSince). Unknown counts as some.
        const dated = this.#datedSince() ?? 1;
        if (p && typeof p.changed === "function") p.changed(state.writes, state.heard, state.billed, state.nth, this.#size(), state.busy, state.meter?.since(), dated).catch(() => {});
      };
      const wait = (state.told ?? 0) + (guest ? TELL_GUEST_MS : TELL_CHANGED_MS) - Date.now();
      if (wait <= 0 || burst) return tell();
      state.telling = true;
      apply(SET_TIMEOUT, globalThis, [tell, wait]);
    }
    /**
     * App code begins to run for a socket's event. In a guest's draft the time it takes counts (GUEST_COST.cpu), each moment
     * once however many run. Returns what to call once it has run: the clock is read after that, by a timer, since it may
     * stand still while code runs.
     */
    #runs() {
      const state = this.#state;
      if (state.may === undefined) return undefined;
      (state.meter ??= overlap(DATE_NOW)).begin();
      // One timer for all that ended since the last.
      return () => {
        state.ended = (state.ended ?? 0) + 1;
        if (state.ended === 1) apply(SET_TIMEOUT, globalThis, [() => this.#ran(), 0]);
      };
    }
    #ran() {
      const state = this.#state;
      for (; state.ended > 0; state.ended--) state.busy = (state.busy ?? 0) + state.meter.end();
      this.#say();
    }
    /** Hears the messages of the sockets the app accepted itself while it answered the request store is of. */
    #hear(store) {
      this.#state.writes = this.__altoWrites();
      // Where the date's count starts, the first time alone: a later request leaves what waits to be told.
      this.#state.dated ??= this.__altoDated();
      const accepted = acceptedSockets();
      for (let i = 0; i < accepted.length; i++) {
        const inAccept = own(accepted[i], 1);
        if (inAccept(current) !== store) continue;
        const ws = own(accepted[i], 0);
        const at = seenAt();
        apply(WM_SET, heardAt, [ws, at]);
        apply(WS_LISTEN, ws, [
          "message",
          (event) => {
            const data = own(event, "data");
            says(at, data);
            this.#wrote(data);
          },
        ]);
        // After the event: a socket whose other side went without a word still says it is open while its close is told.
        const ended = () => apply(SET_TIMEOUT, globalThis, [() => this.#tellOpen(), 0]);
        apply(WS_LISTEN, ws, ["close", ended]);
        apply(WS_LISTEN, ws, ["error", ended]);
      }
      this.#tellOpen();
    }
    /** Tells the supervisor of a guest's draft how many sockets the app has open that it accepted itself. They keep this facet awake: one that ends with any open wasn't idle (app-runner.ts #guestAttached). */
    #tellOpen() {
      const state = this.#state;
      const p = state.platform;
      if (state.most === undefined || !p || typeof p.open !== "function") return;
      const n = this.#openHere(true);
      if (n === (state.openTold ?? 0)) return;
      state.openTold = n;
      p.open(n, state.nth).catch(() => {});
    }
    /** How many WebSockets are open: all of them, or (awake) those alone that keep this object awake. */
    #openHere(awake) {
      const accepted = acceptedSockets();
      let n = 0;
      for (let i = 0; i < accepted.length; i++) if (apply(WS_STATE, own(accepted[i], 0), []) === 1) n++;
      const sockets = call("getWebSockets", this.#ctx, "getWebSockets", []);
      for (let i = 0; i < sockets.length; i++) if (apply(WS_STATE, sockets[i], []) === 1 && (!awake || this.#isHandled(sockets[i]))) n++;
      return n;
    }
    /** Whether its events go to handlers the app gave with it, not to the app's own methods. */
    #isHandled(ws) {
      let tags = [];
      try {
        tags = call("getTags", this.#ctx, "getTags", [ws]) ?? [];
      } catch {}
      for (let i = 0; i < tags.length; i++) if (tags[i] === HANDLED_TAG) return true;
      return false;
    }
    #stayAwake() {
      const state = this.#state;
      if (state.awake) return;
      state.awake = true;
      const look = () => {
        state.awake = call("getWebSockets", this.#ctx, "getWebSockets", [HANDLED_TAG]).length > 0;
        if (state.awake) apply(SET_TIMEOUT, globalThis, [look, AWAKE_MS]);
      };
      apply(SET_TIMEOUT, globalThis, [look, AWAKE_MS]);
    }
    // A hibernated WebSocket's events run as the person who opened it, never as nobody's default (the owner).
    async webSocketMessage(ws, message) {
      this.#state.writes ??= this.__altoWrites();
      this.#state.dated ??= this.__altoDated();
      try {
        return await this.#heardFrom("webSocketMessage", ws, [ws, message]);
      } finally {
        this.#wrote(message, this.#isHandled(ws));
      }
    }
    // Either way one hibernatable socket less is open, which only this event says: the supervisor looks again.
    async webSocketClose(ws, code, reason, wasClean) {
      try {
        return await this.#heardFrom("webSocketClose", ws, [ws, code, reason, wasClean]);
      } finally {
        this.#tellOpen();
        lateSocket();
      }
    }
    async webSocketError(ws, error) {
      try {
        return await this.#heardFrom("webSocketError", ws, [ws, error]);
      } finally {
        this.#tellOpen();
        lateSocket();
      }
    }
    /** What a hibernatable WebSocket was tagged with at accept: its person (CALLER_TAG), and their agent's grant or CLI's sign-in. */
    #who(ws) {
      let tags = [];
      try {
        tags = call("getTags", this.#ctx, "getTags", [ws]) ?? [];
      } catch {}
      let who;
      let grant;
      let login;
      for (let i = 0; i < tags.length; i++) {
        if (starts(tags[i], CALLER_TAG)) {
          try {
            who = JSON_PARSE(after(tags[i], CALLER_TAG));
          } catch {}
        } else if (starts(tags[i], "appos.grant:")) grant = after(tags[i], "appos.grant:");
        else if (starts(tags[i], "appos.login:")) login = after(tags[i], "appos.login:");
      }
      return { who, grant, login };
    }
    #socket(name, ws, args) {
      // Closed here already (#close): what its other side still sends isn't heard (as inContext in alto-prims.js).
      if (name === "webSocketMessage" && apply(WS_STATE, ws, []) !== 1) return undefined;
      let app = this.#app;
      let fn;
      if (!this.#isHandled(ws)) fn = app[name];
      else {
        const kept = apply(WM_GET, this.#state.handled, [ws]);
        // The object was made anew under its open socket, and the handlers went with it: its page dials again.
        if (!kept) {
          try {
            apply(WS_CLOSE, ws, [1012, "restarted"]);
          } catch {}
          return undefined;
        }
        if (name === "webSocketMessage") says(kept.at, args[1]);
        app = kept.handlers;
        fn = name === "webSocketMessage" ? app.message : app.close;
        args = name === "webSocketMessage" ? [args[1]] : name === "webSocketClose" ? [args[1], args[2]] : [1006, ""];
      }
      if (typeof fn !== "function") return undefined;
      const { who, grant, login } = this.#who(ws);
      // Its token has run out, and the supervisor's look that closes it hasn't come yet.
      const ends = own(who, "until");
      if (name === "webSocketMessage" && typeof ends === "number" && ends <= DATE_NOW()) return expire(ws);
      const store =
        who && typeof who.user === "string" && who.user
          ? {
              user: who.user,
              roles: IS_ARRAY(who.roles) ? who.roles : [],
              ...viaOf(who.via),
              ...agentOf(who.agent),
              ...(grant && matches(GRANT_RE, grant) ? { grant } : {}),
              ...(login ? { login } : {}),
            }
          : { user: undefined, roles: [], socket: true };
      return this.#whenAttached(() => {
        // It may have closed while this waited: whoever opened it may no longer be let in.
        if (name === "webSocketMessage" && apply(WS_STATE, ws, []) !== 1) return undefined;
        const go = () => run(store, () => apply(fn, app, args));
        const ran = this.#runs();
        return ran ? until(go, ran) : go();
      });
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
      // Where the date's count starts: after the constructor's rows, before those of the first call into this facet.
      this.#state.dated ??= this.__altoDated();
      this.#state.attached?.();
      // At the file's next use, whatever it is. One that fails is made again by the first sign-in call.
      this.#state.oauth.moved().catch(() => {});
      const last = overran;
      overran = undefined;
      // What the object before this one had counted, whoever ended it, and since when an event of a socket ran in it.
      const was = facetBefore;
      facetBefore = undefined;
      const ended = was && was.nth !== undefined ? { nth: was.nth, rows: was.billed ?? 0, writes: was.writes ?? 0, heard: was.heard ?? 0, busy: was.busy ?? 0, since: was.meter?.since() } : last ? { busy: last.busy, since: last.since } : undefined;
      const draft = this.#state.most === undefined ? undefined : { counts: this.#counts(), overran: last?.rows, ...(ended ? { ended } : {}) };
      return { secrets: this.#state.secrets, draft };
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
    /**
     * A draft made without an account has all its pages connected, and one more comes: a page that is gone gives its place
     * (DISPLACED), else the one that was last used the longest ago. That page says so and doesn't come back by itself. What it sent before this ran, ran. False: there is no socket to close.
     */
    __altoDisplace() {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      const accepted = acceptedSockets();
      let oldest;
      let since = 0;
      const now = DATE_NOW();
      const see = (ws, at) => {
        // One that is gone goes before any that is there.
        const from = !at ? -1 : now - at.heard > GONE_MS ? at.heard - now : at.used;
        if (apply(WS_STATE, ws, []) !== 1 || (oldest && from >= since)) return;
        oldest = ws;
        since = from;
      };
      for (let i = 0; i < accepted.length; i++) see(own(accepted[i], 0), apply(WM_GET, heardAt, [own(accepted[i], 0)]));
      const handled = call("getWebSockets", this.#ctx, "getWebSockets", [HANDLED_TAG]);
      for (let i = 0; i < handled.length; i++) see(handled[i], apply(WM_GET, this.#state.handled, [handled[i]])?.at);
      if (!oldest) return false;
      try {
        apply(WS_CLOSE, oldest, [DISPLACED, "displaced"]);
      } catch {}
      this.#tellOpen();
      return true;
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
      const answer = await this.#used(this.#fetch(request));
      if (mayLast(answer)) this.#state.answeredAt = DATE_NOW();
      return ran(answer);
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
      let stamp = stampOf(hs);
      // The platform's own handles are taken off the request handed to the app: the connections ticket (env.alto.connections
      // sends it), and a CLI's sign-in, which only its WebSockets' tags need.
      const login = header(request, LOGIN_HEADER);
      if (stamp && login) stamp = { ...stamp, login };
      if (login !== null || header(request, "x-alto-ticket") !== null) {
        const headers = new Headers(request.headers);
        headers.delete("x-alto-ticket");
        headers.delete(LOGIN_HEADER);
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
      const answer = () => run(store, () => apply(handler, app, [request]));
      return header(request, "upgrade") === null ? answer() : this.#upgrade(store, answer);
    }
    async #upgrade(store, go) {
      apply(WM_SET, opening, [store, true]);
      try {
        const answer = await go();
        this.#hear(store);
        return answer;
      } finally {
        apply(WM_SET, opening, [store, false]);
      }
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
        await this.#used(run(
          { user, roles: Array.isArray(roles) ? roles : [], ...viaOf(via), ...agentOf(agent), ...(typeof ticket === "string" && matches(TICKET_RE, ticket) ? { ticket } : {}) },
          () => apply(fn, app, Array.isArray(args) ? args : []),
        )),
      );
    }
    async __altoScheduled(id, data, info) {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      const app = this.#app;
      if (typeof app.onSchedule !== "function") return false;
      const attempt = info?.attempt ?? 1;
      await this.#used(run({ user: this.#state.info?.owner, roles: ["owner"], scheduled: id }, () => app.onSchedule(data, { id, attempt })));
      return true;
    }
    async __altoUpgrade(from, to, room) {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      const app = this.#app;
      const state = this.#state;
      state.upgrades++;
      state.room = typeof room === "number" ? room : 0;
      try {
        if (typeof app.onUpgrade === "function") await this.#used(app.onUpgrade(from, to));
      } finally {
        if (!--state.upgrades) state.room = 0;
      }
      return true;
    }
    /** The supervisor's ask before it reads the file's sign-ins: done once those a build before kept here are the host's, and gone from here (makeOAuth). No app code runs. */
    async __altoSignInsMoved() {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      await this.#state.oauth.moved();
      return true;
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
      return this.#size();
    }
    #size() {
      return read(REAL.size, this.#sql(), "databaseSize");
    }
    // Two counts, never one.
    // __altoWrites: every row written since this facet started (SQLite's total_changes(), the KV API's too). By it go
    // the word to the supervisor (#say: whether and when it hears of a socket's work, and with that its look at
    // whether the file may still run, its measuring of the file and the limits), what a guest's draft is counted by,
    // and whether a call wrote at all (the runner's #noteChange, #changesFirst).
    // __altoDated: the same without the rows of Statewire's own note of each page's commands (state.own). By it goes
    // the file's date alone (the runner's #changedAt): a page that only came to look didn't change the file. Nothing
    // that protects reads it.
    __altoWrites() {
      const sql = this.#sql();
      const cursor = call("exec", sql, "exec", ["SELECT total_changes() AS n"]);
      return own(call("one", cursor, "one", []), "n");
    }
    __altoDated() {
      return this.__altoWrites() - (this.#state.own ?? 0);
    }
    // The rows that count for the date since they were last told, and told with this: state.dated is the count as last
    // told, kept here alone and moved here alone. Undefined the first time, when nothing was told yet.
    #datedSince() {
      const state = this.#state;
      const now = this.__altoDated();
      const since = state.dated === undefined ? undefined : now - state.dated;
      state.dated = now;
      return since;
    }
    // The same for the supervisor, as it dates a request's rows (the runner's #noteChange, #changesFirst): undefined while
    // nothing was told yet, which each of them reads its own way.
    __altoDatedSince() {
      return this.#datedSince();
    }
    // The same in a guest's draft, and the rows Cloudflare bills for them (workers/cloud/files/guests/guest-id.ts GUEST_COST).
    __altoBilled() {
      if (this.#unattached()) return UNATTACHED_ANSWER;
      return this.#counts();
    }
    #counts() {
      // Last: since when an event runs that isn't in the ms yet.
      return [this.#state.nth, this.__altoWrites(), this.#state.heard ?? 0, this.#state.billed ?? 0, this.#state.busy ?? 0, this.#state.meter?.since()];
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
`;
