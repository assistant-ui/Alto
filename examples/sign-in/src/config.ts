// The demo's origins, all local (serve.mjs serves them; the sandbox is `pnpm sandbox`). In production the proxy would be
// one fixed appOS origin, and the developer's site and its provider would be on their own https domains.
export const HOST = "http://localhost:4100";
/** appOS's auth proxy: its own fixed origin. */
export const PROXY = "http://localhost:4101";
/** The developer's own site (127.0.0.1: another site than localhost, so its cookies are third-party in the app). */
export const DEVELOPER = "http://127.0.0.1:4200";
/** The dummy identity provider. */
export const IDP = "http://127.0.0.1:4300";
/** A page acting as a malicious host. */
export const EVIL = "http://localhost:4666";
/** The local sandbox (`pnpm sandbox`): an app's origin is `<label>.localhost:10032`. */
export const SANDBOX = "http://{key}.localhost:10032";
/** The sandboxes whose origins the proxy and the developer accept as apps': the hosted one and the local one. */
export const SANDBOXES = ["https://{key}.apps.auiusercontent.com", SANDBOX];
