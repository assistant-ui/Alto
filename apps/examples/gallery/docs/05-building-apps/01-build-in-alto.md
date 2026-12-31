# Build a tally in the browser

Make a pocket tally in the browser. You’ll write two files, try the app, add it to Home and download its source. You don’t need an account, an AI key or a local development environment.

To try the finished tally, use **Download project** and [open the ZIP in the editor](03-fork-an-app.md#start-with-a-zip). You can leave the ZIP compressed. To make it yourself, follow the steps below.

## Start from scratch

1. On a computer, open [Home](https://alto-os.com/). Right-click an empty part and choose **Create…**.
2. Name it *Pocket tally* and choose **Create**. The starter page runs immediately.
3. Choose **Show code**. Choose **Show files** if the list is hidden. You’ll edit `index.html` and `main.js`. Keep `kit.css`, `icons.svg` and `style.css` for the starter’s layout and controls.

## Add the controls

Replace all of `index.html` with this page. The module at the end loads the JavaScript you’ll write next.

```html index.html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light dark">
    <title>Pocket tally</title>
    <link rel="stylesheet" href="/kit.css">
    <link rel="stylesheet" href="/style.css">
  </head>
  <body>
    <main>
      <p class="eyebrow">Pocket tally</p>
      <h1>Points <output id="total">0</output></h1>
      <button type="button" class="solid-btn" id="count">Add one</button>
      <button type="button" class="outline-btn" id="reset">Reset</button>
    </main>
    <script type="module" src="/main.js"></script>
  </body>
</html>
```

## Wire up the buttons

Open `main.js` in the file list and replace its contents.

```js main.js
const total = document.querySelector("#total");
const add = document.querySelector("#count");
const reset = document.querySelector("#reset");
let points = 0;

function show(value) {
  points = value;
  total.value = String(points);
  console.log("Points", points);
}

add.onclick = () => show(points + 1);
reset.onclick = () => show(0);
```

Stop typing for a moment. Alto saves the draft and reloads the preview. Click **Add one** twice. You should see **Points 2**. Click **Reset** and check that it goes back to zero.

![The preview shows Points 2 beside the script in the Code panel.](../screens/tally.png)

Choose **Show logs** to see each change. If a button does nothing, compare its `id` in the HTML with the selector in the script. Use **Reload** to start the preview over.

## Put it on Home

Choose **More → Add to home screen**. Go to **Home** and choose **Pocket tally** to try the installed copy. The draft is still in **Library** in this browser.

For a second version, change the label to *Add two* and `points + 1` to `points + 2`. Check the preview, then choose **More → Update home screen app**. Until you do, the Home copy still adds one.

## Keep the source

In the code panel, open **Show files** if needed, then choose **Download zip** above the file list. Save that archive outside the browser. The draft is local and can disappear when site data is cleared. [Reopen a ZIP in the editor](03-fork-an-app.md#start-with-a-zip) to try a change on a separate copy.

The score lives in memory and starts over on reload. Use browser storage only for a cache you can rebuild. For a shared score that lasts, [give the app a file and a backend](../07-app-development/03-live-files.md).

## Who will ship updates?

**Decide before you send the first copy.** The ZIP saves your code, not the key that lets this browser update the app. To update from another computer too, [save the release key](../02-apps-and-files/06-send-an-app.md#update-from-another-computer). A published page needs only your account: you can [update it from another browser](02-publish-an-app.md#update-the-page-from-another-browser).

- **I’ll keep using this browser.** Keep the original draft. [Send the tally directly](../02-apps-and-files/06-send-an-app.md) or [publish a page](02-publish-an-app.md).
- **We’ll release from a project folder.** [Move the code to your editor](../06-developer-tools/02-local-development.md#start-from-an-alto-draft) and [choose a signing key or domain](../06-developer-tools/03-distribute.md#choose-an-identity) for the first release. People who already installed the browser version would need to install a separate app.
