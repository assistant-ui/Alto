#!/bin/sh
# Runs `alto hook …` when the Alto CLI is installed; without it the hook does nothing (a hook never fails its harness).
command -v alto >/dev/null 2>&1 || exit 0
exec alto hook "$@"
