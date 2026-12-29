#!/bin/bash
# A run, inside its container (runner.ts starts it as root with NET_ADMIN, its prompt as $1, its model as $2 and its
# effort as $3, each empty for the agent's default, and its agent as $4: claude-code, with its token in the
# environment, or antigravity, with its sign-in mounted read-only at /run/agy/token; commands.bash as $5 and io.c as $6;
# and the run's
# trace folder at /trace):
#   1. A firewall (firewall.sh, which runner.ts runs first in the same shell).
#   2. Then, as `node` with every capability dropped for good: an empty repository with one empty commit (unless the
#      runner made the repository already: a convert run's, seed.mjs), and the agent on exactly the prompt, to its end,
#      its output as stream-json lines on stdout. Antigravity's CLI keeps its sign-in in a file in a container (it
#      finds no keyring there): a copy of the read-only one, which goes with the container.
#   3. The agent's own session files go to /trace, which the runner keeps as the run's trace: Claude Code's whole
#      ~/.claude/projects is /trace; of Antigravity's ~/.gemini/antigravity-cli only brain/ is (/trace/brain), never
#      the folder that holds its sign-in. Claude Code also keeps its thinking's summaries (--thinking-display summarized;
#      without it Opus's thinking is logged empty), and Bakeoff's record of each command its Bash calls run goes beside them
#      (commands.bash, root's at /etc/bakeoff, so the agent can't change it, as Claude Code's BASH_ENV: /trace/bakeoff).
#      Everything under /trace counts against the run's trace room (LIMITS.trace), /trace/bakeoff against its own
#      (LIMITS.traceRecord).
mkdir -p /etc/bakeoff
printf '%s' "$5" >/etc/bakeoff/commands.bash
chmod 644 /etc/bakeoff/commands.bash
# io.c ($6), the library commands.bash loads into the call's shell to tell how each process it starts ends: built here,
# root's. Without it (a build that fails), commands.bash records what it can without.
printf '%s' "$6" >/etc/bakeoff/io.c
gcc -shared -fPIC -O2 -o /usr/local/lib/bakeoff-io.so /etc/bakeoff/io.c -ldl 2>/dev/null || true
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
    mkdir -p ~/.claude /trace/bakeoff/out /trace/bakeoff/null /trace/bakeoff/before
    ln -s /trace ~/.claude/projects
    # Not exec: Claude Code run in place of this shell starts the shells of its Bash calls without BASH_ENV (2.1.337).
    BASH_ENV=/etc/bakeoff/commands.bash claude -p "$1" ${2:+--model "$2"} ${3:+--effort "$3"} --thinking-display summarized --output-format stream-json --verbose --dangerously-skip-permissions
  ' run "$1" "$2" "$3" "${4:-claude-code}"
