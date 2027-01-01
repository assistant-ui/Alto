// An app can declare its DID in its web app manifest, in a namespaced
// member (the standard "id" must stay a same-origin URL):
//   "alto": { "did": "did:web:simonfarshid.com:apps:todo",
//              "update": "https://simonfarshid.com/apps/todo/updates.json" }
// A signed bundle names its app here: its signatures count only if this DID lists their keys.
// "update" is where Alto looks for newer versions (the shell's update checks).
// It is signed with the rest of the bundle, so only the publisher can set
// it; a newer signed version may change it.
//
// "version" is what App info shows. "alto.build" (a positive integer that
// goes up with every published build) orders builds: the sandbox remembers
// the highest build each copy ran and refuses lower ones (release.ts RanBuilds).
// A bundle without alto.build (from before builds) orders as build 0.
// "alto.minimumBuild" (from 1 up to alto.build): a copy that has run this
// build may be replaced by any build from minimumBuild up, the publisher's
// way to roll a bad build back. Without it, the build itself is the floor.
// "alto.channels" names more update feeds, like { "beta": "https://…" };
// the default feed (alto.update) is the "stable" channel.
// "alto.permissions" lists what the app's frame needs from the browser,
// delegated when the frame is made (an iframe's allow is fixed then):
// "local-network" lets it reach private addresses (Chrome's Local Network
// Access), once the user allowed it in Alto as the app opened (the
// "local-network" permission), "clipboard-read" lets it read what the user
// copied (Paste in a menu), once the app asked and the user allowed it in
// Alto (the "clipboard" permission); the browser still asks the user on the
// first such request.
// "alto.apis" lists the Alto APIs the app may use (APIS): a ceiling, not a
// grant. A manifest without it is from before it, and leaves the app every API
// but the few it has only by listing them (LISTED_ONLY).
// "alto.roles" names the OS roles the app can fill, "ai-gateway" or "assistant" (packages/app-bundle/src/app-roles.ts): the person may pick
// it for one in Settings. It grants nothing by itself.
// "alto.startPage": true says a file-based app draws its own start page (workers/dashboard/src/apps/start): opened without a file, it runs.
// "alto.templates" lists what a new file can start from, each a name and a page of the app (AppTemplate).
// "alto.movesIn": true says this build moves in what its frame kept for a file on this device, so the shell may move
// such a file to a host (workers/dashboard/src/files/move-to-host.ts moveToHost). Without it the file stays on the device.
// "alto.needsAccount": true, beside movesIn, says that this build makes no new file on a device any more: it only moves in the old ones.
// No DOMParser: this runs in the sandbox's boot page, workers and Node.
import { bootManifestInfo, findManifestAt, findWbnManifest, type BootManifestInfo, type ManifestJson } from "./boot-manifest.ts";
import { RESERVED_METHODS } from "../../../protocol/src/screen-calls.ts";
import { actionsFor, screenType, type ScreenAction, type ScreenType } from "../../../protocol/src/screen-types.ts";
import { parseRoles, type RoleName } from "../app-roles.ts";
import { platformFields } from "./platform-key.ts";
import { mcpListingError, mcpListingPath } from "./mcp-listing.ts";
import { wbnText, type WbnReader } from "./wbn.ts";
import { parseApis, parsePermissions, type Api, type FramePermission } from "./permissions.ts";

export { manifestPath, manifestPaths } from "./boot-manifest.ts";
export { APIS, BASE_FRAME_ALLOW, declares, frameAllow, notDeclared, type Api, type AskedApi, type FramePermission } from "./permissions.ts";

/** The code a host runs for this app's LiveWorkers: their one module and its classes. */
export interface BackendInfo {
  /** The LiveWorkers' module, a path inside the bundle ("board.js"). */
  main: string;
  /** The classes it exports, one per LiveWorker name. */
  classes: string[];
}

/**
 * alto.server: one fetch handler (`export default { fetch }`) for the paths
 * it serves, such as a Next.js app's route handlers. The
 * cloud runs it as the app's server Worker; without a cloud the page runs it.
 */
export interface ServerInfo {
  /** The module, a path inside the bundle ("_alto/server.js"). */
  main: string;
  /** The paths it answers, as Next.js route patterns ("/api/items/[id]"). */
  routes: string[];
}

