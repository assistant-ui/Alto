// The person's connections in their Alto account (the cloud's ConnectionsAccount), as the
// shell reaches them. Every credential stays in the cloud; the shell starts a sign-in, finishes it with the code the
// service sends back, takes a key in its own dialog, and relays an app frame's calls (POST
// /api/cloud/connections/call) with what the app's signed manifest declares.
//
// - A provider's (GitHub, an Atmosphere account): connected once in
//   Settings. Each app's decision is a grant like AI's, kept in the account so every device
//   and the app's LiveWorkers follow it.
// - Custom connections: a server the person chose, added in Alto's own dialog (ConnectionDialog) when an app asks
//   (alto.connections.add), removed in Settings.
import { authorLine, type PublisherOf } from "../../apps/catalog/publisher";
import { fileName as shownFile, shownName } from "../../../../../packages/protocol/src/shown-name";
import { accountResource, decisionPut, type Clicked, signedIn } from "../account-resource";
import { limited } from "../../platform/cloud/answer-limit";
import { answeredJson, noAnswer, RefusalError as ConnectionError, type Again } from "../../platform/cloud/refusal";
import { type ProviderCapability } from "../../runtime/permissions/permissions";
import { parseCustomUrl, readAnswer, type ConnectionAnswer, type ConnectionInfo } from "../../../../cloud/integrations/connections/connections";
import { type ConnectionsInfo } from "../../../../../packages/app-bundle/src/swbn/manifest";
import type { ExpandedSet } from "../../../../cloud/integrations/connections/atproto-sets";


// The account's answer, as the cloud types it.
export type {
  ConnectionPolicy,
  ProviderSummary as CloudProvider,
  CustomSummary as CustomConnection,
  SharedSummary as SharedConnection,
  ConnectionsSummary as CloudConnections,
} from "../../../../cloud/integrations/connections/connections";
import type { ConnectionPolicy, CustomSummary as CustomConnection, ProviderSummary as CloudProvider, ConnectionsSummary as CloudConnections } from "../../../../cloud/integrations/connections/connections";
import { promptQueue } from "../../runtime/permissions/prompt-queue";
import { answerAddPrompt } from "../../shell/shell-actions";
import { standing } from "../../runtime/capabilities/ai-account";
import { SIGN_IN_ENDED } from "../../../../../packages/protocol/src/live-workers";
import { hostSessionCall } from "../../runtime/live-workers/saved-hosts";
import { cloudWord } from "../../runtime/live-workers/hosts";

/** What every call here throws: the account's refusal or no answer, or the shell's own no. */
export { ConnectionError };

const connections = accountResource<CloudConnections>("connections");

/**
 * `host`: a saved host that runs agent sessions (sessionHosts), whose own custom connections its
 * sessions open (`/alto-host/v1/connections/custom…`, the same bodies); none: the Alto account's.
 */
const post = <T>(path: string, again: Again, body: unknown, host?: string): Promise<T> =>
  host ? askHost<T>(host, again, "POST", path, body) : connections.call<T>(again, path, { method: "POST", body: JSON.stringify(body) });

const askHost = <T>(host: string, again: Again, method: string, path: string, body?: unknown): Promise<T> =>
  limited(method === "GET" ? "read" : "change", () => new ConnectionError("unavailable", noAnswer(again, host)), (signal, heard) => answeredJson<T>(
    again,
    hostSessionCall(host, method, `/connections${path}`, body, signal).then(async (res) => {
      heard();
      if (res.status === 401 && ((await res.clone().json().catch(() => null)) as { error?: unknown } | null)?.error === SIGN_IN_ENDED) throw new ConnectionError("not-connected", `You're signed out of ${host}.`);
      return res;
    }),
    host,
  ));

/** A connection of the person's agent sessions, as the Agents page shows it. */
export type SessionConnection = Pick<CustomConnection, "id" | "label" | "url" | "auth" | "signedOut">;

