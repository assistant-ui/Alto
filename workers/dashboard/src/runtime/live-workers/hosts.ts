// The shell's hosts. An app asks for an
// LiveWorker; the shell picks the host it runs on and routes every request to it.
//
// Requests arrive on the backend handle as paths:
//   GET  /actors              the user's LiveWorkers on every host
//   POST /actors/<Name>       a new LiveWorker, on the default host
//   *    /actor/<id>/<rest>   one LiveWorker, on the host its id names
// The Alto cloud is one host (Durable Objects, reached
// through CloudSide). The others are backends the shell is signed in to;
// they plug in with registerLiveWorkerHost.
import type { LazyBundle } from "../../apps/install/cloud-bundles";
import { PartError } from "../../platform/browser/stale-chunks";
import { neverSent, noAnswer } from "../../platform/cloud/refusal";
import { baseName, wholeCharacters } from "../../../../../packages/protocol/src/file-names.ts";
import { CLOUD, CLOUD_NAME, parseLiveWorkerId, type LiveWorkerRef, type Role } from "../../../../../packages/protocol/src/live-workers.ts";
import type { ErrorReport } from "../../../../../packages/protocol/src/error-reports";

export interface LiveWorkerEntry {
  id: string;
  name: string;
  role: Role;
  /** A link that opens the app on this LiveWorker, for people who hold a role. */
  url?: string;
  /** The app's home file on its host. */
  home?: true;
  /** Its storage in bytes, when its host measures it (the Alto cloud does). */
  size?: number;
  /** Its owner opened it to the web. */
  openWeb?: true;
  /** The room for its blobs its owner gave it past the 1 GB every file has. */
  storage?: number;
  /** Someone besides its owner holds a role in it (or it is someone else's, shared with the user). */
  shared?: true;
  /** Its name on its host (the owner's Drive in the cloud). */
  title?: string;
  /** A starting name on a host where later renames stay on the device. */
  initialTitle?: string;
  /** The folder it is in there, by id; at the top when absent. */
  folder?: string;
  /** Its address on its host: /<owner's handle>/<folders>/<name>, URL-encoded. */
  path?: string;
  /** Unsaved draft: exists on its host, not placed in Drive yet. */
  draft?: true;
  /** When it last changed (ms), to the minute, when its host keeps that (the Alto cloud does). */
  updated?: number;
}

/**
 * The app a host's file belongs to, so a shell without it can show the file
 * and get the app.
 */
export interface AppRef {
  did: string;
  /** Its name, when the host knows it. */
  name?: string;
  /** Where to get it: its signed bundle (.wbn) or its update feed (JSON). Relative to the host. */
  src: string;
  /** The build the file runs, as the host keeps it: a signed bundle by hash that it serves by range. */
  bundle?: string;
}

/** One of the user's LiveWorkers on a host, of any app (GET /files). */
export interface HostFile extends LiveWorkerEntry {
  app: AppRef;
  /** A share link of the user's own file works now (the cloud's GET /api/cloud/actors alone). */
  link?: true;
  /** Somebody gave the file its name, not its app's title or Alto's number (the same route alone). */
  named?: true;
}

/**
 * A listed file as the shell takes it from a host: with the home mark only where the host also says the person owns it.
 * The mark alone is the host's word, and a host somebody else runs may put it on a file of theirs; a home file is the
 * person's own, in what opens as theirs and in every list. Asked where the answer of a host added to Alto enters
 * (the host client's list and files). The Alto cloud's own lists (listOnHosts, the cloud tree,
 * a host's file as it opens) don't come through here: homeIn asks it of those.
 */
export function ownHome<T extends { home?: true; role: Role }>(entry: T): T {
  if (!entry.home || entry.role === "owner") return entry;
  const { home: _, ...rest } = entry;
  return rest as T;
}

/**
 * The person's home file of an app among what a host listed: the one it marks so, and says they own. Of an added host
 * ownHome has asked that already; this is the one place that asks it of what the Alto cloud lists, and what opens as the
 * person's own stands on it.
 */
export const homeIn = (entries: readonly Pick<LiveWorkerEntry, "id" | "home" | "role">[] | undefined): string | undefined => entries?.find((e) => e.home && e.role === "owner")?.id;

