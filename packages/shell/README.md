# @alto-os/shell

Run an Alto app inside a website. Your site picks a bundle, shows it in a sandboxed frame and decides which services to offer. Visitors can use a calculator, counter or other self-contained tool without an Alto account.

[Download a working project](https://alto-os.com/docs/embed-an-app) · [Shell API](https://alto-os.com/docs/shell-api) · [Build the app itself](https://alto-os.com/docs/local-development)

## I already have an app

In a React 19 site, run `npm install @alto-os/shell` and put your bundle at `/hello.wbn`. Render this component on the client.

```jsx
import { AltoApp } from "@alto-os/shell/react";

export function GuestCounter() {
  return (
    <AltoApp
      src="/hello.wbn"
      title="Guest counter"
      style={{ width: "100%", height: 200, border: 0 }}
      onError={error => console.error(error.code, error.message)}
    />
  );
}
```

If the bundle is signed, set [`did`](https://alto-os.com/docs/shell-api#fixed-options) to the publisher identity you expect. For an unsigned bundle, use a URL on your page’s own origin, including the port.

## Try it from scratch

Make a page with a guest counter using plain JavaScript. You’ll need Node.js 22.18 or newer, npm and an internet connection for Alto’s sandbox. In a terminal on macOS or Linux, run the following.

```sh
mkdir counter-site
cd counter-site
npm init -y
npm install @alto-os/shell
npm install -D @alto-os/sdk vite@8
mkdir counter
```

Save the **app** as `counter/index.html`.

```html
<!doctype html>
<html lang="en">
  <meta charset="utf-8">
  <meta name="color-scheme" content="light dark">
  <title>Guest counter</title>
  <p>Guests: <output>0</output></p>
  <button>Add guest</button>
  <script>
    const guests = document.querySelector("output");
    document.querySelector("button").onclick = () => {
      guests.value = String(Number(guests.value) + 1);
    };
  </script>
</html>
```

Save the **outer page** as `index.html` in `counter-site`, beside the `counter` folder.

```html
<!doctype html>
<html lang="en">
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>Front desk</title>
  <h1>Front desk</h1>
  <iframe title="Guest counter"></iframe>
  <p role="status">Opening…</p>
  <script type="module">
    import { embedApp } from "@alto-os/shell";

    const status = document.querySelector("[role=status]");
    const counter = embedApp(document.querySelector("iframe"), {
      src: "/hello.wbn",
      onLoad: app => { status.textContent = app.name + " is ready."; },
      onError: error => { status.textContent = "Could not open: " + error.code; },
    });
    // In a single-page app, call counter.destroy() when removing the frame.
  </script>
</html>
```

Pack the app with the SDK. Start the site from `counter-site`.

```sh
npx alto-sdk pack counter --out public/hello.wbn
npx vite
```

Open the local URL Vite prints. Look for **Guest counter is ready.** Press **Add guest** twice. You should see **Guests: 2**. Reload the page to reset the count. Repack the app after changing `counter/index.html`.

## Before sharing the page

- **Use HTTPS.** For local development, serve the surrounding site over HTTP on `localhost` or `127.0.0.1`. An ordinary HTTP site at `team.localhost` can’t frame the app. [If the frame stays blank](https://alto-os.com/docs/embed-an-app#if-the-frame-stays-blank).
- **Keep a stable identity.** An unsigned app takes its identity from the bundle URL without the query or fragment, so a file name with a content hash starts it with empty storage at every release. A signed app keeps its identity across URLs. Each surrounding site still gets a separate copy. [Sign and serve a bundle](https://alto-os.com/docs/embed-an-app#serve-a-signed-bundle).
- **Check what the app needs.** An ordinary website embed has no Alto files, LiveWorkers, sharing or voice service. Save important work to your own backend. Browser storage can disappear.
- **Choose permissions.** A site can offer AI and clipboard access. React can ask visitors. With `embedApp`, provide [`onPermissionRequest`](https://alto-os.com/docs/shell-api#permission-prompts). Reloading the page clears the visitor’s answers.
- **AI needs a service.** Keep provider keys and spending controls on your server. [Try a simulated response](https://alto-os.com/docs/provide-ai#try-a-local-response).

## Reference

| Import | Use it for |
| --- | --- |
| [`@alto-os/shell`](https://alto-os.com/docs/shell-api#embedapp) | Mount an iframe, change the theme and handle errors. |
| [`@alto-os/shell/react`](https://alto-os.com/docs/shell-api#altoapp) | Render `<AltoApp>` in React 19. |
| [`@alto-os/shell/loader`](https://alto-os.com/docs/shell-loader) | Inspect a bundle or build a custom shell. |
| [`@alto-os/shell/server`](https://alto-os.com/docs/shell-services) | Respond to AI requests or collect error reports. |

See [copies and updates](https://alto-os.com/docs/embed-options), [sandbox origins](https://alto-os.com/docs/spec#origins) and [the frame protocol](https://alto-os.com/docs/frame-protocol) for how the two pages work together.

This package was `@alto-os/host` until 0.0.10, with the same exports. To move, install `@alto-os/shell` and change the name in your imports.
