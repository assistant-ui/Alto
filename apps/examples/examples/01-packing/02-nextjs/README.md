# A Next.js app

An unchanged Next.js app builds into an appOS app: wrap [next.config.ts](app/next.config.ts) in `withAppOS` from `@assistant-ui/appos/next`, and `next build` also writes `.next/appos/` and packs it into a bundle, `dist/app.wbn` (`withAppOS(config, { out })` names another path). The example is the app alone: this gallery embeds that bundle like any other, with `<AppOSApp src>`.

- Nothing else to install: the adapter bundles route handlers with esbuild's WebAssembly build, which comes with `@assistant-ui/appos` and has no install script to approve.

- Prerendered pages and static files become files in the bundle.
- Route handlers (`app/src/app/api/hello/route.ts`) become the app's server. Inside appOS, signed in, they run in the appOS cloud; embedded on a site like this one, they run in the app's own page, on its own origin. Either way `fetch("/api/hello")` reaches them unchanged.
- Not yet: dynamic rendering, server actions and middleware. The build warns about dynamic pages and middleware.
