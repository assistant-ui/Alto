#!/bin/sh
# Runs `board hook …` when the CLI is installed; without it the hook does nothing (a hook never fails its harness).
command -v board >/dev/null 2>&1 || exit 0
exec board hook "$@"
