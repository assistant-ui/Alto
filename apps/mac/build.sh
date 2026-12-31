#!/bin/sh
set -eu
cd "$(dirname "$0")"
app="dist/Alto Preview.app"
mkdir -p "$app/Contents/MacOS"
node ../../scripts/link-rule.mjs dist/link-rule.swift
cp Info.plist "$app/Contents/Info.plist"
plutil -lint "$app/Contents/Info.plist"
xcrun swiftc -swift-version 6 -parse-as-library -warnings-as-errors -O -whole-module-optimization \
  -target "$(uname -m)-apple-macosx13.5" -o "$app/Contents/MacOS/Alto Preview" \
  preview.swift ../ios/Alto/origin.swift ../ios/Shared/linked.swift dist/link-rule.swift
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
echo "$PWD/$app"
