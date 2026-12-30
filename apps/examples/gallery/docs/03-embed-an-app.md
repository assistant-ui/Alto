# Embed an app in your website

Run a tool someone else built without giving it direct access to your page or browser storage. Here you’ll put a guest counter on a front desk website. The counter runs in a sandbox from a single `.wbn` file. Visitors don’t need an Alto account.

**Try it first.** Choose **Download project**, unzip it and run `npm install` and `npm run dev` with Node.js 22.18 or later. Open the local URL, press **Add guest** twice and switch on **Dark counter**. The frame changes color and the count stays at **2**. [See what the page controls](#what-happened).

![The Front desk page has a Dark counter checkbox. Inside the dark frame, the counter shows two guests and an Add guest button.](screens/desk.png)

Use `@alto-os/shell` on the outer page. The example uses React. You can also [use a plain iframe](#without-react). To build it by hand, start here.

## 1. Make a site

Use Node.js 22.18 or later and npm. Run these in a terminal on macOS or Linux.

```sh
mkdir my-site
cd my-site
npm init -y
npm install @alto-os/shell react react-dom
npm install -D @alto-os/sdk vite@8
mkdir hello
```

If you already have a compatible site and a signed bundle, install `@alto-os/shell` and skip to [showing the app](#4-show-it).

## 2. Write the app

Save this as `hello/index.html`. This app has no framework or stored data.

```html hello/index.html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Guest counter</title>
    <style>
      :root { background: #f2f5fa; color: #17233c; }
      @media (prefers-color-scheme: dark) {
        :root { background: #17233c; color: white; }
      }
      body { font: 1rem system-ui; margin: 1.25rem; }
      output { display: block; font: 600 2.75rem system-ui; margin-bottom: .75rem; }
      button {
        font: inherit; padding: .5rem 1rem; min-height: 44px;
        color: white; background: #2857c7; border: 0; border-radius: .6rem;
      }
    </style>
  </head>
  <body>
    Guests
    <output aria-label="Guests">0</output>
    <button>Add guest</button>
    <script type="module" src="counter.js"></script>
  </body>
</html>
```

Save this as `hello/counter.js` beside it.

```js hello/counter.js
const count = document.querySelector("output");
document.querySelector("button").onclick = () => {
  count.value = String(Number(count.value) + 1);
};
```

## 3. Pack it

From `my-site`, run the command that comes with `@alto-os/sdk`.

```sh
npx alto-sdk pack hello --out public/hello.wbn
```

Check for `public/hello.wbn`. Vite serves this at `/hello.wbn`. Pack again when you edit the app. To pack an existing website, replace `hello` with its **built** folder containing `index.html`. Everything you include can be read by a visitor. Keep private configuration and keys outside it.

## 4. Show it

Create `index.html` in `my-site`, beside the `hello` directory. This is the outer page.

```html index.html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light dark">
    <title>Front desk</title>
    <style>
      body { font: 1rem/1.45 system-ui; max-width: 36rem; margin: auto; padding: 1rem; }
      h1 { font-size: 1.5rem; margin: 0; }
      label { display: flex; align-items: center; gap: .4rem; min-height: 44px; }
      iframe { margin-top: .5rem; border-radius: .8rem; }
    </style>
  </head>
  <body>
    <h1>Front desk</h1>
    <div id="root"></div>
    <script type="module" src="/main.jsx"></script>
  </body>
</html>
```

Save this as `main.jsx` beside it.

```jsx main.jsx
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { AltoApp } from "@alto-os/shell/react";

function Desk() {
  const [dark, setDark] = useState(false);
  return (
    <>
      <label>
        <input type="checkbox" checked={dark}
          onChange={event => setDark(event.target.checked)} />
        Dark counter
      </label>
      <AltoApp
        src="/hello.wbn"
        title="Guest counter"
        colorScheme={dark ? "dark" : "light"}
        style={{ width: "100%", height: 200, border: 0 }}
        onError={error => console.error(error.code, error.message)}
      />
    </>
  );
}

createRoot(document.getElementById("root")).render(<Desk />);
```

Start the site.

```sh
npx vite
```

Open the local address Vite prints. Under **Front desk**, press **Add guest** twice. Switch **Dark counter** on and off. Then refresh the page. Stop Vite with Ctrl+C when you’re done.

## What happened

Your site sends a theme through `<AltoApp>`. Inside the frame, `hello/index.html` responds to `prefers-color-scheme`. In browsers that pass on the preference, the counter changes color without restarting. The app holds the number in memory, so a refresh resets it to zero.

**Need a lasting count?** Have the app save entries to your backend. A website embed has no Alto file, LiveWorker, Share menu or Alto voice service. Put voice controls on your site if you need them. A site can [offer AI and clipboard access](08-embedding/01-embed-options.md#handle-permissions).

This bundle is **unsigned**. Serve it from the page’s own origin, including the port. Its URL without the query and fragment identifies the app. Moving it to another path or switching from unsigned to signed starts a separate copy. Local data won’t follow. [Sign before launch](#serve-a-signed-bundle) if you need to move the URL. Either way, browser storage is a cache.

## Without React

In a page with `<iframe title="Guest counter"></iframe>`, use `embedApp` from a JavaScript module built by your site.

```js
import { embedApp } from "@alto-os/shell";

const frame = document.querySelector("iframe");
const counter = embedApp(frame, {
  src: "/hello.wbn",
  onError: (error) => console.error(error.code, error.message),
});

// Call counter.destroy() when the page removes the frame.
```

## Offer the app your own data

Your site can offer the app named tools (experimental, from `@alto-os/shell` 0.0.12 and `@alto-os/sdk` 0.0.13). Each runs in your page, as the person signed in there, so the app never needs a token. Schemas from zod or another [Standard Schema](https://standardschema.dev) library check what comes in and what goes out: without an `inputSchema` the tool gets no input, and without an `outputSchema` the app hears only that it’s done. Objects in zod and Valibot drop fields they don’t name, but ArkType’s keep them unless you say otherwise. `shown` holds the ids this app has seen, so it can’t guess others. `needsPress` refuses a call that doesn’t follow a press in the app. That isn’t consent, so ask in your own dialog before anything that can’t be undone. In Safari and Firefox a press on your own page can count too, when the app takes the focus right after it. For types, pass `typeof tools` to `alto.experimental.site`.

```js
// Your site
import { embedApp, unstable_tool as tool, unstable_ToolError as ToolError } from "@alto-os/shell";
import * as z from "zod";

const tools = {
  listOrders: tool({
    outputSchema: z.array(z.object({ id: z.string(), title: z.string() })),
    async execute(_, { shown }) {
      const orders = await fetchOrders();
      for (const order of orders) shown.add(order.id);
      return orders;
    },
  }),
  openOrder: tool({
    needsPress: true,
    inputSchema: z.object({ id: z.string() }),
    execute({ id }, { shown }) {
      if (!shown.has(id)) throw new ToolError("unknown-order", "Choose an order from the list.");
      showOrder(id);
    },
  }),
};
embedApp(frame, { src: "/orders.wbn", services: { unstable_tools: tools } });

// The app
import { alto } from "@alto-os/sdk";

const shop = alto.experimental.site();
const orders = await shop.call("listOrders");
button.onclick = () => shop.call("openOrder", { id: orders[0].id })
  .catch(error => { status.textContent = error.message; });
```

This app imports the SDK by its package name, so a plain folder won’t do. Build it with Vite and [`alto()`](#/build-tools/vite-plugin), for example `alto({ out: "../public/orders.wbn" })`.

`await shop.tools()` lists what the site offers. In Alto, or on a site that offers nothing, the list is empty and a call fails with the code `not-offered`.

- **Offer data only to an app you trust.** An app can send on what you give it, and no setting stops that completely.
- **On your site:** when somebody else signs in or out, end the embed with `destroy()` and embed the app again.
- **In the app:** what you send goes to whoever embeds the app, and what comes back is their word. Send nothing the person wouldn’t tell that website.

In an app of your own, a Content-Security-Policy in the page’s `<head>` helps against code that loads something from elsewhere by mistake.

```html
<meta http-equiv="Content-Security-Policy"
  content="default-src 'self'; style-src 'self' 'unsafe-inline'; form-action 'self'">
```

It blocks the page’s fetches, images, scripts and other loads from other servers, and forms sent to them. It also blocks inline scripts, so keep the app’s scripts in files of their own. It isn’t a lock. A script in the app can still send data out by navigating its frame, with a link, a download or a new window, over WebRTC, or from a worker loaded from a file.

## Keep the app from other servers

With `unstable_network: "none"` (experimental, from `@alto-os/shell` 0.0.13), the app reaches only its own files and what your site offers it. If its publisher withdraws the key that signed it, version 0.0.14 and later also refuse it in an embed that is already open. With 0.0.13, reload the page.

```js
embedApp(frame, {
  src: "/orders.wbn",
  services: { unstable_tools: tools },
  unstable_network: "none",
  onError: (error) => { status.textContent = error.message; },
});
```

In Chrome 159 and later, and in Edge, the browser itself keeps the app from every other server (Edge has the same engine, but we haven’t tested it). In other browsers the app doesn’t open, and `onError` gets the code `network-not-limited`. To run it there anyway, embed it again without the option.

**What this doesn’t cover:**

- The app can still show something false, and anyone looking at the page can copy what it shows.
- Your own tools and error reports go where you send them.
- Other frames on your page can take messages from the app and pass them on. Don’t put a frame you don’t trust beside it.
- Side channels, such as timing, stay open.

The app opens no links or windows, frames none of its own pages and gets no microphone. It has its own browser storage, apart from the same app without the option. A second copy open at the same time, in another tab too, has storage of its own. Your site can have ten copies of one app open. The next gets the code `too-many`. If another site shows your page in a frame, the app doesn’t open there.

Cloudflare, which serves these addresses, may receive the browser’s own reports of failed requests to them. They go to Cloudflare, not to the app’s author.

## Serve a signed bundle

Sign the app to use its signing identity across URLs or embed it on other sites. Each site still has its own copy. With the [Alto CLI](06-developer-tools/01-cli.md#install), make a key once, then sign the file you packed in step 3. The `hello` folder itself has no web app manifest, which a signed app needs. `alto-sdk pack` adds one.

```sh
mkdir -p "$HOME/.alto-keys"
alto keygen "$HOME/.alto-keys/counter.key"
alto sign public/hello.wbn --key "$HOME/.alto-keys/counter.key" --build 1
```

This writes `public/hello.signed.wbn` and prints the signer’s ID, which starts with `did:key:`. Point `src` at the signed file. Set `did` to that ID to reject a different app at that address. A signed bundle can also be passed as bytes. [Keep the key and ship updates](06-developer-tools/03-distribute.md).

- Serve the bundle as `application/webbundle` over HTTPS from a public host on port 443. Set `Access-Control-Allow-Origin: *` so the page and the sandbox can both read it.
- Support byte ranges. A request for `Range: bytes=0-65535` should return `206 Partial Content` and the original bytes up to that limit. Otherwise the browser may have to download the whole file.
- Keep each release at a stable URL. The sandbox may read a file later, when someone first opens a particular screen. A cached start doesn’t mean every screen works offline.

**Your site chooses the next release.** An embed doesn’t follow Alto’s update feed. [Point the next open at the new build](08-embedding/01-embed-options.md#update-a-signed-app), even if you staged it in advance.

## If the frame stays blank

1. Confirm the bundle request returns a file. Some servers return the site’s HTML for a missing `.wbn`. Check your production base path too.
2. Check the browser console for `onError` and frame or connection policy errors. Use HTTPS or a local development address such as `http://localhost:5173`. The default sandbox uses subdomains of `apps.auiusercontent.com`.
3. Give the frame a visible height and check whether a browser setting or extension blocks the frame or its service worker.

## Next

Follow the [embedding guide](08-embedding/01-embed-options.md) to set the theme, handle permissions and show errors. For an AI app, [connect a service](08-embedding/02-provide-ai.md) and enforce usage limits on your server.

See the [plain JavaScript example](#/without-react), [light and dark modes](#/color-scheme), [permission prompts](#/permissions) and [a spend limit](#/spend-limit).
