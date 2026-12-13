#!/bin/sh
# Builds and starts appOS's deploy runner on this Mac (README.md), with its secrets from nomOS's store put in the
# appos-deploy-runner-secrets volume (root's alone in the container), and its launchd job, which starts OrbStack and
# the container at login (Docker's restart policy restarts it if it stops). Run again after changing the runner, or to
# refresh a secret: the container is made anew, its volumes (the warm checkout, node_modules) stay.
#   sh infra/deploy-runner/install.sh
set -eu
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$HOME/.appos-deploy-runner/logs"
orbctl start >/dev/null 2>&1 || true
docker compose -f "$here/compose.yaml" build -q
docker volume create appos-deploy-runner-secrets >/dev/null

# <nomOS secret> <file in /run/secrets>; one that isn't in the store yet is skipped (the runner says what it lacks).
put() {
  if value=$(nomos secret get "$1" --reveal 2>/dev/null) && [ -n "$value" ]; then
    printf '%s\n' "$value" | docker run -i --rm --entrypoint sh -v appos-deploy-runner-secrets:/s appos-deploy-runner \
      -c "umask 077 && cat > /s/$2 && chown 0:0 /s/$2"
    echo "secret $2: from $1"
  else
    echo "secret $2: $1 isn't in nomOS's store (or isn't granted to the CLI); skipped"
  fi
}
put APPOS_DEPLOY_RUNNER_DEPLOY_KEY deploy_key
put APPOS_DEPLOY_RUNNER_WEBHOOK_SECRET webhook_secret
put APPOS_CLI_RELEASE_KEY appos_cli_release_key
put APPOS_DEPLOY_CLOUDFLARE_TOKEN cloudflare_api_token

docker compose -f "$here/compose.yaml" up -d --force-recreate

# At login: OrbStack (it doesn't start by itself here), then the container. A failed start is a launchd job's failed
# exit, which nomOS's error sources report.
plist="$HOME/Library/LaunchAgents/com.yonom.appos-deploy-runner.plist"
cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.yonom.appos-deploy-runner</string>
  <key>ProgramArguments</key>
  <array><string>/bin/sh</string><string>-c</string><string>orbctl start &amp;&amp; for i in 1 2 3 4 5 6; do docker start appos-deploy-runner &amp;&amp; exit 0; sleep 10; done; exit 1</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$HOME/.appos-deploy-runner/logs/launchd.log</string>
  <key>StandardErrorPath</key><string>$HOME/.appos-deploy-runner/logs/launchd.log</string>
</dict>
</plist>
PLIST
launchctl bootout "gui/$(id -u)/com.yonom.appos-deploy-runner" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$plist"
echo "running: curl -s localhost:47870; logs in ~/.appos-deploy-runner/logs"