/** A host's custom connections for its agent sessions (`host`: as post's). */
export async function hostConnections(host: string): Promise<SessionConnection[]> {
  return (await askHost<{ custom: SessionConnection[] }>(host, "repeatable", "GET", "/custom")).custom;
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
export async function startConnect(provider: ProviderCapability, account?: string): Promise<void> {
  location.assign((await post<{ url: string }>(`/${provider}/connect`, "repeatable", account ? { account } : {})).url);
}

/** Each permission set among an app's atproto scopes, taken apart by the cloud (its atproto-sets.ts), by scope. */
export async function atprotoSets(scopes: string[]): Promise<Record<string, ExpandedSet>> {
  if (!scopes.some((s) => s.startsWith("include:"))) return {};
  return (await post<{ sets: Record<string, ExpandedSet> }>("/atproto/sets", "repeatable", { scopes })).sets;
}

/** Finishes it with what the provider sent back. */
export async function finishConnect(provider: ProviderCapability, code: string, state: string, iss?: string): Promise<string> {
  const { login } = await post<{ login: string }>(`/${provider}/connect`, "once", { code, state, ...(iss ? { iss } : {}) });
  await loadCloudConnections(true);
  return login;
}

/** Disconnect: the account asks the provider to end Alto's authorization, and forgets the token either way. Resolves with whether the provider confirmed it. */
export async function disconnect(provider: ProviderCapability): Promise<boolean> {
  const answer = await connections.change<{ unconfirmed?: true }>(`/${provider}`, { method: "DELETE" }, (now) => !now.providers[provider]?.connected);
  // Gone, with the answer lost: nobody heard what the provider said.
  return !!answer && !answer.unconfirmed;
}

/**
 * Sets an app's decision in the account, its one copy signed in (setGrant): allowed or not, for
 * the scopes the person was shown. Null forgets it (ask again). `as`: the user id it was made under (the cloud refuses
 * it, "other-user", when someone else is signed in). `at`: when the person made it; the account takes it only if no
 * later decision stands there. Resolves with the decision that stands after. Throws the account's refusal.
 */
export async function pushPolicy(provider: ProviderCapability, did: string, policy: ConnectionPolicy | null, as: string, clicked: Clicked): Promise<ConnectionPolicy | null> {
  const stands = standing<ConnectionPolicy>(await connections.call("repeatable", ...decisionPut(`/${provider}/apps`, { [did]: policy }, as, clicked)), did, policy);
  // The kept answer takes the decision that stands first: a failed read after it must not show it undone.
  takePolicy(as, provider, did, stands);
  void loadCloudConnections(true);
  return stands;
}

/** The kept answer takes a policy the account took (here, or in another tab: the grants' outbox). */
export function takePolicy(as: string, provider: ProviderCapability, did: string, policy: ConnectionPolicy | null): void {
  connections.patch(as, (s) => {
    const apps = s.providers[provider]?.apps;
    if (!apps) return;
    if (policy) apps[did] = policy;
    else delete apps[did];
  });
}

/** One call of an app frame's through connection `id`, made by the cloud as the user. Throws ConnectionError when Alto won't make it. */
export async function connectionCall(did: string, declared: ConnectionsInfo | undefined, id: string, request: unknown): Promise<ConnectionAnswer> {
  if (!(await signedIn())) throw new ConnectionError("not-connected", `Sign in to ${cloudWord()} first.`);
  // The call's own method gives the words, not our POST's.
  const method = (request as { method?: unknown } | null | undefined)?.method;
  const again = typeof method === "string" && /^(get|head)$/i.test(method) ? "repeatable" : "once";
  const call = { app: did, declared: declared ?? {}, id, request };
  // A blob's bytes go beside the call, as they are (the cloud's callBody).
  const bytes = (request as { body?: unknown } | null | undefined)?.body;
  let body: string | FormData = JSON.stringify(call);
  if (bytes instanceof ArrayBuffer) {
    body = new FormData();
    body.set("call", JSON.stringify({ ...call, request: { ...(request as object), body: null } }));
    body.set("body", new Blob([bytes]));
  }
  const r = await readAnswer(await connections.open(again, "/call", { method: "POST", body }), method);
  if ("refused" in r) throw new ConnectionError(r.refused, r.message);
  return r.ok;
}

/** The connections an app's page may use now. */
export async function connectionList(did: string, declared: ConnectionsInfo | undefined): Promise<ConnectionInfo[]> {
  if (!(await signedIn())) return [];
  return (await post<{ connections: ConnectionInfo[] }>("/list", "repeatable", { app: did, declared: declared ?? {} })).connections;
}

/** Removes a custom connection: from Settings, any of the person's, or one somebody else added for a file of theirs; from an app's page (`app`), one added for that app. */
export async function removeConnection(id: string, app?: string): Promise<boolean> {
  const answer = await connections.change<{ removed: boolean }>(`/custom/${encodeURIComponent(id)}${app ? `?app=${encodeURIComponent(app)}` : ""}`, { method: "DELETE" }, (now) => ![...now.custom, ...now.shared].some((c) => c.id === id));
  return !answer || answer.removed;
}

// --- Adding a custom connection: Alto's own dialog (ConnectionDialog).

/** What a custom connection is added for: the app, and the file whose LiveWorker is to use it, if one. */
export interface AddTarget {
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
  /** Who the app is by, as Alto checked it (authorLine). */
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
 * alto.connections.add: asks the person, in Alto's own dialog, to connect `app` to the server at `target.url`. The
 * key they type, or the sign-in they make at the server, goes to the cloud from the dialog; the app gets the new
 * connection's id, or "denied". Null: not asked, as `mayAsk` said, or refused unseen (answerAddPrompt).
 */
export async function requestConnection(app: PublisherOf & { name: string; icon?: string; key: string }, target: Omit<AddTarget, "app">, fileName: string | undefined, mayAsk: () => boolean): Promise<{ id: string } | undefined | null> {
  if (!(await signedIn())) throw new ConnectionError("not-connected", `Sign in to ${cloudWord()} to add connections.`);
  const url = parseCustomUrl(target.url);
  if (!url) throw new ConnectionError("bad-request", "A connection's address is an https URL, such as https://mcp.example.com/mcp.");
  const full: AddTarget = { ...target, app: app.bundleId, url: url.href };
  // Before the dialog opens, the cloud says the file is this app's and this person's to add to, and how the server signs in.
  const { oauth, signIn } = await post<{ oauth: boolean; signIn?: string }>("/custom/probe", "repeatable", full);
  // The person cancelled another of the app's dialogs while this one's probe ran.
  if (!mayAsk()) return null;
  const [added] = await prompts.ask({ appName: shownName(app.name, app.bundleId), icon: app.icon, appKey: app.key, publisher: authorLine(app), host: url.hostname, ...(target.liveWorker && shownFile(fileName) ? { fileName: shownFile(fileName) } : {}), oauth, ...(signIn ? { signIn } : {}), target: full });
  return added;
}

/** The dialog's Connect: with the key the person typed there, or with none. `host`: on that host (post). */
export const addWithKey = (target: AddTarget, key?: string, host?: string) => post<{ id: string }>("/custom", "once", { ...target, ...(key ? { key } : {}) }, host);

/**
 * A connection that was added for an app after its page had gone: where a key is typed in the tab itself (key-ask.ts),
 * Alto comes back anew, and the app that asked with it. Kept in the tab for a few minutes: the app, the file and the
 * connection's id, which is what its question would have answered; no key and no address. When the app asks again
 * for the address the cloud lists that connection at, that is its answer (addedSince), once.
 */
const ADDED = "alto:connection-added";
/** How long the app has to ask again: later, the same ask is a new question, with its dialog. */
const ADDED_MS = 5 * 60_000;
type Added = { app: string; liveWorker?: string; id: string; at: number };
const readAdded = (): Added[] => {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(ADDED) ?? "[]");
    return Array.isArray(kept) ? kept.filter((k): k is Added => typeof k?.id === "string" && typeof k.app === "string" && typeof k.at === "number" && Math.abs(Date.now() - k.at) < ADDED_MS) : [];
  } catch {
    return [];
  }
};
const writeAdded = (all: Added[]) => {
  try {
    if (all.length) sessionStorage.setItem(ADDED, JSON.stringify(all.slice(-8)));
    else sessionStorage.removeItem(ADDED);
  } catch {
    // No storage here: the app asks again and the person sees the dialog.
  }
};
export const noteAdded = (target: AddTarget, id: string): void => writeAdded([...readAdded(), { app: target.app, ...(target.liveWorker ? { liveWorker: target.liveWorker } : {}), id, at: Date.now() }]);
/**
 * The connection added for exactly this ask while the app's page was away, taken out as it is found: one noted for this
 * app and file that the cloud lists for the app now, at the address asked for. Undefined when there is none.
 */
