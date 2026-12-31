# Make a copy you can change

To experiment with an app, start with a copy of its code. To try a different version of a document in the same app, [duplicate the file](../02-apps-and-files/04-copies-and-trash.md#make-a-working-copy).

## Fork an installed app

On Home, right-click the app or touch and hold it. Choose **Fork…**, read the confirmation, then choose **Fork**. The copy opens as its own app, usually with a name like *My Canvas*.

The original stays installed and keeps its update feed. Your copy gets a new identity and starts without the original’s sign-ins, browser storage or permissions. You’re responsible for its updates from here on.

If Alto asks whether to fork your files too, choose **Not now** to try the app empty. **Fork files** gives the new app copies of eligible Alto cloud files you own, including their contents. The originals stay in place. People on the originals don’t automatically get the copies.

You can choose a single eligible file later. Open its menu in **Library** and look for **Fork into** followed by your app’s name.

## Get the code

Open **App info** on Home and find **Sandbox → Code**. Choose a file to read it, or **Download zip** above the file list to keep a copy. In the developer view of an installed app, **More → Fork to App drafts** creates an editable draft directly when available.

These are the files that run. A React or TypeScript project may have been compiled to one long JavaScript file. Ask the author for the source project if you plan to make substantial changes.

## Start with a ZIP

1. Open an app draft in **Library**. If you don’t have a draft yet, [start one](01-build-in-alto.md#start-from-scratch).
2. Open **Developer menu**, the **+** by the assistant. Choose **Add → Zip file… → Choose a file**.
3. Pick the ZIP of your app’s files. Alto opens a new draft. Check **Show code** for `index.html` and the scripts it loads.
4. Change something you can see, wait for the preview to reload and test the result.

The ZIP creates a separate app. If it’s your own app from another computer, [open its release key](../02-apps-and-files/06-send-an-app.md#update-from-another-computer) in the draft to go on updating it. To update only its public page, [publish the new app onto that page](02-publish-an-app.md#update-the-page-from-another-browser).

Use a ZIP of ready-to-run files, up to 32 MB unpacked. A single enclosing folder is fine. If the project needs `npm install` or a build step, [work in a local folder](../06-developer-tools/02-local-development.md) instead.

## When a copy won’t work

An app opened from a website may have no bundle to copy. Some bundles can’t be forked, and some services are tied to the original app’s identity. Keep the old app and your original files until you’ve checked the copy. Check the license before [publishing changes](02-publish-an-app.md).
