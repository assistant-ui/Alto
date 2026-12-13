// The person's connections in their appOS account (workers/cloud/connections-account.ts, 01-spec/10-connections.md), as the
// shell reaches them. Every credential stays in the cloud; the shell starts a sign-in, finishes it with the code the
// service sends back, takes a key in its own dialog, and relays an app frame's calls (POST
// /api/cloud/connections/call) with what the app's signed manifest declares.
//
// - A provider's (GitHub, 01-spec/09-github.md; an Atmosphere account, 01-spec/11-atproto.md): connected once in
//   Settings. Each app's decision is a grant like AI's (src/lib/permissions.ts), kept in the account so every device
//   and the app's LiveWorkers follow it.
// - Custom connections: a server the person chose, added in appOS's own dialog (ConnectionDialog) when an app asks
//   (appos.connections.add), removed in Settings.
import { shownName } from "./shown-name";
import { loadAccount } from "./cloud";
import { onPermissionsChanged, grantsOf, type Grant, type ProviderCapability } from "./permissions";
import { listApps } from "./apps";
import { parseCustomUrl, type ConnectionAnswer, type ConnectionInfo } from "../../../cloud/connections";
import { connectionsOf, type ConnectionsInfo } from "./swbn/manifest";

export type { ConnectionAnswer, ConnectionInfo };

export interface ConnectionPolicy {
  allowed: boolean;
  scopes: string[];
}

/** One provider in the account: set up?, connected as whom, each app's decision. */
export interface CloudProvider {
  configured: boolean;
  connected: { login: string; avatar?: string; at: number } | null;
  apps: Record<string, ConnectionPolicy>;
  /** GitHub: where to install appOS's GitHub App on an account or organization, for its private repositories. */
  install?: string;
}

/** A custom connection as Settings shows it: never its key. */
export interface CustomConnection {
  id: string;
  label: string;
  url: string;
  auth: "none" | "key" | "oauth";
  app: string;
  liveWorker?: string;
  at: number;
  /** One added for a file: who of its members now has called through it from there, by user id. */
  uses?: Record<string, { name?: string; calls: number; last: number }>;
  /** The calls through it from people who have since left the file, all together. */
  former?: number;
}

/** A connection somebody else added for a file of this person's: theirs to take off the file, never to use elsewhere. */
export interface SharedConnection {
  id: string;
  label: string;
  url: string;
  app: string;
  liveWorker: string;
  by: string;
  at: number;
}

export interface CloudConnections {
  providers: Record<string, CloudProvider>;
  custom: CustomConnection[];
  shared: SharedConnection[];
}

export class ConnectionError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const signedIn = async () => (await loadAccount()).status === "signed-in";

function call(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`/api/cloud/connections${path}`, {
    credentials: "same-origin",
    cache: "no-store",
    ...init,
    headers: init.body ? { "content-type": "application/json" } : undefined,
  });
}

async function failure(res: Response): Promise<ConnectionError> {
  const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
  return new ConnectionError(body?.error ?? "unavailable", body?.message ?? `The cloud answered ${res.status}.`);
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await call(path, { method: "POST", body: JSON.stringify(body) });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as T;
}

let cached: CloudConnections | null | undefined;
const listeners = new Set<() => void>();
export function onCloudConnectionsChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const changed = () => listeners.forEach((fn) => fn());

/** The account's connections. Null signed out. */
export async function loadCloudConnections(force = false): Promise<CloudConnections | null> {
  if (cached !== undefined && !force) return cached;
  if (!(await signedIn())) return (cached = null);
  const res = await call("").catch(() => undefined);
  cached = res?.ok ? ((await res.json()) as CloudConnections) : null;
  changed();
  return cached;
}

/** One provider in the account: set up?, connected as whom, each app's decision. Null signed out. */
export const loadCloudProvider = async (provider: ProviderCapability, force = false): Promise<CloudProvider | null> => (await loadCloudConnections(force))?.providers[provider] ?? null;

/**
 * Starts Connect: the browser goes to the provider's sign-in, which sends it back to /settings/<provider>. `account`
 * is who to sign in as, where the provider must be told (an Atmosphere account's handle).
 */
export async function startConnect(provider: ProviderCapability, account?: string): Promise<void> {
  location.assign((await post<{ url: string }>(`/${provider}/connect`, account ? { account } : {})).url);
}

/** Finishes it with what the provider sent back. */
export async function finishConnect(provider: ProviderCapability, code: string, state: string, iss?: string): Promise<string> {
  const { login } = await post<{ login: string }>(`/${provider}/connect`, { code, state, ...(iss ? { iss } : {}) });
  await loadCloudConnections(true);
  return login;
}

