// Alto as an atproto OAuth client (workers/cloud/integrations/connections/atproto.ts): the document each shell origin serves at /atproto-client.json
// (workers/dashboard/worker.ts), whose URL is its client_id there. A person's server fetches it when they connect their
// Atmosphere account. On its own, with no imports, so the dashboard serves it without the OAuth library.

/**
 * What a sign-in asks the person's server for: who they are ("atproto"), and writing records in their repo. Never
 * rpc (calls to other services as the person: feeds, DMs), blob, account or identity.
 */
const ATPROTO_SCOPE = "atproto repo:*";

/** The client at one shell origin: a public client (no key), sent back to that origin's Settings. */
export function atprotoClientMetadata(origin: string) {
  return {
    client_id: `${origin}/atproto-client.json`,
    client_name: "Alto",
    client_uri: origin,
    policy_uri: `${origin}/privacy`,
    tos_uri: `${origin}/terms`,
    redirect_uris: [`${origin}/settings/atproto`] as [string],
    scope: ATPROTO_SCOPE,
    application_type: "web" as const,
    subject_type: "public",
    response_types: ["code"],
    grant_types: ["authorization_code", "refresh_token"],
    token_endpoint_auth_method: "none",
    dpop_bound_access_tokens: true,
  };
}
