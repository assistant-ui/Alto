// The accounts this shell holds on hosts other than the Alto cloud (Manage
// accounts): one per host, each with its URL, host
// token, DPoP key and who signed in, and the default host, kept in the shell's
// IndexedDB on the dashboard origin. App frames run on their own origins and
// never read them; requests to a host go from this page.
// Every saved host is registered with the LiveWorker router, and its sign-in
// metadata read again, for whether it says it's always on (a server, not a
// device: the New dialog's rule, isServerHost) and on the person's
// own network (its apps' frames get the local network: onLocalNetwork),
// which is kept with it, so a file opened before the read knows it.
//
// In Alto Desktop the DPoP key isn't here but in the app, which proves each request (keyOf): what a page stores is a
// plain file there to every program of the person's.
//
// The Alto cloud can be the default too, as "cloud", but its account is the
// Alto Cloud sign-in, not added or removed here.
//
// Adding one: addHost() reads the host's sign-in metadata and sends the page
// to its authorization endpoint; the host sends it back to /accounts with a
// code, and finishAddHost() trades it for the token. This shell's client_id is
// its metadata document (/oauth-client.json, served by the dashboard worker).
import { offerCurrent, partError, waited } from "../../platform/browser/stale-chunks";
import { noAnswer } from "../../platform/cloud/refusal";
import { CloudError } from "../../platform/cloud/request";
import { limited, takenBack } from "../../platform/cloud/answer-limit";
import { META, SAVED_HOSTS, committed, req, store } from "../../platform/storage/db";
import { liveWorkerHosts, onLocalNetwork, registerLiveWorkerHost, setDefaultLiveWorkerHost, type HostFile, type LiveWorkerHost } from "./hosts";
import type { HostAccount, HostLogin, LiveWorkerHostClient } from "./host-client";
import { CLOUD, parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { altoDesktop } from "../../platform/desktop/alto-desktop";
import { ownJar } from "../../account/sign-in/sign-in";

const PENDING = "alto-host-pending";
const listeners = new Set<() => void>();
const unregister = new Map<string, () => void>();
type RegisteredHost = LiveWorkerHost & Pick<LiveWorkerHostClient, "origin" | "signedOut" | "agentSessions" | "shellCall"> & { /** Its client is here, or why not. */ ready(): Promise<unknown>; discover(): Promise<void> };
const clients = new Map<string, RegisteredHost>();

export interface SavedHost {
  /** Its name in LiveWorker ids: its URL's host. */
  id: string;
  url: string;
  token: string;
  /** The key its token is bound to; "app": Alto Desktop has it. */
  key: CryptoKeyPair | "app";
  /** Who signed in there, when the host said. */
  account?: HostAccount;
  addedAt: number;
  /** Its sign-in metadata said it's on the person's own network (alto_local_network), when last read. */
  localNetwork?: boolean;
}

export interface SavedHosts {
  hosts: SavedHost[];
  /** "cloud" or a saved host's id. */
  default: string;
}

/** This shell as an OAuth client: its metadata document's URL, and where hosts send the user back. */
const clientId = () => `${location.origin}/oauth-client.json`;
const redirectUri = () => `${location.origin}/accounts`;

/** The saved hosts; none when this browser has no database, or it didn't answer. */
export const loadHosts = (): Promise<SavedHosts> => readHosts().catch(() => ({ hosts: [], default: CLOUD }));

/** loadHosts, but a read that fails throws. `s`: the store to read them in, the one a change then writes to. */
async function readHosts(s?: IDBObjectStore): Promise<SavedHosts> {
  const saved = (await req((s ?? (await store("readonly", META))).get(SAVED_HOSTS))) as Partial<SavedHosts> | undefined;
  const hosts = Array.isArray(saved?.hosts) ? saved.hosts : [];
  const def = saved?.default && hosts.some((h) => h.id === saved.default) ? saved.default : CLOUD;
  return { hosts, default: def };
}

const loadClient = () =>
  waited(import("./saved-client")).catch(async (error: unknown) => {
    throw (await partError(error)) ?? error;
  });

/**
 * Changes the saved hosts, read and written in one transaction: a change at the same time, another tab's too, isn't
 * undone, and nothing is written when they can't be read. `change` answers undefined to leave them. Once committed, they
 * are registered again and the listeners told, unless `quiet`. Resolves with the hosts as they were.
 */
async function save(change: (saved: SavedHosts) => SavedHosts | undefined, { quiet = false } = {}): Promise<SavedHosts> {
  // Finish the initial registration before replacing it. Never wait for a module inside the transaction.
  if (!quiet) await startHosts();
  const s = await store("readwrite", META);
  const saved = await readHosts(s);
  const next = change(saved);
  if (!next) return saved;
  await committed(s.put(next, SAVED_HOSTS));
  if (!quiet) {
    register(next);
    for (const fn of listeners) fn();
  }
  return saved;
}

/** Route by the saved address as soon as storage answers. Only calls need the client, and a failed load is retryable. */
function savedClient(h: SavedHost): RegisteredHost {
  let client: LiveWorkerHostClient | undefined;
  let loading: Promise<LiveWorkerHostClient> | undefined;
  let discovered: Promise<void> | undefined;
  function load() {
    return loading ??= import("./saved-client").then(({ clientFor, discoverHost }) => {
      if (clients.get(h.id) !== host) throw new TypeError();
      const ready = clientFor(h);
      if (ready.id !== h.id) throw new TypeError();
      client = ready;
      ready.localNetwork = h.localNetwork === true;
      discovered = discoverHost(ready.origin).then(
        (signIn) => {
          if (clients.get(h.id) !== host) return;
          ready.alwaysOn = signIn.alwaysOn;
          ready.localNetwork = signIn.localNetwork;
          ready.agentSessions = signIn.agentSessions;
          if ((h.localNetwork === true) !== signIn.localNetwork) void keepLocalNetwork(h.id, signIn.localNetwork);
        },
        () => {},
      );
      return ready;
    }).catch(async (error: unknown) => {
      // Alto's own file is missing or broke here, not the host: a tab from before a deploy, say.
      const part = await partError(error);
      if (part) void offerCurrent(error);
      loading = undefined;
      // Nothing was sent, so nothing can have gone through.
      throw part ?? new CloudError("unreachable", noAnswer("repeatable", h.id));
    });
  }
  const host: RegisteredHost = {
    id: h.id,
    origin: new URL(h.url).origin,
    get localNetwork() { return client?.localNetwork ?? h.localNetwork === true; },
    get alwaysOn() { return client?.alwaysOn ?? false; },
    get agentSessions() { return client?.agentSessions ?? false; },
    get signedOut() { return client?.signedOut ?? false; },
    ready: load,
    discover: () => load().then(() => discovered, () => {}),
    create: async (...args) => (await load()).create(...args),
    list: async (...args) => (await load()).list(...args),
    files: async (...args) => (await load()).files(...args),
    askAgain: () => client?.askAgain(),
    fetch: (...args) => load().then(
      (c) => c.fetch(...args),
      (e: Error) => Response.json({ error: "no-answer", message: e.message }, { status: 503, headers: { "retry-after": "1" } }),
    ),
    holdBuild: async (...args) => (await load()).holdBuild(...args),
    shellCall: async (...args) => (await load()).shellCall(...args),
    prepareErrorReports: (n) => { void load().then((c) => c.prepareErrorReports(n), () => {}); },
    // With a proof ready, pagehide must send before the first await.
    errorReports: (...args) => client ? client.errorReports(...args) : load().then((c) => c.errorReports(...args)),
  };
  return host;
}

function register({ hosts, default: def }: SavedHosts) {
  for (const off of unregister.values()) off();
  unregister.clear();
  clients.clear();
  for (const h of hosts) {
    try {
      const client = savedClient(h);
      unregister.set(h.id, registerLiveWorkerHost(client));
      clients.set(h.id, client);
      void client.discover();
    } catch {
      /* a stored host this build can't read: left out */
    }
  }
  setDefaultLiveWorkerHost(unregister.has(def) ? def : CLOUD);
}

/** Keeps a host's word on its network with it (no re-registration: its client has it already). */
async function keepLocalNetwork(id: string, on: boolean) {
  await save((saved) => ({ ...saved, hosts: saved.hosts.map((h) => (h.id === id ? { ...h, localNetwork: on } : h)) }), { quiet: true }).catch(() => {});
}

/**
 * Whether the app of a file (its LiveWorker id) gets the local network delegated to its frame: onLocalNetwork,
 * after the file's host's metadata was read this session (at most a few seconds), so a host that says so only now counts.
 */
export async function fileOnLocalNetwork(actor: string | undefined): Promise<boolean> {
  const host = parseLiveWorkerId(actor)?.host;
  if (!host || host === CLOUD) return false;
  await startHosts();
  const read = clients.get(host)?.discover();
  if (read) await Promise.race([read, new Promise((done) => setTimeout(done, 3_000))]);
  return onLocalNetwork(host);
}

/**
 * Registers the saved hosts (the shell calls this at start), and tells the listeners when there are any: Home's first
 * listing may have run before IndexedDB answered, with the cloud alone.
 */
export function startHosts(): Promise<void> {
  return (started ??= (async () => {
    const saved = await loadHosts();
    if (!saved.hosts.length) return;
    register(saved);
    for (const fn of listeners) fn();
  })());
}
let started: Promise<void> | undefined;
/** The hosts there are to list, once the saved ones are registered: liveWorkerHosts alone may be asked before, and has none of them then. It never fails. */
export const hostsToList = async (): Promise<LiveWorkerHost[]> => (await startHosts().catch(() => {}), liveWorkerHosts());

/** Whether the person added `id` as a host here themselves (Manage accounts), once the saved hosts are read. */
export async function hostSaved(id: string | undefined): Promise<boolean> {
  await started?.catch(() => {});
  return id !== undefined && clients.has(id);
}

/** Until the saved hosts are registered and their sign-in metadata read (5 s at most each). */
async function hostsRead(): Promise<void> {
  await started?.catch(() => {});
  await Promise.all([...clients.values()].map((c) => Promise.race([c.discover(), new Promise((done) => setTimeout(done, 5_000))])));
}

/**
 * Starts adding an account on a host, from what the user typed (an address,
 * or you@host): reads the host's sign-in metadata, then off to its
 * authorization endpoint. Throws with a message for the accounts page. `then`: the page to go back to once it's added
 * (a file's link on that host).
 */
export async function addHost(raw: string, then?: string): Promise<void> {
  const { parseHostInput, discoverHost, newAuthorization, authorizeUrl } = await loadClient();
  const typed = parseHostInput(raw);
  if (!typed) throw new Error("Type the host's address, like home.example.com (https; http only on localhost or 127.0.0.1).");
  const signIn = await discoverHost(typed.origin);
  const { verifier, challenge, state } = await newAuthorization();
  sessionStorage.setItem(PENDING, JSON.stringify({ url: typed.origin, verifier, state, iss: signIn.iss, localNetwork: signIn.localNetwork, ...(then && { then }) }));
  location.assign(authorizeUrl(signIn, { clientId: clientId(), redirectUri: redirectUri(), challenge, state, loginHint: typed.loginHint, ownJar: ownJar() }));
}

/**
 * The host's answer on /accounts (`?code=…&state=…` or `?error=…`), once:
 * the token for a code, kept with a new DPoP key. Adding a host again
 * replaces it. Undefined when the page wasn't opened by a host; throws with
 * a message when it went wrong.
 */
export async function finishAddHost(search: string): Promise<{ host: SavedHost; then?: string } | undefined> {
  const q = new URLSearchParams(search);
  if (!q.has("state") || (!q.has("code") && !q.has("error"))) return undefined;
  history.replaceState(history.state, "", location.pathname);
  const raw = sessionStorage.getItem(PENDING);
  sessionStorage.removeItem(PENDING);
  const pending = raw ? (JSON.parse(raw) as { url: string; verifier: string; state: string; iss?: boolean; localNetwork?: boolean; then?: string }) : undefined;
  if (!pending || pending.state !== q.get("state")) throw new Error("That answer from the host doesn't match a request from here. Add the account again.");
  // RFC 9207: the host says who answered; another host's answer is refused, and so is none from a host that names itself.
  const iss = q.get("iss");
  if ((iss !== null || pending.iss) && iss !== pending.url) throw new Error("That answer came from another host. Add the account again.");
  const error = q.get("error");
  // Alto Desktop's word that the person closed the host's sign-in window (of harness-sdk).
  if (error === "closed") throw new Error(`The sign-in at ${new URL(pending.url).host} was closed before it was done. Add the account again to go on.`);
  if (error) throw new Error(error === "access_denied" ? "The host said no." : `The host refused: ${q.get("error_description") ?? error}.`);
  const { keyOf, newDpopKey, redeemCode, revokeHostToken } = await loadClient();
  const key = altoDesktop()?.hostProof ? "app" : await newDpopKey();
  const { token, account } = await redeemCode(pending.url, { code: q.get("code")!, verifier: pending.verifier, clientId: clientId(), redirectUri: redirectUri(), key: keyOf({ url: pending.url, key }) });
  const host: SavedHost = { id: new URL(pending.url).host, url: pending.url, token, key, ...(account && { account }), addedAt: Date.now(), ...(pending.localNetwork === true && { localNetwork: true }) };
  const { hosts } = await save((saved) => ({ ...saved, hosts: [...saved.hosts.filter((h) => h.id !== host.id), host] }));
  const old = hosts.find((h) => h.id === host.id);
  if (old) await revokeHostToken(old.url, old.token, keyOf(old)).catch(() => {});
  // Only a page of this shell's own: a file's or an app's link, an agent session.
  return { host, ...(typeof pending.then === "string" && /^\/(apps\/|a\/|agents)/.test(pending.then) && { then: pending.then }) };
}

/** Whether a saved host refused this shell's sign-in when last asked for its files. */
export const signedOutOf = (id: string): boolean => clients.get(id)?.signedOut === true;

/** Signs in again to a saved host that no longer takes its sign-in: addHost at its address, so it stays the default if it was. `then`: as addHost has it. */
export async function signInAgain(id: string, then?: string): Promise<void> {
  const host = (await loadHosts()).hosts.find((h) => h.id === id);
  if (host) await addHost(host.url, then);
}

/** How long hostKeeping waits for each host. */
const FILES_WAIT_MS = 5_000;

/**
 * The first saved host that keeps files of the app `did` under that DID, or undefined when none does (each saved host is
 * asked with its token: LiveWorkerHostClient.keeps, where `to` is said). Throws when the saved hosts can't be read or one
 * of them doesn't answer within FILES_WAIT_MS: then nobody here can say the app has no files there.
 */
export async function hostKeeping(did: string, to?: string): Promise<string | undefined> {
  const { hosts } = await readHosts();
  if (!hosts.length) return undefined;
  const { clientFor } = await loadClient();
  const asked = await Promise.all(hosts.map(async (h) => ({ id: h.id, keeps: await clientFor(h).keeps(did, to, AbortSignal.timeout(FILES_WAIT_MS)) })));
  return asked.find((h) => h.keeps)?.id;
}

/** How long signing out of a host waits for that host. */
const REVOKE_MS = 5_000;

/**
 * Signs out of a host: forgets it here, whatever loads or answers, then revokes its token there. If it was the default, the
 * cloud is. Callers wait for the try, and hear whether the host took it: the token is gone here by then, so a page closed
 * before the request went out would leave it valid there, and nobody would know.
 */
export async function removeHost(id: string): Promise<boolean> {
  const { hosts } = await save((saved) => {
    if (!saved.hosts.some((h) => h.id === id)) return undefined;
    return { hosts: saved.hosts.filter((h) => h.id !== id), default: saved.default === id ? CLOUD : saved.default };
  });
  const host = hosts.find((h) => h.id === id);
  if (!host) return true;
  const revoked = import("./saved-client").then(({ keyOf, revokeHostToken }) => revokeHostToken(host.url, host.token, keyOf(host)));
  return Promise.race([revoked.then(() => true, () => false), new Promise<boolean>((done) => setTimeout(done, REVOKE_MS, false))]);
}

/** Makes "cloud" or a saved host the one new LiveWorkers go to. */
export async function setDefaultHost(id: string): Promise<void> {
  await save((saved) => (id === CLOUD || saved.hosts.some((h) => h.id === id) ? { ...saved, default: id } : undefined));
}

/** Files of a host read straight from storage, even before registration. */
export const hostClient = (host: SavedHost) => ({
  async files(signal?: AbortSignal) {
    const { clientFor } = await loadClient();
    return clientFor(host).files(signal);
  },
});

/** The agents signed in to a saved host by device login, with what each may do and did (Accounts). */
export async function hostLogins(id: string): Promise<HostLogin[]> {
  const host = (await loadHosts()).hosts.find((h) => h.id === id);
  if (!host) return [];
  const { clientFor } = await loadClient();
  return limited("read", () => new Error(`${id} didn't answer. Try again.`), (signal) => clientFor(host).logins(signal));
}

/** Ends one of them at once: its tokens stop working on that host. Again does no harm. */
export async function endHostLogin(id: string, login: string): Promise<void> {
  const host = (await loadHosts()).hosts.find((h) => h.id === id);
  if (!host) return;
  const { clientFor } = await loadClient();
  await takenBack(id, () => clientFor(host).endLogin(login));
}

/**
 * The hosts the Agents page offers for sessions: saved hosts (connected in this shell) whose sign-in metadata, read this
 * session, says alto_agent_sessions. Until it's read, or when it can't be, a host isn't offered: the page never calls
 * one it doesn't know runs sessions.
 */
export async function sessionHosts(): Promise<string[]> {
  await hostsRead();
  return [...clients.values()].filter((c) => c.agentSessions).map((c) => c.id);
}

/** The person's files on a saved host (its GET /files). Throws when it isn't connected or doesn't answer. */
export async function filesOnHost(id: string): Promise<HostFile[]> {
  if (!clients.has(id)) await hostsRead();
  const client = clients.get(id);
  if (!client) throw new Error(`Alto isn't connected to ${id}.`);
  return client.files();
}

/** One of the shell's own agent session calls to a saved host that runs them (shellCall). */
export async function hostSessionCall(id: string, method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  await started?.catch(() => {});
  const client = clients.get(id);
  if (client && !client.agentSessions) {
    // Without its client nothing is known of the host: that says so itself.
    await client.ready();
    await Promise.race([client.discover(), new Promise((done) => setTimeout(done, 5_000))]);
  }
  if (!client?.agentSessions) return Response.json({ error: "not-connected", message: `Alto isn't connected to ${id}, or ${id} didn't say it runs agent sessions.` }, { status: 404 });
  return client.shellCall(method, path, body, signal);
}

export function onHostsChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
