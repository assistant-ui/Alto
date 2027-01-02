// pnpm app:stub <app>: an app's page (apps/<app>) on Vite's dev server, against the app's own LiveWorker running in
// this process, so a change can be seen and screenshotted live with no Alto shell, cloud or real file.
//
//   - The page is served with the app's own Vite config. Its "@alto-os/sdk" is scripts/app-stub/client.ts: the real
//     client with the shell's side stood in for (alto.embed and alto.setSelection are kept on window.altoStub; the
//     Files app's alto.files.* is a small index in memory, scripts/app-stub/files.ts). ?role=editor (or viewer) makes the
//     page and its requests to the LiveWorker someone else's with that role.
//     ?agents=made-up gives the person agent sessions that wait for something (scripts/app-stub/agents.ts); Community shows them as agents.
//     ?mark=<px> is a shell with a mark of its own over the start of the app's top row (alto.markSpace()).
//   - The LiveWorker is the class the manifest's alto.actors names, from the app's backend, wrapped as the platform
//     wraps it (workers/cloud/runtime.ts), over an in-memory SQLite as a Durable Object's storage (packages/host-kit/durable-sql.ts).
//     "react" in its src/ is tap's react-shim, as in its build.
//   - <url>/__alto/actor/stub/<path> reaches it. A request comes in as the owner, as from the page, unless it carries
//     x-alto-* headers of its own (an agent through its host: x-alto-user simon, x-alto-roles owner,host). Answers
//     stream, so Statewire's /sw/stream works. <url>/__alto/h is its webhook URL (env.alto.webhookUrl()).
//   - Its blobs (env.alto.blobs) are workers/cloud/files/storage/blobs.ts's rules over memory, with the cloud's limits, and fail as the
//     cloud's do ("<code>: <message>"); each file has its own, and they are gone when the stub stops.
//   - <url>/__alto/actor/stub/_rpc takes the page's liveWorker.call(method, …args), as the runner does: the class's
//     method, with the same caller.
//   - <url>/__alto/actor/stub/_info answers worker.info() (scripts/app-stub/info.ts): the caller's role, and for the owner
//     who else is on the file, which is nobody unless startStub's `platform` gives a `members` or `profiles` that says so.
//     ?info=fail in the page's address has it fail there instead, as a cloud that doesn't answer.
//   - <url>/__alto/actor/stub/_oauth and <url>/dbcr/<DID>/start and /callback are host-owned sign-in
//     (workers/cloud/identity/oauth/sign-in.ts), with this stub as the host and the owner always the one signed in: the clients the
//     page gives and the flows are kept in memory, and the way back from the callback is the page itself.
//   - <url>/__alto/actor/kept/<path> reaches a second LiveWorker of the class, made when first asked for, with storage
//     of its own (startStub's `kept()` answers it): another of the app's files, for a page that reads one (Draw).
//   - An app that draws its own start page (the manifest's alto.startPage: Kit) opens on it, with no file. The files it
//     makes there are LiveWorkers of their own (<url>/__alto/actor/file-<n>), gone when the stub stops. ?file=<id> opens one,
//     in this tab where Alto gives it its own, and ?file=stub the stub's own, a new file.
//   - Its schedules (workers/cloud/runtime/schedules/schedules.ts) are kept, replaced and cancelled as in the cloud, but never come due.
//     signUrl() has no address to sign at, and notify() and what else of ctx only the cloud has throw an error that says so.
//   - Alto's connections are one stand-in for the page (alto.connections, alto.github: the client's alto:connections
//     asks go to <url>/__alto/connections) and the LiveWorker (env.alto.connections, env.alto.github) alike:
//     startStub's `platform.connections`, else none connected: an empty list, and GitHub or atproto "not-connected".
//
// An app with no LiveWorker in its manifest gets its page alone, on a local file (alto.liveFile() has no actor).
//
// <url>/__alto/shell[?<the page's query>] is the page inside a stand-in for Alto's shell: the page framed, and the
// shell's real embeds.ts and embed-file.ts showing what it embeds (alto.embedFile, alto.embed). An app whose pages it
// shows is another stub's, given as a file is: <its DID>=<its url>.
// An address is a file when startStub's `files` ({ address: url }, the CLI's address=url after the app) names a page
// for it, another stub's, as Alto's cloud would find the file for the person; any other address is refused, as one
// they can't open. The file's app is that stub's (its manifest at <its url>/__alto/manifest): one without
// alto.embeddableFiles is refused, and one with it runs read-only, its page given ?role=viewer as the shell caps its
// role. A shown page's hello says it is shown. Browse's address of a file to use, "use:" and its key, is one too, and
// of an app to try, "try:" and its key: that stub's page as it is. So is "see:" and a file's key, read-only, or "pic:".
//
// It listens on the app's dev port, or the next free one, and prints the page's URL. The LiveWorker's env is the app's
// apps/<app>/.env, if it has one (git ignores it): the secrets `alto secrets` gives it in the cloud, Calendar's
// GOOGLE_* for a fake Google, say. A check script can import startStub(app, { env }) instead, which
// answers { url, close }, and `storage`, the LiveWorker's ctx.storage, for an app that has one (`kept()`: the second one's),
// `access(event)`, which tells the LiveWorker someone's access changed as the platform does (its onAccess), and
// `sessionEnded(event)`, that an agent session that had the file open ended (its onSessionEnded), and `turnEnded(event)`,
// that the agent of one it started ended a turn (its onTurnEnded).
// Its `platform` adds to or replaces what the stub's platform gives the LiveWorker: `connections(ticket, op, input)`, say,
// for a GitHub that answers as the request's x-alto-ticket names its caller (the page's come with none).
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { readMcpListing } from "./app-stub/read-mcp-listing.mjs";
import { stubShell } from "./app-stub/shell.mjs";
import { stubServer } from "./app-stub/vite.ts";
import { backendEntry } from "./apps/backend.ts";
import { manifestScreens } from "../packages/app-bundle/src/swbn/manifest.ts";
import { SCREEN_ONLY, screenRoute } from "../packages/protocol/src/screen-calls.ts";
import { ROLE_HEADER, isPlatformHeader } from "../packages/protocol/src/cloud-headers.ts";

