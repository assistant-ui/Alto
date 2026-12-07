#!/bin/bash
# A run, inside its container (runner.ts starts it as root with NET_ADMIN, its prompt as $1, its model as $2 and its
# effort as $3, each empty for the agent's default, and its agent as $4: claude-code, with its token in the
# environment, or antigravity, with its sign-in mounted read-only at /run/agy/token; and the run's trace folder at
# /trace):
#   1. A firewall (firewall.sh, which runner.ts runs first in the same shell).
#   2. Then, as `node` with every capability dropped for good: an empty repository with one empty commit (unless the
#      runner made the repository already: a convert run's, seed.mjs), and the agent on exactly the prompt, to its end,
#      its output as stream-json lines on stdout. Antigravity's CLI keeps its sign-in in a file in a container (it
#      finds no keyring there): a copy of the read-only one, which goes with the container.
#   3. The agent's own session files go to /trace, which the runner keeps as the run's trace: Claude Code's whole
#      ~/.claude/projects is /trace; of Antigravity's ~/.gemini/antigravity-cli only brain/ is (/trace/brain), never
#      the folder that holds its sign-in.
exec setpriv --reuid=node --regid=node --init-groups --inh-caps=-all --bounding-set=-all --no-new-privs -- \
  env HOME=/home/node bash -c '
    set -euo pipefail
    if [ ! -d .git ]; then
      git init -q
      git commit -q --allow-empty -m "Empty start"
    fi
    if [ "$4" = antigravity ]; then
      mkdir -p ~/.gemini/antigravity-cli /trace/brain
      ln -s /trace/brain ~/.gemini/antigravity-cli/brain
      install -m 600 /run/agy/token ~/.gemini/antigravity-cli/antigravity-oauth-token
      exec agy -p "$1" ${2:+--model "$2"} ${3:+--effort "$3"} --output-format stream-json --dangerously-skip-permissions
    fi
    mkdir -p ~/.claude
    ln -s /trace ~/.claude/projects
    exec claude -p "$1" ${2:+--model "$2"} ${3:+--effort "$3"} --output-format stream-json --verbose --dangerously-skip-permissions
  ' run "$1" "$2" "$3" "${4:-claude-code}"
