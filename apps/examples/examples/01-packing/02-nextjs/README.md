# A Next.js app

Open a Next.js counter inside Alto. The page uses a client component, so the button still works after the initial page loads.

[The Next config](app/next.config.ts) wraps the app’s existing config with `withAlto` from `@alto-os/sdk/next`. Run `next build` through the package script to produce `dist/app.wbn`.

## Try it

1. Click the counter twice. Confirm that it says **Clicked 2 times**.
2. Change the heading in `app/src/app/page.tsx`, rebuild and reopen it. If you still see **Hello**, check the timestamp on `dist/app.wbn` and the project you opened in your terminal.

[Build a Next.js app](#/nextjs-app) adds a server route and explains which parts of Next.js to check before you port a larger project.

## Notes

The app started as `bases/next`. The agent was Claude Code (Opus 5.5) in Bakeoff's Run 63, on `@alto-os/sdk` 0.0.1. It started from Run 56, a run that wrote `bases/next` byte for byte (Alto's repository was private then, so Bakeoff couldn't fetch it), with its dependencies installed from its lockfile before the agent began (`pnpm install --frozen-lockfile`, the base's `bakeoff.json`). What differs here from what the run left, so the app builds inside Alto's repo:

- `package.json` takes `@alto-os/sdk` from the workspace (`"workspace:*"`) instead of the run's `^0.0.1`; the Code tab shows it at main's published version.
- `next.config.ts` calls the wrapper `withAlto`, main's name for 0.0.1's `withAppOS`, which the run used (the transcript shows it as `withAlto`).
- The run also left a `pnpm-workspace.yaml` that exempts `@alto-os/sdk@0.0.1` from pnpm's minimum release age (it was hours old); it isn't here, as the version is past it now.
- The app's `pnpm-lock.yaml` is the run's, for a copy installed on its own; inside Alto's repo the workspace's lockfile holds its dependencies.
- The trajectory writes email addresses (npm's maintainers, in the output of `npm view`) as `<email>`.
