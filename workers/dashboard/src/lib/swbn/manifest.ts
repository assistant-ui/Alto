// An app can declare its DID in its web app manifest, in a namespaced
// member (the standard "id" must stay a same-origin URL):
//   "appos": { "did": "did:web:simonfarshid.com:apps:todo",
//              "update": "https://simonfarshid.com/apps/todo/updates.json" }
// When present, the signed bundle's webBundleId must equal the did.
// "update" is where appOS looks for newer versions (src/lib/updates.ts).
// It is signed with the rest of the bundle, so only the publisher can set
// it; a newer signed version may change it.
//
// "version" is what App info shows. "appos.build" (a positive integer that
// goes up with every published build) orders builds: the sandbox remembers
// the highest build each copy ran and refuses lower ones (release.ts RanBuilds).
// A bundle without appos.build (from before builds) orders as build 0.
// "appos.minimumBuild" (from 1 up to appos.build): a copy that has run this
// build may be replaced by any build from minimumBuild up, the publisher's
// way to roll a bad build back. Without it, the build itself is the floor.
// "appos.channels" names more update feeds, like { "beta": "https://…" };
// the default feed (appos.update) is the "stable" channel.
// "appos.permissions" lists what the app's frame needs from the browser,
// delegated when the frame is made (an iframe's allow is fixed then):
// "local-network" lets it reach private addresses (Chrome's Local Network
// Access), once the user allowed it in appOS as the app opened (the
// "local-network" permission), "clipboard-read" lets it read what the user
// copied (Paste in a menu), once the app asked and the user allowed it in
// appOS (the "clipboard" permission); the browser still asks the user on the
// first such request.
// "appos.apis" lists the appOS APIs the app may use (APIS): a ceiling, not a
// grant. A manifest without it is from before it, and every API stays open
// to the app.
// "appos.roles" names the OS roles the app can fill, such as "ai-gateway" (src/lib/roles.ts): the person may pick
// it for one in Settings. It grants nothing by itself.
// "appos.movesIn": true says this build moves in what its frame kept for a file on this device, so the shell may move
// such a file to a host (src/lib/moves-in.ts). Without it the file stays on the device.
// No DOMParser: this runs in the sandbox's boot page, workers and Node.
import { bootManifestInfo, findWbnManifest, type BootManifestInfo, type ManifestJson } from "./boot-manifest.ts";
import { parseRoles, type RoleName } from "../roles.ts";

export { manifestPath, manifestPaths } from "./boot-manifest.ts";

/** The code a host runs for this app's LiveWorkers: their one module and its classes. */
export interface BackendInfo {
  /** The LiveWorkers' module, a path inside the bundle ("board.js"). */
  main: string;
  /** The classes it exports, one per LiveWorker name. */
  classes: string[];
}

/**
 * appos.server: one fetch handler (`export default { fetch }`) for the paths
 * it serves, such as a Next.js app's route handlers. The
 * cloud runs it as the app's server Worker; without a cloud the page runs it.
 */
export interface ServerInfo {
  /** The module, a path inside the bundle ("_appos/server.js"). */
  main: string;
  /** The paths it answers, as Next.js route patterns ("/api/items/[id]"). */
  routes: string[];
}

