// The accounts this shell holds on hosts other than the Alto cloud (Manage
// accounts, src/account/identity/accounts.tsx): one per host, each with its URL, host
// token, DPoP key and who signed in, and the default host, kept in the shell's
// IndexedDB on the dashboard origin. App frames run on their own origins and
// never read them; requests to a host go from this page (host-client.ts).
// Every saved host is registered with the LiveWorker router, and its sign-in
// metadata read again, for whether it says it's always on (a server, not a
// device: the New dialog's rule, hosts.ts isServerHost) and on the person's
// own network (its apps' frames get the local network: hosts.ts onLocalNetwork),
// which is kept with it, so a file opened before the read knows it.
//
// In Alto Desktop the DPoP key isn't here but in the app, which proves each request (keyOf): what a page stores is a
// plain file there to every program of the person's.
//
// The Alto cloud can be the default too, as "cloud", but its account is the
// Alto Cloud sign-in (src/account/session.ts), not added or removed here.
//
// Adding one: addHost() reads the host's sign-in metadata and sends the page
// to its authorization endpoint; the host sends it back to /accounts with a
// code, and finishAddHost() trades it for the token. This shell's client_id is
// its metadata document (/oauth-client.json, served by the dashboard worker).
import { limited, takenBack } from "../../lib/answer-limit";
import { META, SAVED_HOSTS, committed, req, store } from "../../lib/db";
import { onLocalNetwork, registerLiveWorkerHost, setDefaultLiveWorkerHost, type HostFile } from "./hosts";
import {
  HostError,
  LiveWorkerHostClient,
  authorizeUrl,
  discoverHost,
  newAuthorization,
  newDpopKey,
  parseHostInput,
  redeemCode,
  revokeHostToken,
  tokenHash,
  type HostAccount,
  type HostKey,
  type HostLogin,
} from "./host-client";
import { CLOUD, SIGN_IN_ENDED, parseLiveWorkerId } from "../../lib/live-workers/model";
import { altoDesktop } from "../../lib/alto-desktop";
import { ownJar } from "../../account/sign-in/sign-in";

const PENDING = "alto-host-pending";
const listeners = new Set<() => void>();
const unregister = new Map<string, () => void>();
/** Each saved host's sign-in metadata read at registration, by id. */
const discovered = new Map<string, Promise<unknown>>();
/** Each saved host's client, by id. */
const clients = new Map<string, LiveWorkerHostClient>();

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

/** What proves a request to a saved host: its key here, or Alto Desktop, asked for one proof at a time. */
function keyOf({ url: host, key }: Pick<SavedHost, "url" | "key">): HostKey {
  if (key !== "app") return key;
  return {
    async prove(method, url, token) {
      const proof = await altoDesktop()?.hostProof?.({ host, method, url, ...(token && { tokenHash: await tokenHash(token) }) });
      // As the host itself refuses a sign-in it no longer takes: "signed-out" is the Alto cloud's word, with its own way back.
      if (!proof) throw new HostError(SIGN_IN_ENDED, `Alto on this computer has no key for ${new URL(host).host} any more. Sign in to it again.`, 401);
      return proof;
    },
  };
}
/** A saved host's client. */
export const hostClient = (h: SavedHost) => new LiveWorkerHostClient({ url: h.url, token: h.token, key: keyOf(h) });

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

/** loadHosts, but a read that fails throws. */
async function readHosts(): Promise<SavedHosts> {
  const saved = (await req((await store("readonly", META)).get(SAVED_HOSTS))) as Partial<SavedHosts> | undefined;
  const hosts = Array.isArray(saved?.hosts) ? saved.hosts : [];
  const def = saved?.default && hosts.some((h) => h.id === saved.default) ? saved.default : CLOUD;
  return { hosts, default: def };
}

async function save(next: SavedHosts) {
  await committed((await store("readwrite", META)).put(next, SAVED_HOSTS));
  register(next);
  for (const fn of listeners) fn();
}

function register({ hosts, default: def }: SavedHosts) {
  for (const off of unregister.values()) off();
  unregister.clear();
  clients.clear();
  for (const h of hosts) {
    try {
      const client = hostClient(h);
      client.localNetwork = h.localNetwork === true;
      unregister.set(h.id, registerLiveWorkerHost(client));
      clients.set(h.id, client);
      discovered.set(
        h.id,
        discoverHost(client.origin).then(
          (signIn) => {
            client.alwaysOn = signIn.alwaysOn;
            client.localNetwork = signIn.localNetwork;
            client.agentSessions = signIn.agentSessions;
            if ((h.localNetwork === true) !== signIn.localNetwork) void keepLocalNetwork(h.id, signIn.localNetwork);
          },
          () => {},
        ),
      );
    } catch {
      /* a stored host this build can't read: left out */
    }
  }
  setDefaultLiveWorkerHost(unregister.has(def) ? def : CLOUD);
}

/** Keeps a host's word on its network with it (no re-registration: its client has it already). */
async function keepLocalNetwork(id: string, on: boolean) {
  const saved = await loadHosts();
  const hosts = saved.hosts.map((h) => (h.id === id ? { ...h, localNetwork: on } : h));
  await committed((await store("readwrite", META)).put({ ...saved, hosts }, SAVED_HOSTS)).catch(() => {});
}

