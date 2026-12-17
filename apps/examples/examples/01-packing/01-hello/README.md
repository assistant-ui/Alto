# React and Vite

A small React + Vite app, made an appOS app by a coding agent (see Source). It added `appos()` to [vite.config.ts](app/vite.config.ts), which packs `vite build`'s output into `dist/app.wbn`; the Code tab highlights what changed. This page embeds it with `<AppOSApp src="/apps/hello.wbn" />`, and it runs in appOS's sandbox on its own origin.

## Notes

The app started as `bases/react-vite`. The agent was Claude Code (Opus 5.5) in Bakeoff's Run 39, which started from Run 38, a run that wrote `bases/react-vite` byte for byte (appOS's repository is private, so Bakeoff can't fetch it). What differs here from what the run left, so the app builds inside appOS's repo:

- `package.json` takes `@assistant-ui/appos` from the workspace (`"workspace:*"`) instead of `^0.0.40`; the Code tab shows it at main's published version.
- The run's `package-lock.json` is left out: appOS's workspace lockfile holds the app's dependencies.
- The trajectory writes email addresses (npm's maintainers, in the output of `npm view`) as `<email>`.