export interface ManifestInfo extends BootManifestInfo {
  /** "description": what the app is, in a line (its start page shows it), at most DESCRIPTION_MAX characters. */
  description?: string;
  /** alto.channels: more update feeds by name (the default is alto.update). */
  channels?: Record<string, string>;
  /** alto.update: the update manifest URL, if it is a string. */
  update?: string;
  /** alto.heritage: the apps this one was forked from, oldest first. Credit only (Heritage). */
  heritage?: Heritage[];
  /** alto.home: true when the app has a home file. */
  home?: true;
  /** alto.multiple: true when the app opens several files at once (a workspace). */
  multiple?: true;
  /**
   * alto.extension: what the app's files show after their name ("md", "board"), for show only: a file's app (its
   * DID) is its type, and its path is the same with or without it.
   */
  extension?: string;
  /**
   * alto.placement "server": the app's files work best on an always-on server host (a git server, an MCP server), so
   * the New dialog warns before one goes on a device. Absent: no preference.
   */
  placement?: "server";
  /**
   * alto.apis: the Alto APIs the app may use (APIS), in a manifest that declares them; undefined for one from before
   * alto.apis, which may use every API but LISTED_ONLY's (declares).
   */
  apis?: Api[];
  /** alto.permissions: browser features the app's frame gets (FRAME_PERMISSIONS). */
  permissions?: FramePermission[];
  /** alto.embeddable: the pages of the app other apps may show inside theirs (alto.embed), by path. */
  embeddable?: string[];
  /** Pages for registered types and actions or custom schemas. Independent of alto.embeddable. */
  screens?: AppScreen[];
  /**
   * alto.startPage: true, a file-based app draws its own start page: opened without a file it runs, and lists its
   * files itself (alto.files.list(), open(address), alto.newLiveFile()), where the shell would draw its own page.
   */
  startPage?: true;
  /** alto.templates: what a new file of the app can start from, in the order its start page shows them (parseTemplates). */
  templates?: AppTemplate[];
  /** alto.embeddableFiles: true, other apps may show its files inside theirs, read-only (alto.embedFile). */
  embeddableFiles?: true;
  /**
   * alto.movesIn: true when this build moves what its frame kept for a file on this device into the file's
   * LiveWorker once the file is on a host, so the shell may move the file there (workers/dashboard/src/files/move-to-host.ts moveToHost).
   */
  movesIn?: true;
  /**
   * alto.needsAccount: true, a new file of an app with movesIn takes an account (or a host) all the same: on this device it
   * only has files from before. Without movesIn an app with LiveWorkers needs one anyway.
   */
  needsAccount?: true;
  /** alto.roles: the OS roles the app can fill (packages/app-bundle/src/app-roles.ts), which the person may give it in Settings. */
  roles?: RoleName[];
  /**
   * alto.connections: the person's accounts at other services the app uses through Alto,
   * which holds each credential and makes the calls; the app never sees one. `github`: their GitHub, with these
   * scopes ("read", and "write" for an app that changes things). `atproto`: their Atmosphere account, within
   * the atproto scopes it names (parseAtproto). `custom`: servers the person chooses.
   */
  connections?: ConnectionsInfo;
  /** alto.actors as the code to run (module and classes), when well formed. */
  backend?: BackendInfo;
  /** alto.server, when well formed. */
  server?: ServerInfo;
  /**
   * alto.openWeb: the app may ask its files' owners to open a file to the open web, with the largest request body such a request may carry. Declaring it opens nothing.
   */
  openWeb?: OpenWebInfo;
  /**
   * alto.mcp: true when each of the app's files serves an MCP server for agents at its address + /mcp, the
   * LiveWorker's onMcp(request). The manifest is the registration.
   */
  mcp?: true;
  /**
   * alto.mcpListing: the bundle's file ("mcp.json") that lists what that MCP server offers, as its tools/list and
   * events/list answer (swbn/mcp-listing.ts): App info shows it when no file of the app answers. Only beside alto.mcp; a
   * malformed path is no listing (the packers refuse it).
   */
  mcpListing?: string;
  /**
   * alto.storage: true when the app may ask its files' owners for more room for a file's blobs than the 1 GB every
   * file has. Declaring it gives nothing.
   */
  storage?: true;
  /** Why alto.actors, alto.server, alto.network, alto.openWeb, alto.mcp or alto.storage was refused. */
  backendError?: string;
  /**
   * alto.network: the hosts the LiveWorkers may fetch (https only), or "public" for any public host (an app that
   * fetches URLs its user gives it). Missing means no host: a LiveWorker reaches nothing it did not declare. The
   * Gateway's rules: workers/cloud/runtime/network/egress.ts.
   */
  network?: "public" | string[];
}

