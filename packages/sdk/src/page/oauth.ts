// Host-owned sign-in, the page's side (workers/cloud/identity/oauth/sign-in.ts in Alto): liveWorker.oauth(client) and the
// snapshot it answers. Every call goes to the file's host from the app's own origin (backend.fetch), never through
// the shell; the shell only takes the tab to the host's start page, which goes on to the provider.

import { CloudError } from "./cloud-error.ts";

/**
 * Experimental. A provider an app signs in to, described once and passed by the page (liveWorker.oauth(client)) and the
 * backend (env.alto.oauth(client).token()) alike. No id or secret in it: clientId and clientSecret NAME config values
 * (the publisher's secrets, `alto secrets`, else the client the file's owner gives this host).
 */
export interface OAuthClient {
  /** The provider's authorization URL (https), on a host in alto.network, as token's and revoke's are (Google's goes with oauth2.googleapis.com). */
  authorize: string;
  /** Its token URL (https): only the backend's runtime calls it. */
  token: string;
  /** Its revocation URL (RFC 7009), called on sign-out. On the token URL's origin: one on another host is never called. */
  revoke?: string;
  /** The scopes the app needs. If you ask GitHub for both `user` and `user:email`, Alto accepts `user` alone because it covers both. */
  scopes: readonly string[];
  /** Extra authorize parameters ({ access_type: "offline" }). */
  params?: Readonly<Record<string, string>>;
  /** The NAME of the config value that holds the client id, ending in _CLIENT_ID ("GOOGLE_CLIENT_ID"), never the id. */
  clientId: string;
  /** The NAME of the config value that holds the client secret, ending in _CLIENT_SECRET; left out for a PKCE-only client. */
  clientSecret?: string;
  /**
   * For a file that signs in to several accounts of one provider: a name of the app's own for this one (small letters,
   * digits and dashes, 64 at most). Each name is a sign-in of its own, and so is a client without one.
   * A host from before this keeps one: liveWorker.oauth rejects there ("unsupported"), but env.alto.oauth(client).token()
   * answers the token of the client without a name. So the backend uses a name only once the page found it signed in.
   */
  account?: string;
}

/**
 * Experimental. Where a file's sign-in to a provider stands, with only what can be done next:
 *   - needs-client: no client for this app on this host yet. Show `redirectUri` (https://<host>/dbcr/<app DID>/callback)
 *     to register on an OAuth client, and give its id (and secret) with setClient.
 *   - signed-out: signIn() from a tap takes the tab to the provider and back (rejects "declined" when the person
 *     stays). `error` is how the last try ended, told once. "refused": the provider doesn't take the app's client. Of a
 *     new sign-in that is told once too; of the file's own, which it won't renew, as long as the file keeps it, and
 *     signOut() then forgets it. forgetClient() when the client is the owner's own: it
 *     signs out every account using that client across the owner's files of this app on this host. Only
 *     this file's are ended at the provider.
 *   - signed-in: the backend's env.alto.oauth(client).token() answers a token.
 */
export type OAuthState<C extends OAuthClient = OAuthClient> =
  | { status: "needs-client"; redirectUri: string; setClient(client: C extends { clientSecret: string } ? { id: string; secret: string } : { id: string }): Promise<OAuthState<C>> }
  | { status: "signed-out"; error?: "denied" | "scope" | "refused" | "failed"; signIn(): Promise<void>; forgetClient?(): Promise<OAuthState<C>>; signOut?(): Promise<OAuthState<C>> }
  | { status: "signed-in"; signOut(): Promise<OAuthState<C>> };

type Answer = { status: "needs-client"; account?: string; redirectUri: string } | { status: "signed-out"; account?: string; own?: boolean; kept?: true; error?: "denied" | "scope" | "refused" | "failed" } | { status: "signed-in"; account?: string };

export interface OAuthDeps {
  /** One sign-in call to the file (POST <file>/_oauth { op, client, input }), its JSON answer; throws CloudError. */
  call(op: string, input?: unknown): Promise<unknown>;
  /** Takes the tab to the host's start page, through the shell (its sign-in redirect). */
  redirect(url: string): Promise<void>;
}

/** A start made ahead, so the tap goes straight to the shell; used within 9 minutes (the host keeps a flow 10). */
const AHEAD_MS = 9 * 60_000;

/** `account`: the client's. A host that doesn't say it back would take this for the sign-in without a name. */
export function oauthSnapshot<C extends OAuthClient>(deps: OAuthDeps, answer: Answer, account?: string): OAuthState<C> {
  if (answer.account !== account) throw new CloudError("unsupported", "This file's host keeps one account of each provider.");
  const next = async (op: string, input?: unknown) => oauthSnapshot<C>(deps, (await deps.call(op, input)) as Answer, account);
  if (answer.status === "needs-client") return { status: "needs-client", redirectUri: answer.redirectUri, setClient: (client) => next("set-client", client) };
  if (answer.status === "signed-in") return { status: "signed-in", signOut: () => next("sign-out") };
  const start = () => deps.call("start") as Promise<{ startUrl: string }>;
  let ahead: { at: number; started: Promise<{ startUrl: string }> } | undefined = { at: Date.now(), started: start() };
  ahead.started.catch(() => (ahead = undefined));
  return {
    status: "signed-out",
    ...(answer.error ? { error: answer.error } : {}),
    async signIn() {
      const made = ahead && Date.now() - ahead.at < AHEAD_MS ? ahead.started : start();
      ahead = undefined;
      await deps.redirect((await made).startUrl);
    },
    ...(answer.own ? { forgetClient: () => next("forget-client") } : {}),
    ...(answer.kept ? { signOut: () => next("sign-out") } : {}),
  };
}
