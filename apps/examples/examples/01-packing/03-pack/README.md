# Without a bundler

`appos-pack`, the command `@assistant-ui/appos` brings, packs any folder into a bundle: here a hand-written page, with no framework and no build step. It runs `pack({ dir, out })` from `@assistant-ui/appos/pack`, the function the Vite plugin and the Next.js adapter call on what their builds write.

- The folder needs an `index.html` at its root; it is also served at `/`. Everything else in it, the [manifest](app/site/manifest.webmanifest) included, goes in as it is.
- The build is one line in [package.json](app/package.json): `appos-pack site --out dist/app.wbn`. `npm run build` writes `dist/app.wbn` and says what it packed.
- `--out` can name the file by its contents: `[hash]` in it becomes the first 12 hex digits of the bundle's SHA-256. `appos-pack --help` says the rest.
