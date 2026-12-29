# Without a bundler

For a small page you can package HTML, CSS and JavaScript as they are. There’s no framework to learn. This counter uses the browser’s built-in click handler.

The [build script](app/package.json) runs `alto-sdk pack . --out dist/app.wbn`. The SDK takes the app’s name from the page title when you don’t supply a manifest. Only put files you mean to share in the folder you pack.

## Try it

Click the counter twice. Edit `app/style.css`, rebuild and reopen the app. The look should change and the count should start over. The page doesn’t save your count.

The dot in `pack .` means “this folder.” Check `.gitignore` and [inspect the bundle](#/debug-an-app) before distributing it. A small dedicated folder also makes it easier to spot stray files.

## Notes

The app started as `bases/static`. The agent was Claude Code (Opus 5.5) in Bakeoff's Run 64, on `@alto-os/sdk` 0.0.1. It started from Run 59, a run that wrote `bases/static` byte for byte (Alto's repository was private then, so Bakeoff couldn't fetch it); the base has nothing to install, so no setup ran. It read the package's README, added the build script and left the page as it was. Runs 60 and 61 had been the same task on `@assistant-ui/appos` (0.0.40's `appos-pack`, then 0.0.44's `alto-sdk pack`). What differs here from what Run 64 left, so the app builds inside Alto's repo:

- `package.json` takes `@alto-os/sdk` from the workspace (`"workspace:*"`) instead of the run's `^0.0.1`; the Code tab shows it at main's published version.
- The app's `package-lock.json` is the run's, for a copy installed on its own; inside Alto's repo the workspace's lockfile holds its dependencies.