/** What alto.connections.github may ask for: "read" (GET, HEAD and GraphQL queries) and "write" (every other call). */
const GITHUB_SCOPES = ["read", "write"] as const;
export type GithubScope = (typeof GITHUB_SCOPES)[number];
export interface GithubInfo {
  scopes: GithubScope[];
}

/**
 * alto.connections.github: { "scopes": ["read"] } (or true, the same). "write" implies "read". Unknown scopes are ignored (a
 * newer Alto may know them); a declaration with none it knows, or of another shape, is no declaration.
 */
export function parseGithub(v: unknown): GithubInfo | undefined {
  if (v === true) return { scopes: ["read"] };
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const list = (v as { scopes?: unknown }).scopes;
  if (!Array.isArray(list)) return undefined;
  const known = new Set(list.filter((s): s is GithubScope => typeof s === "string" && (GITHUB_SCOPES as readonly string[]).includes(s)));
  if (!known.size) return undefined;
  return { scopes: known.has("write") ? ["read", "write"] : ["read"] };
}

interface AtprotoInfo {
  /** Each in atproto's OAuth permission syntax (AtprotoScope): what the app may do in the person's account. */
  scopes: string[];
}

/** An atproto scope an app may declare, taken apart. */
export type AtprotoScope =
  /** Add, change and delete records of one collection in the person's own repo. */
  | { kind: "repo"; nsid: string }
  /** Upload blobs (com.atproto.repo.uploadBlob) of these types: "image/*", "audio/mpeg", "*\/*". */
  | { kind: "blob"; accept: string }
  /** Call one method of another service (aud: its DID and service id), through the person's server. */
  | { kind: "rpc"; nsid: string; aud: string }
  /** A permission set the namespace's owner publishes: its repo and rpc parts, rpc at `aud`. */
  | { kind: "include"; nsid: string; aud?: string };

/** An NSID, no wildcards: "app.bsky.feed.post". */
const NSID = "(?=[^?]{1,317}(?:\\?|$))[a-zA-Z][a-zA-Z0-9-]{0,62}(?:\\.[a-zA-Z0-9][a-zA-Z0-9-]{0,62})+\\.[a-zA-Z][a-zA-Z0-9]{0,62}";
/** A service: a DID and the id of a service in its document, "did:web:api.bsky.app#bsky_appview". */
const AUD = "did:[a-z]+:[a-zA-Z0-9._:%-]{1,256}#[a-zA-Z][a-zA-Z0-9_-]{0,63}";
const MIME = "(?:\\*/\\*|[a-z0-9][a-z0-9.+-]{0,63}/(?:\\*|[a-zA-Z0-9][a-zA-Z0-9.+-]{0,63}))";
const ATPROTO_SCOPE = new RegExp(`^(?:(repo):(${NSID})|(blob):(${MIME})|(rpc):(${NSID})\\?aud=(${AUD})|(include):(${NSID})(?:\\?aud=(${AUD}))?)$`);
const MAX_ATPROTO_SCOPES = 32;

/**
 * Methods the person's own server runs itself, whatever service a call names: never an rpc: scope's, or the sign-in,
 * which holds every allowed app's repo scopes, would let one app write what only another may (applyWrites).
 */
export const OWN_SERVER_METHOD = /^com\.atproto\.(repo|server|identity|sync|admin|temp)\./i;

/** A scope as Alto keeps it: the service's "#" spelled out, as an app may write it ("%23"). */
const canonical = (s: string) => s.replace(/%23/gi, "#");

/**
 * One scope of alto.connections.atproto, or undefined for one Alto doesn't take: a wildcard collection or method, a
 * method without its service, a method of the person's own server (OWN_SERVER_METHOD), account and identity scopes,
 * transition:*. Takes a scope already canonical.
 */
