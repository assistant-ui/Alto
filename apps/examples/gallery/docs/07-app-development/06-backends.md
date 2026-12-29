# Choose a backend

A calculator can run entirely on the page. A shared guest list needs a place to keep data and decide who can edit it. Alto supports two kinds of backend code in a bundle. You can use both.

| Need | Use |
| --- | --- |
| Run a calculation in the browser | A page. No backend required. |
| Keep a document, board, database or attachments for one file | A **LiveWorker** for each hosted file, declared in `alto.actors` |
| Answer requests to app paths like `/api/status` | A **server module** declared in `alto.server` |
| Call a provider as the person using the app | Check [connections](09-connections.md) before handling credentials yourself. |

All code in the bundle is readable by anyone who gets it, including the code that runs on a host.

## A LiveWorker belongs to one file

A hosted file gets its own instance of a class exported by your backend module. The module runs in a Workers environment. Use `this.ctx.storage.sql` for persistent records. The JavaScript object can be recreated between requests.

[Build a LiveWorker from scratch](03-live-files.md) or [connect it to Statewire](04-statewire.md). For the class methods and services available inside the file, see the [LiveWorker runtime](#/liveworker-runtime).

- In a request or method, `this.env.alto.caller()` describes the caller the host verified. Check their role before reading or writing, and handle missing or revoked access. A schedule, webhook or public request may have no signed-in user.
- `worker.fetch("/items", options)` on the page calls the worker’s `fetch(request)`. `worker.call("rename", name)` calls an exposed method. Validate arguments, enforce the role and use [`#private` helpers](#/liveworker-runtime/who-can-call-a-method) for internal work.
- A file’s host may run a newer build than the page. Keep old fields readable and make migrations safe to run twice. A retry can follow a successful write whose response was lost.

### Keep attachments

An album can put captions and image keys in SQLite and keep the images in [blob storage](#/liveworker-runtime/attachments). To replace a picture, finish uploading the new one before changing the record. An interrupted upload then leaves the original picture in place.

### Call another file

A calendar file could read dates from a project file in the same app. Use [`this.env.alto.files.fetch`](#/liveworker-runtime/call-another-file) from a member’s request. They need access to both files. A viewer can’t gain edit access by sending the request through a second file.

### Run later or notify someone

A file can [schedule a job](#/liveworker-runtime/scheduled-work) for midnight even if nobody has the page open. Save the ID to cancel it later. To tell the owner when a report is ready, [send a notification](#/liveworker-runtime/notifications). The person decides which devices receive it.

When an owner [duplicates the file](#/liveworker-runtime/copies-and-exports), your records come along. The host leaves scheduled jobs on the original.

## A server module answers routes

For Vite, configure the SDK plugin in `vite.config.mjs`. This example adds a route to a site with no file. For Next.js, [use the adapter](../06-developer-tools/04-nextjs-app.md) instead.

```js vite.config.mjs
import { defineConfig } from "vite";
import { alto } from "@alto-os/sdk/vite";

export default defineConfig({
  plugins: [alto({
    server: { main: "server.js", routes: ["/api/status"] },
  })],
});
```

Put `server.js` beside that configuration.

```js server.js
export default {
  fetch(request) {
    if (request.method !== "GET") {
      return new Response("Use GET", { status: 405 });
    }
    return Response.json({ ready: true });
  },
};
```

In the app, call `fetch("/api/status")`. Check `response.ok` before reading the JSON. Run `vite build` through the project’s build script, then [embed the bundle](../03-embed-an-app.md). You should receive `{ "ready": true }`. A plain Vite development server doesn’t run the bundled handler.

**Check where it runs.** In Alto, this route runs in the cloud. Someone who is signed out can get `401 sign-in-required`. If the cloud is unreachable, expect `503 cloud-unavailable`. Leave the person’s input in place while they sign in or retry.

Outside Alto, including on a website using `@alto-os/shell`, the browser can run the same module on the page. Keep privileged operations and private values on a trusted server. A successful local response doesn’t prove identity.

## Outbound requests

Declare backend destinations in `alto.network`. For example, `["api.example.com"]` allows requests to that hostname over HTTPS. Use lowercase hostnames without paths, schemes or ports. Use the final service address.

When a backend’s `fetch` follows a redirect to another origin, even from `example.com` to `www.example.com`, Alto drops cookies, `Authorization` and custom headers. It keeps the following standard headers.

- **Content.** `content-type`, `content-length`, `content-encoding`, `content-language`, `content-disposition`, `content-md5`, `content-range`, `digest` and `content-digest`.
- **Request preferences.** `accept`, `accept-encoding`, `accept-language`, `cache-control`, `pragma` and `user-agent`.
- **Ranges and conditions.** `range`, `if-match`, `if-none-match`, `if-modified-since`, `if-unmodified-since` and `if-range`.

Omit `network` when your backend needs no outbound access. `"public"` allows a much broader set of public destinations. A new build that expands access can require the file owner’s approval. Browser requests follow the page’s own origin and CORS rules.

Adding a network destination or declaring `alto.connections` [turns off Library’s data export](#/liveworker-runtime/copies-and-exports) for files on that build.

## Configure server secrets

**Experimental.** Publisher-managed settings belong to the app identity on the selected cloud. They may be available to the app’s server and LiveWorkers across many files. A person’s own account connection belongs in a separate [connection or sign-in flow](09-connections.md).

If you manage the signing key, build the app, verify the target identity and prepare a private environment file with one `NAME=value` per line. Keep it outside the build and source control. The following is an **upload**. Substitute the actual paths. `--env` is relative to the project.

```sh
alto secrets . --key "$HOME/.alto-keys/reader.key" --env ../reader.env --cloud https://alto-os.com
```

**Each upload replaces the complete set.** Check every name before running it. Omitting a value removes it. The CLI stops if there’s nothing to send. Use `--clear` in place of `--env` to remove the complete set. Use uppercase names and keep `NEXT_PUBLIC_*` out of the file. The cloud accepts up to 64 values, each up to 8 KiB, with a combined serialized limit of 128 KiB. Use the confirmation’s names and revision to verify the change. It lists what was removed too. Never print the values in a diagnostic route.

On Alto Cloud, a setting named `READER_KEY` is available as `this.env.READER_KEY` inside a LiveWorker and `env.READER_KEY` in a server module’s `fetch(request, env)`. Handle a missing value. Don’t send it to the page, put it in a URL or log it. If the service needs the file owner to sign in, use [file OAuth](#/sdk-integrations/oauth-for-one-file).

## Public requests

To work with other people, use [Share](../02-apps-and-files/03-sharing.md). Alto checks membership and your worker checks what each member can do.

**On Alto Cloud, webhooks and signed URLs both require Open to web.** This also lets Git reach the file without an Alto sign-in. It doesn’t publish your pages or API: no other request without an Alto sign-in reaches your worker.

1. Declare `"openWeb": true` inside `alto` in the manifest.
2. In the page, explain what will be public. On the owner’s action, call `const { open } = await alto.requestOpenWeb()`. Stop if it returns `false`.
3. In the worker, handle only the requests you intended to allow.

| Request | How it reaches your worker |
| --- | --- |
| Git | `requestOpenWeb()` also returns `url`, the file’s Git address. Only `<url>/info/refs`, `<url>/git-upload-pack` and `<url>/git-receive-pack` reach `fetch(request)`, with `caller().web` and no member role. Check the `Authorization` header yourself. Deny these routes if your app doesn’t serve Git. |
| Webhook from another service | `await this.env.alto.webhookUrl()` gives a URL for server-to-server POSTs to `onWebhook(request)`. Verify the sender’s signature before acting. |
| Download by a program | [Sign a path](#/liveworker-runtime/webhooks-and-signed-downloads) for GET or HEAD with curl, a package manager or another server. Any program with the URL can read it. It doesn’t work in a browser. Check `caller().signed` in `fetch` before serving that resource. |

To let a person download something, [save it from your app’s page](#/liveworker-runtime/webhooks-and-signed-downloads). To let someone without access see a file, [share it](../02-apps-and-files/03-sharing.md).

The owner can [close the file to the web](../02-apps-and-files/03-sharing.md#if-a-file-is-open-to-the-web). Closing it or moving it to Trash invalidates the webhook URL and every signed URL. If the owner opens it to the web again, issue new URLs and update any services using them.
