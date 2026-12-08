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
// the highest build each origin ran and refuses older ones (release.ts).
// Apps without a build order by a dot-number version ("1.2.3", up to four
// integers), as before; a missing version counts as 0, so such apps can be
// updated freely but give no rollback protection.
// "appos.channels" names more update feeds, like { "beta": "https://…" };
// the default feed (appos.update) is the "stable" channel.
// "appos.permissions" lists what the app's frame needs from the browser,
// delegated when the frame is made (an iframe's allow is fixed then):
// "local-network" lets it reach private addresses (Chrome's Local Network
// Access); the browser still asks the user on the first such request.
// No DOMParser: this runs in the sandbox's boot page, workers and Node.
import { Bundle } from "wbn";
import { parseBuild } from "./release.ts";
import { isValidDid, isValidNsid } from "@atproto/syntax";

export { compareVersions, parseVersion } from "./release.ts";

function pathOf(url: string, base = "/"): string {
  return new URL(url, new URL(base, "https://bundle.invalid/")).pathname;
}

/** appos.actors: { Name: { main } }, the app's LiveWorkers (01-spec/08-live-workers.md). */
export type LiveWorkersInfo = Record<string, { main: string }>;

/** The code a host runs for this app's LiveWorkers: their one module and its classes. */
export interface BackendInfo {
  /** The LiveWorkers' module, a path inside the bundle ("board.js"). */
  main: string;
  /** The classes it exports, one per LiveWorker name. */
  classes: string[];
}

/**
 * appos.server: one fetch handler (`export default { fetch }`) for the paths
 * it serves, such as a Next.js app's route handlers (docs/nextjs.md). The
 * cloud runs it as the app's server Worker; without a cloud the page runs it.
 */
export interface ServerInfo {
  /** The module, a path inside the bundle ("_appos/server.js"). */
  main: string;
  /** The paths it answers, as Next.js route patterns ("/api/items/[id]"). */
  routes: string[];
}

export interface ManifestInfo {
  /** appos.did; non-strings are stringified so they never match a DID. */
  did?: string;
  /** "version", if present (validated by verifyBundle, see release.ts). */
  version?: string;
  /** "description": what the app is, in a line (its start page shows it), at most DESCRIPTION_MAX characters. */
  description?: string;
  /** appos.build, if present and a positive integer. */
  build?: number;
  /** Why appos.build was refused, when it is present but malformed. */
  buildError?: string;
  /** appos.channels: more update feeds by name (the default is appos.update). */
  channels?: Record<string, string>;
  /** appos.update: the update manifest URL, if it is a string. */
  update?: string;
  /** appos.home: true when the app has a home file (01-spec/01-app-files.md, "Home files"). */
  home?: true;
  /** appos.multiple: true when the app opens several files at once (a workspace). */
  multiple?: true;
  /**
   * appos.extension: what the app's files show after their name ("md", "board"), for show only: a file's app (its
   * DID) is its type, and its path is the same with or without it (docs/backend.md, "File paths").
   */
  extension?: string;
  /**
   * appos.placement "server": the app's files work best on an always-on server host (a git server, an MCP server), so
   * the New dialog warns before one goes on a device. Absent: no preference.
   */
  placement?: "server";
  /** appos.permissions: browser features the app's frame gets (FRAME_PERMISSIONS). */
  permissions?: FramePermission[];
  /** appos.embeddable: the pages of the app other apps may show inside theirs (appos.embed), by path. */
  embeddable?: string[];
  /**
   * appos.github: the app uses the user's GitHub through appOS (01-spec/09-github.md), with these scopes ("read",
   * and "write" for an app that changes things). appOS holds the token and makes the calls; the app never sees it.
   */
  github?: GithubInfo;
  /**
   * appos.atproto: the app uses the user's Atmosphere account through appOS (01-spec/10-atproto.md): the collections it
   * may write, the blob types it may upload, and the services it may query through the user's PDS. A ceiling: the user
   * allows it once, and appOS makes every call with the session it holds.
   */
  atproto?: AtprotoInfo;
  /** appos.actors as the code to run (module and classes), when well formed. */
  backend?: BackendInfo;
  /** appos.actors. */
  actors?: LiveWorkersInfo;
  /** appos.server, when well formed. */
  server?: ServerInfo;
  /**
   * appos.openWeb: the app may ask its files' owners to open a file to the open web (docs/backend.md, "Open to the
   * web"), with the largest request body such a request may carry. Declaring it opens nothing.
   */
  openWeb?: OpenWebInfo;
  /**
   * appos.mcp: true when each of the app's files serves an MCP server for agents at its address + /mcp, the
   * LiveWorker's onMcp(request) (docs/backend.md, "MCP"). The manifest is the registration.
   */
  mcp?: true;
  /**
   * appos.storage: true when the app may ask its files' owners for more room for a file's blobs than the 1 GB every
   * file has (docs/backend.md, "More room for files"). Declaring it gives nothing.
   */
  storage?: true;
  /** Why appos.actors, appos.server, appos.network, appos.openWeb, appos.mcp or appos.storage was refused. */
  backendError?: string;
  /**
   * appos.network: the hosts the LiveWorkers may fetch (https only), "public" for any public host (an app that
   * fetches URLs its user gives it, such as Switchboard), or "none". Missing means "none": a LiveWorker reaches
   * nothing it did not declare. The Gateway's rules: cloud/egress.ts.
   */
  network?: "none" | "public" | string[];
}