export interface ManifestInfo extends BootManifestInfo {
  /** "description": what the app is, in a line (its start page shows it), at most DESCRIPTION_MAX characters. */
  description?: string;
  /** appos.channels: more update feeds by name (the default is appos.update). */
  channels?: Record<string, string>;
  /** appos.update: the update manifest URL, if it is a string. */
  update?: string;
  /** appos.heritage: the apps this one was forked from, oldest first. Credit only (Heritage). */
  heritage?: Heritage[];
  /** appos.home: true when the app has a home file (apps/examples/gallery/docs/01-spec/01-app-files.md, "Home files"). */
  home?: true;
  /** appos.multiple: true when the app opens several files at once (a workspace). */
  multiple?: true;
  /**
   * appos.extension: what the app's files show after their name ("md", "board"), for show only: a file's app (its
   * DID) is its type, and its path is the same with or without it.
   */
  extension?: string;
  /**
   * appos.placement "server": the app's files work best on an always-on server host (a git server, an MCP server), so
   * the New dialog warns before one goes on a device. Absent: no preference.
   */
  placement?: "server";
  /**
   * appos.apis: the appOS APIs the app may use (APIS), in a manifest that declares them; undefined for one from before
   * appos.apis, which every API stays open to.
   */
  apis?: Api[];
  /** appos.permissions: browser features the app's frame gets (FRAME_PERMISSIONS). */
  permissions?: FramePermission[];
  /** appos.embeddable: the pages of the app other apps may show inside theirs (appos.embed), by path. */
  embeddable?: string[];
  /** appos.embeddableFiles: true, other apps may show its files inside theirs, read-only (appos.embedFile). */
  embeddableFiles?: true;
  /**
   * appos.movesIn: true when this build moves what its frame kept for a file on this device into the file's
   * LiveWorker once the file is on a host, so the shell may move the file there (src/lib/moves-in.ts).
   */
  movesIn?: true;
  /** appos.roles: the OS roles the app can fill (src/lib/roles.ts), which the person may give it in Settings. */
  roles?: RoleName[];
  /**
   * appos.connections: the person's accounts at other services the app uses through appOS (apps/examples/gallery/docs/01-spec/10-connections.md),
   * which holds each credential and makes the calls; the app never sees one. `github`: their GitHub, with these
   * scopes ("read", and "write" for an app that changes things). `atproto`: their Atmosphere account, to publish
   * records of the kinds it names. `custom`: servers the person chooses.
   */
  connections?: ConnectionsInfo;
  /** appos.actors as the code to run (module and classes), when well formed. */
  backend?: BackendInfo;
  /** appos.server, when well formed. */
  server?: ServerInfo;
  /**
   * appos.openWeb: the app may ask its files' owners to open a file to the open web, with the largest request body such a request may carry. Declaring it opens nothing.
   */
  openWeb?: OpenWebInfo;
  /**
   * appos.mcp: true when each of the app's files serves an MCP server for agents at its address + /mcp, the
   * LiveWorker's onMcp(request). The manifest is the registration.
   */
  mcp?: true;
  /**
   * appos.storage: true when the app may ask its files' owners for more room for a file's blobs than the 1 GB every
   * file has. Declaring it gives nothing.
   */
  storage?: true;
  /** Why appos.actors, appos.server, appos.network, appos.openWeb, appos.mcp or appos.storage was refused. */
  backendError?: string;
  /**
   * appos.network: the hosts the LiveWorkers may fetch (https only), or "public" for any public host (an app that
   * fetches URLs its user gives it). Missing means no host: a LiveWorker reaches nothing it did not declare. The
   * Gateway's rules: workers/cloud/egress.ts.
   */
  network?: "public" | string[];
}

/**
 * What appos.apis may list: the appOS APIs an app uses that no other manifest field declares. The list is a ceiling,
 * not a grant: a call to an API it doesn't list fails at once with code "not-declared" (notDeclared), and the shell
 * asks nothing. Each is one of two kinds, by whether there is anything for the person to judge:
 *   "declared"  a capability the app has once it lists it, with no prompt, as appos.network, appos.actors,
 *               appos.server and appos.storage are: "sign-in" (liveWorker.oauth's signIn: the tab to the file's host's sign-in start,
 *               after appOS's question naming the app and the file), "files" (the Open and New dialogs, the app's own list of its
 *               files, the Files app's every-file calls) and "install" (handing appOS an app to install, which asks
 *               the person itself).
 *   "asked"     an optional permission, asked the first time a feature needs it: "ai" (appos.LanguageModel, and the app's
 *               server's model calls: the cloud's Gateway refuses them without it), "microphone" (appos.voice) and
 *               "notifications" (pushing what its LiveWorkers notify() to the person's devices: appOS asks as the app
 *               opens, signed in; src/lib/push.ts). "notifications" counts only where listed: a manifest from before
 *               appos.apis doesn't have it (declares).
 * What other fields declare stays theirs: appos.network, appos.actors (and sharing a file), appos.server,
 * appos.connections, appos.storage, appos.openWeb, appos.mcp, and appos.permissions' clipboard-read and local-network.
 * What every app has needs no entry: its own file (appos.liveFile, liveText), its title, errors, updates, restart,
 * Settings, external links and embeds.
 */
