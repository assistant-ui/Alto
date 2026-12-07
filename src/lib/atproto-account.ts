// The user's Atmosphere account in their appOS account (cloud/atproto-account.ts, 01-spec/10-atproto.md): connected
// once in Settings → Atmosphere, signed in. The session stays in the cloud; the shell only starts the sign-in,
// finishes it with what the PDS sends back to /settings/atmosphere, and relays an app frame's calls (POST
// /api/cloud/atproto/call, and /blob for a blob's bytes) with the ceiling the app's signed manifest declares. Each
// app's decision is a grant like GitHub's (src/lib/permissions.ts), kept in the account with the ceiling the user saw,
// so every device and the app's LiveWorkers follow it.
import { onPermissionsChanged, grantsOf, type Grant } from "./permissions";
import { listApps } from "./apps";
import { ServiceError, cloudService, signedIn } from "./cloud-service";
import type { AtprotoInfo } from "./swbn/manifest";

export interface AtprotoPolicy extends AtprotoInfo {
  allowed: boolean;
}

export interface CloudAtproto {
  configured: boolean;
  /** The account the person's assistant-ui account links (accounts' atproto_did claim). */
  linked: { did: string; handle?: string } | null;
  connected: { did: string; handle?: string; at: number; scope: string } | null;
  apps: Record<string, AtprotoPolicy>;
}

/** The PDS's answer to an app's call, as the app gets it. */
export interface AtprotoAnswer {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export type AtprotoReply = { answer: AtprotoAnswer } | { whoami: { did: string; handle?: string } | null };

const { call, failure, load, onChanged, pushPolicy } = cloudService<CloudAtproto>("atproto");

export const onCloudAtprotoChanged = onChanged;

/** The account's Atmosphere account: set up?, linked and connected accounts, each app's decision. Null signed out. */
export const loadCloudAtproto = load;

/**
 * Starts Connect: the browser goes to the PDS's sign-in, which sends it back to /settings/atmosphere. Without an
 * identifier the cloud starts from the account the assistant-ui account links. `add`: an app being allowed now, whose
 * ceiling the sign-in asks for too.
 */
export async function startAtprotoConnect(opts: { identifier?: string; add?: AtprotoInfo } = {}): Promise<void> {
  const res = await call("/connect", { method: "POST", body: JSON.stringify({ ...(opts.identifier ? { identifier: opts.identifier } : {}), ...(opts.add ? { atproto: opts.add } : {}) }) });
  if (!res.ok) throw await failure(res);
  const { url } = (await res.json()) as { url: string };
  location.assign(url);
}

/** Finishes it with the query the PDS sent back. */
export async function finishAtprotoConnect(query: string): Promise<{ did: string; handle?: string }> {
  const res = await call("/connect", { method: "POST", body: JSON.stringify({ query }) });
  if (!res.ok) throw await failure(res);
  await load(true);
  return (await res.json()) as { did: string; handle?: string };
}

/** Disconnect: the PDS ends appOS's session, and the account forgets it. */
export async function disconnectAtproto(): Promise<void> {
  const res = await call("", { method: "DELETE" });
  if (!res.ok) throw await failure(res);
  await load(true);
}

/** The account's decision for an app, as a grant, when there is one (another device made it, or Settings did). */
export async function accountAtprotoGrant(did: string): Promise<Grant | undefined> {
  const p = (await load())?.apps[did];
  return p ? (p.allowed ? "granted" : "denied") : undefined;
}

/** Sends an app's decision to the account: allowed or not, with its ceiling. Null forgets it (ask again). */
export const pushAtprotoPolicy = (did: string, policy: AtprotoPolicy | null): Promise<void> => pushPolicy(did, policy);

/**
 * One call of an app frame's, made by the cloud as the user: whoami, or an XRPC request. A blob's bytes go as the
 * body of /blob. Throws ServiceError when appOS won't make it; whoami is null with no Atmosphere account in appOS.
 */
export async function atprotoCall(did: string, declared: AtprotoInfo, request: unknown): Promise<AtprotoReply> {
  if (!(await signedIn())) throw new ServiceError("not-connected", "Sign in to appOS and connect your Atmosphere account in Settings.");
  const r = request as { whoami?: unknown; body?: unknown; headers?: Record<string, string> } | null;
  const res =
    r?.body instanceof ArrayBuffer
      ? await call(`/blob?${new URLSearchParams({ app: did, atproto: JSON.stringify(declared) })}`, {
          method: "POST",
          body: r.body,
          contentType: Object.entries(r.headers ?? {}).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "application/octet-stream",
        })
      : await call("/call", { method: "POST", body: JSON.stringify({ app: did, atproto: declared, request }) });
  if (!res.ok) {
    const e = await failure(res);
    if (r?.whoami === true && e.code === "not-connected") return { whoami: null };
    throw e;
  }
  const out = (await res.json()) as AtprotoAnswer | { whoami: { did: string; handle?: string } };
  return "whoami" in out ? out : { answer: out };
}

// An Atmosphere grant changed here (the prompt, App info, Settings): the account follows, with the ceiling the app
// declares.
onPermissionsChanged((did, cap) => {
  if (cap !== "atproto") return;
  void (async () => {
    const grant = (await grantsOf(did)).atproto;
    if (!grant) return pushAtprotoPolicy(did, null);
    const app = (await listApps()).find((a) => a.bundleId === did);
    await pushAtprotoPolicy(did, { allowed: grant === "granted", ...(app?.atproto ?? { collections: [], blobs: [], rpc: [] }) });
  })();
});
