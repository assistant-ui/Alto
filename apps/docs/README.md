# Docs app

The docs are their own signed appOS app, `apps/docs` (did:web:simonfarshid.com:apps:docs,
`https://simonfarshid.com/apps/docs/did.json`). The dashboard has no docs of
its own. Install it from
`https://appos.assistant-ui.workers.dev/?install=/apps/docs/docs.swbn`, or
the share link `https://appos.assistant-ui.workers.dev/a/did:web:simonfarshid.com:apps:docs`
(found through the DID document's `AppOSUpdates` service). Installed copies
update from `https://appos.assistant-ui.workers.dev/apps/docs/updates.json`
like any app.

- Pages: one Markdown file per page in `apps/docs/content/`, in file name
  order; the first `# ` heading is the title. A folder is a sidebar section:
  `01-spec/` is "Spec" (`01-spec/01-app-files.md` → `#/spec/app-files`),
  `02-essays/` is "Essays". Old flat links (`#/signing`) redirect to the
  moved page. Link pages relative to the file, as `[Updates](03-updates.md)`
  or `[Signing](../01-spec/02-signing.md)`; a link to a missing page fails
  the build. `<!-- appos:tools -->` lists the agent tools
  from `src/lib/tool-defs.ts`.
- Preview: `pnpm app dev docs` (http://127.0.0.1:10062, reloads on save).
- Release: `pnpm app publish docs` (`--minor`, `--major` or `--version 0.1.0`;
  patch by default) builds, signs with
  `~/.config/appos/keys/simonfarshid-docs.pem` (or the nomOS secret
  `APPOS_SIMONFARSHID_DOCS_KEY`), and uploads it to the App Store, which
  the dashboard Worker serves at `/apps/docs/`. The build is one above the
  highest of the App Store's and the dev feed's. The key stays local.
- Dev channel: `pnpm app publish docs --local` (`--watch` to republish on
  every save) signs `<next patch>-dev` builds into `~/.appos/docs-feed`, the
  `dev` channel in the manifest's `appos.channels` (`--base`, default
  `https://mac-mini.taile68139.ts.net:10061`, or `APPOS_DOCS_LOCAL_BASE`).
  Pick "Dev" under Channel in App info to follow it. `pnpm docs:serve` serves that folder on
  127.0.0.1:10061. A dev dashboard (`pnpm dev` + `pnpm sandbox`) follows it
  through the normal update path: dev builds and the local sandbox accept
  the feed origins in `VITE_APPOS_DEV_UPDATE_ORIGINS` (default the tailnet
  URL above and `http://127.0.0.1:10061`). Install the first local version
  by dropping `~/.appos/docs-feed/docs.swbn` on it. The deployed sandbox
  never fetches these: Cloudflare can't reach the tailnet, and production
  takes only https on 443.
