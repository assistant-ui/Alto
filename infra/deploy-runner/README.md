# Deploy runner

Deploys appOS's main on every push from one warm machine, in seconds, without a runner to start, a cold install or a
cold build. Each deploy is a check run named "Deploy" on its commit (push to live, its phases), posted as the
assistant-ui-harvest GitHub App. There's no workflow behind it: `watch.mjs`, every 2 minutes beside the container, says
in `logs/watch.log` (so in nomOS's errors) when the runner is down or main isn't live 5 minutes after its push. To deploy
from elsewhere while the Mac is down: `node scripts/deploy.mjs build|sign|deploy <dir>` with the secrets below.

- `runner.mjs`: the runner: events, the warm checkout, the install (only when the lockfile, a package.json or pnpm
  moved) and the secrets. One deploy at a time, at most one more queued, of the newest main. The deploy's steps are
  the commit's own `scripts/deploy.mjs` (build, sign, deploy), so a changed step ships with its commit; it deploys newest-wins. Every command has a time limit.
- Two users, so build code can't reach a secret: `builder` (uid 1001) installs and builds, with no secret, in a tree,
  pnpm store and home of its own; `node` signs and deploys from its own checkout of the same commit, with its own
  install, and only the build's output (the dashboard's and sandbox's `dist`, the packed CLI) copied in by root, plain
  files only (`copyArtifacts` in `runner.mjs`). Neither can read or write the other's, and every process of builder's is ended before the copy, so
  nothing the build starts outlives it: the build can't change what runs with a secret, nor read it.
- The pre-push path, for a push from this Mac: appOS's pre-push hook (`scripts/pre-push.sh`, shared by every
  worktree of the clone) POSTs the commit to `/prepush` as the push starts. Nothing of it is fetched until GitHub's main is
  that commit (its push event, or an ls-remote every 300 ms): then the runner fetches it from the Mac's clone (mounted
  read-only at `/host/appos.git`) and deploys it as for any push, without waiting for the event. Refused, or
  main moving elsewhere, and it's dropped within 20 s. A commit not in that clone, or a push from elsewhere, takes the
  webhook path.
- `relay/`: `appos-deploy-hook`, the Worker GitHub's push webhook calls, which hands each delivery to the runner over
  the WebSocket the runner keeps open to it, so the runner needs no public address. It refuses a delivery that isn't
  signed with the webhook's secret, which the runner hands it on each connect; the runner checks it again. Deployed by hand (`relay/wrangler.jsonc` says how).
- `Dockerfile`, `compose.yaml`: the container. Its volumes: `appos-deploy-runner-data` (the checkout, node_modules,
  pnpm's store), `appos-deploy-runner-secrets` and `appos-deploy-runner-logs`; the Mac's appOS clone's `.git` (`~/code/appos/.git`, or
  `APPOS_GIT`), read-only at `/host/appos.git`. A second container, `appos-deploy-logs`, copies the logs to a folder on the host.
- `install.sh`: on Simon's Mac mini, builds and (re)starts it with its secrets from nomOS's store, and installs the
  launchd job `com.yonom.appos-deploy-runner`, which starts OrbStack and the container at login.

## Secrets (files in `/run/secrets`, root's alone)

| file                    | nomOS secret                         | what                                               |
| ----------------------- | ------------------------------------ | -------------------------------------------------- |
| `deploy_key`            | `APPOS_DEPLOY_RUNNER_DEPLOY_KEY`     | read-only SSH deploy key of assistant-ui/appOS     |
| `webhook_secret`        | `APPOS_DEPLOY_RUNNER_WEBHOOK_SECRET` | the push webhook's secret                          |
| `cloudflare_api_token`  | `APPOS_DEPLOY_CLOUDFLARE_TOKEN`      | deploys appOS's Workers                            |
| `appos_cli_release_key` | `APPOS_CLI_RELEASE_KEY`              | signs the CLI's release                            |
| `github_app_id`         | `HARVEST_APP_ID`                     | the assistant-ui-harvest GitHub App's id           |
| `github_app_key`        | `HARVEST_APP_PRIVATE_KEY`            | its private key: posts each deploy's check run     |

Elsewhere: put the six files in a volume mounted at `/run/secrets` (mode 0600, owner root) and run the image. The
pre-push path needs the pushing clone's `.git` mounted at `/host/appos.git`; without it, every push takes the webhook.

## Running it

- State, the running deploy and the last runs: `curl -s localhost:47870`
- Deploy main now (a commit that failed is tried again only this way or by its push): `curl -X POST -H 'x-appos-prepush: 1' localhost:47870/kick`
- Logs are written in the `appos-deploy-runner-logs` volume (builder can't write them) and copied each second to
  `~/.appos-deploy-runner/logs/runner` by the `appos-deploy-logs` container (`mirror-logs.mjs`). The watchdog's are
  `~/.appos-deploy-runner/logs/watch.log`.
- Each run: `~/.appos-deploy-runner/logs/runner/runs.jsonl` (phase times, push to live), `runner.log` (a line each; a failure
  says `deploy failed`), `runs/<sha>.log` (all its output).
- Restart: `docker restart appos-deploy-runner`. After changing the runner or a secret: `sh infra/deploy-runner/install.sh`.