/** A request to one LiveWorker, as the handle carries it. */
export interface LiveWorkerHostRequest {
  method: string;
  /** Below the LiveWorker: "/_rpc", "/_info", "/live". */
  path: string;
  headers: Headers;
  body?: ArrayBuffer;
  signal?: AbortSignal;
}

/**
 * For whoever waits on a create: hears `true` right before the request that makes the file goes out, and `false` when it was refused
 * for want of the app's build, which goes up first and may take any time. Throws where nobody waits any more: nothing is sent then.
 */
export type Sending = (now: boolean) => void;

/** The app on the other end of the handle. */
export interface HostedApp {
  did: string;
  /** Its name: what a new file of it is called until someone renames it. */
  name?: string;
  /** Its signed bundle (.wbn), for hosts that run its LiveWorker code from it. */
  bundle?: ArrayBuffer;
  /** An app its host serves: no bundle here, its hash, and its bytes once a host asks for them. */
  hosted?: LazyBundle;
}

/**
 * A host other than the Alto cloud: a backend the shell is signed
 * in to. It gives each request the same claims the cloud does ({ app, user,
 * roles }), and runs the app's LiveWorker class unchanged. Ids in and out are
 * whole ones, with this host's name.
 */
export interface LiveWorkerHost {
  /** Its name in LiveWorker ids: its URL's host, like "home.example.com". Never "cloud". */
  readonly id: string;
  /** It says it's always on (`alto_always_on` in its sign-in metadata): a server, not a computer that sleeps. */
  readonly alwaysOn?: boolean;
  /** It's on the person's own network (`alto_local_network` in its sign-in metadata). */
  readonly localNetwork?: boolean;
  /**
   * `home`: the user's home file of this app there, made the first time (POST /actors/<Class>?home). "if-free" (New):
   * a new file always, the home file only while there is none.
   */
  create(app: HostedApp, name: string, opts?: { home?: boolean | "if-free"; title?: string; sending?: Sending }): Promise<{ id: string }>;
  /** The user's LiveWorkers of this app there. It and `files` fail when the host doesn't answer in time, or `signal` gives up on it. */
  list(app: HostedApp, signal?: AbortSignal): Promise<LiveWorkerEntry[]>;
  /** The user's LiveWorkers there of every app, each with its app (GET /files). */
  files(signal?: AbortSignal): Promise<HostFile[]>;
  /** A host that just ran out of time isn't asked for its files again for a while: this ends that (Try again). */
  askAgain(): void;
  fetch(app: HostedApp, ref: LiveWorkerRef, req: LiveWorkerHostRequest): Promise<Response>;
  /**
   * The build the app's own calls to this host name (backend.fetch(): x-alto-client-hash). `again`: the host said it
   * lacks it, so it goes up first.
   */
  holdBuild?(app: HostedApp, again: boolean): Promise<string>;
  /** Files errors in the app's pages (POST /error-reports), as a keepalive request within the page's budget. */
  errorReports?(app: HostedApp, reports: ErrorReport[]): Promise<void>;
  /** Readies what the next `batches` errorReports need ahead (a signed proof each), so a page that's closing can send them all at once. */
  prepareErrorReports?(batches?: number): void;
}

const hosts = new Map<string, LiveWorkerHost>();
let defaultHost = CLOUD;

