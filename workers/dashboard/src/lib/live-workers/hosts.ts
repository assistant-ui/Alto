// The shell's hosts (apps/examples/gallery/docs/01-spec/08-live-workers.md). An app asks for an
// LiveWorker; the shell picks the host it runs on and routes every request to it.
//
// Requests arrive on the backend handle (src/lib/backend.ts) as paths:
//   GET  /actors              the user's LiveWorkers on every host
//   POST /actors/<Name>       a new LiveWorker, on the default host
//   *    /actor/<id>/<rest>   one LiveWorker, on the host its id names
// The appOS cloud is one host (Durable Objects, workers/cloud/worker.ts, reached
// through CloudSide). The others are backends the shell is signed in to
// (host-client.ts); they plug in with registerLiveWorkerHost.
import type { LazyBundle } from "../cloud";
import { CLOUD, parseLiveWorkerId, type LiveWorkerRef, type Role } from "./model";
import type { ErrorReport } from "../error-reports";

export interface LiveWorkerEntry {
  id: string;
  name: string;
  role: Role;
  /** A link that opens the app on this LiveWorker, for people who hold a role. */
  url?: string;
  /** The app's home file on its host (apps/examples/gallery/docs/01-spec/01-app-files.md, "Home files"). */
  home?: true;
  /** Its storage in bytes, when its host measures it (the appOS cloud does). */
  size?: number;
  /** Its owner opened it to the web. */
  openWeb?: true;
  /** The room for its blobs its owner gave it past the 1 GB every file has. */
  storage?: number;
  /** Someone besides its owner holds a role in it (or it is someone else's, shared with the user). */
  shared?: true;
  /** Its name on its host (the owner's Drive in the cloud). */
  title?: string;
  /** The folder it is in there, by id; at the top when absent. */
  folder?: string;
  /** Its address on its host: /<owner's handle>/<folders>/<name>, URL-encoded. */
  path?: string;
  /** When it last changed (ms), to the minute, when its host keeps that (the appOS cloud does). */
  updated?: number;
}

/**
 * The app a host's file belongs to, so a shell without it can show the file
 * and get the app (apps/examples/gallery/docs/01-spec/01-app-files.md, "Files from other devices").
 */
export interface AppRef {
  did: string;
  /** Its name, when the host knows it. */
  name?: string;
  /** Where to get it: its signed bundle (.swbn) or its update feed (JSON). Relative to the host. */
  src: string;
  /** The build the file runs, as the host keeps it: a signed bundle by hash that it serves by range (src/lib/hosted.ts). */
  bundle?: string;
}

/** One of the user's LiveWorkers on a host, of any app (GET /files). */
export interface HostFile extends LiveWorkerEntry {
  app: AppRef;
}

/** A request to one LiveWorker, as the handle carries it. */
export interface LiveWorkerHostRequest {
  method: string;
  /** Below the LiveWorker: "/_rpc", "/_info", "/live". */
  path: string;
  headers: Headers;
  body?: ArrayBuffer;
  signal?: AbortSignal;
}

/** The app on the other end of the handle. */
export interface HostedApp {
  did: string;
  /** Its name: what a new file of it is called until someone renames it. */
  name?: string;
  /** Its signed bundle (.swbn), for hosts that run its LiveWorker code from it. */
  bundle?: ArrayBuffer;
  /** An app its host serves (src/lib/hosted.ts): no bundle here, its hash, and its bytes once a host asks for them. */
  hosted?: LazyBundle;
}

/**
 * A host other than the appOS cloud: a backend the shell is signed
 * in to. It gives each request the same claims the cloud does ({ app, user,
 * roles }), and runs the app's LiveWorker class unchanged. Ids in and out are
 * whole ones, with this host's name.
 */
export interface LiveWorkerHost {
  /** Its name in LiveWorker ids: its URL's host, like "home.example.com". Never "cloud". */
  readonly id: string;
  /** It says it's always on (`appos_always_on` in its sign-in metadata): a server, not a computer that sleeps. */
  readonly alwaysOn?: boolean;
  /** It's on the person's own network (`appos_local_network` in its sign-in metadata, or its name says so: localName). */
  readonly localNetwork?: boolean;
  /**
   * `home`: the user's home file of this app there, made the first time (POST /actors/<Class>?home). "if-free" (New):
   * a new file always, the home file only while there is none.
   */
  create(app: HostedApp, name: string, opts?: { home?: boolean | "if-free" }): Promise<{ id: string }>;
  list(app: HostedApp): Promise<LiveWorkerEntry[]>;
  /** The user's LiveWorkers there of every app, each with its app (GET /files). */
  files(): Promise<HostFile[]>;
  fetch(app: HostedApp, ref: LiveWorkerRef, req: LiveWorkerHostRequest): Promise<Response>;
  /**
   * The build the app's own calls to this host name (appos.dbat.fetch(): x-appos-client-hash). `again`: the host said it
   * lacks it, so it goes up first.
   */
  holdBuild?(app: HostedApp, again: boolean): Promise<string>;
  /** Files errors in the app's pages (POST /error-reports, src/lib/error-reports.ts), as a keepalive request within the page's budget. */
  errorReports?(app: HostedApp, reports: ErrorReport[]): Promise<void>;
  /** Readies what the next `batches` errorReports need ahead (a signed proof each), so a page that's closing can send them all at once. */
  prepareErrorReports?(batches?: number): void;
}

