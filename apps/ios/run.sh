#!/bin/sh
# Builds Alto for iPhone, and opens it in a simulator of its own.
#   apps/ios/run.sh                           https://alto-os.com
#   apps/ios/run.sh http://localhost:10031    a local Alto (pnpm dev, pnpm sandbox)
set -e
cd "$(dirname "$0")"
name=${ALTO_SIMULATOR:-alto-ios}
xcodegen --quiet
udid=$(xcrun simctl list devices available | sed -n "s/^ *$name (\([0-9A-F-]*\)).*/\1/p" | head -1)
if [ -z "$udid" ]; then
  # The newest iPhone the newest iOS runtime takes.
  udid=$(xcrun simctl list -j runtimes | python3 -c '
import json, subprocess, sys
runtime = [r for r in json.load(sys.stdin)["runtimes"] if r["platform"] == "iOS" and r["isAvailable"]][-1]
for kind in runtime["supportedDeviceTypes"]:
    if kind["productFamily"] != "iPhone": continue
    made = subprocess.run(["xcrun", "simctl", "create", sys.argv[1], kind["identifier"], runtime["identifier"]], capture_output=True, text=True)
    if made.returncode == 0: print(made.stdout.strip()); break
' "$name")
fi
xcrun simctl bootstatus "$udid" -b >/dev/null
xcodebuild -project Alto.xcodeproj -scheme Alto -destination "id=$udid" -derivedDataPath build -quiet build
xcrun simctl install "$udid" build/Build/Products/Debug-iphonesimulator/Alto.app
[ -n "$ALTO_HEADLESS" ] || open -a Simulator --args -CurrentDeviceUDID "$udid"
xcrun simctl launch --terminate-running-process "$udid" com.alto-os.ios ${1:+-AltoOrigin "$1"}
