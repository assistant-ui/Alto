#!/bin/sh
# Installs the `board` CLI from this checkout (the developer path; npm has it as @agentbase/board), and its plugin in Claude Code and in Codex when
# they are on the PATH.
#   scripts/install.sh              the CLI and the plugins
#   scripts/install.sh --no-plugin  the CLI only
#   scripts/install.sh --bin <dir>  the `board` command in <dir> (default: npm's global bin, where npm puts commands)
set -eu
cli="$(cd "$(dirname "$0")/.." && pwd)"
root="$(cd "$cli/../.." && pwd)"
plugins=1
bin_dir=""
while [ $# -gt 0 ]; do
  case "$1" in
    --no-plugin) plugins="" ;;
    --bin)
      if [ $# -lt 2 ]; then echo "--bin <dir>: the folder for the board command." >&2; exit 2; fi
      bin_dir="$2"; shift ;;
    *) echo "Unknown option: $1. Usage: scripts/install.sh [--no-plugin] [--bin <dir>]" >&2; exit 2 ;;
  esac
  shift
done

# Node 22.18 or later (packages/cli/package.json "engines").
if ! command -v node >/dev/null 2>&1; then
  echo "Board needs Node 22.18 or later, and there is no node on your PATH. Install it (nodejs.org, or nvm install 24) and run this again." >&2
  exit 1
fi
node_version="$(node --version)"
v="${node_version#v}"
node_major="${v%%.*}"; v="${v#*.}"; node_minor="${v%%.*}"
if [ "$node_major" -lt 22 ] || { [ "$node_major" -eq 22 ] && [ "$node_minor" -lt 18 ]; }; then
  echo "Board needs Node 22.18 or later; this is Node $node_version. Switch to a newer one (for example: nvm install 24 && nvm use 24) and run this again." >&2
  exit 1
fi

# pnpm: the version the repo pins in package.json "packageManager", started by Corepack 0.34.5 or later. Older
# Corepacks start pnpm from bin/pnpm.cjs, which pnpm 11 and later no longer ship.
want="$(sed -n 's/.*"packageManager": *"pnpm@\([^"]*\)".*/\1/p' "$root/package.json")"
cache="${COREPACK_HOME:-${XDG_CACHE_HOME:-$HOME/.cache}/node/corepack}/v1/pnpm/$want"
stale=""
if [ -f "$cache/.corepack" ] && grep -q 'pnpm\.cjs' "$cache/.corepack"; then stale=1; fi
corepack_version="$(corepack --version 2>/dev/null || true)"
if [ -n "$corepack_version" ]; then
  c="$corepack_version"
  c_major="${c%%.*}"; c="${c#*.}"; c_minor="${c%%.*}"; c="${c#*.}"; c_patch="${c%%[!0-9]*}"
  if [ "$c_major" -eq 0 ] && { [ "$c_minor" -lt 34 ] || { [ "$c_minor" -eq 34 ] && [ "${c_patch:-0}" -lt 5 ]; }; }; then
    echo "Board's pnpm ($want) needs Corepack 0.34.5 or later; this is Corepack $corepack_version. Update it and run this again:" >&2
    echo "  npm install -g corepack@latest${stale:+ && rm -rf \"$cache\"}" >&2
    exit 1
  fi
fi
if [ -n "$stale" ]; then
  echo "pnpm $want can't start: an older Corepack left a cache entry that points at bin/pnpm.cjs. Remove it and run this again:" >&2
  echo "  rm -rf \"$cache\"" >&2
  exit 1
fi
if ! command -v pnpm >/dev/null 2>&1; then
  echo "Board needs pnpm $want, and there is no pnpm on your PATH. Turn it on and run this again:" >&2
  if [ -n "$corepack_version" ]; then echo "  corepack enable pnpm" >&2; else echo "  npm install -g corepack@latest && corepack enable pnpm" >&2; fi
  exit 1
fi

(cd "$root" && pnpm install --frozen-lockfile && pnpm --filter @agentbase/board build)

# The `board` command is a launcher that runs the CLI on the Node that built it, by its full path: a harness whose PATH
# puts an older Node first (and the plugins' hooks and `board mcp` it starts) still gets this one, where
# `#!/usr/bin/env node` would take whichever Node comes first. The Node is the one on the PATH when that is a stable link
# to this same binary (Homebrew's /opt/homebrew/bin/node outlives an upgrade), else the binary itself (not a version
# manager's shim, which picks a Node per folder).
node_bin="$(node -e 'const fs = require("fs"); const p = process.argv[1] || ""; let same = false; try { same = p.startsWith("/") && fs.realpathSync(p) === fs.realpathSync(process.execPath); } catch {} console.log(same ? p : process.execPath)' "$(command -v node)")"
if [ -z "$bin_dir" ]; then bin_dir="$(npm prefix -g)/bin"; fi
mkdir -p "$bin_dir"
bin_dir="$(cd "$bin_dir" && pwd)"
launcher="$bin_dir/board"
marker="# The board CLI from a checkout, on the Node it was built with (packages/cli/scripts/install.sh)."
if [ -L "$launcher" ]; then
  rm -f "$launcher" # an earlier install's npm link: the link goes, what it points at stays
elif [ -e "$launcher" ] && ! grep -qF "$marker" "$launcher"; then
  echo "$launcher is another program called board, so it stays. Put Board's somewhere else: scripts/install.sh --bin <dir>" >&2
  exit 1
fi
quote() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }
cat > "$launcher.tmp" <<EOF
#!/bin/sh
$marker
node=$(quote "$node_bin")
if [ ! -x "\$node" ]; then
  echo "board: its Node (\$node) is gone. Install the CLI again: "$(quote "$cli/scripts/install.sh") >&2
  exit 1
fi
exec "\$node" $(quote "$cli/bin/board.js") "\$@"
EOF
chmod 755 "$launcher.tmp"
mv -f "$launcher.tmp" "$launcher"
echo "board $("$launcher" version): $launcher, on Node $(node --version) ($node_bin)"
case ":$PATH:" in
  *":$bin_dir:"*) ;;
  *) echo "Note: $bin_dir isn't on your PATH. Add it, or install the command into a folder that is: scripts/install.sh --bin <dir>" ;;
esac
first="$(command -v board 2>/dev/null || true)"
if [ -n "$first" ] && [ "$first" != "$launcher" ]; then echo "Note: another board comes first on your PATH: $first"; fi

if [ -n "$plugins" ] && command -v claude >/dev/null 2>&1; then
  claude plugin marketplace add "$root" >/dev/null 2>&1 || claude plugin marketplace update agentbase >/dev/null 2>&1 || true
  claude plugin install board@agentbase
  echo "The Claude Code plugin is installed for every session, and quiet until a session joins: it registers nowhere, says nothing and hears no events until it runs board connect (or you type /board:connect in it). board agent starts a session that has joined, and so is one started as a named agent (BOARD_AGENT) or in a standing agent's folder."
fi
if [ -n "$plugins" ] && command -v codex >/dev/null 2>&1; then
  "$launcher" install codex || echo "The Codex plugin isn't set up (above: why). Once that is fixed: board install codex" >&2
fi
echo
echo "Next: board attach <url>   (the URL is in the board's \"Connect an agent\" dialog)"
echo "No cloud board yet? Try a local one: scripts/try.sh"
