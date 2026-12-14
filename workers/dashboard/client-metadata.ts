/** Where a DBCR relay sends the tab back to this shell (src/lib/dbcr.ts). */
export const DBCR_CALLBACK = "/dbcr/callback";

/**
 * This shell as an OAuth client (CIMD), at /oauth-client.json, whose URL is its client_id: hosts fetch it to learn its
 * name and where they may send the person back (src/lib/live-workers/host-client.ts), and DBCR relays (workers/relay)
 * to check that the address an app's sign-in comes back to is this shell's (dbcr_redirect_uris, src/lib/dbcr.ts).
 * The worker serves it in production, the dev server's plugin (vite.config.ts) locally.
 */
export function clientMetadata(origin: string) {
  return {
    client_id: `${origin}/oauth-client.json`,
    client_name: "appOS",
    client_uri: origin,
    logo_uri: `${origin}/icons/icon-192.png`,
    redirect_uris: [`${origin}/accounts`],
    dbcr_redirect_uris: [`${origin}${DBCR_CALLBACK}`],
    grant_types: ["authorization_code"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    application_type: "web",
    dpop_bound_access_tokens: true,
  };
}