/** Disconnect: the provider ends appOS's authorization, and the account forgets the token. */
export async function disconnect(provider: ProviderCapability): Promise<void> {
  const res = await call(`/${provider}`, { method: "DELETE" });
  if (!res.ok) throw await failure(res);
  await loadCloudConnections(true);
}

/** The account's decision for an app, as a grant, when there is one (another device made it, or Settings did). */
export async function accountGrant(provider: ProviderCapability, did: string): Promise<Grant | undefined> {
  const p = (await loadCloudProvider(provider))?.apps[did];
  return p ? (p.allowed ? "granted" : "denied") : undefined;
}

/** Sends an app's decision to the account: allowed or not, for the scopes it declares. Null forgets it (ask again). */
export async function pushPolicy(provider: ProviderCapability, did: string, policy: ConnectionPolicy | null): Promise<void> {
  if (!(await signedIn())) return;
  const res = await call(`/${provider}/apps`, { method: "PUT", body: JSON.stringify({ [did]: policy }) }).catch(() => undefined);
  if (res?.ok) await loadCloudConnections(true);
}

/** One call of an app frame's through connection `id`, made by the cloud as the user. Throws ConnectionError when appOS won't make it. */
export async function connectionCall(did: string, declared: ConnectionsInfo | undefined, id: string, request: unknown): Promise<ConnectionAnswer> {
  if (!(await signedIn())) throw new ConnectionError("not-connected", "Sign in to appOS first.");
  return post<ConnectionAnswer>("/call", { app: did, declared: declared ?? {}, id, request });
}

/** The connections an app's page may use now. */
export async function connectionList(did: string, declared: ConnectionsInfo | undefined): Promise<ConnectionInfo[]> {
  if (!(await signedIn())) return [];
  return (await post<{ connections: ConnectionInfo[] }>("/list", { app: did, declared: declared ?? {} })).connections;
}

/** Removes a custom connection: from Settings, any of the person's, or one somebody else added for a file of theirs; from an app's page (`app`), one added for that app. */
export async function removeConnection(id: string, app?: string): Promise<boolean> {
  const res = await call(`/custom/${encodeURIComponent(id)}${app ? `?app=${encodeURIComponent(app)}` : ""}`, { method: "DELETE" });
  if (!res.ok) throw await failure(res);
  await loadCloudConnections(true);
  return ((await res.json()) as { removed: boolean }).removed;
}

// --- Adding a custom connection: appOS's own dialog (ConnectionDialog in src/components/PermissionPrompts.tsx).

/** What a custom connection is added for: the app, and the file whose LiveWorker is to use it, if one. */
interface AddTarget {
  app: string;
  liveWorker?: string;
  url: string;
  label?: string;
}

export interface ConnectionPrompt {
  id: number;
  appName: string;
  icon?: string;
  appKey: string;
  /** The server's host, from the address as the cloud will bind it (parseCustomUrl): where the key or sign-in goes. */
  host: string;
  /** The file whose LiveWorker will use it, for the file's owner and editors; absent when only the app's page will. */
  fileName?: string;
  /** The server signs people in itself (MCP's OAuth), as the cloud found before this opened. */
  oauth: boolean;
  target: AddTarget;
  answer: (added: { id: string } | undefined) => void;
}

let queue: ConnectionPrompt[] = [];
let seq = 0;
const promptListeners = new Set<() => void>();
export const currentConnectionPrompt = (): ConnectionPrompt | undefined => queue[0];
export function onConnectionPrompts(fn: () => void): () => void {
  promptListeners.add(fn);
  return () => promptListeners.delete(fn);
}

/** The dialog's answer: the connection it added, or undefined (cancelled: nothing was added). */
export function answerConnectionPrompt(id: number, added: { id: string } | undefined) {
  const p = queue.find((q) => q.id === id);
  if (!p) return;
  queue = queue.filter((q) => q.id !== id);
  p.answer(added);
  promptListeners.forEach((fn) => fn());
  if (added) void loadCloudConnections(true);
}

/**
 * appos.connections.add: asks the person, in appOS's own dialog, to connect `app` to the server at `target.url`. The
 * key they type, or the sign-in they make at the server, goes to the cloud from the dialog; the app gets the new
 * connection's id, or "denied".
 */
