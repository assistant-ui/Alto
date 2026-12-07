#!/bin/bash
# A craft run's Craft Anything (craft.ts starts it, its mode as $1, clean or deep, and the run's folder as $WORK: /work
# in a run's own container on this computer, after firewall.sh, or the run's folder in appOS Cloud's runner container,
# whose firewall was set when it started). As $RUN_USER (`node` unless given: appOS Cloud gives each of its slots a
# user of its own, at most 2048 processes each) with every capability dropped for good, and a home and a temporary
# folder of the run's own in its folder: Craft Anything's settings, where Claude Code builds (with its token or API key in the
# environment), and then its MCP server on stdin and stdout, for the runner. Its own approvals (the start's) are posted
# to $WORK/inbox; the project is made at $WORK/project, and its builder's questions and approvals go to the project's
# own inbox, which the runner reads with project_show.
export WORK="${WORK:-/work}"
export RUN_USER="${RUN_USER:-}"
user="${RUN_USER:-node}"
exec setpriv --reuid="$user" --regid="$user" --init-groups --inh-caps=-all --bounding-set=-all --no-new-privs -- \
  env HOME="$WORK/.home" TMPDIR="$WORK/.tmp" CRAFT_ANYTHING_CONFIG_DIR="$WORK/.home/.config/craft-anything" CRAFT_ANYTHING_NO_KEYCHAIN=1 bash -c '
    set -euo pipefail
    # A slot user runs nothing else, so its count of processes is the run alone; node, on this computer, is shared.
    [ -z "$RUN_USER" ] || ulimit -u 2048
    mkdir -p "$CRAFT_ANYTHING_CONFIG_DIR" "$WORK/inbox" "$TMPDIR"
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
    exec craft-anything-cli mcp "$([ "$1" = deep ] && echo --deep || echo --clean-room)" --inbox "$WORK/inbox"
  ' craft "$1"
