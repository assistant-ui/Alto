# React and Vite

The smallest appOS app: a web page, packed into a bundle. This example is the app alone, an ordinary Vite + React site in `app/`; this gallery is its host, with `<AppOSApp src="/apps/hello.wbn" />`.

- `appos()` from `@assistant-ui/appos/vite`, in the app's [vite.config.ts](app/vite.config.ts), packs what `vite build` writes into `dist/app.wbn`. A site serves that file and embeds it by its URL; the next examples each have a host page of their own that does.
- appOS reads an app's name from its web app manifest. This page links none, so `appos()` writes one, named for the page's `<title>`, and links it; an app that links its own keeps it.
- The bundle is unsigned, so its URL on the site that serves it is its identity.
- The app runs on its own origin in appOS's sandbox, so the page around it and the app can't read each other's DOM or storage.
