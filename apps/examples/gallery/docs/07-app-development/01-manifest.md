# App manifest

A web app manifest tells Alto what to open and what the app needs. Put the display name, description, icons and version at the top level. Put Alto-specific fields under `alto`.

## A minimal manifest

With [the Vite plugin](../06-developer-tools/02-local-development.md), save this as `public/manifest.webmanifest`. With plain HTML, put it beside `index.html`.

```json
{
  "name": "Reading time",
  "description": "Estimate how long a draft takes to read.",
  "start_url": "/",
  "version": "1.0.0",
  "alto": { "apis": [] }
}
```

For a plain HTML app, link it inside `<head>`. A link lets all the tools find the same file, including the signing command.

```html
<link rel="manifest" href="/manifest.webmanifest">
```

- `alto()` for Vite can link `public/manifest.webmanifest` or `public/manifest.json` for you. Check the built manifest in `node_modules/.alto/dist`.
- When an app has no manifest, the packer can create a basic one inside the bundle. Write your own before you need an icon, a release version, permissions or a backend.
- For an icon, add an `icons` array. For example, use `[{ "src": "/icon.svg", "type": "image/svg+xml", "sizes": "any" }]` and include that file. Keep `description` to one sentence. Alto keeps up to 300 characters.

## Declare APIs

`alto.apis` lists the APIs your code can call. Leave it empty for the calculator. To add dictation and AI, use this value for `alto`.

```json
{
  "apis": ["ai", "microphone"]
}
```

**A declaration doesn’t grant access.** Alto may ask the person, check a role or require a service to be configured. Build the rest of your screen even when someone says no.

| Entry in `alto.apis` | What uses it |
| --- | --- |
| `ai` | [Language models](05-ai-and-permissions.md) on the page or through Alto’s server gateway |
| `microphone` | `alto.voice.transcribe()` |
| `files` | The app’s file picker, creating files, listing files and requesting links |
| `notifications` | A LiveWorker’s `env.alto.notify()`. The person can refuse notifications. |
| `file-fetch` | A LiveWorker’s `env.alto.files.fetch()` to another file of this app |
| `sign-in` | A file’s host-managed OAuth flow via `worker.oauth()` |
| `install` | Offering an app with `alto.install()`. The person confirms installation. |
| `agents` | [Agent sessions](08-agent-integration.md) on supported hosts |
| `drafts` | `alto.drafts` for the app the person chose as their assistant |

Reading the current file with `alto.liveFile()`, getting the version, setting the title and reporting an error need no entry. Calls such as listing every app’s files are reserved for a system app even if you list `files`.

Vite’s `alto()` and Next.js’s `withAlto()` add APIs they detect to the **built** manifest. Read their build output. A call through an alias or dependency may be missed. For `not-declared`, add the entry the error names in your source and rebuild. Plain `alto-sdk pack` doesn’t infer SDK calls from your scripts.

## View schemas