export function atprotoScope(s: string): AtprotoScope | undefined {
  const m = ATPROTO_SCOPE.exec(s);
  if (!m) return undefined;
  if (m[1]) return { kind: "repo", nsid: m[2]! };
  if (m[3]) return { kind: "blob", accept: m[4]! };
  if (m[5]) return OWN_SERVER_METHOD.test(m[6]!) ? undefined : { kind: "rpc", nsid: m[6]!, aud: m[7]! };
  return { kind: "include", nsid: m[9]!, ...(m[10] ? { aud: m[10] } : {}) };
}

/**
 * Whether a sign-in that asked the person's server for `asked` covers `scope`. A sign-in from before Alto asked for
 * each app's scopes asked for every collection ("repo:*"), and none of the rest.
 */
export const atprotoApproves = (asked: readonly string[], scope: string): boolean => asked.includes(scope) || (scope.startsWith("repo:") && asked.includes("repo:*"));

/**
 * alto.connections.atproto: { "scopes": ["repo:app.bsky.feed.post", "blob:image/*",
 * "rpc:app.bsky.feed.getTimeline?aud=did:web:api.bsky.app#bsky_appview", "include:app.beaconbits.authCore"] }, in
 * atproto's own permission syntax (AtprotoScope). Anything else is ignored. A declaration with none Alto knows is no
 * declaration.
 */
export function parseAtproto(v: unknown): AtprotoInfo | undefined {
  const list = v && typeof v === "object" && !Array.isArray(v) ? (v as { scopes?: unknown }).scopes : undefined;
  if (!Array.isArray(list)) return undefined;
  const scopes = [...new Set(list.filter((s): s is string => typeof s === "string" && s.length < 700).map(canonical).filter((s) => atprotoScope(s)))].sort().slice(0, MAX_ATPROTO_SCOPES);
  return scopes.length ? { scopes } : undefined;
}

export interface ConnectionsInfo {
  github?: GithubInfo;
  atproto?: AtprotoInfo;
  /** The app may ask the person to add connections to servers they choose (alto.connections.add). */
  custom?: true;
}

/**
 * alto.connections: { "github": { "scopes": ["read"] }, "atproto": { "scopes": ["repo:app.bsky.feed.post"] },
 * "custom": true }. Each name is a provider Alto knows, or
 * "custom"; unknown names are ignored (a newer Alto may know them).
 */
export function parseConnections(v: unknown): ConnectionsInfo | undefined {
  const c = v && typeof v === "object" && !Array.isArray(v) ? (v as { github?: unknown; atproto?: unknown; custom?: unknown }) : {};
  const gh = parseGithub(c.github);
  const at = parseAtproto(c.atproto);
  const out: ConnectionsInfo = { ...(gh ? { github: gh } : {}), ...(at ? { atproto: at } : {}), ...(c.custom === true || (!!c.custom && typeof c.custom === "object" && !Array.isArray(c.custom)) ? { custom: true as const } : {}) };
  return out.github || out.atproto || out.custom ? out : undefined;
}

/** A page's path as alto.embeddable lists it: on the app's origin, never the sandbox's own (/__alto/). */
const EMBEDDABLE_PATH = /^\/(?!\/|\\|__alto\/)[^?#\s]{0,255}$/;

/** alto.embeddable: the paths it lists, once each, at most 16; anything else is ignored. */
function parseEmbeddable(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = [...new Set(v.filter((p): p is string => typeof p === "string" && EMBEDDABLE_PATH.test(p)))].slice(0, 16);
  return out.length ? out : undefined;
}

declare const __ALTO_APP_SCREENS__: boolean;

export const MAX_SCREENS = 16;
export const MAX_SCREEN_CALLS = 16;
export function validScreenCalls(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= MAX_SCREEN_CALLS &&
    Array.from(value).every(name => typeof name === "string" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) && !RESERVED_METHODS.includes(name));
}

type NamedScreen = { type: ScreenType; action: ScreenAction };
export type AppScreen = { path: string; title: string; calls?: string[] } & (NamedScreen | { input: string; output?: string });

/** Only entries from outside Alto accept legacy names. Manifests and configs use the registry spelling. */
export function namedScreen(type: unknown, action: unknown = "view"): NamedScreen | undefined {
  const name = screenType(type);
  if (!name || name !== type) return;
  const known = actionsFor(name).find(a => a === action);
  if (known) return { type: name, action: known };
}

