#!/bin/sh
# Installs Elliot's natural voice (Supertonic 3, runs on this computer) into work/voice. About 600 MB, no account needed.
set -eu
cd "$(dirname "$0")/.."
DIR="${ELLIOT_VOICE_DIR:-$PWD/work/voice}"
PY=""
for p in python3.13 python3.12 python3.11 python3.14 python3.10 python3; do
  if command -v "$p" >/dev/null 2>&1 && "$p" -c 'import sys;sys.exit(sys.version_info<(3,10))'; then PY=$p; break; fi
done
[ -n "$PY" ] || { echo "Python 3.10 or newer is needed (brew install python@3.13)." >&2; exit 1; }
mkdir -p "$DIR"
"$PY" -m venv "$DIR/venv"
"$DIR/venv/bin/pip" install --quiet --disable-pip-version-check supertonic==1.3.1
SUPERTONIC_CACHE_DIR="$DIR/model" "$DIR/venv/bin/python" voice/worker.py --download
echo "Natural voice ready. Restart Elliot to use it."
