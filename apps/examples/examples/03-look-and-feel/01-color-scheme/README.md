# Light and dark

The host decides whether the app is light or dark, with `colorScheme` on `<AppOSApp>`: `"light"`, `"dark"`, or `"system"` (the default), which follows the host page's own `prefers-color-scheme`. Changing it doesn't reload the app.

- The embed sets the CSS `color-scheme` of the app's iframe, and the browser makes that the app's own `prefers-color-scheme`, from its first paint and live as it changes (WebKit, and Chrome from 159; older Chromium follows the system). So the app styles with the plain media query, as any page does: Tailwind's `dark:` classes are that query ([main.tsx](app/main.tsx), and the page's own colors in [index.html](app/index.html)).
- In the app's code, `matchMedia("(prefers-color-scheme: dark)")` says which scheme is on, and its `change` event says when the host changes it.
