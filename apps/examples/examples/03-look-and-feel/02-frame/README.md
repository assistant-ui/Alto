# Your own frame

Give every app on your site a header with its name and icon. [The AppFrame component](host/src/host.tsx) accepts the same props as `<AltoApp>`, uses `onVerified` for the header and translates `onError` codes into messages a visitor can act on.

## Try it

1. Start with **Sunrise**. Look for the name in the header and inside the app.
2. Choose **A page, not a bundle**. The site now asks for `/index.html`. Look for **That file isn’t an app.** The error code is `not-a-bundle`.
3. Switch back to **Sunrise** to recover.

`key={src}` gives the next app a fresh frame. Otherwise the previous app’s name could still be visible while its replacement loads. See [handling startup failures](#/embed-options/see-what-loaded).