**Experimental, unreleased.** A view is an HTML page of the app. Describe its input in the linked manifest so a site can inspect it with [`loadBundle`](#/shell-loader/loadbundle) before opening the page.

```json
{
  "alto": {
    "views": {
      "/reply.html": {
        "inputSchema": {
          "type": "object",
          "properties": { "body": { "type": "string" } },
          "required": ["body"]
        },
        "actions": ["saveDraft"]
      }
    }
  }
}
```

Each path takes an `inputSchema` and optional `outputSchema` and action names. The SDK packer checks that the schema fields are objects and the path leads to a built HTML page, including clean URLs like `/reply` for `reply/index.html`. The app still checks the actual input. Listing a view grants no tools or data access. `alto.embeddable` separately controls which pages another installed app can show.

With Vite you can also supply the entries from code. [Mail](#/screens) uses the same Zod validator in its build and its reply page.

```ts
const views = {
  "/reply.html": { inputSchema: message.toJSONSchema(), actions: ["saveDraft"] },
};
export default defineConfig({
  plugins: [alto({ views })],
  build: { rolldownOptions: { input: ["index.html", "reply.html"] } },
});
```

Vite builds the HTML entries you supply. The Alto plugin writes their schemas into the built manifest. Declare each path in one place.

## Files and backend

Here’s the `alto` object for a shared file app. It needs an actual module exporting `Counter`. [Build the counter](03-live-files.md) walks through both sides.

```json
{
  "apis": ["files"],
  "extension": "arrivals",
  "actors": {
    "Counter": { "main": "counter.js" }
  }
}
```

| Field inside `alto` | Use it when |
| --- | --- |
| `actors` | Each file runs a LiveWorker. Name 1–16 exported classes, all in the same bundled `.js` module. |
| `extension` | Show a suffix on filenames. Use 1–16 lowercase letters or digits without a dot. The app identity determines the file type. |
| `startPage: true` | Your app handles opening without a file and draws its own file list. Otherwise Alto can show its start page. |
| `templates` | A new file can start from something ready-made. Your start page in Alto shows each as a card in its **Templates** tab. For example, `[{ "name": "Meeting notes", "path": "/?template=notes" }]`: a new file opens at `path`, where your app fills it in while it’s empty and takes `template` off the address, so a reload doesn’t fill it again. The card opens the same `path` with no file: show the template there. |
| `home: true` | A single personal file serves as the app’s home, like a board of sticky notes. |
| `multiple: true` | The app can open several hosted files as a workspace. Read `file.actors`. |
| `placement: "server"` | The app works best on an always-on host. This is a hint when someone creates a file. |
| `movesIn: true` | Alto can give a device file a worker of your first declared class. Your app [moves the contents and checks the result](11-move-a-file.md). |
| `server` | A request handler shared across the app. For example, `{ "main": "_alto/server.js", "routes": ["/api/temperature"] }`. [Next.js](../06-developer-tools/04-nextjs-app.md) can generate it. |
| `network` | The backend must fetch over HTTPS. List up to 32 lowercase hostnames, for example `["api.example.com"]`. Omit for no outbound hosts. `"public"` is broad. |
| `storage: true` | A LiveWorker needs blob storage and the app may ask for more room for that file. |
| `openWeb: true` | The app can ask the owner to open a file to the web. On Alto Cloud this admits Git, webhooks and signed URLs, not ordinary web requests. [Plan for anonymous requests](06-backends.md#public-requests) first. |
| `mcp: true` | Each file serves tools for agents through `onMcp(request)`. |
| `mcpListing` | Path to the bundled tool and event listing, for example `"mcp.json"`, alongside `mcp: true`. [Tools and events](07-mcp.md). |

## Browser access and integrations

- `permissions` can include `"clipboard-read"` and `"local-network"`. The corresponding SDK permission names are `"clipboard"` and `"local-network"`. The browser has its own checks.
- `connections` describes [access to connected services](09-connections.md). For example, `{ "github": { "scopes": ["read"] } }` lets the app request GitHub reads through Alto.
- `roles` lists [system roles](08-agent-integration.md#system-roles) an eligible app can fill, such as `"assistant"`. The person chooses a holder in Settings.
- `embeddable` lists paths other **Alto apps** may display, such as `["/widget"]`. `embeddableFiles: true` lets another app display a file read-only. [Embedding in a website](../03-embed-an-app.md) is a separate feature.

## Releases

| Field | Meaning |
| --- | --- |
| `version` at the top level | Human-readable string, 1–64 characters for publishing. |
| `alto.did` | The app identity when declared. The signature must match. For a key-based app the CLI can derive it. |
| `alto.build` | Increasing integer from 1 to 2,147,483,647. A build number identifies one bundle. |
| `alto.minimumBuild` | Oldest build a copy that ran this one may accept, from 1 through the current build. Defaults to the current build. |
| `alto.update` | Public HTTPS URL of the stable release feed. |
| `alto.channels` | Up to eight named feeds, such as `{ "beta": "https://example.com/updates-beta.json" }`. |

Use [Sign an app and ship updates](../06-developer-tools/03-distribute.md) to test the feed. Keep old file formats readable when you ship a new version.