const repo = resolve(import.meta.dirname, "..");
const OWNER = "simon";

export async function startStub(app, { env = {}, platform: more = {}, files = {} } = {}) {
  const root = join(repo, "apps", app);
  const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  if (Object.hasOwn(manifest, "appos")) throw new Error(`apps/${app}/manifest.json: rename the manifest key "appos" to "alto".`);
  // An app with no LiveWorker (alto.actors) is its page alone, on a local file of its own.
  const [className] = Object.keys(manifest.alto.actors ?? {});
  const entry = className && backendEntry(root);

  // __altoRpc's answer for a method the class doesn't have (runtime.ts FACET_NO_METHOD), from the runtime below.
  let noMethod;
  let worker;
  let stubFile;
  // The app's other files, by id, each a LiveWorker with storage and blobs of its own (makeFile), and its title.
  const others = new Map();
  let makeOther;
  const kept = () => others.get("kept") ?? makeOther("kept");
  const fileAt = (id) => (id === "stub" ? stubFile : id === "kept" ? kept() : others.get(id));
  let url;
  async function door(req, res, webhook, file = stubFile) {
    const to = file.worker;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    if (webhook) {
      for (const k of [...headers.keys()]) if (isPlatformHeader(k)) headers.delete(k);
      headers.set("x-alto-webhook", "1");
    } else if (![...headers.keys()].some((k) => isPlatformHeader(k))) {
      headers.set("x-alto-user", OWNER);
      headers.set("x-alto-roles", "owner");
    }
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(await Array.fromAsync(req));
    if (!webhook && /^\/_oauth(\?|$)/.test(req.url)) return oauthCall(req, res, body);
    if (!webhook && req.url === "/_profiles" && req.method === "GET") return sendJson(res, 200, { profiles: [] });
    const caller = { user: headers.get("x-alto-user"), roles: (headers.get("x-alto-roles") ?? "").split(",").filter(Boolean) };
    if (!webhook && /^\/_info(\?|$)/.test(req.url)) return sendJson(res, 200, await file.info(caller));
    // A LiveWorker's call (liveWorker.call), as the runner makes it: the class's method, with the caller, for { result }.
    if (!webhook && req.url === "/_rpc" && req.method === "POST") {
      try {
        const { method, args } = JSON.parse(body.toString("utf8") || "{}") ?? {};
        if (req.screen && !req.screen.calls?.includes(method)) {
          return sendJson(res, 403, { error: "screen-call", message: `Screen ${req.screen.path} does not list "${method}" in calls.` });
        }
        const result = await to.__altoRpc(method, Array.isArray(args) ? args : [], caller);
        const refused = noMethod(result);
        if (refused !== undefined) {
          res.writeHead(404, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "no-method", message: refused }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ result: result === undefined ? null : result }));
      } catch (e) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "rpc-error", message: e instanceof Error ? e.message : String(e) }));
      }
      return;
    }
    const gone = new AbortController();
    res.on("close", () => gone.abort());
    const answer = await to.fetch(new Request(url + req.url, { method: req.method, headers, body, signal: gone.signal }));
    // The caller's role goes along, as the cloud says it on every answer (withRole).
    const role = !webhook && responseRole(caller.roles);
    res.writeHead(answer.status, { ...Object.fromEntries(answer.headers), ...(role && { [ROLE_HEADER]: role }) });
    res.flushHeaders();
    if (answer.body) await pipeline(Readable.fromWeb(answer.body), res).catch(() => {});
    else res.end();
  }
  // Host-owned sign-in (workers/cloud/identity/oauth/sign-in.ts), as AppRunner's _oauth and ShellEntry's /dbcr/<DID>/start and
  // /callback do it, over memory: the clients the page gives (by config name), the flows, and each file's sign-ins
  // (kept-sign-ins.ts), which the stub holds as a host does, outside the LiveWorker. This stub is the host: the
  // redirect URI is on its own origin, and the person signed in is the file's owner.
  let oauth;
  let keptSignIns;
  let cookieOf;
  // The host's sealing key for this app, for the stub's run: 32 random bytes, base64url.
  const STUB_SEAL_KEY = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const oauthClients = new Map();
  const flows = new Map();
  const flowStore = { get: (k) => flows.get(k), put: (k, v) => void flows.set(k, v), delete: (k) => void flows.delete(k) };
  const FILE = () => `cloud-${className}-stub`;
  const sendJson = (res, status, data) => (res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }), res.end(JSON.stringify(data)));
  const sendResponse = async (res, r) => {
    const headers = {};
    for (const [k, v] of r.headers) headers[k] = k === "set-cookie" ? r.headers.getSetCookie() : v;
    res.writeHead(r.status, headers);
    res.end(Buffer.from(await r.arrayBuffer()));
  };
  async function oauthCall(req, res, body) {
    if (req.method !== "POST") return sendJson(res, 405, { error: "method" });
    const { op, client, input } = JSON.parse(body.toString("utf8") || "{}");
    const def = oauth.oauthDefinition(client);
    if (typeof def === "string") return sendJson(res, 400, { error: "bad-client", message: def });
    const refused = oauth.networkRefusal(def, manifest.alto.network);
    if (refused) return sendJson(res, 400, { error: "bad-client", message: refused });
    const redirectUri = oauth.redirectUriFor(url, manifest.alto.did);
    const state = async () => {
      const r = await stubFile.signIns.state(def);
      return sendJson(res, 200, r.status === "needs-client" ? { ...r, redirectUri } : r);
    };
    if (op === "state") return state();
    if (op === "set-client") {
      const c = oauth.clientInput(def, input);
      if (typeof c === "string") return sendJson(res, 400, { error: "bad-request", message: c });
      oauthClients.set(def.clientId, oauth.keptClient(def, c, oauthClients.get(def.clientId)));
      return state();
    }
    if (op === "forget-client" || op === "sign-out") {
      if (op === "forget-client") oauthClients.delete(def.clientId);
      await stubFile.signIns[op === "forget-client" ? "signOutClient" : "signOut"](def);
      return state();
    }
    if (op !== "start") return sendJson(res, 400, { error: "bad-op" });
    const flowNonce = oauth.newNonce();
    const stateNonce = oauth.newNonce();
    const stateValue = oauth.fileRef(FILE(), stateNonce);
    const r = await stubFile.signIns.start(def, { state: stateValue, redirectUri });
    if (!r.url) return sendJson(res, 409, { error: "needs-client", message: "Give this app an OAuth client first.", redirectUri });
    oauth.keepFlow(flowStore, flowNonce, { owner: OWNER, state: stateValue, url: r.url, at: Date.now() }, stateNonce);
    sendJson(res, 200, { startUrl: `${url}/dbcr/${manifest.alto.did}/start?${new URLSearchParams({ flow: oauth.fileRef(FILE(), flowNonce) })}` });
  }
  async function dbcr(req, res) {
    const u = new URL(req.originalUrl ?? req.url, url);
    const route = oauth.dbcrRoute(u.pathname);
    const ref = oauth.parseFileRef(route?.route === "start" ? u.searchParams.get("flow") : u.searchParams.get("state"));
    if (!route || route.app !== manifest.alto.did || !ref || ref.file !== FILE()) return sendResponse(res, oauth.callbackPage("not-found"));
    if (route.route === "start") {
      const r = oauth.startFlow(flowStore, ref.nonce, OWNER, undefined);
      if ("refused" in r) return sendResponse(res, oauth.callbackPage(r.refused));
      return sendResponse(res, new Response(null, { status: 302, headers: { location: r.url, "set-cookie": oauth.flowCookie(ref.nonce) } }));
    }
    const cookie = cookieOf(req.headers.cookie ?? null, oauth.FLOW_COOKIE);
    const taken = oauth.takeFlow(flowStore, ref.nonce, cookie, OWNER);
    let outcome;
    if ("refused" in taken) outcome = taken.refused;
    else {
      const code = u.searchParams.get("code");
      const error = u.searchParams.get("error");
      const r = await stubFile.signIns.finish(code && error === null ? { state: taken.flow.state, code } : { state: taken.flow.state, error: oauth.errorCode(error) });
      outcome = r.ok ? "done" : r.error === "denied" ? "access_denied" : "failed";
    }
    // No shell here: back to the page itself, which asks its file how it went.
    return sendResponse(res, new Response(null, { status: 302, headers: { location: `${url}/?dbcr=${encodeURIComponent(outcome)}`, "set-cookie": oauth.flowCookie(null) } }));
  }
  /** The files a start page makes: POST /<Class> a new one, GET / them all, and PUT /<id> a file's name ({ title }). */
  async function filesCall(req, res) {
    const at = req.url.split("?")[0].slice(1);
    if (req.method === "GET") return sendJson(res, 200, { files: [...others].filter(([id]) => id !== "kept").map(([id, f]) => ({ id, title: f.title })) });
    if (req.method === "POST" && at === className) {
      const id = `file-${others.size + 1}`;
      makeOther(id);
      return sendJson(res, 201, { id, name: className, role: "owner" });
    }
    // The stub's own file is in no list, so its name is only taken.
    const file = at === "stub" ? {} : others.get(at);
    if (req.method !== "PUT" || !file) return sendJson(res, 404, { error: "no-actor", message: "That file is gone." });
    file.title = JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString("utf8")).title;
    sendJson(res, 200, {});
  }
  const doors = {
    name: "app-stub-doors",
    configureServer(s) {
      s.middlewares.use("/__alto", (req, res, next) => {
        if (!screens || !req.headers.referer) return next();
        const page = new URL(req.headers.referer, "http://stub");
        const screen = viewerScreen(page);
        if (!screen) return next();
        const file = page.searchParams.get("file") || "stub";
        if (!screenRoute(file, req.method, req.url)) return sendJson(res, 403, { error: "screen-call", message: SCREEN_ONLY });
        req.screen = screen;
        req.headers["x-alto-roles"] = "viewer";
        req.headers["x-alto-user"] = page.searchParams.get("user") || OWNER;
        next();
      });
      s.middlewares.use("/__alto/actors", served(filesCall));
      // Serve the stub's current tools and events at the same path writeMcpListing uses in a build.
      if (typeof manifest.alto?.mcpListing === "string" && /^[\w.-]+$/.test(manifest.alto.mcpListing))
        s.middlewares.use(
          `/${manifest.alto.mcpListing}`,
          served(async (req, res) => sendJson(res, 200, await readMcpListing(`http://${req.headers.host}`, `apps/${app}`))),
        );
      s.middlewares.use(
        "/__alto/actor",
        served(async (req, res) => {
          const [, id, path] = /^\/([^/?]+)(.*)$/.exec(req.url) ?? [];
          const to = fileAt(id);
          if (!to) return sendJson(res, 404, { error: "no-actor", message: "That file is gone." });
          req.url = path.startsWith("/") ? path : `/${path}`;
          return door(req, res, false, to);
        }),
      );
      s.middlewares.use("/__alto/h", served((req, res) => door(req, res, true)));
      s.middlewares.use("/dbcr", served(dbcr));
    },
  };

  // Alto's connections, for the page (alto:connections, which the stub client sends to /__alto/connections) and the
  // LiveWorker (env.alto.connections, env.alto.github) alike: startStub's platform.connections, else none connected.
  let connections;
  async function connectionsCall(req, res) {
    if (req.method !== "POST") return sendJson(res, 405, { error: "method" });
    const { op, input } = JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString("utf8") || "{}");
    sendJson(res, 200, await connections(req.headers["x-alto-ticket"] ?? null, op, input));
  }
  // The stand-in shell around the page (above).
  const shellDoor = {
    name: "app-stub-shell",
    configureServer(s) {
      // The app's manifest, for another stub's shell that shows one of its files (embed-file.ts reads its say).
      s.middlewares.use("/__alto/manifest", (_req, res) => {
        res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": "no-store" });
        res.end(JSON.stringify(manifest));
      });
      s.middlewares.use("/__alto/connections", served(connectionsCall));
      s.middlewares.use("/__alto/shell", (req, res) => {
        const query = new URL(req.originalUrl ?? req.url, "http://stub").search;
        const by = { did: manifest.alto.did ?? "stub", name: manifest.short_name ?? manifest.name ?? app };
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(stubShell(`/${query}`, by, files));
      });
    },
  };

  const attachStatewireNode = className && (await import("statewire/node")).attach;
  const unclaimedResponse = className && (await import("statewire/host-internal")).unclaimedResponse;
  const { server, loadBackend } = await stubServer(app, { className, startPage: manifest.alto.startPage === true }, shellDoor, doors);
  const screens = manifestScreens(server.altoScreens ? JSON.parse(server.altoScreens(JSON.stringify(manifest))) : manifest);
  function viewerScreen(page) {
    const path = page.pathname.replace(/\/index\.html$/, "/");
    return screens?.find(s => s.path === path && "type" in s && (s.action === "view" || page.searchParams.get("role") === "viewer"));
  }
  const { PROVIDER_REFUSALS, CUSTOM_REFUSALS } = await server.ssrLoadModule(join(repo, "workers/cloud/integrations/connections/connections.ts"));
  // With none given, as a host answers a person with nothing connected (workers/cloud/runtime/runner/app-runner.ts): an empty list, and
  // a fetch through GitHub or atproto "not-connected", through any other id "not-found".
  const refused = (code, words = CUSTOM_REFUSALS) => ({ refused: code, message: words[code] });
  connections =
    more.connections ??
    (async (_ticket, op, input) =>
      op === "list" ? { list: [] } : op !== "fetch" ? refused("bad-request") : Object.hasOwn(PROVIDER_REFUSALS, input?.id) ? refused("not-connected", PROVIDER_REFUSALS[input.id]) : refused("not-found"));
  if (!className) {
    await server.listen();
    return { url: `http://127.0.0.1:${server.httpServer.address().port}`, close: () => server.close() };
  }
  const runtime = await server.ssrLoadModule(join(repo, "workers/cloud/runtime.ts"));
  const { backendModules } = runtime;
  noMethod = runtime.noMethod;
  const { fileHost } = await server.ssrLoadModule(join(repo, "scripts/app-stub/file-host.mjs"));
  oauth = await server.ssrLoadModule(join(repo, "workers/cloud/identity/oauth/sign-in.ts"));
  ({ keptSignIns } = await server.ssrLoadModule(join(repo, "workers/cloud/identity/oauth/kept-sign-ins.ts")));
  const signInKey = crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  ({ cookieOf } = await server.ssrLoadModule(join(repo, "workers/cloud/identity/auth/cookies.ts")));
  const modules = backendModules(`export * from ${JSON.stringify(entry)};`, [className]);
  const { responseRole, stubInfo } = await server.ssrLoadModule(join(repo, "scripts/app-stub/info.ts"));
  const LiveWorker = (await loadBackend(modules))[className];

  await server.listen();
  url = `http://127.0.0.1:${server.httpServer.address().port}`;
  const platform = {
    profiles: async () => [{ id: OWNER, role: "owner", name: "Simon" }],
    members: async () => ({ owner: OWNER, members: [], roles: {} }),
    webhookUrl: async () => `${url}/__alto/h`,
    sealKey: async () => STUB_SEAL_KEY,
    notify: async () => {
      throw new Error("notify(): this host keeps no notifications.");
    },
    ...more,
    connections,
  };
  const makeFile = (id) => {
    const { storage, worker, blobs, host } = fileHost(LiveWorker, env);
    const rows = new Map();
    const signIns = keptSignIns({
      rows: { get: (name) => rows.get(name), put: (name, row) => void rows.set(name, row), delete: (name) => void rows.delete(name), names: (prefix) => [...rows.keys()].filter((name) => name.startsWith(prefix)).sort() },
      key: () => signInKey,
      config: async () => env,
      ownClient: async (name) => oauthClients.get(name),
      fetch: (to, init) => fetch(to, init),
    });
    // What startStub was given (`more`) goes over the stub's own.
    const its = { ...host, oauthToken: (def) => signIns.token(def), ...platform };
    worker.__altoAttach(its, { app: manifest.alto.did, owner: OWNER, version: "0", instance: { className, name: id, owner: OWNER }, origins: [url] });
    const info = async (caller) => stubInfo({ id, className, owner: OWNER, storage: blobs.room() }, caller, await its.profiles(), await its.members());
    return { storage, worker, info, signIns };
  };
  stubFile = makeFile("stub");
  const { storage } = stubFile;
  worker = stubFile.worker;
  makeOther = (id) => {
    const other = { ...makeFile(id), title: manifest.short_name ?? manifest.name };
    others.set(id, other);
    return other;
  };
  // WebSocket upgrades for Statewire (/sw/ws): completed by statewire/node on Vite's HTTP server; every other request
  // and Vite's own HMR WebSocket falls through untouched.
  const detachWs = attachStatewireNode(server.httpServer, async (request) => {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return unclaimedResponse();
    const u = new URL(request.url);
    const [, id, subPath = "/"] = /^\/__alto\/actor\/([^/]+)(\/.*)?$/.exec(u.pathname) ?? [];
    const page = u.searchParams.get("stub_page");
    if (id && page && viewerScreen(new URL(page, url))) return new Response(SCREEN_ONLY, { status: 403 });
    const target = id && fileAt(id)?.worker;
    if (!target) return unclaimedResponse();
    const headers = new Headers(request.headers);
    for (const k of [...headers.keys()]) if (isPlatformHeader(k)) headers.delete(k);
    const stubRole = u.searchParams.get("stub_role");
    const stubUser = u.searchParams.get("stub_user");
    headers.set("x-alto-user", stubRole && stubUser ? stubUser : OWNER);
    headers.set("x-alto-roles", stubRole || "owner");
    const origin = request.headers.get("origin");
    if (origin) headers.set("x-alto-origin", origin);
    const clean = new URLSearchParams(u.searchParams);
    clean.delete("stub_page");
    clean.delete("stub_role");
    clean.delete("stub_user");
    const qs = clean.toString();
    return target.fetch(new Request(`${url}${subPath}${qs ? `?${qs}` : ""}`, { method: request.method, headers }));
  });
  return {
    url,
    storage,
    kept: () => kept().storage,
    access: (event) => worker.__altoAccess(event),
    sessionEnded: (event) => worker.__altoSessionEnded(event),
    turnEnded: (event) => worker.__altoTurnEnded(event),
    close: async () => {
      detachWs();
      await server.close();
    },
  };
}

