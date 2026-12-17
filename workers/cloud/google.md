# Google account connection

## Authority decision

Mail and Calendar currently sign in per file. Keep those sign-ins and their data independent and prefer them while present. Add one sealed Google session per appOS account. Settings chooses the read scopes to request and shows the verified identity. Connecting grants no app access. Each signed app must ask separately, and changing the connection resets grants.

Only the owner's Mail and Calendar LiveWorkers may read through this provider. Intersect the signed declaration, app identity, user decision and Google consent on each call. Accept only fixed GET resources and query names. Never proxy frame requests, follow redirects, return credentials or reuse file mail caches for account reads.

Verify with local OAuth and storage fixtures, including wrong callers, crossed scopes, expired or reused state, refresh, revocation and disconnect. Inspect Settings at desktop and phone widths and build the dashboard and both apps.

## Operator setup

Use a dedicated Google Cloud project for the account connection. Enable the Gmail and Google Calendar APIs. Configure the consent screen for OpenID, email, `https://www.googleapis.com/auth/gmail.readonly` and `https://www.googleapis.com/auth/calendar.readonly`. Add test users while testing. Complete any Google verification and security review required for public use.

Create a Web application OAuth client. Register each shell origin with the exact path `/settings/google`, for example `https://appos.assistant-ui.workers.dev/settings/google`. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on the cloud Worker, separate from publisher secrets. The account also requires the existing stable `APPOS_AI_KEYS_SECRET` (32 random bytes in base64). Do not rotate it for setup.

Without a managed client, Advanced accepts a personal Web application client with the same redirect and selected APIs. Its secret and tokens are encrypted by the cloud. Re-enter personal credentials to reconnect. Use a separate project from file sign-ins because Google revocation can affect other grants in the same project. Sign out of appOS to end the local session. Disconnect to remove account access and attempt Google revocation. A failed remote revocation or a replaced grant can also be removed from the Google Account's third-party connections.

## Limits

One Google identity per appOS account. Authorization uses PKCE and a single pending flow per account valid for ten minutes. A new attempt replaces the previous one. A verified email and offline refresh token are required. The read scopes are selected explicitly. Partial consent fails without replacing the current connection. Revocations block subsequent requests once the account receives them. They cannot retract data already displayed. API answers are bounded by the shared 8 MiB connection limit. Other hosts need the same provider support or can keep using file sign-in.
