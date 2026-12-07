#!/bin/bash
# A craft run's Craft Anything, inside its container (craft.ts starts it as root with NET_ADMIN after firewall.sh, its
# mode as $1, clean or deep; Claude Code's token in the environment, and the run's folder at /work). As `node` with
# every capability dropped for good: Craft Anything's settings, where Claude Code builds, and then its MCP server on
# stdin and stdout, for the runner. Its own approvals (the start's) are posted to /work/inbox; the project is made at
# /work/project, and its builder's questions and approvals go to the project's own inbox, which the runner reads with
# project_show.
exec setpriv --reuid=node --regid=node --init-groups --inh-caps=-all --bounding-set=-all --no-new-privs -- \
  env HOME=/home/node CRAFT_ANYTHING_CONFIG_DIR=/home/node/.config/craft-anything CRAFT_ANYTHING_NO_KEYCHAIN=1 bash -c '
    set -euo pipefail
    mkdir -p "$CRAFT_ANYTHING_CONFIG_DIR" /work/inbox
    cat > "$CRAFT_ANYTHING_CONFIG_DIR/config.toml" <<TOML
version = 3
deep_mode = false
first_run_done = true

[[ai.backends]]
enabled = true
kind = "agent_cli"
model = "claude-code"
name = "Claude Code"

[ai.roles]
builder = "Claude Code"
TOML
    exec craft-anything-cli mcp "$([ "$1" = deep ] && echo --deep || echo --clean-room)" --inbox /work/inbox
  ' craft "$1"
