# Google Calendar in appOS

Two first-party apps, and the pieces of appOS they use:

| | What it is |
| --- | --- |
| `apps/gcal` | **Google Calendar Connector** (`did:web:appos.assistant-ui.workers.dev:apps:gcal`): connects the person's Google Calendar, read-only, keeps the sign-in in their home file, and serves the apps its manifest lists through two actions, `listEvents` and `getEvent`. It never hands out a token. |
| `apps/calendar` | **Calendar** (`…:apps:calendar`): today's and the next two weeks' events. Its server asks the connector through appOS. Not connected yet, it shows the connector's own Connect Google page inside its own (`appos.embed`). |
| `workers/sandbox/src/auth-proxy.ts` | appOS's auth proxy, at `https://appos-auth.apps.auiusercontent.com/__appos/auth.html`: checks the app's origin proof, then opens the developer's sign-in popup. |
| `workers/dashboard/connector-pages.ts` | The connector's developer site: the popup (`/apps/gcal/signin`) and the OAuth callback (`/apps/gcal/callback`), on `appos.assistant-ui.workers.dev`, the domain the connector's DID names. |
| `workers/cloud/services.ts` | Service calls: app's server → appOS → the service app's home file, checked against the list the service signs into each release (`appos.service.callers`). |

Install links (not in the App Store catalog):

- https://appos.assistant-ui.workers.dev/?install=/apps/gcal/gcal.swbn
- https://appos.assistant-ui.workers.dev/?install=/apps/calendar/calendar.swbn

## Connecting Google

1. The connector's page frames the auth proxy and sends it `{ did, chain }` (from `/__appos/proof`), the sign-in page
   with the client id and the app's PKCE challenge, and the label "Connect Google".
2. The proxy checks the proof against the frame's origin, then its button opens
   `https://appos.assistant-ui.workers.dev/apps/gcal/signin` as a popup, straight from the click.
3. The popup takes "verified app <did> asks" only from the proxy's origin and its opener, names the app, and lets only
   the connector go on. "Continue to Google" runs the code flow (`calendar.readonly`, PKCE S256, its own state,
   `access_type=offline`).
4. Google comes back to `/apps/gcal/callback`, which checks state and posts the code to the proxy's origin only. The
   proxy hands it to the connector's page.
5. The page gives the code and its PKCE secret to its home file, which redeems them with the client secret (`appos
   secrets`; never in the bundle) and keeps the tokens. The page never holds one.

## Serving other apps

The connector's manifest lists the apps that may call it, signed into each release:

```json
"service": { "callers": ["did:web:appos.assistant-ui.workers.dev:apps:calendar"] }
```

Calendar's server fetches `POST https://services.appos.invalid/<connector DID>/listEvents`. That fetch is appOS's
(the cloud's Gateway): it knows the app from the server it runs and the person from the request, refuses an app the
connector's newest build doesn't list (`403 not-allowed`), and sends the call to the person's home file of the
connector as `POST /appos/service/listEvents`, with `env.appos.caller().serving = { role: "service", app }`.

## Trying it against a dummy Google

```sh
cloudflared tunnel --url http://127.0.0.1:4310        # a public URL for the dummy's /token and /calendar
node examples/calendar/serve.mjs --build <n> --public <that URL>
node scripts/appos.mjs secrets apps/gcal --key ~/.config/appos/keys/appos-gcal.pem \
  --did did:web:appos.assistant-ui.workers.dev:apps:gcal --env examples/calendar/.key/gcal.env
```

`<n>` is above the connector's newest build in the cloud. Then, in appOS, install `<URL>/gcal-test.swbn` (the
connector with `appos.network: "public"`, since the dummy is no Google host), open it once, Connect Google (the
dummy's sign-in opens from this machine, at 127.0.0.1:4310), and open Calendar. `<URL>/calendar-other.swbn` is
Calendar's code under a key the connector doesn't list: it shows "doesn't list Calendar". Afterwards, publish the
connector again (`pnpm app publish gcal`) so the newest build is the real one, and set the real secrets below.

## Real Google (Simon)

In the Google Cloud console (https://console.cloud.google.com), signed in as the account that will own the client:

1. **Project**: create one, say "appOS Connectors".
2. **API**: APIs & Services → Library → "Google Calendar API" → Enable.
3. **Branding** (Google Auth Platform → Branding, the consent screen): app name "appOS Google Calendar Connector",
   your support email, developer contact email. If it asks for authorized domains, add `assistant-ui.workers.dev`.
4. **Audience**: User type External, publishing status **Testing**. Under Test users, add each Google account that
   will connect (up to 100). In Testing, Google ends a sign-in after 7 days: the connector then asks to connect again.
5. **Data access**: Add or remove scopes → `https://www.googleapis.com/auth/calendar.readonly` (a sensitive scope,
   not restricted: no security assessment; verification only before leaving Testing).
6. **Clients**: Create client → Web application, name "appOS Google Calendar Connector". Authorized redirect URIs:
   exactly `https://appos.assistant-ui.workers.dev/apps/gcal/callback`. No JavaScript origins.
7. Copy the client ID and secret into a file outside the repo, for example `~/.config/appos/gcal.env`:

   ```
   GOOGLE_CLIENT_ID=<client id>
   GOOGLE_CLIENT_SECRET=<client secret>
   ```

8. On the Mac mini (it has the connector's key), from the appOS repo:

   ```sh
   node scripts/appos.mjs secrets apps/gcal --key ~/.config/appos/keys/appos-gcal.pem \
     --did did:web:appos.assistant-ui.workers.dev:apps:gcal --env ~/.config/appos/gcal.env
   ```

   It replaces every secret the connector had. Within a minute its home files run with the new ones.

Then install both apps from the links above, open Google Calendar Connector once, Connect Google, and open Calendar.