export function screenPathError(path: string): string | undefined {
  if (path === "/__alto" || path.startsWith("/__alto/")) return "/__alto is reserved for Alto.";
  if (path.length > 256) return "A screen path can have at most 256 characters.";
  if (!EMBEDDABLE_PATH.test(path)) return "A screen path must start with a single / and contain no whitespace, ? or #.";
  // A dot segment (including %2e) or backslash can route to a different, even reserved, page.
  if (/[\u0000-\u001f\u007f]/.test(path) || new URL(path, "https://app.invalid").pathname !== path) {
    return "Use a URL path without dot segments, backslashes, control characters or characters that need escaping.";
  }
}

function readScreen(value: unknown): AppScreen | undefined {
  const { path, title, type, action, input, output, calls } = (value ?? {}) as Record<string, unknown>;
  if (typeof title !== "string" || !title.trim() || typeof path !== "string" || screenPathError(path)) return;
  const page = { path, title: title.trim().slice(0, 64), ...(validScreenCalls(calls) && { calls }) };
  if (type !== undefined) {
    const named = namedScreen(type, action);
    if (named && input === undefined && output === undefined) return { ...page, ...named };
    return;
  }
  const file = mcpListingPath(input);
  const result = mcpListingPath(output);
  if (!file || (output !== undefined && !result) || action !== undefined) return;
  return { ...page, input: file, ...(result && { output: result }) };
}

export function screenConflict(entries: readonly unknown[]) {
  const seen = new Set<string>();
  for (const entry of entries) {
    const screen = readScreen(entry);
    if (!screen || !("type" in screen)) continue;
    const key = screen.type + "/" + screen.action;
    if (seen.has(key)) return `Two screens declare ${key}. Only one screen per type and action is allowed.`;
    seen.add(key);
  }
}

/** Something a new file can start from: picked on the app's start page, a new file opens at `path`, where the app fills it in. */
export interface AppTemplate {
  name: string;
  path: string;
}

/** A template's page: as alto.embeddable's, and with a query. */
const TEMPLATE_PATH = /^\/(?!\/|\\|__alto\/)[^#\s]{0,255}$/;

/** alto.templates: [{ "name": "Meeting notes", "path": "/?template=notes" }], at most 32; one without a name or a path is ignored. */
function parseTemplates(v: unknown): AppTemplate[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.slice(0, 32).flatMap((t: unknown): AppTemplate[] => {
    const { name, path } = (t ?? {}) as Record<string, unknown>;
    if (typeof name !== "string" || !name.trim() || typeof path !== "string" || !TEMPLATE_PATH.test(path)) return [];
    return [{ name: name.trim().slice(0, 64), path }];
  });
  return out.length ? out : undefined;
}

/** The longest app description kept from a manifest; the rest is cut. */
const DESCRIPTION_MAX = 300;

/** alto.extension: 1 to 16 lowercase letters or digits, no dot. */
const EXTENSION_RE = /^[a-z0-9]{1,16}$/;

const MODULE_PATH = /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.m?js$/;
const CLASS_NAME = /^[A-Z][A-Za-z0-9_]{0,63}$/;
const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
const MAX_BACKEND_CLASSES = 16;
const MAX_NETWORK_HOSTS = 32;

const cleanMain = (m: unknown) => {
  const main = typeof m === "string" ? m.replace(/^\/+/, "") : undefined;
  return main && MODULE_PATH.test(main) && !main.split("/").includes("..") ? main : undefined;
};

/**
 * alto.actors: { Name: { main } }, the app's LiveWorkers. v1 runs one bundled module per app, so every LiveWorker
 * names the same main. Returns it and the class names, in manifest order, or an error.
 */
function parseLiveWorkers(v: unknown): BackendInfo | { error: string } {
  if (!v || typeof v !== "object" || Array.isArray(v)) return { error: 'alto.actors must be { "Name": { "main": "worker.js" } }.' };
  const entries = Object.entries(v as Record<string, unknown>);
  if (entries.length === 0 || entries.length > MAX_BACKEND_CLASSES) {
    return { error: `alto.actors must list 1 to ${MAX_BACKEND_CLASSES} LiveWorker classes.` };
  }
  const classes: string[] = [];
  let main: string | undefined;
  for (const [name, a] of entries) {
    if (!CLASS_NAME.test(name)) return { error: `alto.actors: "${name}" is not a class name, like Board.` };
    const m = cleanMain(a && typeof a === "object" ? (a as { main?: unknown }).main : undefined);
    if (!m) return { error: `alto.actors.${name}.main must be a .js path inside the bundle, like worker.js.` };
    if (main !== undefined && m !== main) return { error: "alto.actors: every LiveWorker class must name the same main module for now." };
    main = m;
    classes.push(name);
  }
  return { main: main!, classes };
}

const MAX_SERVER_ROUTES = 256;
const ROUTE = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%\[\]\/-]{0,255}$/;

