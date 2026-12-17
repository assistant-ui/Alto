# React and Vite

An existing React app made an appOS app. `app/` is Vite's own React + TypeScript template, as `npm create vite` makes it, after a coding agent was asked to add appOS to it (its Prompt and Trajectory tabs). It installed `@assistant-ui/appos` and added `appos()` to the plugins, and changed nothing else: the Code tab highlights those lines. This gallery is its host, with `<AppOSApp src="/apps/hello.wbn" />`.

- `appos()` from `@assistant-ui/appos/vite`, in the app's [vite.config.ts](app/vite.config.ts), packs what `vite build` writes into `dist/app.wbn`. A site serves that file and embeds it by its URL; the next examples each have a host page of their own that does.
- appOS reads an app's name from its web app manifest. This page links none, so `appos()` writes one, named for the page's `<title>` ("Vite + React + TS"), and links it; an app that links its own keeps it.
- The bundle is unsigned, so its URL on the site that serves it is its identity.
- The app runs on its own origin in appOS's sandbox, so the page around it and the app can't read each other's DOM or storage.

The run was Bakeoff's Run 27 (Claude Code, Opus 5.5), on the template at vite's commit 25517bc. What differs here from what it left, so the app builds inside appOS's repo:

- `package.json` takes `@assistant-ui/appos` from the workspace (`"workspace:*"`) instead of `^0.0.40`; the Code tab shows it at main's published version.
- The agent's `package-lock.json` is left out: appOS's workspace lockfile holds the app's dependencies.
- The trajectory writes email addresses (npm's maintainers, in the output of `npm view`) as `<email>`.