/** What appos.permissions may list, and the iframe allow feature each delegates. */
export const FRAME_PERMISSIONS = { "local-network": "local-network-access" } as const;
export type FramePermission = keyof typeof FRAME_PERMISSIONS;

/** appos.permissions: the known names, once each; anything else is ignored (a newer appOS may know it). */
export function parsePermissions(v: unknown): FramePermission[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = [...new Set(v.filter((p): p is FramePermission => typeof p === "string" && Object.hasOwn(FRAME_PERMISSIONS, p)))];
  return out.length ? out : undefined;
}

/** What appos.github may ask for: "read" (GET, HEAD and GraphQL queries) and "write" (every other call). */
export const GITHUB_SCOPES = ["read", "write"] as const;
export type GithubScope = (typeof GITHUB_SCOPES)[number];
export interface GithubInfo {
  scopes: GithubScope[];
}

/**
 * appos.github: { "scopes": ["read"] } (or true, the same). "write" implies "read". Unknown scopes are ignored (a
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

/** A service the app queries through the user's PDS (atproto-proxy): these methods, at that service. */
export interface AtprotoRpc {
  lxm: string[];
  aud: string;
}
/** An atproto space type the app keeps data in (a pilot: the host turns it on per app), and the collections in it. */
export interface AtprotoSpace {
  type: string;
  collections: string[];
}
export interface AtprotoInfo {
  collections: string[];
  blobs: string[];
  rpc: AtprotoRpc[];
  /** Spaces: access-controlled, not public (apps/docs/content/01-spec/10-atproto.md, "Spaces"). */
  spaces?: AtprotoSpace[];
}