/** A door's middleware: what it throws answers 500 with the stack. */
const served = (f) => (req, res) =>
  f(req, res).catch((e) => {
    if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
    res.end(String(e?.stack ?? e));
  });

if (import.meta.main) {
  const app = process.argv[2];
  if (!app) {
    console.error("pnpm app:stub <app>: an app in apps/ (blueprints, harvest, riff)");
    process.exit(2);
  }
  if (!existsSync(join(repo, "apps", app, "manifest.json"))) {
    console.error(existsSync(join(repo, "apps", app, "vite.config.ts")) ? `apps/${app} has no manifest.json, so it has no stub: run it with pnpm app dev ${app}.` : `There is no app in apps/${app}.`);
    process.exit(2);
  }
  const dotenv = join(repo, "apps", app, ".env");
  // <address>=<url>: a file the stub's shell shows at that address, another stub's page (the url starts http).
  const files = Object.fromEntries(process.argv.slice(3).flatMap((a) => (a.includes("=http") ? [[a.slice(0, a.indexOf("=http")), a.slice(a.indexOf("=http") + 1)]] : [])));
  const { url } = await startStub(app, { env: existsSync(dotenv) ? parseEnv(readFileSync(dotenv, "utf8")) : {}, files });
  console.log(`${app} on ${url}`);
}