export const APIS = { ai: "asked", microphone: "asked", notifications: "asked", files: "declared", install: "declared", "sign-in": "declared" } as const;
export type Api = keyof typeof APIS;

/** appos.apis: the names it knows, once each; anything else is ignored (a newer appOS may know it). One that isn't a list declares none. */
export function parseApis(v: unknown): Api[] {
  return Array.isArray(v) ? [...new Set(v.filter((a): a is Api => typeof a === "string" && Object.hasOwn(APIS, a)))] : [];
}

/**
 * Whether an app whose manifest lists `apis` (undefined: from before appos.apis: every API but "notifications", which
 * an app has only by listing it) may use `api`.
 */
export const declares = (apis: readonly Api[] | undefined, api: Api): boolean => (!apis && api !== "notifications") || !!apis?.includes(api);

/** What a call to an API the manifest doesn't list answers ("not-declared"): the entry to add. */
export const notDeclared = (api: Api): string =>
  `This app's manifest doesn't list "${api}" in appos.apis, so appOS refuses the call. Add "${api}" to appos.apis in its manifest.`;

/** What appos.permissions may list, and the iframe allow feature each delegates. */
const FRAME_PERMISSIONS = { "local-network": "local-network-access", "clipboard-read": "clipboard-read" } as const;
export type FramePermission = keyof typeof FRAME_PERMISSIONS;

/** appos.permissions: the known names, once each; anything else is ignored (a newer appOS may know it). */
function parsePermissions(v: unknown): FramePermission[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = [...new Set(v.filter((p): p is FramePermission => typeof p === "string" && Object.hasOwn(FRAME_PERMISSIONS, p)))];
  return out.length ? out : undefined;
}

/** What appos.connections.github may ask for: "read" (GET, HEAD and GraphQL queries) and "write" (every other call). */
const GITHUB_SCOPES = ["read", "write"] as const;
export type GithubScope = (typeof GITHUB_SCOPES)[number];
export interface GithubInfo {
  scopes: GithubScope[];
}

/**
 * appos.connections.github: { "scopes": ["read"] } (or true, the same). "write" implies "read". Unknown scopes are ignored (a
 * newer appOS may know them); a declaration with none it knows, or of another shape, is no declaration.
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
  /** "repo:<collection>" each: the kinds of records the app may publish in the person's own repo. */
  scopes: string[];
}

/** A record collection's name (an NSID), as an atproto scope names it: "app.bsky.feed.post". No wildcards. */
const ATPROTO_SCOPE = /^repo:(?=.{1,317}$)[a-zA-Z](?:[a-zA-Z0-9-]{0,62})(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,62}))+\.[a-zA-Z][a-zA-Z0-9]{0,62}$/;
const MAX_ATPROTO_SCOPES = 32;

/**
 * appos.connections.atproto: { "scopes": ["repo:app.bsky.feed.post"] }, in atproto's own spelling of "records of
 * this collection". Anything else (a wildcard, another kind of scope) is ignored: appOS only publishes for apps. A
 * declaration with none it knows is no declaration.
 */
export function parseAtproto(v: unknown): AtprotoInfo | undefined {
  const list = v && typeof v === "object" && !Array.isArray(v) ? (v as { scopes?: unknown }).scopes : undefined;
  if (!Array.isArray(list)) return undefined;
  const scopes = [...new Set(list.filter((s): s is string => typeof s === "string" && ATPROTO_SCOPE.test(s)))].sort().slice(0, MAX_ATPROTO_SCOPES);
  return scopes.length ? { scopes } : undefined;
}

export function googleScope(did: string) {
  if (did === "did:web:appos.assistant-ui.workers.dev:apps:mail") return "gmail.readonly";
  if (did === "did:web:appos.assistant-ui.workers.dev:apps:calendar") return "calendar.readonly";
  return "";
}

export const GOOGLE_SCOPES = ["gmail.readonly", "calendar.readonly"] as const;
export function googleScopes(list: unknown): string[] {
  return Array.isArray(list) ? GOOGLE_SCOPES.filter((scope) => list.includes(scope)) : [];
}

export interface ConnectionsInfo {
  google?: { scopes: string[] };
  github?: GithubInfo;
  atproto?: AtprotoInfo;
  /** The app may ask the person to add connections to servers they choose (appos.connections.add). */
  custom?: true;
}