/** alto.server: { main, routes }. Returns it normalized, or an error. */
export function parseServer(v: unknown): ServerInfo | { error: string } {
  const s = v && typeof v === "object" && !Array.isArray(v) ? (v as { main?: unknown; routes?: unknown }) : undefined;
  const main = cleanMain(s?.main);
  if (!main) return { error: 'alto.server must be { "main": "server.js", "routes": ["/api/chat"] }.' };
  const routes = s!.routes;
  if (!Array.isArray(routes) || routes.length === 0 || routes.length > MAX_SERVER_ROUTES || !routes.every((r) => typeof r === "string" && ROUTE.test(r) && !r.split("/").includes(".."))) {
    return { error: `alto.server.routes must list 1 to ${MAX_SERVER_ROUTES} paths, like "/api/chat".` };
  }
  return { main, routes: [...new Set(routes as string[])] };
}

/** alto.openWeb: { maxBody } in bytes; the default and the most a request from the open web may carry. */
export interface OpenWebInfo {
  maxBody: number;
}
const OPEN_WEB_DEFAULT_BODY = 1024 * 1024;
/** The most the platform streams to a LiveWorker in one request from the open web (the Workers runtime's own cap). */
const OPEN_WEB_MAX_BODY = 100 * 1024 * 1024;

/** alto.openWeb: true, {} or { maxBody: <bytes> }, the body capped at OPEN_WEB_MAX_BODY. */
function parseOpenWeb(v: unknown): OpenWebInfo | { error: string } {
  if (v === true) return { maxBody: OPEN_WEB_DEFAULT_BODY };
  if (!v || typeof v !== "object" || Array.isArray(v)) return { error: 'alto.openWeb must be { "maxBody": <bytes> }.' };
  const max = (v as { maxBody?: unknown }).maxBody;
  if (max === undefined) return { maxBody: OPEN_WEB_DEFAULT_BODY };
  if (!Number.isSafeInteger(max) || (max as number) < 1) return { error: "alto.openWeb.maxBody must be a whole number of bytes." };
  return { maxBody: Math.min(max as number, OPEN_WEB_MAX_BODY) };
}

type BackendFields = "backend" | "backendError" | "network" | "server" | "openWeb" | "mcp" | "mcpListing" | "storage";

/** Validates alto.actors, alto.server, alto.network, alto.openWeb, alto.mcp and alto.storage; never throws. */
function parseBackend(fields: Record<string, unknown>): Pick<ManifestInfo, BackendFields> {
  const out: Pick<ManifestInfo, BackendFields> = {};
  const net = fields.network;
  if (net === "public") out.network = "public";
  else if (
    Array.isArray(net) &&
    net.length <= MAX_NETWORK_HOSTS &&
    net.every((h) => typeof h === "string" && HOST.test(h))
  ) {
    out.network = [...new Set(net as string[])];
  } else if (net !== undefined && net !== "none") {
    // An older manifest's "none" lists no host, as a missing alto.network does: every app has the network.
    out.backendError = `alto.network must be "public" or a list of up to ${MAX_NETWORK_HOSTS} lowercase host names.`;
  }
  if ("server" in fields) {
    const server = parseServer(fields.server);
    if ("error" in server) {
      out.backendError = server.error;
      return out;
    }
    if (!out.backendError) out.server = server;
  }
  if (!("actors" in fields)) return out;
  const r = parseLiveWorkers(fields.actors);
  if ("error" in r) {
    out.backendError = r.error;
    return out;
  }
  if (!out.backendError) out.backend = r;
  // Only LiveWorkers are opened to the web, one file at a time.
  if ("openWeb" in fields && !out.backendError) {
    const open = parseOpenWeb(fields.openWeb);
    if ("error" in open) out.backendError = open.error;
    else out.openWeb = open;
  }
  // Only LiveWorkers serve MCP: each file's own, at its address.
  if ("mcp" in fields && !out.backendError) {
    if (fields.mcp === true) {
      out.mcp = true;
      const listing = mcpListingPath(fields.mcpListing);
      if (listing) out.mcpListing = listing;
    } else out.backendError = "alto.mcp must be true: each file serves MCP at its address + /mcp (onMcp).";
  }
  // Only LiveWorkers keep blobs: room is asked for one file at a time.
  if ("storage" in fields && !out.backendError) {
    if (fields.storage === true) out.storage = true;
    else out.backendError = "alto.storage must be true: the app may ask a file's owner for more room (alto.requestStorage).";
  }
  return out;
}

