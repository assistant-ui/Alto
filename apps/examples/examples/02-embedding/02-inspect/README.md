# Look before running

Show a bundle’s name, size and identity before opening it. [This page](host/src/host.tsx) uses `loadBundle(src)` to fetch and inspect the file. It waits for a click to render `<AltoApp>`.

For an unsigned bundle on your own site, the URL is the identity. For a signed one, it’s a DID. The sandbox checks the bundle again when you open it. A signature alone won’t tell you if the app is useful or trustworthy.

## Try it

Check **Identity**, **Signed** and **Size**. This copy of Sunrise is unsigned and comes from your local server. Choose **Open Sunrise**. The information panel gives way to the running app.

To see a failure, change `SRC` in `host/src/host.tsx` to `"/index.html"`. The page now explains why it can’t open the file. Restore `SRC` to load the bundle again.