/**
 * appos.connections: { "github": { "scopes": ["read"] }, "atproto": { "scopes": ["repo:app.bsky.feed.post"] },
 * "custom": true }. Each name is a provider appOS knows, or
 * "custom"; unknown names are ignored (a newer appOS may know them).
 */
export function parseConnections(v: unknown): ConnectionsInfo | undefined {
  const c = v && typeof v === "object" && !Array.isArray(v) ? (v as { google?: { scopes?: unknown }; github?: unknown; atproto?: unknown; custom?: unknown }) : {};
  const gh = parseGithub(c.github);
  const at = parseAtproto(c.atproto);
  const scopes = googleScopes(c.google?.scopes);
  const out: ConnectionsInfo = { ...(scopes.length ? { google: { scopes } } : {}), ...(gh ? { github: gh } : {}), ...(at ? { atproto: at } : {}), ...(c.custom === true || (!!c.custom && typeof c.custom === "object" && !Array.isArray(c.custom)) ? { custom: true as const } : {}) };
  return out.google || out.github || out.atproto || out.custom ? out : undefined;
}

/** A page's path as appos.embeddable lists it: on the app's origin, never the sandbox's own (/__appos/). */
const EMBEDDABLE_PATH = /^\/(?!\/|\\|__appos\/)[^?#\s]{0,255}$/;

/** appos.embeddable: the paths it lists, once each, at most 16; anything else is ignored. */
function parseEmbeddable(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = [...new Set(v.filter((p): p is string => typeof p === "string" && EMBEDDABLE_PATH.test(p)))].slice(0, 16);
  return out.length ? out : undefined;
}

/** The longest app description kept from a manifest; the rest is cut. */
const DESCRIPTION_MAX = 300;

/** appos.extension: 1 to 16 lowercase letters or digits, no dot. */
const EXTENSION_RE = /^[a-z0-9]{1,16}$/;

/**
 * What every app's frame gets: copying (share links and the like) and keeping the screen on while it's in front (a
 * dictation, a recipe). Without screen-wake-lock Chrome refuses navigator.wakeLock in the frame by permissions policy.
 */
export const BASE_FRAME_ALLOW = ["clipboard-write", "screen-wake-lock"] as const;

/**
 * Declared permissions the frame gets only once the user allows the app this capability (src/lib/permissions.ts).
 * Chrome keys a delegated permission on the top-level origin, so after one browser grant every frame whose allow
 * names it would use it silently, whichever app runs there.
 */
const ASKED_FRAME_PERMISSIONS = { "clipboard-read": "clipboard", "local-network": "local-network" } as const satisfies Partial<Record<FramePermission, string>>;
type AskedCapability = (typeof ASKED_FRAME_PERMISSIONS)[keyof typeof ASKED_FRAME_PERMISSIONS];

/** The allow features for an app's frame: what it declared (FRAME_PERMISSIONS), less what the user hasn't allowed. */
export function frameAllow(permissions: readonly FramePermission[] | undefined, allowed: (cap: AskedCapability) => boolean): string[] {
  return (permissions ?? [])
    .filter((p) => !Object.hasOwn(ASKED_FRAME_PERMISSIONS, p) || allowed(ASKED_FRAME_PERMISSIONS[p as keyof typeof ASKED_FRAME_PERMISSIONS]))
    .map((p) => FRAME_PERMISSIONS[p]);
}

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
 * appos.actors: { Name: { main } }, the app's LiveWorkers. v1 runs one bundled module per app, so every LiveWorker
 * names the same main. Returns it and the class names, in manifest order, or an error.
 */
function parseLiveWorkers(v: unknown): BackendInfo | { error: string } {
  if (!v || typeof v !== "object" || Array.isArray(v)) return { error: 'appos.actors must be { "Name": { "main": "worker.js" } }.' };
  const entries = Object.entries(v as Record<string, unknown>);
  if (entries.length === 0 || entries.length > MAX_BACKEND_CLASSES) {
    return { error: `appos.actors must list 1 to ${MAX_BACKEND_CLASSES} LiveWorker classes.` };
  }
  const classes: string[] = [];
  let main: string | undefined;
  for (const [name, a] of entries) {
    if (!CLASS_NAME.test(name)) return { error: `appos.actors: "${name}" is not a class name, like Board.` };
    const m = cleanMain(a && typeof a === "object" ? (a as { main?: unknown }).main : undefined);
    if (!m) return { error: `appos.actors.${name}.main must be a .js path inside the bundle, like worker.js.` };
    if (main !== undefined && m !== main) return { error: "appos.actors: every LiveWorker class must name the same main module for now." };
    main = m;
    classes.push(name);
  }
  return { main: main!, classes };
}

const MAX_SERVER_ROUTES = 256;
const ROUTE = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%\[\]\/-]{0,255}$/;

