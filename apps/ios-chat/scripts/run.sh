#!/bin/sh
# Builds the app and opens it in a simulator: scripts/run.sh [<Alto's URL>], alto-os.com when none is given.
# ALTO_SIMULATOR names the simulator (its name or UDID); one called alto-ios-chat is made when it isn't set.
set -e
cd "$(dirname "$0")/.."
device="${ALTO_SIMULATOR:-alto-ios-chat}"
xcrun simctl list devices | grep -q "$device" || xcrun simctl create "$device" "iPhone 18 Pro" >/dev/null
xcodegen -q
xcodebuild -quiet -project AltoChat.xcodeproj -scheme AltoChat -destination 'generic/platform=iOS Simulator' -derivedDataPath build/dd build
xcrun simctl bootstatus "$device" -b >/dev/null
xcrun simctl install "$device" build/dd/Build/Products/Debug-iphonesimulator/AltoChat.app
xcrun simctl launch --terminate-running-process "$device" com.alto-os.chat ${1:+-AltoServer "$1"}
