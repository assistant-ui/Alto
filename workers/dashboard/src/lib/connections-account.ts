// The person's connections in their appOS account (workers/cloud/connections-account.ts, apps/examples/gallery/docs/01-spec/10-connections.md), as the
// shell reaches them. Every credential stays in the cloud; the shell starts a sign-in, finishes it with the code the
// service sends back, takes a key in its own dialog, and relays an app frame's calls (POST
// /api/cloud/connections/call) with what the app's signed manifest declares.
//
// - A provider's (GitHub, apps/examples/gallery/docs/01-spec/09-github.md; an Atmosphere account, apps/examples/gallery/docs/01-spec/11-atproto.md): connected once in
//   Settings. Each app's decision is a grant like AI's (src/lib/permissions.ts), kept in the account so every device
//   and the app's LiveWorkers follow it.
// - Custom connections: a server the person chose, added in appOS's own dialog (ConnectionDialog) when an app asks
//   (appos.connections.add), removed in Settings.
import { authorLine, type PublisherOf } from "./publisher";
import { shownName } from "./shown-name";
import { accountResource, signedIn } from "./account-resource";
import { type ProviderCapability } from "./permissions";
import { parseCustomUrl, type GoogleOptions, type ConnectionAnswer, type ConnectionInfo } from "../../../cloud/connections";
import { type ConnectionsInfo } from "./swbn/manifest";


// The account's answer, as the cloud types it.
export type {
  ConnectionPolicy,
  ProviderSummary as CloudProvider,
  CustomSummary as CustomConnection,
  SharedSummary as SharedConnection,
  ConnectionsSummary as CloudConnections,
} from "../../../cloud/connections";
import type { ConnectionPolicy, ProviderSummary as CloudProvider, ConnectionsSummary as CloudConnections } from "../../../cloud/connections";
import { promptQueue } from "./prompt-queue";
import { answerAddPrompt } from "./shell-actions";
import { standing } from "./ai-account";

export class ConnectionError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const connections = accountResource<CloudConnections>("connections");
const call = connections.call;

async function failure(res: Response): Promise<ConnectionError> {
  const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
  return new ConnectionError(body?.error ?? "unavailable", body?.message ?? `The cloud answered ${res.status}.`);
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await call(path, { method: "POST", body: JSON.stringify(body) });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as T;
}

export const onCloudConnectionsChanged = connections.onChanged;
/** The account's connections. Null signed out. */
export const loadCloudConnections = connections.load;

/** One provider in the account: set up?, connected as whom, each app's decision. Null signed out. */
export const loadCloudProvider = async (provider: ProviderCapability, force = false): Promise<CloudProvider | null> => (await loadCloudConnections(force))?.providers[provider] ?? null;

/**
 * Starts Connect: the browser goes to the provider's sign-in, which sends it back to /settings/<provider>. `account`
 * is who to sign in as, where the provider must be told (an Atmosphere account's handle).
 */
export async function startConnect(provider: ProviderCapability, account?: string, google?: GoogleOptions): Promise<void> {
  location.assign((await post<{ url: string }>(`/${provider}/connect`, google ? { google } : account ? { account } : {})).url);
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
  const result = await res.json() as { revoked: boolean };
  await loadCloudConnections(true);
  if (provider === "google" && !result.revoked) throw new Error("Disconnected here. Remove appOS access in your Google Account to finish revoking it.");
}

/**
 * Sets an app's decision in the account, its one copy signed in (src/lib/permissions.ts setGrant): allowed or not, for
 * the scopes the person was shown. Null forgets it (ask again). `as`: the user id it was made under (the cloud refuses
 * it, "other-user", when someone else is signed in). `at`: when the person made it; the account takes it only if no
 * later decision stands there. Resolves with the decision that stands after. Throws the account's refusal.
 */
export async function pushPolicy(provider: ProviderCapability, did: string, policy: ConnectionPolicy | null, as?: string, at?: number): Promise<ConnectionPolicy | null> {
  const query = new URLSearchParams({ ...(as ? { as } : {}), ...(at ? { at: String(at), now: String(Date.now()) } : {}) }).toString();
  const res = await call(`/${provider}/apps${query ? `?${query}` : ""}`, { method: "PUT", body: JSON.stringify({ [did]: policy }) });
  if (!res.ok) throw await failure(res);
  const stands = standing<ConnectionPolicy>(await res.json().catch(() => null), did, policy);
  // The kept answer takes the decision that stands first: a failed read after it must not show it undone.
  takePolicy(provider, did, stands);
  void loadCloudConnections(true);
  return stands;
}

