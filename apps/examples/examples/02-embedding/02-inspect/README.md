# Look before running

`loadBundle(src)` fetches a bundle and checks it as far as the page can, without running anything: a signed bundle's signatures, or that an unsigned one comes from this site. It answers what the bundle is: its `name`, `icon`, `id` (its DID, or for an unsigned bundle its URL) and whether it is `signed`.

- Show it first, run it on a click: `<AppOSApp src>` then loads the same URL.
- The sandbox checks the bundle again, fully, before it runs, so `loadBundle` is for your page's UI and early errors, not for security.
