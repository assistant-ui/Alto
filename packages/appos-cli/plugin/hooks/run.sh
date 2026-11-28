#!/bin/sh
# Runs `appos hook …` when the appOS CLI is installed; without it the hook does nothing (a hook never fails its harness).
command -v appos >/dev/null 2>&1 || exit 0
exec appos hook "$@"
