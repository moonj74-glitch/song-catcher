#!/usr/bin/env bash
# Compatibility entry point; the same runner also works on Windows.
exec node "$(dirname "$0")/run-all.js" "$@"