const hosts = new Map<string, LiveWorkerHost>();
let defaultHost = CLOUD;

/** Adds a host; returns its removal. */
export function registerLiveWorkerHost(host: LiveWorkerHost): () => void {
  if (!parseLiveWorkerId(`${host.id}-A-a`) || host.id === CLOUD) throw new Error(`"${host.id}" can't name a host.`);
  hosts.set(host.id, host);
  return () => {
    if (hosts.get(host.id) === host) hosts.delete(host.id);
  };
}

/** The registered host of that name, if any. */
export const liveWorkerHost = (id: string): LiveWorkerHost | undefined => hosts.get(id);

export function liveWorkerHosts(): LiveWorkerHost[] {
  return [...hosts.values()];
}

/**
 * Whether a host is an always-on server: the appOS cloud, or a host whose sign-in metadata says so (alwaysOn). Any
 * other is a device: a computer that sleeps, which agents reach only while it's awake. The New dialog warns before
 * an app with appos.placement "server" makes a file on one.
 */
export function isServerHost(host: string): boolean {
  return host === CLOUD || hosts.get(host)?.alwaysOn === true;
}

/**
 * Whether a host's name alone puts it on the person's own network: an IP literal of a private, tailnet (CGNAT),
 * link-local or loopback range, or a name only such a network answers (localhost, .local, .ts.net, .home.arpa,
 * .internal, .lan). A public name that resolves to such an address (a tailnet host's own domain) says so itself
 * (`appos_local_network`).
 */
export function localName(host: string): boolean {
  const name = host.toLowerCase().replace(/:\d+$/, "");
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(name);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254);
  }
  if (name.startsWith("[")) return /^\[(::1|f[cd][0-9a-f]{0,2}:|fe[89ab][0-9a-f]?:)/.test(name);
  return name === "localhost" || /\.(localhost|local|ts\.net|home\.arpa|internal|lan)$/.test(name);
}

/**
 * Whether an app opened on a file of `host` gets the local network delegated to its frame (sandbox.ts, AppView): only a
 * host other than the appOS cloud that is on the person's own network, so the app's own calls reach it (appos.dbat).
 * Chrome keys the grant on the shell's origin, not the host: such an app can reach anything on the person's network
 * that the shell may, so no other app gets it this way.
 */
export function onLocalNetwork(host: string | undefined): boolean {
  if (!host || host === CLOUD) return false;
  return localName(host) || hosts.get(host)?.localNetwork === true;
}

/** Where new LiveWorkers go now: "cloud" or a registered host's id. */
export function defaultLiveWorkerHost(): string {
  return hosts.has(defaultHost) ? defaultHost : CLOUD;
}

/** Where new LiveWorkers go: "cloud" or a registered host's id. A host that isn't registered means the cloud. */
export function setDefaultLiveWorkerHost(id: string | undefined): void {
  defaultHost = id ?? CLOUD;
}

