// Alto as an atproto OAuth client (workers/cloud/integrations/connections/atproto.ts): the documents each shell origin
// serves at /atproto-client.json (workers/dashboard/worker.ts), whose URL is its client_id there. A person's server
// fetches one when they connect their Atmosphere account. Without the OAuth library, so the dashboard serves it alone.
import { atprotoScope } from "../../../../packages/app-bundle/src/swbn/manifest";

/**
 * What a sign-in from before Alto asked for each app's scopes holds: who they are ("atproto"), and writing records in
 * their repo. Its client stays, so those sign-ins renew.
 */
const LEGACY_SCOPE = "atproto repo:*";
/** The longest scope a client_id carries: past it, a server may refuse the URL. */
const MAX_SCOPE = 6000;

/**
 * The scope a sign-in asks for: who the person is ("atproto"), and what the apps they allowed declare, each once, in
 * one order, so the same apps always make the same client.
 */
export const signInScope = (scopes: readonly string[]): string => ["atproto", ...[...new Set(scopes)].filter((s) => atprotoScope(s)).sort()].join(" ");

/**
 * The scope of the client at `url` (a /atproto-client.json request): none for the client of sign-ins from before, and
 * null for one Alto never makes. A server takes from a sign-in only what its client's document lists, word for word,
 * so each scope Alto asks for is a client of its own, named by it.
 */
export function clientScopeOf(url: URL): string | undefined | null {
  const scope = url.searchParams.get("scope");
  if (scope === null) return url.search ? null : undefined;
  if (scope.length > MAX_SCOPE || [...url.searchParams.keys()].length !== 1) return null;
  const [first, ...rest] = scope.split(" ");
  return first === "atproto" && signInScope(rest) === scope ? scope : null;
}

/** The client at one shell origin for `scope` (signInScope; none: the client of sign-ins from before): a public client (no key), sent back to that origin's Settings. */
export function atprotoClientMetadata(origin: string, scope?: string) {
  return {
    client_id: `${origin}/atproto-client.json${scope === undefined ? "" : `?${new URLSearchParams({ scope })}`}`,
    client_name: "Alto",
    client_uri: origin,
    policy_uri: `${origin}/privacy`,
    tos_uri: `${origin}/terms`,
    redirect_uris: [`${origin}/settings/atproto`] as [string],
    scope: scope ?? LEGACY_SCOPE,
    application_type: "web" as const,
    subject_type: "public",
    response_types: ["code"],
    grant_types: ["authorization_code", "refresh_token"],
    token_endpoint_auth_method: "none",
    dpop_bound_access_tokens: true,
  };
}