/**
 * alto.companion: the pages (paths in the bundle) the app opens on its companion origin, for code it runs but doesn't
 * trust (workers/sandbox/src/config.ts; the sandbox's service worker reads it). That origin's service worker opens no
 * other page. Up to 16 absolute paths ("/a/page.html"); undefined if malformed or empty.
 */
export function parseCompanion(v: unknown): string[] | undefined {
  if (!Array.isArray(v) || !v.length || v.length > 16) return undefined;
  return v.every((p) => typeof p === "string" && p.startsWith("/") && !p.startsWith("//") && !p.includes("\\")) ? [...new Set(v as string[])] : undefined;
}

/** A channel name: lowercase, like "beta" or "dev". */
export const CHANNEL_NAME = /^[a-z][a-z0-9-]{0,31}$/;
/** The channel alto.update is. */
export const DEFAULT_CHANNEL = "stable";
const MAX_CHANNELS = 8;

/**
 * alto.channels: { name: feed URL }. Malformed entries, and "stable" (that
 * is alto.update), are dropped; the URLs are checked when used.
 */
function parseChannels(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [name, url] of Object.entries(v as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_CHANNELS) break;
    if (name === DEFAULT_CHANNEL || !CHANNEL_NAME.test(name)) continue;
    if (typeof url !== "string" || url.length === 0 || url.length > 2048) continue;
    out[name] = url;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * One entry of alto.heritage: an app this one was forked from. Whoever signs a bundle writes its
 * heritage, and anyone can write any, so it is credit only: nothing is granted on it, no check reads it to decide
 * anything about the app's identity, and it never shows a check mark.
 */
export interface Heritage {
  /** The DID of the app forked from (for an app from a URL, the URL). */
  did: string;
  name?: string;
  version?: string;
  build?: number;
  /** The day it was forked, YYYY-MM-DD. */
  forked?: string;
}

/** The most entries of alto.heritage that are read: the newest ones. */
export const MAX_HERITAGE = 32;

/** alto.heritage as written: its well-formed entries, the last MAX_HERITAGE. Undefined when there are none. */
export function parseHeritage(v: unknown): Heritage[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const text = (x: unknown, max: number) => (typeof x === "string" && x.length > 0 && x.length <= max ? x : undefined);
  const out: Heritage[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const e = raw as Record<string, unknown>;
    const did = text(e.did, 2048);
    if (!did) continue;
    const name = text(e.name, 200);
    const version = text(e.version, 100);
    const forked = typeof e.forked === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e.forked) ? e.forked : undefined;
    const build = typeof e.build === "number" && Number.isInteger(e.build) && e.build >= 1 ? e.build : undefined;
    out.push({ did, ...(name ? { name } : {}), ...(version ? { version } : {}), ...(build ? { build } : {}), ...(forked ? { forked } : {}) });
  }
  return out.length ? out.slice(-MAX_HERITAGE) : undefined;
}

/** "Forked from Mail by example.com": a fork's credit line, from the newest heritage entry. Never a check mark. */
export function heritageLine(heritage: Heritage[] | undefined): string | undefined {
  const last = heritage?.at(-1);
  if (!last) return undefined;
  const web = /^did:web:([^:]+)/.exec(last.did)?.[1];
  let by: string | undefined;
  try {
    by = web ? decodeURIComponent(web) : last.did.startsWith("did:plc:") ? last.did : undefined;
  } catch {
    by = undefined;
  }
  return `Forked from ${last.name ?? "another app"}${by ? ` by ${by}` : ""}`;
}

/** The screens from a verified manifest, in declaration order. */
export function manifestScreens(manifest: unknown): AppScreen[] | undefined {
  const entries = platformFields(manifest)?.screens;
  if (!Array.isArray(entries)) return;
  const screens = entries.map(readScreen).filter(s => s !== undefined);
  if (screens.length) return screens.slice(0, MAX_SCREENS);
}