/**
 * Whether the app of a file (its LiveWorker id) gets the local network delegated to its frame: hosts.ts onLocalNetwork,
 * after the file's host's metadata was read this session (at most a few seconds), so a host that says so only now counts.
 */
export async function fileOnLocalNetwork(actor: string | undefined): Promise<boolean> {
  const host = parseLiveWorkerId(actor)?.host;
  if (!host || host === CLOUD) return false;
  const read = discovered.get(host);
  if (read) await Promise.race([read, new Promise((done) => setTimeout(done, 3_000))]);
  return onLocalNetwork(host);
}

/**
 * Registers the saved hosts (the shell calls this at start), and tells the listeners when there are any: Home's first
 * listing may have run before IndexedDB answered, with the cloud alone.
 */
export function startHosts(): Promise<void> {
  started = (async () => {
    const saved = await loadHosts();
    register(saved);
    if (saved.hosts.length) for (const fn of listeners) fn();
  })();
  return started;
}
let started: Promise<void> | undefined;

/** Until the saved hosts are registered and their sign-in metadata read (5 s at most each). */
async function hostsRead(): Promise<void> {
  await started?.catch(() => {});
  await Promise.all([...discovered.values()].map((d) => Promise.race([d, new Promise((done) => setTimeout(done, 5_000))])));
}

/**
 * Starts adding an account on a host, from what the user typed (an address,
 * or you@host): reads the host's sign-in metadata, then off to its
 * authorization endpoint. Throws with a message for the accounts page. `then`: the page to go back to once it's added
 * (a file's link on that host, src/pages/live-worker-open.tsx).
 */
export async function addHost(raw: string, then?: string): Promise<void> {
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
  // Alto Desktop's word that the person closed the host's sign-in window (harness-sdk's apps/alto-desktop, rules.ts closedAnswer).
  if (error === "closed") throw new Error(`The sign-in at ${new URL(pending.url).host} was closed before it was done. Add the account again to go on.`);
  if (error) throw new Error(error === "access_denied" ? "The host said no." : `The host refused: ${q.get("error_description") ?? error}.`);
  const key = altoDesktop()?.hostProof ? "app" : await newDpopKey();
  const { token, account } = await redeemCode(pending.url, { code: q.get("code")!, verifier: pending.verifier, clientId: clientId(), redirectUri: redirectUri(), key: keyOf({ url: pending.url, key }) });
  const host: SavedHost = { id: new URL(pending.url).host, url: pending.url, token, key, ...(account && { account }), addedAt: Date.now(), ...(pending.localNetwork === true && { localNetwork: true }) };
  const saved = await loadHosts();
  const old = saved.hosts.find((h) => h.id === host.id);
  await save({ ...saved, hosts: [...saved.hosts.filter((h) => h.id !== host.id), host] });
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

/** How long appsOnSavedHosts waits for each host. */
const FILES_WAIT_MS = 5_000;

/**
 * The apps with files on a saved host, by DID, each with the first host that listed one (GET /files on every saved
 * host, with its token). Throws when the saved hosts can't be read or one of them doesn't answer within FILES_WAIT_MS: then nobody here can say an app
 * has no files there.
 */
export async function appsOnSavedHosts(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const listed = await Promise.all((await readHosts()).hosts.map(async (h) => ({ id: h.id, apps: await hostClient(h).fileApps(AbortSignal.timeout(FILES_WAIT_MS)) })));
  for (const { id, apps } of listed) for (const did of apps) if (!out.has(did)) out.set(did, id);
  return out;
}

/** Signs out of a host: forgets it here and revokes its token there. If it was the default, the cloud is. */
export async function removeHost(id: string): Promise<void> {
  const saved = await loadHosts();
  const host = saved.hosts.find((h) => h.id === id);
  if (!host) return;
  await save({ hosts: saved.hosts.filter((h) => h.id !== id), default: saved.default === id ? CLOUD : saved.default });
  await revokeHostToken(host.url, host.token, keyOf(host)).catch(() => {});
}

/** Makes "cloud" or a saved host the one new LiveWorkers go to. */
export async function setDefaultHost(id: string): Promise<void> {
  const saved = await loadHosts();
  if (id !== CLOUD && !saved.hosts.some((h) => h.id === id)) return;
  await save({ ...saved, default: id });
}

/** The agents signed in to a saved host by device login, with what each may do and did (Accounts). */
export async function hostLogins(id: string): Promise<HostLogin[]> {
  const host = (await loadHosts()).hosts.find((h) => h.id === id);
  return host ? limited("read", () => new Error(`${id} didn't answer. Try again.`), (signal) => hostClient(host).logins(signal)) : [];
}

/** Ends one of them at once: its tokens stop working on that host. Again does no harm. */
export async function endHostLogin(id: string, login: string): Promise<void> {
  const host = (await loadHosts()).hosts.find((h) => h.id === id);
  if (host) await takenBack(id, () => hostClient(host).endLogin(login));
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

/** One of the shell's own agent session calls to a saved host that runs them (host-client.ts shellCall). */
export async function hostSessionCall(id: string, method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  if (!clients.get(id)?.agentSessions) await hostsRead();
  const client = clients.get(id);
  if (!client?.agentSessions) return Response.json({ error: "not-connected", message: `Alto isn't connected to ${id}, or ${id} didn't say it runs agent sessions.` }, { status: 404 });
  return client.shellCall(method, path, body, signal);
}

export function onHostsChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