const ATPROTO_LIST_MAX = 32;
const listOf = (v: unknown, ok: (s: unknown) => s is string) => (Array.isArray(v) ? [...new Set(v.filter(ok))].slice(0, ATPROTO_LIST_MAX) : []);
// NSIDs and DIDs are checked with @atproto/syntax. Blob types and services follow the grammar blob and rpc scopes take
// (@atproto/oauth-scopes, which the cloud builds scopes with): that parser brings zod and @atproto/did, about 80 KB
// of the sandbox's service worker, which reads manifests too.
const isNsid = (s: unknown): s is string => isValidNsid(s);
/** "type/subtype", "type/*" or "*\/*", with RFC 6838's name characters. */
const MIME_RE = /^(\*\/\*|[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/(\*|[a-z0-9][a-z0-9!#$&^_.+-]{0,126}))$/;
const isMime = (s: unknown): s is string => typeof s === "string" && MIME_RE.test(s);
/** A service DID with its fragment (did:web:knotless.dev#knotless_appview), never "*": an app names who it queries. */
const isService = (s: unknown): s is string => {
  if (typeof s !== "string") return false;
  const [did, fragment, ...rest] = s.split("#");
  return !rest.length && isValidDid(did) && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(fragment ?? "");
};

/**
 * appos.atproto: { "collections": [NSID…], "blobs": [MIME…], "rpc": [{ "lxm": [NSID…], "aud": "did:web:…#…" }],
 * "spaces": [{ "type": NSID, "collections": [NSID…] }] }, each optional (true or {} is whoami only). MIME types are case-insensitive and kept lowercase, as requests send them.
 * Entries appOS can't read are ignored, as with appos.github; a value of another shape is no declaration.
 */
export function parseAtproto(v: unknown): AtprotoInfo | undefined {
  if (v === true) return { collections: [], blobs: [], rpc: [] };
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const d = v as { collections?: unknown; blobs?: unknown; rpc?: unknown; spaces?: unknown };
  const rpc: AtprotoRpc[] = [];
  for (const r of Array.isArray(d.rpc) ? d.rpc : []) {
    const { lxm, aud } = (r ?? {}) as { lxm?: unknown; aud?: unknown };
    const methods = listOf(lxm, isNsid);
    if (isService(aud) && methods.length && rpc.length < ATPROTO_LIST_MAX) rpc.push({ lxm: methods, aud });
  }
  const spaces: AtprotoSpace[] = [];
  for (const sp of Array.isArray(d.spaces) ? d.spaces : []) {
    const { type, collections } = (sp ?? {}) as { type?: unknown; collections?: unknown };
    const inside = listOf(collections, isNsid);
    if (isNsid(type) && inside.length && spaces.length < ATPROTO_LIST_MAX && !spaces.some((x) => x.type === type)) spaces.push({ type, collections: inside });
  }
  return {
    collections: listOf(d.collections, isNsid),
    blobs: listOf(Array.isArray(d.blobs) ? d.blobs.map((b) => (typeof b === "string" ? b.toLowerCase() : b)) : d.blobs, isMime),
    rpc,
    ...(spaces.length ? { spaces } : {}),
  };
}

/** What one call may reach: the app's declaration, cut to what the user allowed. */
export function ceilingOf(declared: AtprotoInfo, policy: AtprotoInfo): AtprotoInfo {
  const rpc: AtprotoRpc[] = [];
  for (const r of declared.rpc) {
    const allowed = policy.rpc.filter((p) => p.aud === r.aud).flatMap((p) => p.lxm);
    const lxm = r.lxm.filter((m) => allowed.includes(m));
    if (lxm.length) rpc.push({ lxm, aud: r.aud });
  }
  const spaces: AtprotoSpace[] = [];
  for (const sp of declared.spaces ?? []) {
    const allowed = policy.spaces?.find((p) => p.type === sp.type)?.collections ?? [];
    const collections = sp.collections.filter((c) => allowed.includes(c));
    if (collections.length) spaces.push({ type: sp.type, collections });
  }
  return {
    collections: declared.collections.filter((c) => policy.collections.includes(c)),
    blobs: declared.blobs.filter((b) => policy.blobs.includes(b)),
    rpc,
    ...(spaces.length ? { spaces } : {}),
  };
}

/** Whether `ceiling` holds all of `want`: else the user hasn't seen part of what the app now declares. */
export function holds(ceiling: AtprotoInfo, want: AtprotoInfo): boolean {
  const c = ceilingOf(want, ceiling);
  const count = (i: AtprotoInfo) => [i.collections.length, i.blobs.length, i.rpc.flatMap((r) => r.lxm).length, (i.spaces ?? []).flatMap((x) => x.collections).length].join();
  return count(c) === count(want);
}

/** A page's path as appos.embeddable lists it: on the app's origin, never the sandbox's own (/__appos/). */
const EMBEDDABLE_PATH = /^\/(?!\/|\\|__appos\/)[^?#\s]{0,255}$/;

/** appos.embeddable: the paths it lists, once each, at most 16; anything else is ignored. */
export function parseEmbeddable(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = [...new Set(v.filter((p): p is string => typeof p === "string" && EMBEDDABLE_PATH.test(p)))].slice(0, 16);
  return out.length ? out : undefined;
}

/** The longest app description kept from a manifest; the rest is cut. */
export const DESCRIPTION_MAX = 300;

/** appos.extension: 1 to 16 lowercase letters or digits, no dot. */
export const EXTENSION_RE = /^[a-z0-9]{1,16}$/;

/**
 * What every app's frame gets: copying (share links and the like) and keeping the screen on while it's in front (a
 * dictation, a recipe). Without screen-wake-lock Chrome refuses navigator.wakeLock in the frame by permissions policy.
 */
export const BASE_FRAME_ALLOW = ["clipboard-write", "screen-wake-lock"] as const;

/** The allow features for an app's frame: what it declared (FRAME_PERMISSIONS). */
export function frameAllow(permissions: readonly FramePermission[] | undefined): string[] {
  return (permissions ?? []).map((p) => FRAME_PERMISSIONS[p]);
}

const MODULE_PATH = /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.m?js$/;
const CLASS_NAME = /^[A-Z][A-Za-z0-9_]{0,63}$/;
const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
export const MAX_BACKEND_CLASSES = 16;
export const MAX_NETWORK_HOSTS = 32;

const cleanMain = (m: unknown) => {
  const main = typeof m === "string" ? m.replace(/^\/+/, "") : undefined;
  return main && MODULE_PATH.test(main) && !main.split("/").includes("..") ? main : undefined;
};

/**
 * appos.actors: { Name: { main } }. v1 runs one bundled module per app, so
 * every LiveWorker names the same main. Returns the normalized LiveWorkers or an error.
 */
export function parseLiveWorkers(v: unknown): { actors: LiveWorkersInfo; main: string } | { error: string } {
  if (!v || typeof v !== "object" || Array.isArray(v)) return { error: 'appos.actors must be { "Name": { "main": "worker.js" } }.' };
  const entries = Object.entries(v as Record<string, unknown>);
  if (entries.length === 0 || entries.length > MAX_BACKEND_CLASSES) {
    return { error: `appos.actors must list 1 to ${MAX_BACKEND_CLASSES} LiveWorker classes.` };
  }
  const liveWorkers: LiveWorkersInfo = {};
  let main: string | undefined;
  for (const [name, a] of entries) {
    if (!CLASS_NAME.test(name)) return { error: `appos.actors: "${name}" is not a class name, like Board.` };
    const m = cleanMain(a && typeof a === "object" ? (a as { main?: unknown }).main : undefined);
    if (!m) return { error: `appos.actors.${name}.main must be a .js path inside the bundle, like worker.js.` };
    if (main !== undefined && m !== main) return { error: "appos.actors: every LiveWorker class must name the same main module for now." };
    main = m;
    liveWorkers[name] = { main: m };
  }
  return { actors: liveWorkers, main: main! };
}

export const MAX_SERVER_ROUTES = 256;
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
export const OPEN_WEB_DEFAULT_BODY = 1024 * 1024;
/** The most the platform streams to a LiveWorker in one request from the open web (the Workers runtime's own cap). */
export const OPEN_WEB_MAX_BODY = 100 * 1024 * 1024;

/** appos.openWeb: true, {} or { maxBody: <bytes> }, the body capped at OPEN_WEB_MAX_BODY. */
export function parseOpenWeb(v: unknown): OpenWebInfo | { error: string } {
  if (v === true) return { maxBody: OPEN_WEB_DEFAULT_BODY };
  if (!v || typeof v !== "object" || Array.isArray(v)) return { error: 'appos.openWeb must be { "maxBody": <bytes> }.' };
  const max = (v as { maxBody?: unknown }).maxBody;
  if (max === undefined) return { maxBody: OPEN_WEB_DEFAULT_BODY };
  if (!Number.isSafeInteger(max) || (max as number) < 1) return { error: "appos.openWeb.maxBody must be a whole number of bytes." };
  return { maxBody: Math.min(max as number, OPEN_WEB_MAX_BODY) };
}

type BackendFields = "backend" | "backendError" | "network" | "actors" | "server" | "openWeb" | "mcp" | "storage";

/** Validates appos.actors, appos.server, appos.network, appos.openWeb, appos.mcp and appos.storage; never throws. */
export function parseBackend(appos: Record<string, unknown>): Pick<ManifestInfo, BackendFields> {
  const out: Pick<ManifestInfo, BackendFields> = {};
  const net = appos.network;
  if (net === undefined || net === "none") out.network = "none";
  else if (net === "public") out.network = "public";
  else if (
    Array.isArray(net) &&
    net.length <= MAX_NETWORK_HOSTS &&
    net.every((h) => typeof h === "string" && HOST.test(h))
  ) {
    out.network = [...new Set(net as string[])];
  } else {
    out.backendError = `appos.network must be "none", "public" or a list of up to ${MAX_NETWORK_HOSTS} lowercase host names.`;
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
  if (!out.backendError) {
    out.backend = { main: r.main, classes: Object.keys(r.actors) };
    out.actors = r.actors;
  }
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

/** A channel name: lowercase, like "beta" or "dev". */
export const CHANNEL_NAME = /^[a-z][a-z0-9-]{0,31}$/;
/** The channel appos.update is. */
export const DEFAULT_CHANNEL = "stable";
export const MAX_CHANNELS = 8;

/**
 * appos.channels: { name: feed URL }. Malformed entries, and "stable" (that
 * is appos.update), are dropped; the URLs are checked when used.
 */
export function parseChannels(v: unknown): Record<string, string> | undefined {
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

/** Where an app's manifest may be, in order: its primary document's <link rel=manifest>, then the usual paths. */
export function manifestPaths(html: string, primary: string): string[] {
  const candidates: string[] = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1] ?? "";
    const href = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1];
    if (href && rel.toLowerCase().split(/\s+/).includes("manifest")) candidates.push(pathOf(href, primary));
  }
  candidates.push("/manifest.webmanifest", "/manifest.json");
  return candidates;
}

/** Reads the app's manifest from a .wbn: the <link rel=manifest>, else
 * /manifest.webmanifest or /manifest.json. */
export function readManifest(wbn: Uint8Array): ManifestInfo {
  const bundle = new Bundle(wbn);
  const byPath = new Map(bundle.urls.map((u) => [pathOf(u), u]));
  const text = (path: string) => {
    const url = byPath.get(path);
    if (!url) return undefined;
    const res = bundle.getResponse(url);
    return res.status === 200 ? new TextDecoder().decode(res.body) : undefined;
  };
  const primary = pathOf(bundle.primaryURL ?? "/");
  const html = text(primary) ?? text("/index.html") ?? "";
  for (const path of manifestPaths(html, primary)) {
    const json = text(path);
    if (json === undefined) continue;
    let m: { appos?: { did?: unknown; update?: unknown } & Record<string, unknown>; version?: unknown; description?: unknown };
    try {
      m = JSON.parse(json);
    } catch {
      continue;
    }
    if (!m || typeof m !== "object") continue;
    const out: ManifestInfo = {};
    if (m.appos && typeof m.appos === "object" && "did" in m.appos) {
      out.did = typeof m.appos.did === "string" ? m.appos.did : JSON.stringify(m.appos.did);
    }
    if (m.appos && typeof m.appos === "object" && typeof m.appos.update === "string") {
      out.update = m.appos.update;
    }
    if (m.appos && typeof m.appos === "object" && m.appos.home === true) out.home = true;
    if (m.appos && typeof m.appos === "object" && m.appos.multiple === true) out.multiple = true;
    if (m.appos && typeof m.appos === "object" && typeof m.appos.extension === "string" && EXTENSION_RE.test(m.appos.extension)) out.extension = m.appos.extension;
    if (m.appos && typeof m.appos === "object" && m.appos.placement === "server") out.placement = "server";
    if (m.appos && typeof m.appos === "object") {
      const permissions = parsePermissions(m.appos.permissions);
      if (permissions) out.permissions = permissions;
      const embeddable = parseEmbeddable(m.appos.embeddable);
      if (embeddable) out.embeddable = embeddable;
      const github = parseGithub(m.appos.github);
      if (github) out.github = github;
      const atproto = parseAtproto(m.appos.atproto);
      if (atproto) out.atproto = atproto;
    }
    if (m.version !== undefined) out.version = typeof m.version === "string" ? m.version : JSON.stringify(m.version);
    const description = typeof m.description === "string" ? m.description.replace(/\s+/g, " ").trim().slice(0, DESCRIPTION_MAX) : "";
    if (description) out.description = description;
    if (m.appos && typeof m.appos === "object" && "build" in m.appos) {
      const build = parseBuild(m.appos.build);
      if (build === undefined) out.buildError = "appos.build must be a whole number from 1 to 2147483647.";
      else out.build = build;
    }
    if (m.appos && typeof m.appos === "object" && "channels" in m.appos) {
      const channels = parseChannels(m.appos.channels);
      if (channels) out.channels = channels;
    }
    if (m.appos && typeof m.appos === "object" && ("actors" in m.appos || "server" in m.appos || "network" in m.appos)) {
      Object.assign(out, parseBackend(m.appos));
    }
    return out;
  }
  return {};
}

/** One file of a .wbn by path ("/backend.js"), or undefined if it has none. */
export function readBundleFile(wbn: Uint8Array, path: string): Uint8Array | undefined {
  const bundle = new Bundle(wbn);
  const want = pathOf(path);
  const url = bundle.urls.find((u) => pathOf(u) === want);
  if (!url) return undefined;
  const res = bundle.getResponse(url);
  return res.status === 200 ? res.body : undefined;
}

/** The manifest's appos.did, read from a .wbn. */
export function manifestDid(wbn: Uint8Array): string | undefined {
  return readManifest(wbn).did;
}