export async function addedSince(app: string, ask: Omit<AddTarget, "app">, declared: ConnectionsInfo | undefined): Promise<string | undefined> {
  const url = parseCustomUrl(ask.url)?.href;
  const noted = (all: Added[]) => all.filter((k) => k.app === app && k.liveWorker === ask.liveWorker);
  if (!url || !noted(readAdded()).length) return undefined;
  const listed = await connectionList(app, declared);
  // Read again after the cloud answered: another ask of the app's may have taken it meanwhile.
  const all = readAdded();
  const found = noted(all).find((k) => listed.some((c) => c.id === k.id && c.url === url));
  if (found) writeAdded(all.filter((k) => k !== found));
  return found?.id;
}

/** Whether the server at `target.url` signs people in itself (MCP's OAuth), before a key is asked for: the Agents page's own add form. */
export const probeConnection = (target: AddTarget, host?: string) => post<{ oauth: boolean; signIn?: string }>("/custom/probe", "repeatable", target, host);

/** The channel a sign-in's own window tells the dialog's on: { state, finishing } as it is back from the server, then { state, id } or { state, error }. */
const SIGN_IN_CHANNEL = "alto-connection-sign-in";
const SIGN_IN_MS = 10 * 60_000;
/**
 * Which host started a sign-in, by its state (localStorage: the sign-in's window opens on this origin), so its return
 * finishes there. Absent: Alto's own.
 */