/** How the router reaches the appOS cloud for this app. */
export interface CloudSide {
  /** The handle path under /api/cloud/app/v1, as the cloud worker reads it. */
  fetch(path: string, init: { method: string; headers?: Headers; body?: ArrayBuffer; signal?: AbortSignal }): Promise<Response>;
  signedIn(): Promise<boolean>;
  /** Whether the app's manifest declares appos.actors. The cloud runs only those; an app without them has none there. */
  declared(): Promise<boolean>;
  /** The link that opens the app on a LiveWorker. */
  link(id: string): Promise<string>;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function withLinks(entries: LiveWorkerEntry[], cloud: CloudSide): Promise<LiveWorkerEntry[]> {
  return Promise.all(entries.map(async (e) => ({ ...e, url: e.url ?? (await cloud.link(e.id)) })));
}

/**
 * Routes a LiveWorker request: a Response, or undefined when it goes to the
 * cloud as it is (a LiveWorker in the cloud, or any non-LiveWorker path).
 */
export async function routeLiveWorker(app: HostedApp, req: LiveWorkerHostRequest, cloud: CloudSide): Promise<Response | undefined> {
  const pathname = req.path.split("?")[0];
  if (pathname === "/actors" && req.method === "GET") {
    // An app that declares no LiveWorkers has none in the cloud (whose LiveWorkers run the bundle's code): its LiveWorkers are
    // on other hosts only, like an app whose LiveWorkers a host serves itself.
    const declared = await cloud.declared();
    const signedIn = declared && (await cloud.signedIn());
    const others = liveWorkerHosts();
    // Signed out with no other host: the cloud's own answer (signed-out).
    if (declared && !signedIn && others.length === 0) return undefined;
    // A host that doesn't answer lists nothing; its LiveWorkers are back when it does.
    const theirs = await Promise.all(others.map((h) => h.list(app).catch(() => [])));
    let remote: LiveWorkerEntry[] = [];
    if (signedIn) {
      // The cloud is one host among the others here: when it fails, the others' files still list. Its error is the
      // answer only when there is no other host to list.
      const res = await cloud.fetch("/actors", { method: "GET", signal: req.signal }).catch((e: unknown) => {
        if (others.length === 0) throw e;
        return undefined;
      });
      if (res?.ok) remote = ((await res.json()) as { actors: LiveWorkerEntry[] }).actors;
      else if (res && others.length === 0) return res;
    }
    return json({ actors: await withLinks([...remote, ...theirs.flat()], cloud) });
  }

  const create = /^\/actors\/([A-Z][A-Za-z0-9_]{0,63})$/.exec(pathname);
  if (create && req.method === "POST") return createLiveWorker(app, create[1], cloud, { headers: req.headers, signal: req.signal });

  const one = /^\/actor\/([^/?]+)(\/.*)?$/.exec(pathname);
  if (one) {
    // An app may percent-encode the id as a path segment (a host's port: "localhost%3A8787-Board-x").
    let ref;
    try {
      ref = parseLiveWorkerId(decodeURIComponent(one[1]));
    } catch {
      ref = undefined;
    }
    if (!ref) return json({ error: "bad-actor", message: "Not a LiveWorker id." }, 404);
    if (ref.host === CLOUD) return undefined;
    const host = hosts.get(ref.host);
    if (!host) return json({ error: "no-host", message: `This live file is on ${ref.host}. Add your account there in Manage accounts.` }, 503);
    const rest = req.path.slice(`/actor/${one[1]}`.length) || "/";
    return host.fetch(app, ref, { ...req, path: rest });
  }
  return undefined;
}

/**
 * A new LiveWorker of class `name` on the user's default host (or the one the user
 * picked in the shell's New); the app has no say.
 * `home` (the shell only, never an app's own create): the user's home file of
 * this app there, the one that exists or a new one. "if-free" (New): a new file
 * always, the home file only while there is none.
 */
export async function createLiveWorker(
  app: HostedApp,
  name: string,
  cloud: CloudSide,
  {
    home = false,
    host: on,
    headers = new Headers(),
    signal,
    title,
    folder,
  }: { home?: boolean | "if-free"; host?: string; headers?: Headers; signal?: AbortSignal; title?: string; folder?: string } = {},
): Promise<Response> {
  // `host`: one the user picked (the shell's New); else the default.
  const host = hosts.get(on ?? defaultHost);
  if (on && on !== CLOUD && !host) return json({ error: "no-host", message: `${on} isn't one of your hosts.` }, 503);
  if (host) {
    let id: string;
    try {
      ({ id } = await host.create(app, name, { home }));
    } catch (e) {
      // A host's refusal ({ code, status }) or no answer at all.
      const { code, status } = e as { code?: unknown; status?: unknown };
      const message = e instanceof Error ? e.message : String(e);
      return typeof code === "string" && typeof status === "number" && status >= 400 && status < 600
        ? json({ error: code, message }, status)
        : json({ error: "no-host", message: `${host.id} didn't answer: ${message}` }, 503);
    }
    return json({ id, name, role: "owner", host: host.id, ...(home === true && { home: true }), url: await cloud.link(id) }, 201);
  }
  // ?name=: what the new file is called (the name the user gave in New, else the app's; then " (2)", …), and
  // ?folder=: where in their files (the cloud's Drive; the top when absent).
  const label = title ?? app.name;
  const q = [home === "if-free" ? "home=if-free" : home ? "home" : "", label ? `name=${encodeURIComponent(label)}` : "", folder ? `folder=${encodeURIComponent(folder)}` : ""].filter(Boolean).join("&");
  const res = await cloud.fetch(`/actors/${name}${q ? `?${q}` : ""}`, { method: "POST", headers, signal });
  if (!res.ok) return res;
  const made = (await res.json()) as { id: string; name: string; role: Role; home?: true };
  return json({ ...made, host: CLOUD, url: await cloud.link(made.id) }, res.status);
}
