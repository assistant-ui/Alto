# Deploy runner

Deploys Alto's main on every push from one warm machine, in seconds, without a runner to start, a cold install or a
cold build. Each deploy is a check run named "Deploy" on its commit (push to live, its phases), posted as the
assistant-ui-harvest GitHub App. There's no workflow behind it: `watch.mjs`, every 2 minutes beside the container, says
in `logs/watch.log` (so in nomOS's errors) when the runner is down, main isn't live 5 minutes after its push, or
the running runner hasn't been main's for an hour (closed by itself after `install.sh`), and, where Alto's health check
(`infra/health`) runs beside it, when that check hasn't finished a round for 30 minutes (`alto health: …`; closed by
itself once it has, or once the check is off as its `compose.yaml` says). To deploy
from elsewhere while the Mac is down: `node scripts/deploy.mjs build|sign|deploy <dir>` with the secrets below.

- `runner.mjs`: the runner: events, the warm checkout, the install (only when the lockfile, a package.json or pnpm
  moved) and the secrets. One deploy at a time, at most one more queued, of the newest main. The deploy's steps are
  the commit's own `scripts/deploy.mjs` (build, sign, deploy), so a changed step ships with its commit; it deploys newest-wins. Every command has a time limit.
  Done once it is live.
- Users, so build code can't reach a secret: `builder` (uid 1001) installs and builds, with no secret, in a tree,
  pnpm store and home of its own; `node` signs and deploys from its own checkout of the same commit, with its own
  install, and only the build's output (the dashboard's and sandbox's `dist`, the packed CLI) copied in by root, plain
  files only (`copyArtifacts` in `runner.mjs`). Neither can read or write the other's, and every process of builder's is ended before the copy, so
  nothing the build starts outlives it: the build can't change what runs with a secret, nor read it. Builder's folders
  are made anew once a day, so nothing a build left in them reaches later deploys for longer; that deploy installs cold.
- A new CLI or Alto Agent Host release is packed twice. The verifier (uid 1002) gets a fresh checkout and a frozen install of the release workspaces without install scripts or pnpm hooks. Its package store is separate from the builder and deployer. The installer copies packages. Root puts the store out of reach before packing and retains it only if it has no hard links. The archives and release metadata must agree byte for byte before signing. Both packs compare with the same live releases. The lockfile itself must be trusted.
- Independent changes can put the site live with the previous signed downloads during verification. The installer must match the signed archive. A change to the protocol or signing keys, an unknown diff or a missing previous release keeps the whole deployment together. A release can follow only while main and both dashboard versions still match. The Deploy check covers both steps.
- The pre-push path, for a push from this Mac: Alto's pre-push hook (`scripts/pre-push.sh`, shared by every
  worktree of the clone) POSTs the commit to `/prepush` as the push starts. Nothing of it is fetched until GitHub's main is
  that commit (its push event, or an ls-remote every 300 ms): then the runner fetches it from the Mac's clone (mounted
  read-only at `/host/alto.git`) and deploys it as for any push, without waiting for the event. Refused, or
  main moving elsewhere, and it's dropped within 20 s. A commit not in that clone, or a push from elsewhere, takes the
  webhook path.
- `relay/`: `alto-deploy-hook`, the Worker GitHub's push webhook calls, which hands each delivery to the runner over
  the WebSocket the runner keeps open to it, so the runner needs no public address. It refuses a delivery that isn't
  signed with the webhook's secret, which the runner hands it on each connect; the runner checks it again. Deployed by hand with `pnpm relay:deploy`.
- `Dockerfile`, `compose.yaml`: the container. Its volumes: `alto-deploy-runner-data` (the checkout, node_modules,
  pnpm's store), `alto-deploy-runner-secrets` and `alto-deploy-runner-logs`; the Mac's Alto clone's `.git` (`~/code/alto/.git`, or
  `ALTO_GIT`), read-only at `/host/alto.git`. A second container, `alto-deploy-logs`, copies the logs to a folder on the host.
- `install.sh`: on Simon's Mac mini, builds and (re)starts it with its secrets from nomOS's store, and installs the
  launchd job `com.yonom.alto-deploy-runner`, which starts OrbStack and the container at login.

## Secrets (files in `/run/secrets`, root's alone)

| file                    | nomOS secret                         | what                                               |
| ----------------------- | ------------------------------------ | -------------------------------------------------- |
| `deploy_key`            | `ALTO_DEPLOY_RUNNER_DEPLOY_KEY`      | read-only SSH deploy key of assistant-ui/alto     |
| `webhook_secret`        | `ALTO_DEPLOY_RUNNER_WEBHOOK_SECRET`  | the push webhook's secret                          |
| `cloudflare_api_token`  | `ALTO_DEPLOY_CLOUDFLARE_TOKEN`       | deploys Alto's Workers                            |
| `built_files_r2_token`  | `ALTO_BUILT_FILES_R2_TOKEN`          | writes the bucket alto-built-files, and only it    |
| `alto_cli_release_key`  | `ALTO_CLI_RELEASE_KEY`               | signs the CLI's release                            |
| `github_app_id`         | `HARVEST_APP_ID`                     | the assistant-ui-harvest GitHub App's id           |
| `github_app_key`        | `HARVEST_APP_PRIVATE_KEY`            | its private key: posts each deploy's check run     |

Elsewhere: put the seven files in a volume mounted at `/run/secrets` (mode 0600, owner root) and run the image. The
pre-push path needs the pushing clone's `.git` mounted at `/host/alto.git`; without it, every push takes the webhook.

## Running it

- State, the running deploy and the last runs: `curl -s localhost:47870`
- What the deployed commit's shell was built from, which `pnpm land` asks to know whether a landing changes it: `curl -s localhost:47870/reads`
- Deploy main now (a commit that failed is tried again only this way or by its push): `curl -X POST -H 'x-alto-prepush: 1' localhost:47870/kick`
- Logs are written in the `alto-deploy-runner-logs` volume (builder can't write them) and copied each second to
  `~/.alto-deploy-runner/logs/runner` by the `alto-deploy-logs` container (`mirror-logs.mjs`). The watchdog's are
  `~/.alto-deploy-runner/logs/watch.log`, its line about the health check too; the check's own, about a page that
  doesn't show, are `~/.alto-deploy-runner/logs/health/health.log`.
- Each run: `~/.alto-deploy-runner/logs/runner/runs.jsonl` (phase times, push to live), `runner.log` (a line each; a failure
  says `deploy failed`; the push, queue, site and release timings are separate. A run over its budget records the longest phase. A single push above 15 seconds or a rolling site percentile over its limit raises `deploy slow`, with `over: ` on recovery), `runs/<sha>.log` (all its output; a commit's second run is `<sha>-2.log`, and so on).
- Going back, when a deploy broke alto-os.com, from a checkout on main: `nomos secret run ALTO_DEPLOY_CLOUDFLARE_TOKEN:CLOUDFLARE_API_TOKEN -- node scripts/back.mjs`
  says which dashboard it would put back, and with `--go` puts it live. The next push deploys main again: revert the commit there too.
- Restart: `docker restart alto-deploy-runner`. After changing the runner or a secret: `sh infra/deploy-runner/install.sh`.
