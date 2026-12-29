# Move a device file into an account

Someone saves a meeting place while signed out. When they sign in, they want to open that same file on their phone. **Alto can give the file a LiveWorker. Your app has to copy the contents.**

Use `"movesIn": true` if your bundled app can move device files out of `localStorage` or IndexedDB. Leave it out for a [hosted-only app](03-live-files.md). Signed-out visitors then start at the file list.

## What changes after sign-in?

Read `await alto.liveFile()` on every launch. In the original browser profile, **`file.id` stays the same**. Use it to find the device record even after `file.actor` appears. Here’s how Meeting Place moves a note.

| Stage | What Alto gives you | Where the note lives |
| --- | --- | --- |
| Signed out | `id: "A"`, `kind: "local"`, no actor | The device record `meeting:A` |
| Signed in, worker ready | Same `id: "A"`, now `kind: "cloud"` and `actor: "B"` | Still on the device. Check worker B too. |
| Copy confirmed | Same file A and worker B | In B. Remove `meeting:A` only if it hasn’t changed. |

Alto creates a worker of the **first class** in `alto.actors` on the person’s [default host](../01-start-here/05-accounts.md#add-a-different-host). That can happen when they reopen the file, when the app restarts in the background or when they share it. Without a reachable host, the file may still be local. Don’t create a second worker.

**A file can be shared before your data arrives.** Show the destination and ask before sending anything. A teammate could open the empty worker now. They’ll see the note once it’s saved and they reopen the file. Even when `worker.info()` lists no other members, [a link may let someone join](#/sdk-files/worker-methods).

Save edits as people work. [`alto.onRestart`](02-sdk.md#keep-edits-safe) can ask Alto to wait for unsaved changes during an automatic restart.

This applies to an ordinary device file in Alto. A [guest text link](02-sdk.md#guest-links), a workspace with `actors` or a file that already has a worker follows its own path. A [website embed](../03-embed-an-app.md#what-happened) doesn’t get this move. Another browser profile can’t read this one’s storage.

## Try it with a note

Use test data. Browser storage can disappear, and another person using the same profile could see it. Choose **Download project** and unzip it. With Node.js 22.18 or later, npm and the [Alto CLI](../06-developer-tools/01-cli.md#install), run these commands in the project folder.

```sh
npm install
npm run build
mkdir -p "$HOME/.alto-keys"
alto keygen "$HOME/.alto-keys/meeting-test.key"
alto sign . --key "$HOME/.alto-keys/meeting-test.key" --build 1 --out ../meeting-test.wbn
```

1. In a signed-out browser profile on your computer, right-click an empty part of Alto’s Home and choose **App file…**. Open `meeting-test.wbn`. If you see the file list, choose **New**.
2. Type *Meet at the south gate*. Choose **Save on this device**. Reopen the same file and check the text.
3. [Sign in](../01-start-here/02-sign-in.md) in **that profile** and reopen the original file. Look for **In the file: Empty** and your note under **On this device**. The build can already be [on the host](../01-start-here/05-accounts.md#see-what-takes-up-space). The note hasn’t moved yet.
4. Check the owner, destination and [who has access](../02-apps-and-files/03-sharing.md#stop-sharing). Choose **Move into this file**. Reopen it. Expect **In the file: Meet at the south gate** with no second copy on the page.

Opening a new file tests a different path. For a second run, start with a new test file while signed out. Keep the [signing key](../06-developer-tools/03-distribute.md#one-file-to-pass-around) for updates.

## Decide which copy to keep

Meeting Place lets the owner set a single permanent note. Each **local edit** gets a new random ID. A **retry** uses the ID already saved with the note. A note typed in an empty hosted file is saved on the device first, for the same reason.

| On opening the file | What the app does |
| --- | --- |
| Empty worker, device note | Show the note and destination. Ask the owner before sending it. Closing the app leaves the note here. |
| Same ID **and** text on the host | The write arrived, even if the reply was lost. Remove the device copy only if it still matches the one you read. |
| Different note on the host | Show both. Keep the device copy. Never replace the hosted note. |
| Host didn’t answer | Keep the device copy. Read the worker again on the next open. |

Meeting Place never edits a hosted note. In a scorebook you might give each play a unique ID. If you save the entire game at once, record which version you started from. Reject a write if the server has moved on, then let people compare or merge the scores.

## How it works

`public/manifest.webmanifest` opts in. The project uses the [same Vite setup as Arrivals](03-live-files.md#create-the-project).

```json public/manifest.webmanifest
{
  "name": "Meeting Place",
  "description": "Choose one place for everyone to meet.",
  "version": "1.0.0",
  "start_url": "/",
  "alto": {
    "extension": "meeting",
    "apis": ["files"],
    "actors": { "Card": { "main": "card.js" } },
    "movesIn": true
  }
}
```

### Accept the first note only

`public/card.js` checks the caller on each request. The check and write run together without an `await`. If two tabs try different notes, the second gets back what the first saved.

```js public/card.js
import { DurableObject } from "cloudflare:workers";

export class Card extends DurableObject {
  read() {
    const role = this.env.alto.caller()?.role;
    if (!["owner", "editor", "viewer"].includes(role)) {
      throw new Error("No access");
    }
    return this.ctx.storage.kv.get("place") ?? null;
  }

  keep(card) {
    if (this.env.alto.caller()?.role !== "owner") {
      throw new Error("Only the owner can set the meeting place");
    }
    if (typeof card?.id !== "string" || card.id.length !== 36 ||
        typeof card.text !== "string" || !card.text.trim() ||
        card.text.length > 160) {
      throw new Error("Invalid meeting place");
    }
    const saved = this.read();
    if (saved) return saved;
    const entry = { id: card.id, text: card.text };
    this.ctx.storage.kv.put("place", entry);
    return entry;
  }
}
```

### Check again before removing the device copy

The page reads the local record using `file.id`, then opens `file.actor` if present. It compares the worker’s **actual answer** with the note it sent. Every local change takes the same lock for this file with `navigator.locks.request`. If a second tab saved a newer note during the request, the first tab leaves that edit alone.

<details class="doc-source">
<summary>Show both copies · index.html</summary>

```html index.html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light dark">
    <title>Meeting Place</title>
    <style>
      main { max-width: 32rem; margin: 6vh auto; padding: 1rem;
             font: 1rem/1.5 system-ui; overflow-wrap: anywhere }
      input, button { font: inherit; padding: .5rem; margin: .5rem 0 }
      input { width: 100%; box-sizing: border-box }
      button { cursor: pointer }
    </style>
  </head>
  <body>
    <main>
      <h1>Meeting Place</h1>
      <p id="destination"></p>
      <p id="hosted"></p>
      <p id="device"></p>
      <label hidden>Where should we meet?
        <input maxlength="160" placeholder="At the south gate">
      </label>
      <p role="status">Opening…</p>
      <button hidden></button>
    </main>
    <script type="module" src="/main.js"></script>
  </body>
</html>
```

</details>

<details class="doc-source">
<summary>Save, compare and move a note · main.js</summary>

```js main.js
import { alto } from "@alto-os/sdk";

const find = s => document.querySelector(s);
const button = find("button");
const input = find("input");
const say = text => { find('[role="status"]').textContent = text; };
const keyFor = id => "meeting:" + id;
let dirty = false;
input.oninput = () => { dirty = true; };
alto.onRestart(() => !dirty && !button.disabled);

alto.onLiveFileRemoved(ids => Promise.all(ids.map(id => {
  const key = keyFor(id);
  return navigator.locks.request(key, () => localStorage.removeItem(key));
})));

function offer(label, action) {
  button.hidden = false;
  button.textContent = label;
  button.onclick = async () => {
    button.disabled = input.disabled = true;
    try {
      await action();
    } catch {
      say("Couldn’t confirm. Reopen this file to check both copies.");
    } finally {
      button.disabled = input.disabled = false;
    }
  };
}

async function start() {
  if (await alto.onSite()) {
    say("Open Meeting Place in Alto to use a device file.");
    return;
  }
  const file = await alto.liveFile();
  if (!file) {
    say("Start a fresh meeting.");
    offer("New meeting", async () => {
      const created = await alto.newLiveFile();
      say(created ? "Meeting opened in a new tab." : "No meeting created.");
    });
    return;
  }

  const key = keyFor(file.id);
  let before = localStorage.getItem(key);
  const change = next => navigator.locks.request(key, () => {
    if (localStorage.getItem(key) !== before) return false;
    if (next === null) localStorage.removeItem(key);
    else localStorage.setItem(key, next);
    before = next;
    return true;
  });

  let pending = JSON.parse(before);
  const changed = "The device copy changed. Reopen this file to check it.";
  function edit(label, save) {
    find("label").hidden = false;
    input.value = pending?.text ?? "";
    offer(label, () => {
      if (!input.value.trim()) return say("Enter a meeting place.");
      return save({ id: crypto.randomUUID(), text: input.value.trim() });
    });
  }

  if (!file.actor) {
    say("This browser can lose local data. Use a test note.");
    edit("Save on this device", async card => {
      if (!(await change(JSON.stringify(card)))) return say(changed);
      dirty = false;
      say("Saved on this device.");
    });
    return;
  }

  const worker = await alto.liveWorkers.open(file.actor);
  const info = await worker.info();
  const people = await worker.profiles().catch(() => []);
  const owner = people.find(p => p.role === "owner");
  find("#destination").textContent =
    "Owner: " + (owner?.name || info.owner) + " · Hosted file: " +
    (info.address || file.title || worker.id);
  const show = card => {
    find("#hosted").textContent = "In the file: " + (card?.text ?? "Empty");
  };
  const saved = await worker.call("read");
  show(saved);
  if (!info.isOwner) return say("Only the owner can set the meeting place.");

  if (pending) find("#device").textContent = "On this device: " + pending.text;
  async function check(card, result) {
    show(result);
    if (card.id !== result.id || card.text !== result.text) {
      button.hidden = true;
      return say("A different note is already here. Nothing was replaced. " +
        "Copy any text you want to keep before leaving this browser.");
    }
    if (pending && !(await change(null))) {
      button.hidden = true;
      return say(changed);
    }
    dirty = false;
    find("#device").textContent = "";
    find("label").hidden = button.hidden = true;
    say("Saved in the hosted file.");
  }

  if (saved) {
    if (pending) await check(pending, saved);
    else say("Saved in the hosted file.");
    return;
  }

  const count = Object.keys(info.grants ?? {}).length;
  const audience = info.openWeb ? "Open to the web. " :
    count ? "This file is already shared. " : "";
  say(audience + "Check access in Alto before saving. Everyone with access " +
    "can read this note. Once saved, it can’t be changed in this app.");
  async function send(card) {
    // Keep a new note here first, so a retry sends the same one.
    if (card !== pending) {
      if (!(await change(JSON.stringify(card)))) return say(changed);
      pending = card;
      dirty = false;
      find("label").hidden = true;
      find("#device").textContent = "On this device: " + card.text;
      offer("Move into this file", () => send(card));
    }
    if (localStorage.getItem(key) !== before) return say(changed);
    await check(card, await worker.call("keep", card));
  }
  if (pending) offer("Move into this file", () => send(pending));
  else edit("Set meeting place", send);
}

start().catch(() => say("Couldn’t open the meeting. Reopen this file to retry."));
```

</details>

The separate [`onLiveFileRemoved` callback](#/sdk-files/file-cleanup) handles a person deleting a local file. Register it before the first SDK call. A move alone won’t tell it to clear your old data.
