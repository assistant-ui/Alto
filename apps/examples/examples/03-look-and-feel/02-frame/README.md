# Your own frame

`<AppOSApp>` has a plain loading line and error message of its own. A site that shows many apps wraps it once, in its own look: `AppFrame` takes every `<AppOSApp>` prop (`AppOSAppProps`) and adds a header with the app's name and icon.

- `onVerified` gives the `EmbeddedApp` once its bundle checks out: `name`, `icon`, `id`, `signed` and the `origin` it runs on.
- `onError` gives an `EmbedError` with a stable `code`, such as `fetch-failed`, `not-a-bundle`, `bad-signature` or `no-sandbox`. Pick "A page, not a bundle" to see one.
- The app is [a copy of Sunrise, from "Look before running"](app/main.tsx).
