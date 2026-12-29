# React and Vite

Add one plugin to a Vite app to share it as a single file. The app is a React counter. Click twice to check that the button works inside Alto.

The [Vite config](app/vite.config.ts) keeps `react()` and adds `alto()` from `@alto-os/sdk/vite`. Each production build writes `dist/app.wbn`. You can send someone the bundle without sending them your project or asking them to run a server.

## Try it

1. Open the counter and click **Clicked 0 times** twice. Look for **Clicked 2 times**.
2. In `app/src/main.tsx`, change `Hello` to `Welcome`.
3. Run `npm run build` again from `app/`. Reopen the new build. Check for **Welcome** and a count of zero.

The count lives in React state. To keep it across visits or share it between people, [give the app a file](#/live-files).

## Notes

The app started as `bases/react-vite`. The agent was Claude Code (Opus 5.5) in Bakeoff's Run 62, on `@alto-os/sdk` 0.0.1. It started from Run 55, a run that wrote `bases/react-vite` byte for byte (Alto's repository was private then, so Bakeoff couldn't fetch it), with its dependencies installed from its lockfile before the agent began (`pnpm install --frozen-lockfile`, the base's `bakeoff.json`). What differs here from what the run left, so the app builds inside Alto's repo:

- `package.json` takes `@alto-os/sdk` from the workspace (`"workspace:*"`) instead of the run's `0.0.1`; the Code tab shows it at main's published version.
- `vite.config.ts` calls the plugin `alto()`, main's name for 0.0.1's `appos()`, which the run used (the transcript shows it as `alto()`).
- The run also left a `pnpm-workspace.yaml` that exempts `@alto-os/sdk@0.0.1` from pnpm's minimum release age (it was hours old); it isn't here, as the version is past it now.
- The app's `pnpm-lock.yaml` is the run's, for a copy installed on its own; inside Alto's repo the workspace's lockfile holds its dependencies.
- The trajectory writes email addresses (npm's maintainers, in the output of `npm view`) as `<email>`.
