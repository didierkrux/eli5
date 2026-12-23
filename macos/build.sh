#!/bin/sh
# Builds the speech recognition helper. It runs on this computer: recordings are never stored or sent anywhere.
set -u
cd "$(dirname "$0")/.."
mkdir -p work
command -v xcrun >/dev/null 2>&1 || { echo "Xcode Command Line Tools not found: the microphone will be off, typing still works."; exit 0; }
xcrun swiftc -module-cache-path /tmp/swift-cache -O -parse-as-library macos/Transcribe.swift -o work/transcribe && echo "Built work/transcribe"