/** What Alto reads from an app's manifest (findManifest): the boot fields and the rest. */
export function manifestInfo(m: ManifestJson | undefined): ManifestInfo {
  const out: ManifestInfo = bootManifestInfo(m);
  if (!m) return out;
  const fields = platformFields(m);
  if (typeof fields?.update === "string") out.update = fields.update;
  const heritage = parseHeritage(fields?.heritage);
  if (heritage) out.heritage = heritage;
  if (fields?.home === true) out.home = true;
  if (fields?.multiple === true) out.multiple = true;
  if (typeof fields?.extension === "string" && EXTENSION_RE.test(fields.extension)) out.extension = fields.extension;
  if (fields?.placement === "server") out.placement = "server";
  if (fields && "apis" in fields) out.apis = parseApis(fields.apis);
  if (fields) {
    const permissions = parsePermissions(fields.permissions);
    if (permissions) out.permissions = permissions;
    const embeddable = parseEmbeddable(fields.embeddable);
    if (embeddable) out.embeddable = embeddable;
    if (typeof __ALTO_APP_SCREENS__ === "undefined" || __ALTO_APP_SCREENS__) {
      const screens = manifestScreens(m);
      if (screens) out.screens = screens;
    }
    if (fields.embeddableFiles === true) out.embeddableFiles = true;
    if (fields.movesIn === true) out.movesIn = true;
    if (fields.needsAccount === true) out.needsAccount = true;
    if (fields.startPage === true) out.startPage = true;
    const templates = parseTemplates(fields.templates);
    if (templates) out.templates = templates;
    const connections = parseConnections(fields.connections);
    if (connections) out.connections = connections;
    const roles = parseRoles(fields.roles);
    if (roles) out.roles = roles;
  }
  const description = typeof m.description === "string" ? m.description.replace(/\s+/g, " ").trim().slice(0, DESCRIPTION_MAX) : "";
  if (description) out.description = description;
  if (fields && "channels" in fields) {
    const channels = parseChannels(fields.channels);
    if (channels) out.channels = channels;
  }
  if (fields && ("actors" in fields || "server" in fields || "network" in fields)) Object.assign(out, parseBackend(fields));
  return out;
}

/** Reads the app's manifest from a .wbn (findManifest). */
export function readManifest(wbn: Uint8Array): ManifestInfo {
  return manifestInfo(findWbnManifest(wbn));
}

/** The modules of the app's code that run in the cloud, as its manifest names them: the field, and the path in the bundle. */
export function manifestModules({ backend, server }: Pick<ManifestInfo, "backend" | "server">): { field: string; main: string }[] {
  return [...(backend ? [{ field: "alto.actors", main: backend.main }] : []), ...(server ? [{ field: "alto.server", main: server.main }] : [])];
}

/** A packed app needs the modules, JSON schemas and MCP listing its manifest names. */
export function packedBundleError(reader: WbnReader): string | undefined {
  const read = wbnText(reader);
  const found = findManifestAt(read, reader.primary ?? "/");
  const missing = manifestModules(manifestInfo(found?.manifest)).find(({ main }) => !reader.byPath.has(`/${main}`));
  if (missing) return `${missing.field} names ${missing.main}, and the bundle has no ${missing.main}. Build it into the folder first, or correct "main" in the manifest.`;
  const screens = platformFields(found?.manifest)?.screens;
  if (Array.isArray(screens)) {
    const conflict = screenConflict(screens);
    if (conflict) return conflict;
    for (const screen of screens) for (const schema of [screen?.input, screen?.output]) {
      if (schema === undefined) continue;
      const path = mcpListingPath(schema);
      if (!path) return "alto.screens needs a path to a .json file in the bundle for each schema.";
      const text = read("/" + path);
      if (text === undefined) return `alto.screens names ${path}, and the bundle has no ${path}.`;
      try {
        JSON.parse(text);
      } catch {
        return `alto.screens: ${path} isn't JSON.`;
      }
    }
  }
  return mcpListingError(read, found);
}

/** The manifest's alto.did, read from a .wbn. */
export function manifestDid(wbn: Uint8Array): string | undefined {
  return readManifest(wbn).did;
}