const SIGN_IN_HOST = "alto-connection-sign-in-host:";

/** What a sign-in says while it is open: its window seems closed (one at a server that keeps other pages off it seems so too), or the person signed in and it is being finished, which nothing stops. */
export type SignInSays = "closed" | "finishing";
/** A sign-in under way. `cancel` ends it where it was started, so what its window still brings back adds nothing; it throws where that isn't sure. */
export type SignIn = { done: Promise<{ id: string }>; cancel: () => Promise<void> };

/**
 * A press on Sign in: a window goes to the server's sign-in page, which sends it back to /settings/connections, where
 * finishSignIn() finishes it and tells this window. `ask`: what to add (addTarget), or { renew: <id> }: a new sign-in in the old
 * one's place, for a connection of the person's agent sessions. `done` answers the connection, or throws: cancelled, refused, ten minutes passed.
 */
export function openSignIn(ask: (AddTarget & { signIn?: string }) | { renew: string }, host: string | undefined, says: (what: SignInSays) => void): SignIn {
  // Opened by the click itself, so the browser lets it; it is blank until the cloud names the server's page.
  const popup = window.open("about:blank", "_blank", "popup,width=560,height=720");
  if (!popup) throw new ConnectionError("denied", "Your browser blocked the sign-in window. Allow pop-ups for Alto, then try again.");
  // The server's pages get no handle on this tab (they could send it anywhere): the answer comes on a BroadcastChannel.
  popup.opener = null;
  const started = post<{ url: string }>("/custom/oauth", "repeatable", ask, host).then(({ url }) => ({ url, state: new URL(url).searchParams.get("state") ?? "" }));
  const over = new AbortController();
  const wait = async () => {
    const { url, state } = await started.catch((e: unknown) => {
      popup.close();
      throw e;
    });
    const channel = new BroadcastChannel(SIGN_IN_CHANNEL);
    const hostKey = `${SIGN_IN_HOST}${state}`;
    let closed: ReturnType<typeof setInterval> | undefined;
    let late: ReturnType<typeof setTimeout> | undefined;
    try {
      if (host) localStorage.setItem(hostKey, JSON.stringify({ host, until: Date.now() + SIGN_IN_MS }));
    } catch {
      /* no storage: the return finishes at Alto's, which doesn't know the state */
    }
    try {
      return await new Promise<{ id: string }>((resolve, reject) => {
        const no = (why: string) => reject(new ConnectionError("denied", why));
        channel.onmessage = (e: MessageEvent<{ state?: string; finishing?: true; id?: string; error?: string }>) => {
          if (e.data?.state !== state) return;
          clearInterval(closed);
          if (e.data.finishing) says("finishing");
          else if (e.data.id) resolve({ id: e.data.id });
          else no(e.data.error ?? "The sign-in didn't finish.");
        };
        over.signal.addEventListener("abort", () => no("Cancelled."));
        closed = setInterval(() => popup.closed && (clearInterval(closed), says("closed")), 500);
        late = setTimeout(() => no("The sign-in took too long."), SIGN_IN_MS);
        popup.location.replace(url);
      });
    } finally {
      clearInterval(closed);
      clearTimeout(late);
      channel.close();
      try {
        localStorage.removeItem(hostKey);
      } catch {
        /* none kept */
      }
    }
  };
  return {
    done: wait(),
    async cancel() {
      // While it is blank still: at the server's page nobody here can.
      popup.close();
      const state = (await started.catch(() => undefined))?.state;
      if (state !== undefined) {
        const { cancelled } = await post<{ cancelled: boolean }>("/custom/oauth", "repeatable", { cancel: state }, host).catch(() => {
          throw new ConnectionError("unavailable", "Alto couldn't cancel this sign-in. If you finish it in its window, the connection is still added.");
        });
        if (!cancelled) throw new ConnectionError("unavailable", "It was too late to cancel this sign-in, so the connection may be added.");
      }
      over.abort();
    },
  };
}

/** The host that started the sign-in with this state, if one did and it's still current. */
function signInHost(state: string): string | undefined {
  try {
    const kept = JSON.parse(localStorage.getItem(`${SIGN_IN_HOST}${state}`) ?? "null") as { host?: unknown; until?: unknown } | null;
    return typeof kept?.host === "string" && typeof kept.until === "number" && kept.until > Date.now() ? kept.host : undefined;
  } catch {
    return undefined;
  }
}

/** /settings/connections, in the sign-in's own window: adds the connection with what the server sent back, and tells the dialog's window. */
export async function finishSignIn(query: URLSearchParams): Promise<{ ok: boolean; message: string }> {
  const state = query.get("state") ?? "";
  const channel = new BroadcastChannel(SIGN_IN_CHANNEL);
  try {
    const code = query.get("code");
    if (!code) throw new ConnectionError("denied", query.get("error_description") ?? query.get("error") ?? "The server didn't sign you in.");
    channel.postMessage({ state, finishing: true });
    const { id } = await post<{ id: string }>("/custom/oauth", "once", { code, state, ...(query.get("iss") ? { iss: query.get("iss") } : {}) }, signInHost(state));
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
