#!/bin/sh
# Runs `alto hook <Event> --harness antigravity` when the Alto CLI is installed; without it the hook answers nothing to
# do (a hook never fails its harness). Antigravity runs a plugin's hooks in the plugin's folder and reads JSON from them.
command -v alto >/dev/null 2>&1 || { echo '{}'; exit 0; }
exec alto hook "$1" --harness antigravity