export async function requestConnection(app: { bundleId: string; name: string; icon?: string; key: string }, target: Omit<AddTarget, "app">, fileName?: string): Promise<{ id: string } | undefined> {
  if (!(await signedIn())) throw new ConnectionError("not-connected", "Sign in to appOS to add connections.");
  const url = parseCustomUrl(target.url);
  if (!url) throw new ConnectionError("bad-request", "A connection's address is an https URL, such as https://mcp.example.com/mcp.");
  const full: AddTarget = { ...target, app: app.bundleId, url: url.href };
  // Before the dialog opens, the cloud says the file is this app's and this person's to add to, and how the server signs in.
  const { oauth } = await post<{ oauth: boolean }>("/custom/probe", full);
  return new Promise((resolve) => {
    queue.push({ id: ++seq, appName: shownName(app.name), icon: app.icon, appKey: app.key, host: url.hostname, ...(target.liveWorker && fileName ? { fileName } : {}), oauth, target: full, answer: resolve });
    promptListeners.forEach((fn) => fn());
  });
}

/** The dialog's Connect: with the key the person typed there, or with none. */
export const addWithKey = (target: AddTarget, key?: string) => post<{ id: string }>("/custom", { ...target, ...(key ? { key } : {}) });

/** The channel a sign-in's own window tells the dialog's on: { state, id } or { state, error }. */
const SIGN_IN_CHANNEL = "appos-connection-sign-in";
const SIGN_IN_MS = 10 * 60_000;

/**
 * The dialog's Sign in: `popup` (opened by the click itself, still blank) goes to the server's sign-in page, which
 * sends it back to /settings/connections, where finishSignIn() adds the connection and tells this window. Answers
 * the connection, or throws: the window was closed, the server refused, ten minutes passed.
 */
export async function addWithSignIn(target: AddTarget, popup: Window): Promise<{ id: string }> {
  let url: URL;
  try {
    url = new URL((await post<{ url: string }>("/custom/oauth", target)).url);
  } catch (e) {
    popup.close();
    throw e;
  }
  const state = url.searchParams.get("state");
  const channel = new BroadcastChannel(SIGN_IN_CHANNEL);
  try {
    return await new Promise<{ id: string }>((resolve, reject) => {
      const done = (fn: () => void) => {
        clearInterval(closed);
        clearTimeout(late);
        fn();
      };
      channel.onmessage = (e: MessageEvent<{ state?: string; id?: string; error?: string }>) => {
        if (e.data?.state !== state) return;
        done(() => (e.data.id ? resolve({ id: e.data.id }) : reject(new ConnectionError("denied", e.data.error ?? "The sign-in didn't finish."))));
      };
      // Closed without an answer: a moment for an answer already on its way, then it is a no.
      const closed = setInterval(() => popup.closed && setTimeout(() => done(() => reject(new ConnectionError("denied", "The sign-in window was closed."))), 1500), 500);
      const late = setTimeout(() => done(() => reject(new ConnectionError("denied", "The sign-in took too long."))), SIGN_IN_MS);
      popup.location.replace(url.href);
    });
  } finally {
    channel.close();
  }
}

/** /settings/connections, in the sign-in's own window: adds the connection with what the server sent back, and tells the dialog's window. */
export async function finishSignIn(query: URLSearchParams): Promise<{ ok: boolean; message: string }> {
  const state = query.get("state") ?? "";
  const channel = new BroadcastChannel(SIGN_IN_CHANNEL);
  try {
    const code = query.get("code");
    if (!code) throw new ConnectionError("denied", query.get("error_description") ?? query.get("error") ?? "The server didn't sign you in.");
    const { id } = await post<{ id: string }>("/custom/oauth", { code, state, ...(query.get("iss") ? { iss: query.get("iss") } : {}) });
    channel.postMessage({ state, id });
    return { ok: true, message: "Connected. You can close this window." };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    channel.postMessage({ state, error: message });
    return { ok: false, message };
  } finally {
    channel.close();
  }
}

// A provider's grant changed here (the prompt, App info, Settings): the account follows, with the scopes the app
// declares, one change after another. A grant copied from the account is already there: sent back, it would carry
// this device's build's scopes (or none, for an app not installed here) in place of the ones the person allowed.
let following: Promise<void> = Promise.resolve();
onPermissionsChanged((did, cap, fromAccount) => {
  if (fromAccount || (cap !== "github" && cap !== "atproto")) return;
  following = following.then(async () => {
    const grant = (await grantsOf(did))[cap];
    if (!grant) return pushPolicy(cap, did, null);
    // An app not installed here declares nothing here: the account keeps the scopes the person allowed before.
    const app = (await listApps()).find((a) => a.bundleId === did);
    const scopes = connectionsOf(app)?.[cap]?.scopes ?? (await loadCloudProvider(cap))?.apps[did]?.scopes ?? (cap === "github" ? ["read"] : []);
    await pushPolicy(cap, did, { allowed: grant === "granted", scopes });
  }).catch(() => {});
});

/** Every grant made here so far has reached the account (or failed to). */
export const policiesSettled = (): Promise<void> => following;