/** Adds a host; returns its removal. */
export function registerLiveWorkerHost(host: LiveWorkerHost): () => void {
  if (!parseLiveWorkerId(`${host.id}-A-a`) || host.id === CLOUD) throw new Error(`${host.id} can't name a host.`);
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

/** What an error calls the Alto Cloud account that is missing: by its name for someone who has an account on another host (useCloudSignIn). */
export const cloudWord = (): string => (hosts.size ? CLOUD_NAME : "Alto");
export const cloudSignIn = (): string => (hosts.size ? `Sign in to ${CLOUD_NAME}` : "Sign in");

/**
 * Whether a host is an always-on server: the Alto cloud, or a host whose sign-in metadata says so (alwaysOn). Any
 * other is a device: a computer that sleeps, which agents reach only while it's awake. The New dialog warns before
 * an app with alto.placement "server" makes a file on one.
 */
export function isServerHost(host: string): boolean {
  return host === CLOUD || hosts.get(host)?.alwaysOn === true;
}

/**
 * Whether an app opened on a file of `host` gets the local network delegated to its frame (AppView): only a host the
 * person connected in this shell (a saved host, registered here) whose sign-in metadata says it is on their own network
 * (alto_local_network), so the app's own calls reach it (backend.fetch). Never from the file's id alone: anyone can name
 * any host in a link (`localhost-Board-x`). Chrome keys the grant on the shell's origin, not the host: such an app can
 * reach anything on the person's network that the shell may, so no other app gets it this way.
 */
export function onLocalNetwork(host: string | undefined): boolean {
  if (!host || host === CLOUD) return false;
  return hosts.get(host)?.localNetwork === true;
}

/** Where new LiveWorkers go now: "cloud" or a registered host's id. */
export function defaultLiveWorkerHost(): string {
  return hosts.has(defaultHost) ? defaultHost : CLOUD;
}

/** Where new LiveWorkers go: "cloud" or a registered host's id. A host that isn't registered means the cloud. */
export function setDefaultLiveWorkerHost(id: string | undefined): void {
  defaultHost = id ?? CLOUD;
}

/** How the router reaches the Alto cloud for this app. */
export interface CloudSide {
  /** The handle path under /api/cloud/app/v1, as the cloud worker reads it. */
  fetch(path: string, init: { method: string; headers?: Headers; body?: ArrayBuffer; signal?: AbortSignal; sending?: Sending }): Promise<Response>;
  signedIn(): Promise<boolean>;
  /** Whether the app's manifest declares alto.actors. The cloud runs only those; an app without them has none there. */
  declared(): Promise<boolean>;
  /** The link that opens the app on a LiveWorker. */
  link(id: string): Promise<string>;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function withLinks(entries: LiveWorkerEntry[], cloud: CloudSide): Promise<LiveWorkerEntry[]> {
  return Promise.all(entries.map(async (e) => ({ ...e, url: e.url ?? (await cloud.link(e.id)) })));
}

/** Try again: hosts that just ran out of time are asked again by the next listing, not left out for a while. */
export const askHostsAgain = () => hosts.forEach((h) => h.askAgain());

/** An app's LiveWorkers on the hosts asked, and the hosts that didn't answer ("cloud" among them): what is on those isn't known. */
export interface LiveWorkerList {
  entries: LiveWorkerEntry[];
  missing: string[];
}

/**
 * The user's LiveWorkers of an app on the cloud and on `others`. The cloud's own answer instead where it is the one host
 * and refuses: a Response, or undefined for the caller to ask it (signed out).
 */
export async function listOnHosts(app: HostedApp, cloud: CloudSide, others: LiveWorkerHost[], signal?: AbortSignal): Promise<LiveWorkerList | Response | undefined> {
  // An app that declares no LiveWorkers has none in the cloud (whose LiveWorkers run the bundle's code): its LiveWorkers are
  // on other hosts only, like an app whose LiveWorkers a host serves itself.
  const declared = await cloud.declared();
  const signedIn = declared && (await cloud.signedIn());
  // Signed out with no other host: the cloud's own answer (signed-out).
  if (declared && !signedIn && others.length === 0) return undefined;
  // A host that doesn't answer lists nothing, and is named in `missing`; its LiveWorkers are back when it does.
  const missing: string[] = [];
  const theirs = Promise.all(others.map((h) => h.list(app).catch((): LiveWorkerEntry[] => (missing.push(h.id), []))));
  let remote: LiveWorkerEntry[] = [];
  if (signedIn) {
    // The cloud is one host among the others here: when it fails, the others' files still list. Its error is the
    // answer only when there is no other host to list.
    const res = await cloud.fetch("/actors", { method: "GET", signal }).catch((e: unknown) => {
      if (others.length === 0) throw e;
      return undefined;
    });
    if (res?.ok) remote = ((await res.json()) as { actors: LiveWorkerEntry[] }).actors;
    else if (res && others.length === 0) return res;
    else missing.push(CLOUD);
  }
  const entries = [...remote, ...(await theirs).flat()];
  return { entries, missing };
}

/** What an app hears when a host doesn't answer: which one is the shell's to know, and only its own pages say it. */
export const NO_ANSWER = "Alto can't reach what this needs right now. Try again in a moment.";

/**
 * Routes a LiveWorker request: a Response, or undefined when it goes to the
 * cloud as it is (a LiveWorker in the cloud, or any non-LiveWorker path).
 */
export async function routeLiveWorker(app: HostedApp, req: LiveWorkerHostRequest, cloud: CloudSide): Promise<Response | undefined> {
  const pathname = req.path.split("?")[0];
  if (pathname === "/actors" && req.method === "GET") {
    const listed = await listOnHosts(app, cloud, liveWorkerHosts(), req.signal);
    // Which hosts are off is the shell's to know, not an app's.
    return listed && "entries" in listed ? json({ actors: await withLinks(listed.entries, cloud) }) : listed;
  }

  const create = /^\/actors\/([A-Z][A-Za-z0-9_]{0,63})$/.exec(pathname);
  if (create && req.method === "POST") {
    const appTitle = new URLSearchParams(req.path.slice(pathname.length)).get("name") ?? undefined;
    const res = await createLiveWorker(app, create[1], cloud, { appTitle, headers: req.headers, signal: req.signal });
    // Nor which host it is that didn't answer.
    const { error } = res.ok ? {} : ((await res.clone().json().catch(() => null)) as { error?: unknown } | null) ?? {};
    return error === "no-host" || error === "no-answer" ? json({ error, message: NO_ANSWER }, res.status) : res;
  }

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
 * always, the home file only while there is none. `once`: an id the caller made up for this file, the same each time it
 * asks again, so a create cut off after it was done makes no second file. The cloud alone knows it; another host makes a
 * new one.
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
    appTitle,
    folder,
    draft = false,
    exact = false,
    named = false,
    once,
    sending,
  }: { home?: boolean | "if-free"; host?: string; headers?: Headers; signal?: AbortSignal; title?: string; appTitle?: string; folder?: string; draft?: boolean; exact?: boolean; named?: boolean; once?: string; sending?: Sending } = {},
): Promise<Response> {
  // Only an app’s suggestion goes to hosts where the shell keeps personal names on the device.
  const suggested = baseName(appTitle, "") || undefined;
  // `host`: one the user picked (the shell's New); else the default.
  const host = hosts.get(on ?? defaultHost);
  if (on && on !== CLOUD && !host) return json({ error: "no-host", message: `${on} isn't one of your hosts.` }, 503);
  if (host) {
    let id: string;
    try {
      ({ id } = await host.create(app, name, { home, title: suggested, sending }));
    } catch (e) {
      // A host's refusal ({ code, status }) or no answer at all.
      const { code, status } = e as { code?: unknown; status?: unknown };
      const message = e instanceof Error ? e.message : String(e);
      return typeof code === "string" && typeof status === "number" && status >= 400 && status < 600
        ? json({ error: code, message }, status)
        : json({ error: "no-answer", message: e instanceof PartError || neverSent(e) ? message : e instanceof TypeError ? noAnswer("once", host.id) : `${host.id} didn't answer: ${message}` }, 503);
    }
    return json({ id, name, role: "owner", host: host.id, ...(home === true && { home: true }), url: await cloud.link(id) }, 201);
  }
  // ?name=: what the new file is called (the name from New or the app, else the app's own name; then " (2)", …),
  // ?folder=: where in their files (the cloud's Drive; the top when absent), and ?draft=1 for an unsaved draft.
  // ?exact=1: a person typed the name, so a taken one is refused ("name-taken"), not numbered. ?named=1: a person typed
  // it earlier, so a taken one is numbered. Either way no app renames it (alto.setTitle).
  // A title kept on this device before Dec 29, 2026 may end in half an emoji.
  const label = wholeCharacters(suggested ?? title ?? app.name ?? "");
  const q = [home === "if-free" ? "home=if-free" : home ? "home" : "", draft && !home ? "draft=1" : "", label ? `name=${encodeURIComponent(label)}` : "", label && exact ? "exact=1" : "", label && named ? "named=1" : "", folder ? `folder=${encodeURIComponent(folder)}` : "", once ? `once=${once}` : ""].filter(Boolean).join("&");
  const res = await cloud.fetch(`/actors/${name}${q ? `?${q}` : ""}`, { method: "POST", headers, signal, sending });
  if (!res.ok) return res;
  const made = (await res.json()) as { id: string; name: string; role: Role; home?: true };
  return json({ ...made, host: CLOUD, url: await cloud.link(made.id) }, res.status);
}
