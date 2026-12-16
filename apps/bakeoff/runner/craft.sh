#!/bin/bash
# A craft run's Craft Anything (craft.ts starts it, its mode as $1, clean or deep, and the run's folder as $WORK: /work
# in a run's own container on this computer, after firewall.sh, or the run's folder in appOS Cloud's runner container,
# whose firewall was set when it started). As $RUN_USER (`node` unless given: appOS Cloud's run user, whose processes
# the runner caps: cloud.ts) with every capability dropped for good, and a home and a temporary folder of the run's own
# in its folder: Craft Anything's settings, where Claude Code builds (reaching Claude through the runner's key proxy
# with the run's token, craft.ts), and then its MCP server on stdin and stdout, for the runner. Its own approvals (the
# start's) are posted to $WORK/inbox; the project is made at $WORK/project, and its builder's questions and approvals go
# to the project's own inbox, which the runner reads with project_show.
export WORK="${WORK:-/work}"
export RUN_USER="${RUN_USER:-}"
user="${RUN_USER:-node}"
# In appOS Cloud the run runs behind the runner, which holds the key and its sign-in: niced, which it can't undo, and
# the first the kernel kills when memory runs out (a floor it can't lower: the runner has CAP_SYS_RESOURCE, README).
exec ${RUN_USER:+nice -n 10 choom -n 1000 --} setpriv --reuid="$user" --regid="$user" --init-groups --inh-caps=-all --bounding-set=-all --no-new-privs -- \
  env HOME="$WORK/.home" TMPDIR="$WORK/.tmp" CRAFT_ANYTHING_CONFIG_DIR="$WORK/.home/.config/craft-anything" CRAFT_ANYTHING_NO_KEYCHAIN=1 bash -c '
    set -euo pipefail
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
