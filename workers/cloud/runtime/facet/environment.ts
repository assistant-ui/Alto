export const ENVIRONMENT = String.raw`
// How a request reached the app, as the supervisor stamps it in x-alto-via: a CLI's app token, an agent's file
// token for MCP, a CLI or git, or another file of the app calling as the person it serves.
const VIAS = new Set(["cli", "mcp", "git", "file"]);
// One this runtime has no word for is "other", never left out. A page's call has none, but that alone
// doesn't make a page: a caller that isn't a member's or another file's has none either, and a field of its own that says
// what it is (every run() in platform.ts that sets one, and stampOf's serving).
const viaOf = (via) => (via === null || via === undefined ? {} : { via: VIAS.has(via) ? via : "other" });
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
    ...viaOf(via),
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
        // A rate limit is a 403 too, and says nothing of the person's access.
        if (r.ok.status === 429 || (r.ok.status === 403 && (r.ok.headers["x-ratelimit-remaining"] === "0" || /rate limit/i.test(r.ok.body)))) {
          throw codedError("github", "GitHub's rate limit was reached. Try again in a few minutes.");
        }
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
  const acceptWebSocket = (ws, handlers) => {
    const { message, close } = handlers ?? {};
    if (typeof message !== "function" || (close !== undefined && typeof close !== "function")) throw new TypeError("env.alto.acceptWebSocket(ws, { message, close }) takes functions.");
    state.accept(ws, { __proto__: null, message, close });
  };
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
    /**
     * acceptWebSocket(ws, { message, close }): the server's end of a WebSocketPair, accepted while the request for it
     * runs, in the place of ws.accept() and its listeners. message(data) hears each message, close(code, reason) once that
     * it ended. Both run as the person who opened it, whose WebSocket closes as any does once they lose access or their
     * token ends. Each message is an event of its own to the runtime, with a computing limit of its own, where those of
     * ws.accept() add up. While one is open the object stays in memory, as with ws.accept(). Undefined where the host has
     * none: then ws.accept().
     */
    get acceptWebSocket() {
      return state.info?.sockets === true && typeof state.accept === "function" ? acceptWebSocket : undefined;
    },
    /** The version of this backend now running. */
    get version() {
      return state.info?.version;
    },
    /**
     * The verified caller of the request or call being handled, or undefined: { user, roles, role, via?, agent? }. role
     * is the one role they hold ("owner", "editor" or "viewer"); via, how a member's program or another file came:
     * "cli" when their token was minted for a CLI (an agent on its person's account), "other" for a way this
     * runtime has no word for; agent, the name of that agent of the user's, where the host's sign-in names it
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
      // The grant, a CLI's sign-in and the connections ticket are the platform's own handles, which an app has no use for;
      // the page's origin is env.alto.origins's.
      const { grant: _g, login: _l, ticket: _t, origin: _o, ...rest } = c;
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
     * the file's sign-in, refreshed as needed, or undefined while it isn't signed in (and on a host that keeps none). The
     * host made the sign-in, redeemed its code and keeps it, outside this backend: the app never holds a code, a
     * verifier, a refresh token or the client's secret. token() rejects for a definition the host can't take.
     */
    oauth(client) {
      return state.oauth.client(client);
    },
    /**
     * Experimental. This app's own sealing key on this host: 32 bytes, base64url, for sealing what the backend keeps
     * that must not be readable at rest (a key or a token a person gave the app) when its publisher set no key of
     * its own. It opens nothing the host keeps: a file's sign-ins (oauth) are the host's, under a key of its own. The
     * host derives it from its own master secret and the app's DID (and, on a host with many people, the file's
     * owner): the same on every start, never another app's. Undefined on a host that gives none.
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
`;