/** appos.server: { main, routes }. Returns it normalized, or an error. */
export function parseServer(v: unknown): ServerInfo | { error: string } {
  const s = v && typeof v === "object" && !Array.isArray(v) ? (v as { main?: unknown; routes?: unknown }) : undefined;
  const main = cleanMain(s?.main);
  if (!main) return { error: 'appos.server must be { "main": "server.js", "routes": ["/api/chat"] }.' };
  const routes = s!.routes;
  if (!Array.isArray(routes) || routes.length === 0 || routes.length > MAX_SERVER_ROUTES || !routes.every((r) => typeof r === "string" && ROUTE.test(r) && !r.split("/").includes(".."))) {
    return { error: `appos.server.routes must list 1 to ${MAX_SERVER_ROUTES} paths, like "/api/chat".` };
  }
  return { main, routes: [...new Set(routes as string[])] };
}

/** appos.openWeb: { maxBody } in bytes; the default and the most a request from the open web may carry. */
export interface OpenWebInfo {
  maxBody: number;
}
const OPEN_WEB_DEFAULT_BODY = 1024 * 1024;
/** The most the platform streams to a LiveWorker in one request from the open web (the Workers runtime's own cap). */
const OPEN_WEB_MAX_BODY = 100 * 1024 * 1024;

/** appos.openWeb: true, {} or { maxBody: <bytes> }, the body capped at OPEN_WEB_MAX_BODY. */
function parseOpenWeb(v: unknown): OpenWebInfo | { error: string } {
  if (v === true) return { maxBody: OPEN_WEB_DEFAULT_BODY };
  if (!v || typeof v !== "object" || Array.isArray(v)) return { error: 'appos.openWeb must be { "maxBody": <bytes> }.' };
  const max = (v as { maxBody?: unknown }).maxBody;
  if (max === undefined) return { maxBody: OPEN_WEB_DEFAULT_BODY };
  if (!Number.isSafeInteger(max) || (max as number) < 1) return { error: "appos.openWeb.maxBody must be a whole number of bytes." };
  return { maxBody: Math.min(max as number, OPEN_WEB_MAX_BODY) };
}

type BackendFields = "backend" | "backendError" | "network" | "server" | "openWeb" | "mcp" | "storage";

/** Validates appos.actors, appos.server, appos.network, appos.openWeb, appos.mcp and appos.storage; never throws. */
function parseBackend(appos: Record<string, unknown>): Pick<ManifestInfo, BackendFields> {
  const out: Pick<ManifestInfo, BackendFields> = {};
  const net = appos.network;
  if (net === "public") out.network = "public";
  else if (
    Array.isArray(net) &&
    net.length <= MAX_NETWORK_HOSTS &&
    net.every((h) => typeof h === "string" && HOST.test(h))
  ) {
    out.network = [...new Set(net as string[])];
  } else if (net !== undefined && net !== "none") {
    // An older manifest's "none" lists no host, as a missing appos.network does: every app has the network.
    out.backendError = `appos.network must be "public" or a list of up to ${MAX_NETWORK_HOSTS} lowercase host names.`;
  }
  if ("server" in appos) {
    const server = parseServer(appos.server);
    if ("error" in server) {
      out.backendError = server.error;
      return out;
    }
    if (!out.backendError) out.server = server;
  }
  if (!("actors" in appos)) return out;
  const r = parseLiveWorkers(appos.actors);
  if ("error" in r) {
    out.backendError = r.error;
    return out;
  }
  if (!out.backendError) out.backend = r;
  // Only LiveWorkers are opened to the web, one file at a time.
  if ("openWeb" in appos && !out.backendError) {
    const open = parseOpenWeb(appos.openWeb);
    if ("error" in open) out.backendError = open.error;
    else out.openWeb = open;
  }
  // Only LiveWorkers serve MCP: each file's own, at its address.
  if ("mcp" in appos && !out.backendError) {
    if (appos.mcp === true) out.mcp = true;
    else out.backendError = "appos.mcp must be true: each file serves MCP at its address + /mcp (onMcp).";
  }
  // Only LiveWorkers keep blobs: room is asked for one file at a time.
  if ("storage" in appos && !out.backendError) {
    if (appos.storage === true) out.storage = true;
    else out.backendError = "appos.storage must be true: the app may ask a file's owner for more room (appos.requestStorage).";
  }
  return out;
}

