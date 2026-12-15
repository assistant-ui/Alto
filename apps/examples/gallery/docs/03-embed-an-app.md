# Embed an app in your website

Any https website can run an appOS app, and so can a page on `localhost` while you build. There is no list to join. Your page becomes the app's shell: the app runs in appOS's sandbox, on an origin of its own, and your page decides what it may use.

This guide makes a small app, packs it into one file, and shows it on a page. You need Node.js 22.12 or later.

## 1. Make a site

```sh
mkdir my-site && cd my-site
npm init -y
npm install @assistant-ui/appos-host react react-dom
npm install -D @assistant-ui/appos vite @vitejs/plugin-react
```

## 2. Write the app

An app is a folder with an `index.html`. This one counts clicks and keeps the count in its own storage. Save it as `hello/index.html`:

```html
<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Counter</title>
  </head>
  <body>
    <p>Clicked <span id="n">0</span> times.</p>
    <button id="b">Click</button>
    <script>
      let n = Number(localStorage.getItem("n") ?? 0);
      const show = () => (document.getElementById("n").textContent = n);
      document.getElementById("b").onclick = () => {
        localStorage.setItem("n", ++n);
        show();
      };
      show();
    </script>
  </body>
</html>
```

Any built web app works the same way: point the next step at its build folder.

## 3. Pack it

`appos-pack`, the command `@assistant-ui/appos` brings, turns the folder into one web bundle (`.wbn`):

```sh
npx appos-pack hello --out public/hello.wbn
```

## 4. Show it

`<AppOSApp>` works like `<iframe src>`: give it the bundle's URL. Save this as `main.jsx`:

```jsx
import { createRoot } from "react-dom/client";
import { AppOSApp } from "@assistant-ui/appos-host/react";

createRoot(document.getElementById("root")).render(
  <AppOSApp src="/hello.wbn" style={{ width: 400, height: 200 }} />,
);
```

The page, `index.html`:

```html
<!doctype html>
<html>
  <body>
    <div id="root"></div>
    <script type="module" src="/main.jsx"></script>
  </body>
</html>
```

And `vite.config.mjs`:

```js
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({ plugins: [react()] });
```

Start it:

```sh
npx vite
```

Open the address Vite prints. Click the button a few times, then reload the page: the count is still there.

## What happened

- `<AppOSApp>` added a frame on `https://<hash of the bundle's URL and your page's origin>.apps.auiusercontent.com`. Each app gets an origin of its own for your page, so your page and the app can't read each other's DOM, storage or cookies. They talk only through messages.
- The sandbox ran the bundle only after checking that its URL is on your page's own origin. Another site can't run its code as your app.
- The count lives in the app's storage on that origin. The browser keeps it separate for each site that embeds the app, and it is only a cache: Safari clears an embedded app's localStorage and IndexedDB every time it quits. Keep what must last in appOS files ([LiveWorkers](01-spec/08-live-workers.md)).

An unsigned bundle's identity is its URL. Move or rename the file and it becomes a new app, with empty storage. For an app that other sites embed, or one whose data should survive a move, sign it into a `.swbn` with your own key. A signed app's identity is its DID, and it runs from any URL.

## Next

`<AppOSApp>` also takes `services`, `permissions`, `spendLimit` and `colorScheme`: what the app may use, and how it looks next to your page. The examples here show each one running beside its source: [AI in an app](#/ai), [Asking for permission](#/permissions), [Spend limit](#/spend-limit) and [Light and dark](#/color-scheme). [The package's README](https://www.npmjs.com/package/@assistant-ui/appos-host) has every option.