/** The kept answer takes a policy the account took (here, or in another tab: grant-outbox.ts). */
export function takePolicy(provider: ProviderCapability, did: string, policy: ConnectionPolicy | null): void {
  connections.patch((s) => {
    const apps = s.providers[provider]?.apps;
    if (!apps) return;
    if (policy) apps[did] = policy;
    else delete apps[did];
  });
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
  /** Who the app is by, as appOS checked it (publisher.ts authorLine). */
  publisher: string;
  /** The server's host, from the address as the cloud will bind it (parseCustomUrl): where the key or sign-in goes. */
  host: string;
  /** The file whose LiveWorker will use it, for the file's owner and editors; absent when only the app's page will. */
  fileName?: string;
  /** The server signs people in itself (MCP's OAuth), as the cloud found before this opened. */
  oauth: boolean;
  /** Where that sign-in is: the host of the server's authorization server, which may be another service's. */
  signIn?: string;
  target: AddTarget;
  /** Undefined: cancelled. Null: refused unseen, the person having cancelled another of the app's dialogs. */
  answer: (added: { id: string } | undefined | null) => void;
}

const prompts = promptQueue<ConnectionPrompt>();
export const currentConnectionPrompt = prompts.current;
export const onConnectionPrompts = prompts.on;

/** The dialog's answer: the connection it added, or undefined (cancelled: nothing was added). */
export function answerConnectionPrompt(id: number, added: { id: string } | undefined) {
  answerAddPrompt(prompts, id, added);
  if (added) void loadCloudConnections(true);
}

/**
 * appos.connections.add: asks the person, in appOS's own dialog, to connect `app` to the server at `target.url`. The
 * key they type, or the sign-in they make at the server, goes to the cloud from the dialog; the app gets the new
 * connection's id, or "denied". Null: not asked, as `mayAsk` said, or refused unseen (shell-actions.ts answerAddPrompt).
 */
export async function requestConnection(app: PublisherOf & { name: string; icon?: string; key: string }, target: Omit<AddTarget, "app">, fileName: string | undefined, mayAsk: () => boolean): Promise<{ id: string } | undefined | null> {
  if (!(await signedIn())) throw new ConnectionError("not-connected", "Sign in to appOS to add connections.");
  const url = parseCustomUrl(target.url);
  if (!url) throw new ConnectionError("bad-request", "A connection's address is an https URL, such as https://mcp.example.com/mcp.");
  const full: AddTarget = { ...target, app: app.bundleId, url: url.href };
  // Before the dialog opens, the cloud says the file is this app's and this person's to add to, and how the server signs in.
  const { oauth, signIn } = await post<{ oauth: boolean; signIn?: string }>("/custom/probe", full);
  // The person cancelled another of the app's dialogs while this one's probe ran.
  if (!mayAsk()) return null;
  const [added] = await prompts.ask({ appName: shownName(app.name), icon: app.icon, appKey: app.key, publisher: authorLine(app), host: url.hostname, ...(target.liveWorker && fileName ? { fileName } : {}), oauth, ...(signIn ? { signIn } : {}), target: full });
  return added;
}

/** The dialog's Connect: with the key the person typed there, or with none. */
export const addWithKey = (target: AddTarget, key?: string) => post<{ id: string }>("/custom", { ...target, ...(key ? { key } : {}) });

/** Whether the server at `target.url` signs people in itself (MCP's OAuth), before a key is asked for: the Agents page's own add form. */
export const probeConnection = (target: AddTarget) => post<{ oauth: boolean; signIn?: string }>("/custom/probe", target);

/** The channel a sign-in's own window tells the dialog's on: { state, id } or { state, error }. */
const SIGN_IN_CHANNEL = "appos-connection-sign-in";
const SIGN_IN_MS = 10 * 60_000;

/**
 * The dialog's Sign in: `popup` (opened by the click itself, still blank) goes to the server's sign-in page, which
 * sends it back to /settings/connections, where finishSignIn() adds the connection and tells this window. Answers
 * the connection, or throws: the window was closed, the server refused, ten minutes passed.
 */
export async function addWithSignIn(target: AddTarget, popup: Window, signIn?: string): Promise<{ id: string }> {
  let url: URL;
  try {
    // The sign-in host the dialog named: the cloud refuses a server that now sends the person elsewhere.
    url = new URL((await post<{ url: string }>("/custom/oauth", { ...target, ...(signIn ? { signIn } : {}) })).url);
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
