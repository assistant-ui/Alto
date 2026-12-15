# Without React

`embedApp(iframe, options)` is what `<AppOSApp>` is built on: it runs the app in an iframe you created and returns a handle, `update(options)` and `destroy()`. The app here doesn't use a framework either.

- `onVerified` fires once the bundle's identity checks out (`app.name`, `app.signed`, `app.origin`), `onLoad` once the app's page has loaded, `onError` with a stable `code` if it can't run.
- `update()` takes every live option, not only the ones that changed: keep your options and pass them again, changed. `src`, `did`, `sandbox`, `salt`, `spendStore` and `trustStore` can't change; make a new embed for those.
- `destroy()` stops the app, aborts its open calls and blanks the frame. Call it when the iframe leaves the page.
- The app hears light or dark as any page does: `prefers-color-scheme`, which the host's `colorScheme` sets, and its `change` event.
- Nothing here installs React: `@assistant-ui/appos-host` loads none, and `<AppOSApp>` is its own entry, `@assistant-ui/appos-host/react`.
