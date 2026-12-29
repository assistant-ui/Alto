# Debug an app

Start by naming the copy that failed. The editor preview, an installed app, a local development link and an embedded bundle can all show different builds of the same project.

## Find the code that ran

| Where you opened the app | Where to look |
| --- | --- |
| A draft in Developer | **Show code** for the files, **Show logs** for console messages. Wait for the preview to reload. |
| Home | The app’s menu → **App info**. Check the version and publisher. Under **Sandbox → Code** you can inspect the files of a supported bundle. |
| A link from `alto dev` | Check the terminal for the last successful build. Save a small, visible change and wait for it to appear. |
| Your own site | Inspect the `.wbn` request in the browser, then your page’s `onVerified`, `onLoad` and `onError` callbacks. [Debug an embed](../08-embedding/01-embed-options.md#see-what-loaded). |

In a desktop browser, open developer tools. Use the frame selector in the console to inspect the **app**. Switch back to the outer page to see errors in Alto or your site. In Network, keep the log across a reload and check the first failed request and its response body.

## The screen is blank

**“This app ran into an error and didn't show anything.”** Alto caught a startup error before the app drew its first screen. For a copy you added to Home from a draft in this browser, Alto can also show the error and a location like `main.js:1:7`. That’s line 1, column 7. Someone who opens the app you sent them only sees the general message.

Choose **Reload** in the app. If it fails again, note the error and its location.

1. **Check the installed code.** On Home, right-click the app or touch and hold it. Choose **App info**, scroll to **Sandbox → Code** and open the file named in the error. The draft may already be different.
2. **Fix the draft.** Open **Library**, choose the app and compare the first error in **Show logs** with **Show code**.
3. **Test the preview.** When it works, choose **More → Update home screen app**. Reopen the copy on Home to check it.

**No error message?** Check these common causes.

- **Check the entry page.** Pack the directory with `index.html` at the root. Its scripts, styles, fonts and dynamic chunks need to be there too. Check for an HTML error page returned with status 200 in place of a script.
- **Check the origin.** A root-relative path like `/logo.svg` points at the app. A request to `/api/items` needs a handler the app actually ships. Your site’s cookies, development proxy and session don’t follow the app into the sandbox.
- **Check startup.** Let the UI show an error when a service fails. If you use `alto.delayShow()`, call the function it returns in a `finally` block. Don’t keep the first screen waiting for a permission prompt or a host that may be offline.
- **Check the browser.** Try a fresh ordinary profile with storage and service workers available. Keep the original profile intact. Clearing site data can destroy your only copy of a draft.

**Tracing an embed?** See how the sandbox [checks whether files are still loading](#/spec/an-error-before-the-first-paint) and [reports an empty frame](#/frame-protocol/session-and-lifecycle).

## An action fails

| What you see | First check |
| --- | --- |
| `not-declared` | Look for the required entry in the **built** [manifest](../07-app-development/01-manifest.md). Add it to the source and rebuild. |
| A denied permission | Explain what the app needs and let the person continue without it. They can change it in **App info**. Some permissions also depend on the browser. |
| `unsupported` or `unavailable` | Check which host you are in. A website embedding your app usually has fewer services than Alto. |
| `signed-out`, `sign-in-required` or HTTP 401 | Check the account and the file’s host. A signed bundle doesn’t sign its user in. |
| `no-broker` | The SDK can’t get a connection to the host. Check sign-in in Alto. For an embed, check the site’s [broker configuration](#/shell-loader/experimental-sign-in). |
| `wrong-host` | The broker and the request name different hosts. Check the file address and server configuration. Keep the host check in place. |
| `no-file` or `not-member` | Confirm the person can still open the file and that it belongs to this app. [Open the right file](#/live-files/open-the-right-file) before calling its backend. |
| HTTP 403 | Try the same action as a viewer and an editor on disposable data. The host or file backend may be refusing that role. |
| HTTP 502 or 503 on a Next.js route | Read the response and check server availability. [Test the route](04-nextjs-app.md#test-the-route) in the target host. |

## Changes disappear

1. Check which copy changed. Did you also choose **Update home screen app**, pack the new bundle or publish a higher build?
2. Check where the data was written. The page’s localStorage and IndexedDB are caches. A new identity, a new site or a browser restart can leave them empty.
3. For a hosted file, check whether the backend confirmed the write. After a timeout, read the current state before trying again. A second request can duplicate the first.
4. Reproduce with a new file, then a copy of an older one. If only older files fail, check your migrations and what an earlier client can still send.

## Before sending a report

Reduce the problem to a sample without personal data. Record the versions of the SDK, `@alto-os/shell` and the CLI, browser, app version and build, how you opened it, and the first error. Include what you expected and what happened. [Report a problem](../04-help/03-troubleshooting.md#report-a-problem).

Don’t include the full `alto dev` link, tokens, headers, API keys, private files or raw network captures.