/**
 * appos.companion: the pages (paths in the bundle) the app opens on its companion origin, for code it runs but doesn't
 * trust (workers/sandbox/src/config.ts; the sandbox's service worker reads it). That origin's service worker opens no
 * other page. Up to 16 absolute paths ("/a/page.html"); undefined if malformed or empty.
 */
export function parseCompanion(v: unknown): string[] | undefined {
  if (!Array.isArray(v) || !v.length || v.length > 16) return undefined;
  return v.every((p) => typeof p === "string" && p.startsWith("/") && !p.startsWith("//") && !p.includes("\\")) ? [...new Set(v as string[])] : undefined;
}

/** A channel name: lowercase, like "beta" or "dev". */
export const CHANNEL_NAME = /^[a-z][a-z0-9-]{0,31}$/;
/** The channel appos.update is. */
export const DEFAULT_CHANNEL = "stable";
const MAX_CHANNELS = 8;

/**
 * appos.channels: { name: feed URL }. Malformed entries, and "stable" (that
 * is appos.update), are dropped; the URLs are checked when used.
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
 * One entry of appos.heritage: an app this one was forked from. Whoever signs a bundle writes its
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

/** The most entries of appos.heritage that are read: the newest ones. */
export const MAX_HERITAGE = 32;

/** appos.heritage as written: its well-formed entries, the last MAX_HERITAGE. Undefined when there are none. */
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

/** What appOS reads from an app's manifest (findManifest): the boot fields and the rest. */
export function manifestInfo(m: ManifestJson | undefined): ManifestInfo {
  const out: ManifestInfo = bootManifestInfo(m);
  if (!m) return out;
  const appos = m.appos && typeof m.appos === "object" ? (m.appos as Record<string, unknown>) : undefined;
  if (typeof appos?.update === "string") out.update = appos.update;
  const heritage = parseHeritage(appos?.heritage);
  if (heritage) out.heritage = heritage;
  if (appos?.home === true) out.home = true;
  if (appos?.multiple === true) out.multiple = true;
  if (typeof appos?.extension === "string" && EXTENSION_RE.test(appos.extension)) out.extension = appos.extension;
  if (appos?.placement === "server") out.placement = "server";
  if (appos && "apis" in appos) out.apis = parseApis(appos.apis);
  if (appos) {
    const permissions = parsePermissions(appos.permissions);
    if (permissions) out.permissions = permissions;
    const embeddable = parseEmbeddable(appos.embeddable);
    if (embeddable) out.embeddable = embeddable;
    if (appos.embeddableFiles === true) out.embeddableFiles = true;
    if (appos.movesIn === true) out.movesIn = true;
    const connections = parseConnections(appos.connections);
    if (connections) out.connections = connections;
    const roles = parseRoles(appos.roles);
    if (roles) out.roles = roles;
  }
  const description = typeof m.description === "string" ? m.description.replace(/\s+/g, " ").trim().slice(0, DESCRIPTION_MAX) : "";
  if (description) out.description = description;
  if (appos && "channels" in appos) {
    const channels = parseChannels(appos.channels);
    if (channels) out.channels = channels;
  }
  if (appos && ("actors" in appos || "server" in appos || "network" in appos)) Object.assign(out, parseBackend(appos));
  return out;
}

/** Reads the app's manifest from a .wbn (findManifest). */
export function readManifest(wbn: Uint8Array): ManifestInfo {
  return manifestInfo(findWbnManifest(wbn));
}

/** The manifest's appos.did, read from a .wbn. */
export function manifestDid(wbn: Uint8Array): string | undefined {
  return readManifest(wbn).did;
}
